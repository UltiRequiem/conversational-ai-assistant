import { NextResponse } from "next/server";

import { chunkText } from "@/lib/chunk";
import { db, schema } from "@/lib/db/client";
import { embedTexts } from "@/lib/embed";
import {
	extractPages,
	isSupportedMimeType,
	UnsupportedEncodingError,
} from "@/lib/extract-text";

export const runtime = "nodejs";

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20MB
// Ceilings on the ingest path itself — the file-size cap alone doesn't bound
// page/chunk/embedding count (a dense text-heavy PDF under 20MB can still
// produce thousands of chunks and an unbounded sequential embedding loop).
const MAX_PAGES = 500;
const MAX_CHUNKS = 2000;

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

		if (pages.length > MAX_PAGES) {
			return NextResponse.json(
				{ error: `Too many pages. Max is ${MAX_PAGES}.` },
				{ status: 400 },
			);
		}

		// chunkText's own index always starts at 0, so without a second pass
		// chunkIndex would collide across pages (page 1 chunk 0, page 2 chunk
		// 0, ...) once persisted — reassign it as a document-global ordinal.
		const chunksWithPage = pages
			.flatMap((page) =>
				chunkText(page.text).map((chunk) => ({ ...chunk, page: page.page })),
			)
			.map((chunk, index) => ({ ...chunk, index }));

		if (chunksWithPage.length === 0) {
			return NextResponse.json(
				{ error: "No extractable text found in this file" },
				{ status: 400 },
			);
		}

		if (chunksWithPage.length > MAX_CHUNKS) {
			return NextResponse.json(
				{ error: `Document produced too many chunks. Max is ${MAX_CHUNKS}.` },
				{ status: 400 },
			);
		}

		const embeddings = await embedTexts(
			chunksWithPage.map((chunk) => chunk.content),
		);

		// One transaction so a failed chunk insert can't leave an orphaned
		// document row with zero chunks — better-sqlite3 transactions are
		// synchronous, so terminal methods (.all()/.run()) replace await here.
		const document = db.transaction((tx) => {
			const [doc] = tx
				.insert(schema.documents)
				.values({ filename: file.name, mimeType: file.type })
				.returning()
				.all();

			tx.insert(schema.chunks)
				.values(
					chunksWithPage.map((chunk, i) => ({
						documentId: doc.id,
						content: chunk.content,
						embedding: embeddings[i],
						chunkIndex: chunk.index,
						page: chunk.page,
					})),
				)
				.run();

			return doc;
		});

		return NextResponse.json({
			documentId: document.id,
			filename: document.filename,
			chunkCount: chunksWithPage.length,
		});
	} catch (error) {
		if (error instanceof UnsupportedEncodingError) {
			return NextResponse.json({ error: error.message }, { status: 400 });
		}

		console.error("Ingest error:", error);
		return NextResponse.json(
			{ error: "Failed to process file" },
			{ status: 500 },
		);
	}
}
