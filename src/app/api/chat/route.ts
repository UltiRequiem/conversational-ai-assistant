import { NextResponse } from "next/server";
import { z } from "zod";

import { logChatRequest } from "@/lib/logger";
import { streamChatCompletion } from "@/lib/openrouter";
import { buildPrompt } from "@/lib/prompt";
import { retrieveRelevantChunks } from "@/lib/retrieve";

export const runtime = "nodejs";

const chatRequestSchema = z.object({
	message: z.string().trim().min(1).max(4000),
});

const NOT_FOUND_MESSAGE =
	"I couldn't find anything relevant to that in the uploaded documents.";

function textStream(text: string): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			controller.enqueue(new TextEncoder().encode(text));
			controller.close();
		},
	});
}

export async function POST(request: Request) {
	const start = performance.now();
	const body = await request.json();
	const parsed = chatRequestSchema.safeParse(body);

	if (!parsed.success) {
		return NextResponse.json(
			{ error: parsed.error.issues[0]?.message ?? "Invalid request" },
			{ status: 400 },
		);
	}

	const { message } = parsed.data;

	try {
		const chunks = await retrieveRelevantChunks(message);

		// Guardrail: nothing cleared the similarity threshold — refuse instead
		// of letting the model answer from outside knowledge or hallucinate.
		if (chunks.length === 0) {
			logChatRequest({
				query: message,
				retrievedChunks: [],
				guardrailTriggered: true,
				latencyMs: Math.round(performance.now() - start),
				estimatedPromptTokens: 0,
			});

			return new Response(textStream(NOT_FOUND_MESSAGE), {
				headers: {
					"Content-Type": "text/plain; charset=utf-8",
					"X-Citations": encodeURIComponent(JSON.stringify([])),
				},
			});
		}

		const { system, user, includedChunks } = buildPrompt(message, chunks);

		// Citations must reflect what the model actually saw, not the full
		// retrieval list — buildPrompt's char budget can drop trailing chunks.
		const citations = includedChunks.map((chunk) => ({
			id: chunk.id,
			filename: chunk.filename,
			page: chunk.page,
			score: Math.round(chunk.score * 1000) / 1000,
		}));

		const stream = await streamChatCompletion([
			{ role: "system", content: system },
			{ role: "user", content: user },
		]);

		logChatRequest({
			query: message,
			retrievedChunks: citations.map((c) => ({ id: c.id, score: c.score })),
			guardrailTriggered: false,
			latencyMs: Math.round(performance.now() - start),
			estimatedPromptTokens: Math.ceil((system.length + user.length) / 4),
		});

		return new Response(stream, {
			headers: {
				"Content-Type": "text/plain; charset=utf-8",
				"X-Citations": encodeURIComponent(JSON.stringify(citations)),
			},
		});
	} catch (error) {
		console.error("Chat error:", error);
		return NextResponse.json(
			{ error: "Failed to generate a response" },
			{ status: 500 },
		);
	}
}
