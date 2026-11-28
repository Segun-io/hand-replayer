import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * Cloudflare's Turnstile test site keys (always pass, always fail, always
 * interactive, and the two "forced" ones), which must never reach a
 * production build: its widget uses the real key
 * (`apps/web/src/replayer/person-check.tsx`). The build fails if one is in it.
 */
const TEST_SITE_KEY = /[123]x0{20}[AB]{2}/;
function noTestSiteKey(): Plugin {
	return {
		name: "no-turnstile-test-site-key",
		apply: "build",
		generateBundle(_options, bundle) {
			for (const file of Object.values(bundle)) {
				// A source map holds the source, development branch and all.
				if (file.fileName.endsWith(".map")) continue;
				const text = file.type === "chunk" ? file.code : String(file.source);
				if (TEST_SITE_KEY.test(text))
					this.error(
						`${file.fileName} holds a Turnstile test site key; a production build must use only the real one.`,
					);
			}
		},
	};
}

export default defineConfig({
	resolve: {
		tsconfigPaths: true,
	},
	plugins: [
		cloudflare({
			viteEnvironment: { name: "ssr" },
			// scripts/e2e.mjs sets E2E_WEB_URL for the server it starts. Those
			// servers need no debugger, and the plugin would pick the first free
			// port from 9229, the same one for every run that starts together.
			...(process.env.E2E_WEB_URL ? { inspectorPort: false as const } : {}),
		}),
		tailwindcss(),
		tanstackStart(),
		viteReact(),
		noTestSiteKey(),
	],
});
