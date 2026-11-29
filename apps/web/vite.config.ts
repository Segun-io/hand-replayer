import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
// The production Convex deployment, also read by scripts/deploy-web.mjs.
import production from "./production.json" with { type: "json" };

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

/**
 * Cloudflare's build of `main` (Workers Builds, which sets `WORKERS_CI`) is
 * the release: it must inline the production Convex URL, or the live site has
 * no backend. It fails unless `VITE_CONVEX_URL` is exactly that URL. Any other
 * build (local, `pnpm verify`, GitHub Actions) is left as it is.
 */
function cloudflareBuildHasProductionBackend(): Plugin {
	return {
		name: "cloudflare-build-has-production-backend",
		apply: "build",
		configResolved(config) {
			if (!process.env.WORKERS_CI) return;
			// What Vite inlines: the environment's value, or a `.env` file's.
			const url = config.env.VITE_CONVEX_URL;
			if (url === production.convexUrl) return;
			throw new Error(
				[
					`This is Cloudflare's build (WORKERS_CI is set), and VITE_CONVEX_URL is ${url ? `"${url}", which is not the production URL, character for character: the site would go live on another backend or none.` : "not set: the site would go live without its backend."}`,
					`Set VITE_CONVEX_URL=${production.convexUrl} for the build, in the Cloudflare dashboard: Worker hand-replayer-web › Settings › Build, either in the build command (VITE_CONVEX_URL=${production.convexUrl} pnpm build) or under "Build variables and secrets" there.`,
					"The Worker's own Settings › Variables and Secrets are for the running Worker and don't reach the build.",
				].join("\n"),
			);
		},
	};
}

export default defineConfig({
	resolve: {
		tsconfigPaths: true,
	},
	// The video export loads Mediabunny when its dialog opens. Bundled up front
	// in development, so its first use doesn't make Vite reload the page.
	optimizeDeps: { include: ["mediabunny"] },
	plugins: [
		cloudflare({ viteEnvironment: { name: "ssr" } }),
		tailwindcss(),
		tanstackStart(),
		viteReact(),
		noTestSiteKey(),
		cloudflareBuildHasProductionBackend(),
	],
});
