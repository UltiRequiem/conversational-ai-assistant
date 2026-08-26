import type { NextConfig } from "next";

const nextConfig: NextConfig = {
	// pdf-parse (via pdfjs-dist) resolves its worker script by a relative path
	// at runtime — bundling it breaks that lookup, so it must run unbundled.
	serverExternalPackages: ["pdf-parse", "pdfjs-dist"],
};

export default nextConfig;
