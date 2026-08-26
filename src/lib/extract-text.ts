import { PDFParse } from "pdf-parse";

export interface ExtractedPage {
	text: string;
	page: number | null;
}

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
		return [{ text: buffer.toString("utf-8"), page: null }];
	}

	const parser = new PDFParse({ data: buffer });
	try {
		const result = await parser.getText();
		return result.pages.map((page) => ({ text: page.text, page: page.num }));
	} finally {
		await parser.destroy();
	}
}
