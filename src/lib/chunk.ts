export interface TextChunk {
	content: string;
	index: number;
}

export interface ChunkOptions {
	/** Target chunk size in words — used as a token-count proxy so we don't need a tokenizer dependency. */
	chunkSize?: number;
	/** Overlap between consecutive chunks, as a fraction of chunkSize. */
	overlapRatio?: number;
}

const DEFAULT_CHUNK_SIZE = 450;
const DEFAULT_OVERLAP_RATIO = 0.15;
// How far past the target size we'll look for a paragraph break before giving up
// and cutting mid-paragraph.
const BOUNDARY_TOLERANCE_RATIO = 0.1;

/**
 * Fixed-size chunking with paragraph-aware boundaries and overlap.
 * Chosen over semantic chunking for simplicity and explainability — see README.
 */
export function chunkText(
	text: string,
	options: ChunkOptions = {},
): TextChunk[] {
	const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
	// Clamp below chunkSize: if overlap ever reached chunkSize, `start = end -
	// overlap` would stop advancing (or regress), looping until resource
	// exhaustion. This keeps every iteration advancing by at least 1 word.
	const overlap = Math.min(
		Math.max(
			0,
			Math.floor(chunkSize * (options.overlapRatio ?? DEFAULT_OVERLAP_RATIO)),
		),
		chunkSize - 1,
	);
	const tolerance = Math.floor(chunkSize * BOUNDARY_TOLERANCE_RATIO);

	const paragraphs = text
		.split(/\n\s*\n/)
		.map((paragraph) => paragraph.trim())
		.filter(Boolean);

	if (paragraphs.length === 0) return [];

	const words: string[] = [];
	const paragraphBreaks = new Set<number>();
	for (const paragraph of paragraphs) {
		words.push(...paragraph.split(/\s+/));
		paragraphBreaks.add(words.length);
	}

	const chunks: TextChunk[] = [];
	let start = 0;
	let index = 0;

	while (start < words.length) {
		let end = Math.min(start + chunkSize, words.length);

		if (end < words.length) {
			for (
				let candidate = end;
				candidate <= Math.min(end + tolerance, words.length);
				candidate++
			) {
				if (paragraphBreaks.has(candidate)) {
					end = candidate;
					break;
				}
			}
		}

		chunks.push({ content: words.slice(start, end).join(" "), index: index++ });

		if (end >= words.length) break;
		start = end - overlap;
	}

	return chunks;
}
