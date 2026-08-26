import { describe, expect, it } from "vitest";

import { chunkText } from "@/lib/chunk";

describe("chunkText", () => {
	it("returns no chunks for an empty document", () => {
		expect(chunkText("")).toEqual([]);
		expect(chunkText("   \n\n  ")).toEqual([]);
	});

	it("returns a single chunk for a single-word document", () => {
		const chunks = chunkText("hello");
		expect(chunks).toEqual([{ content: "hello", index: 0 }]);
	});

	it("returns a single chunk when the document is smaller than chunkSize", () => {
		const text = Array.from({ length: 50 }, (_, i) => `word${i}`).join(" ");
		const chunks = chunkText(text, { chunkSize: 100 });
		expect(chunks).toHaveLength(1);
		expect(chunks[0].content).toBe(text);
	});

	it("splits a document larger than chunkSize into multiple chunks", () => {
		const words = Array.from({ length: 250 }, (_, i) => `word${i}`);
		const text = words.join(" ");
		const chunks = chunkText(text, { chunkSize: 100, overlapRatio: 0 });

		expect(chunks.length).toBeGreaterThan(1);
		expect(chunks[0].content.split(" ")).toHaveLength(100);
	});

	it("assigns sequential zero-based indices", () => {
		const words = Array.from({ length: 250 }, (_, i) => `word${i}`);
		const chunks = chunkText(words.join(" "), {
			chunkSize: 100,
			overlapRatio: 0,
		});

		chunks.forEach((chunk, i) => {
			expect(chunk.index).toBe(i);
		});
	});

	it("overlaps consecutive chunks by the configured ratio", () => {
		const words = Array.from({ length: 100 }, (_, i) => `w${i}`);
		const chunks = chunkText(words.join(" "), {
			chunkSize: 40,
			overlapRatio: 0.25,
		});

		expect(chunks.length).toBeGreaterThan(1);

		const firstWords = chunks[0].content.split(" ");
		const secondWords = chunks[1].content.split(" ");
		// 25% of 40 = 10 words of overlap
		const expectedOverlap = firstWords.slice(-10);
		expect(secondWords.slice(0, 10)).toEqual(expectedOverlap);
	});

	it("produces no overlap when overlapRatio is 0", () => {
		const words = Array.from({ length: 200 }, (_, i) => `w${i}`);
		const chunks = chunkText(words.join(" "), {
			chunkSize: 100,
			overlapRatio: 0,
		});

		const allWords = chunks.flatMap((c) => c.content.split(" "));
		expect(allWords).toEqual(words);
	});

	it("prefers a paragraph boundary near the target chunk size over a hard word cut", () => {
		const paragraphA = Array.from({ length: 20 }, (_, i) => `a${i}`).join(" ");
		const paragraphB = Array.from({ length: 5 }, (_, i) => `b${i}`).join(" ");
		const text = `${paragraphA}\n\n${paragraphB}`;

		// chunkSize just short of paragraph A's length, with enough tolerance
		// to reach the paragraph break instead of cutting mid-paragraph.
		const chunks = chunkText(text, { chunkSize: 19, overlapRatio: 0 });

		expect(chunks[0].content).toBe(paragraphA);
	});

	it("covers the full document across all chunks (with overlap)", () => {
		const words = Array.from({ length: 137 }, (_, i) => `w${i}`);
		const chunks = chunkText(words.join(" "), {
			chunkSize: 50,
			overlapRatio: 0.15,
		});

		const lastChunkWords = chunks.at(-1)?.content.split(" ") ?? [];
		expect(lastChunkWords.at(-1)).toBe("w136");
	});
});
