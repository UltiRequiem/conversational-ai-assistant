import { describe, expect, it } from "vitest";

import { cosineSimilarity, rankChunks } from "@/lib/retrieve";

describe("cosineSimilarity", () => {
	it("returns 1 for identical vectors", () => {
		expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1);
	});

	it("returns 0 for orthogonal vectors", () => {
		expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
	});

	it("returns -1 for opposite vectors", () => {
		expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1);
	});

	it("returns 0 for a zero vector instead of dividing by zero", () => {
		expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
	});

	it("throws when vectors have different lengths", () => {
		expect(() => cosineSimilarity([1, 0], [1, 0, 0])).toThrow();
	});
});

describe("rankChunks", () => {
	const queryEmbedding = [1, 0];
	const candidates = [
		{ id: "exact", embedding: [1, 0] },
		{ id: "close", embedding: [0.9, 0.1] },
		{ id: "unrelated", embedding: [0, 1] },
		{ id: "opposite", embedding: [-1, 0] },
	];

	it("ranks candidates by descending cosine similarity", () => {
		const ranked = rankChunks(queryEmbedding, candidates, {
			minScore: -1,
			topK: 10,
		});

		expect(ranked.map((r) => r.chunk.id)).toEqual([
			"exact",
			"close",
			"unrelated",
			"opposite",
		]);
		expect(ranked[0].score).toBeCloseTo(1);
	});

	it("drops candidates below the minScore threshold", () => {
		const ranked = rankChunks(queryEmbedding, candidates, {
			minScore: 0.5,
			topK: 10,
		});

		expect(ranked.map((r) => r.chunk.id)).toEqual(["exact", "close"]);
	});

	it("returns an empty array when nothing clears the threshold", () => {
		const ranked = rankChunks(queryEmbedding, candidates, {
			minScore: 1.1,
			topK: 10,
		});

		expect(ranked).toEqual([]);
	});

	it("caps results at topK even when more candidates clear the threshold", () => {
		const ranked = rankChunks(queryEmbedding, candidates, {
			minScore: -1,
			topK: 2,
		});

		expect(ranked).toHaveLength(2);
		expect(ranked.map((r) => r.chunk.id)).toEqual(["exact", "close"]);
	});

	it("returns an empty array for an empty candidate list", () => {
		expect(rankChunks(queryEmbedding, [], { minScore: -1 })).toEqual([]);
	});

	it("uses default topK and minScore when options are omitted", () => {
		const manyCandidates = Array.from({ length: 10 }, (_, i) => ({
			id: `c${i}`,
			embedding: [1, 0],
		}));

		const ranked = rankChunks(queryEmbedding, manyCandidates);

		expect(ranked).toHaveLength(5);
	});
});
