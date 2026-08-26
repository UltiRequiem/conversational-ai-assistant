import { env } from "@/env";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

export interface ChatMessage {
	role: "system" | "user" | "assistant";
	content: string;
}

/**
 * Streams a chat completion from OpenRouter and returns a plain-text stream
 * of content deltas (SSE framing already unwrapped). Calling OpenRouter
 * directly with `fetch` — no LangChain, no AI SDK — keeps this one thin,
 * swappable layer between our RAG pipeline and whichever model we're using.
 */
export async function streamChatCompletion(
	messages: ChatMessage[],
): Promise<ReadableStream<Uint8Array>> {
	const response = await fetch(OPENROUTER_URL, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			model: env.OPENROUTER_MODEL,
			messages,
			stream: true,
		}),
	});

	if (!response.ok || !response.body) {
		const errorBody = await response.text().catch(() => "");
		throw new Error(
			`OpenRouter request failed (${response.status}): ${errorBody}`,
		);
	}

	return toTextDeltaStream(response.body);
}

function toTextDeltaStream(
	source: ReadableStream<Uint8Array>,
): ReadableStream<Uint8Array> {
	const reader = source.getReader();
	const decoder = new TextDecoder();
	const encoder = new TextEncoder();
	let buffer = "";

	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			// Node's ReadableStream does not re-invoke `pull` on its own when a
			// call returns without enqueueing or closing — a call that only
			// consumes a keep-alive comment or an empty-delta SSE event would
			// silently stall the stream. Loop until we enqueue or close.
			while (true) {
				let done: boolean;
				let value: Uint8Array | undefined;
				try {
					({ done, value } = await reader.read());
				} catch (error) {
					// A mid-stream connection drop rejects here rather than
					// resolving done:true — without this, that's indistinguishable
					// from OpenRouter finishing normally on the consuming end.
					console.error("OpenRouter stream read failed:", error);
					controller.error(
						new Error("OpenRouter stream was interrupted", { cause: error }),
					);
					return;
				}

				if (done) {
					controller.close();
					return;
				}

				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split("\n");
				buffer = lines.pop() ?? "";

				let enqueued = false;
				for (const line of lines) {
					const trimmed = line.trim();
					if (!trimmed.startsWith("data:")) continue;

					const payload = trimmed.slice("data:".length).trim();
					if (payload === "[DONE]") {
						controller.close();
						return;
					}

					try {
						const parsed = JSON.parse(payload);
						const delta: string | undefined =
							parsed.choices?.[0]?.delta?.content;
						if (delta) {
							controller.enqueue(encoder.encode(delta));
							enqueued = true;
						}
					} catch {
						// Ignore malformed or keep-alive lines.
					}
				}

				if (enqueued) return;
			}
		},
		cancel() {
			reader.cancel();
		},
	});
}
