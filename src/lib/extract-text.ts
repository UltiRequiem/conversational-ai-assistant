import { PDFParse } from "pdf-parse";

export interface ExtractedPage {
	text: string;
	page: number | null;
}

export class UnsupportedEncodingError extends Error {}

const SUPPORTED_MIME_TYPES = ["application/pdf", "text/plain"] as const;
export type SupportedMimeType = (typeof SUPPORTED_MIME_TYPES)[number];

export function isSupportedMimeType(
	mimeType: string,
): mimeType is SupportedMimeType {
	return (SUPPORTED_MIME_TYPES as readonly string[]).includes(mimeType);
}

export async function extractPages(
	buffer: Buffer,
	mimeType: SupportedMimeType,
): Promise<ExtractedPage[]> {
	if (mimeType === "text/plain") {
		// Buffer#toString("utf-8") never throws — it silently substitutes
		// U+FFFD for invalid sequences, so a Latin-1/UTF-16/mislabeled-binary
		// upload would get chunked and embedded as garbage with no error.
		// TextDecoder with fatal:true rejects it instead.
		try {
			const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
			return [{ text, page: null }];
		} catch {
			throw new UnsupportedEncodingError(
				"File is not valid UTF-8 text. Re-save it as UTF-8 or upload a PDF.",
			);
		}
	}

	const parser = new PDFParse({ data: buffer });
	try {
		const result = await parser.getText();
		return result.pages.map((page) => ({ text: page.text, page: page.num }));
	} finally {
		await parser.destroy();
	}
}
