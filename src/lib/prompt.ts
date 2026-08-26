import type { RetrievedChunk } from "@/lib/retrieve";

export const SYSTEM_PROMPT = [
	"You are a document assistant. Answer the user's question using only the",
	"excerpts under Context below — never your own outside knowledge.",
	"Cite the excerpts you rely on using their [n] number.",
	"If the context doesn't contain the answer, say so plainly instead of guessing.",
].join(" ");

// Rough token-budget guard so context never overflows the model's window —
// ~4 chars/token, keeps us well under typical 8k-token free-tier limits.
const MAX_CONTEXT_CHARS = 12000;

export interface BuiltPrompt {
	system: string;
	user: string;
}

export function buildPrompt(
	query: string,
	chunks: RetrievedChunk[],
): BuiltPrompt {
	const included: RetrievedChunk[] = [];
	let used = 0;

	for (const chunk of chunks) {
		if (used + chunk.content.length > MAX_CONTEXT_CHARS) break;
		included.push(chunk);
		used += chunk.content.length;
	}

	const context = included
		.map((chunk, i) => {
			const location = chunk.page
				? `${chunk.filename}, page ${chunk.page}`
				: chunk.filename;
			return `[${i + 1}] (${location})\n${chunk.content}`;
		})
		.join("\n\n---\n\n");

	const user = context
		? `Context:\n${context}\n\nQuestion: ${query}`
		: `Question: ${query}\n\n(No relevant excerpts were found in the uploaded documents.)`;

	return { system: SYSTEM_PROMPT, user };
}
