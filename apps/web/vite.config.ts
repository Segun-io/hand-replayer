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
 * Cloudflare's build of `main` (Workers Builds) is the release. Cloudflare
 * sets `WORKERS_CI`, and the branch in `WORKERS_CI_BRANCH`.
 *
 * - A build of `main` takes the production Convex URL from production.json by
 *   itself, so the dashboard needs no variable. A `VITE_CONVEX_URL` set there
 *   must be exactly that URL, or the build fails: the site would go live on
 *   another backend.
 * - A build of any other branch fails. It would be deployed as a preview:
 *   unreviewed code against production Convex, on a hostname Turnstile
 *   refuses. (If Cloudflare names no branch, the build is taken for `main`.)
 *
 * Any other build (local, `pnpm verify`, GitHub Actions) is left as it is.
 */
const cloudflareBuild = Boolean(process.env.WORKERS_CI);
const cloudflareBranch = process.env.WORKERS_CI_BRANCH || "main";
let said = false;

function cloudflareBuildHasProductionBackend(): Plugin {
	return {
		name: "cloudflare-build-has-production-backend",
		// A build only: the dev server is left alone even with WORKERS_CI set.
		apply: "build",
		// Vite runs `config` before it reads the environment, so the URL set
		// here is inlined like any other.
		config() {
			if (
				cloudflareBuild &&
				cloudflareBranch === "main" &&
				!process.env.VITE_CONVEX_URL
			)
				process.env.VITE_CONVEX_URL = production.convexUrl;
		},
		configResolved(config) {
			if (!cloudflareBuild) return;
			if (cloudflareBranch !== "main")
				throw new Error(
					[
						`This is Cloudflare's build of the branch "${cloudflareBranch}" (WORKERS_CI_BRANCH), and only main is built for deploying: a branch build would be deployed as a preview of unreviewed code against the production backend.`,
						"Turn builds of other branches off in the Cloudflare dashboard: Worker hand-replayer-web › Settings › Build › Branch control. Until then this check fails on every branch; it is not a required check.",
						"If this is the production build, the production branch is no longer called main: change the name in apps/web/vite.config.ts to match the dashboard.",
					].join("\n"),
				);
			// What Vite inlines: the environment's value, or a `.env` file's.
			const url = config.env.VITE_CONVEX_URL;
			if (url === production.convexUrl) {
				// Once, so the build's log shows what Cloudflare said and what
				// goes into the page (the config is resolved more than once).
				if (!said)
					config.logger.info(
						`Cloudflare's build: WORKERS_CI_BRANCH=${process.env.WORKERS_CI_BRANCH || "(not set, taken for main)"}; VITE_CONVEX_URL=${url}`,
					);
				said = true;
				return;
			}
			throw new Error(
				[
					`This is Cloudflare's build of main (WORKERS_CI is set), and VITE_CONVEX_URL is "${url}", which is not the production URL, character for character: the site would go live on another backend or none.`,
					`A build of main needs no VITE_CONVEX_URL: it uses ${production.convexUrl} from apps/web/production.json. Remove the variable from the Cloudflare dashboard (Worker hand-replayer-web › Settings › Build: the build command, and "Build variables and secrets"), or set it to exactly that URL.`,
				].join("\n"),
			);
		},
	};
}

export default defineConfig({
	...(process.env.E2E_VITE_CACHE_DIR
		? { cacheDir: process.env.E2E_VITE_CACHE_DIR }
		: {}),
	resolve: {
		tsconfigPaths: true,
	},
	// The video export loads Mediabunny when its dialog opens. Bundled up front
	// in development, so its first use doesn't make Vite reload the page.
	optimizeDeps: { include: ["mediabunny"] },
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
		cloudflareBuildHasProductionBackend(),
	],
});
