import { env } from "@/env";

export interface ChatLogEntry {
	query: string;
	retrievedChunks: { id: string; score: number }[];
	guardrailTriggered: boolean;
	latencyMs: number;
	estimatedPromptTokens: number;
}

/**
 * One structured line per chat request — enough to debug retrieval quality
 * and latency without wiring up an external observability tool (Langfuse,
 * Helicone). That's the first thing to add for production; see README.
 */
export function logChatRequest(entry: ChatLogEntry): void {
	console.log(
		JSON.stringify({
			event: "chat_request",
			timestamp: new Date().toISOString(),
			model: env.OPENROUTER_MODEL,
			...entry,
		}),
	);
}
