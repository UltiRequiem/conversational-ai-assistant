import { pipeline } from "@xenova/transformers";

// Local MiniLM embedding model — free, deterministic, no API key, no network
// dependency at request time. 384-dim vectors. Downloads (~90MB) on first run.
const MODEL_ID = "Xenova/all-MiniLM-L6-v2";

type Extractor = (
	text: string,
	options: { pooling: "mean"; normalize: boolean },
) => Promise<{ data: Float32Array }>;

let extractorPromise: Promise<Extractor> | null = null;

function getExtractor() {
	extractorPromise ??= pipeline(
		"feature-extraction",
		MODEL_ID,
	) as Promise<Extractor>;
	return extractorPromise;
}

export async function embedText(text: string): Promise<number[]> {
	const extractor = await getExtractor();
	const output = await extractor(text, { pooling: "mean", normalize: true });
	return Array.from(output.data);
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
	const extractor = await getExtractor();
	const embeddings: number[][] = [];
	for (const text of texts) {
		const output = await extractor(text, { pooling: "mean", normalize: true });
		embeddings.push(Array.from(output.data));
	}
	return embeddings;
}
