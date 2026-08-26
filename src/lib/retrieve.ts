import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db/client";
import { embedText } from "@/lib/embed";

export interface ScoredChunk<T> {
	chunk: T;
	score: number;
}

export interface RetrieveOptions {
	topK?: number;
	minScore?: number;
}

const DEFAULT_TOP_K = 5;
// Cosine similarity floor below which a chunk is considered irrelevant —
// backs the "don't answer from outside the docs" guardrail. Calibrated
// empirically against all-MiniLM-L6-v2: raw query-vs-passage cosine runs
// much lower than intuition suggests (genuine matches often score
// 0.15-0.45, unrelated queries stay under ~0.1). 0.3 rejected real matches
// in testing, so this sits low enough to keep them while still cutting noise.
const DEFAULT_MIN_SCORE = 0.15;

export function cosineSimilarity(a: number[], b: number[]): number {
	if (a.length !== b.length) {
		throw new Error("Vectors must be the same length");
	}

	let dot = 0;
	let normA = 0;
	let normB = 0;
	for (let i = 0; i < a.length; i++) {
		dot += a[i] * b[i];
		normA += a[i] * a[i];
		normB += b[i] * b[i];
	}

	if (normA === 0 || normB === 0) return 0;
	return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** Pure ranking step: cosine-score every candidate, drop weak matches, keep the top K. No reranking model. */
export function rankChunks<T extends { embedding: number[] }>(
	queryEmbedding: number[],
	candidates: T[],
	options: RetrieveOptions = {},
): ScoredChunk<T>[] {
	const topK = options.topK ?? DEFAULT_TOP_K;
	const minScore = options.minScore ?? DEFAULT_MIN_SCORE;

	return candidates
		.map((chunk) => ({
			chunk,
			score: cosineSimilarity(queryEmbedding, chunk.embedding),
		}))
		.filter((scored) => scored.score >= minScore)
		.sort((a, b) => b.score - a.score)
		.slice(0, topK);
}

export interface RetrievedChunk {
	id: string;
	content: string;
	page: number | null;
	documentId: string;
	filename: string;
	score: number;
}

/**
 * Brute-force cosine scan over every chunk in SQLite. Fine at take-home scale
 * (a handful of documents); the first thing to swap for a real vector store at scale.
 */
export async function retrieveRelevantChunks(
	query: string,
	options: RetrieveOptions = {},
): Promise<RetrievedChunk[]> {
	const queryEmbedding = await embedText(query);

	const rows = await db
		.select({
			id: schema.chunks.id,
			content: schema.chunks.content,
			embedding: schema.chunks.embedding,
			page: schema.chunks.page,
			documentId: schema.chunks.documentId,
			filename: schema.documents.filename,
		})
		.from(schema.chunks)
		.innerJoin(
			schema.documents,
			eq(schema.documents.id, schema.chunks.documentId),
		);

	const ranked = rankChunks(queryEmbedding, rows, options);

	return ranked.map(({ chunk, score }) => ({
		id: chunk.id,
		content: chunk.content,
		page: chunk.page,
		documentId: chunk.documentId,
		filename: chunk.filename,
		score,
	}));
}
