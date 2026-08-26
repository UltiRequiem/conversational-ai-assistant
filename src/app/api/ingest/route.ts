import { NextResponse } from "next/server";

import { chunkText } from "@/lib/chunk";
import { db, schema } from "@/lib/db/client";
import { embedTexts } from "@/lib/embed";
import { extractPages, isSupportedMimeType } from "@/lib/extract-text";

export const runtime = "nodejs";

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20MB

export async function POST(request: Request) {
	// Reject oversized uploads off the Content-Length header before buffering
	// the body — `request.formData()` fully reads the multipart body (file
	// bytes included) into memory, so checking `file.size` only after that
	// call means the cap does nothing to bound memory use.
	const contentLength = Number(request.headers.get("content-length"));
	if (Number.isFinite(contentLength) && contentLength > MAX_FILE_SIZE_BYTES) {
		return NextResponse.json(
			{
				error: `File too large. Max size is ${MAX_FILE_SIZE_BYTES / 1024 / 1024}MB.`,
			},
			{ status: 413 },
		);
	}

	const formData = await request.formData();
	const file = formData.get("file");

	if (!(file instanceof File)) {
		return NextResponse.json({ error: "Missing file" }, { status: 400 });
	}

	if (!isSupportedMimeType(file.type)) {
		return NextResponse.json(
			{
				error: `Unsupported file type: ${file.type || "unknown"}. Use PDF or plain text.`,
			},
			{ status: 400 },
		);
	}

	if (file.size > MAX_FILE_SIZE_BYTES) {
		return NextResponse.json(
			{
				error: `File too large. Max size is ${MAX_FILE_SIZE_BYTES / 1024 / 1024}MB.`,
			},
			{ status: 400 },
		);
	}

	try {
		const buffer = Buffer.from(await file.arrayBuffer());
		const pages = await extractPages(buffer, file.type);

		const chunksWithPage = pages.flatMap((page) =>
			chunkText(page.text).map((chunk) => ({ ...chunk, page: page.page })),
		);

		if (chunksWithPage.length === 0) {
			return NextResponse.json(
				{ error: "No extractable text found in this file" },
				{ status: 400 },
			);
		}

		const embeddings = await embedTexts(
			chunksWithPage.map((chunk) => chunk.content),
		);

		const [document] = await db
			.insert(schema.documents)
			.values({ filename: file.name, mimeType: file.type })
			.returning();

		await db.insert(schema.chunks).values(
			chunksWithPage.map((chunk, i) => ({
				documentId: document.id,
				content: chunk.content,
				embedding: embeddings[i],
				chunkIndex: chunk.index,
				page: chunk.page,
			})),
		);

		return NextResponse.json({
			documentId: document.id,
			filename: document.filename,
			chunkCount: chunksWithPage.length,
		});
	} catch (error) {
		console.error("Ingest error:", error);
		return NextResponse.json(
			{ error: "Failed to process file" },
			{ status: 500 },
		);
	}
}
