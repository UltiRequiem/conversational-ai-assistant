import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [tsconfigPaths()],
	test: {
		environment: "node",
		globals: true,
		passWithNoTests: true,
		// Unit tests exercise pure lib functions only, not OpenRouter — skip
		// required-env validation so tests don't need a real API key.
		env: { SKIP_ENV_VALIDATION: "true" },
	},
});
