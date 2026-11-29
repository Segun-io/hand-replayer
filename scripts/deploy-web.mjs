// Builds the web app against production Convex and deploys it to Cloudflare
// Workers with wrangler's own login. Cloudflare's Git integration (Workers
// Builds) deploys the web app on every push to main, so this is the fallback
// the owner runs by hand when that can't; `--dry-run` builds and bundles
// without deploying, and is the only form agents run.
import { spawnSync } from "node:child_process";
// The one place the production Convex URL is kept; the web app's Vite config
// reads it too, to refuse a Cloudflare build without it.
import production from "../apps/web/production.json" with { type: "json" };

const PRODUCTION_CONVEX_URL = production.convexUrl;

const args = process.argv.slice(2);
if (args.some((argument) => argument !== "--dry-run") || args.length > 1) {
	console.error("Usage: pnpm deploy:web [--dry-run]");
	process.exit(2);
}
const dryRun = args.length === 1;

function run(command, commandArgs, options = {}) {
	const result = spawnSync(command, commandArgs, {
		shell: process.platform === "win32",
		...options,
	});
	if (result.error) throw result.error;
	return result;
}

function git(...gitArgs) {
	const result = run("git", gitArgs, { encoding: "utf8" });
	if (result.status !== 0) {
		console.error(result.stderr.trim() || `git ${gitArgs.join(" ")} failed.`);
		process.exit(1);
	}
	return result.stdout.trim();
}

// A real deploy ships exactly what is on origin/main, the commit Cloudflare
// and GitHub Actions deploy from too, so the live web app matches the backend
// deployed from the same commit.
if (!dryRun) {
	const problems = [];
	if (git("rev-parse", "--abbrev-ref", "HEAD") !== "main") {
		problems.push("check out the main branch");
	}
	if (git("status", "--porcelain") !== "") {
		problems.push("commit or discard local changes");
	}
	git("fetch", "--quiet", "origin", "main");
	if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")) {
		problems.push("bring main level with origin/main");
	}
	if (problems.length > 0) {
		console.error(`Not deploying. First: ${problems.join(", ")}.`);
		process.exit(1);
	}
}

// Vite inlines VITE_CONVEX_URL at build time. Set it here, so a dev value
// left in the shell can never end up in the production build. The Turnstile
// site key needs nothing: a production build always has the real one
// (apps/web/src/replayer/person-check.tsx).
const env = {
	...process.env,
	VITE_CONVEX_URL: PRODUCTION_CONVEX_URL,
};
for (const pnpmArgs of [
	["--filter", "web", "build"],
	["--filter", "web", "exec", "wrangler", "deploy", ...args],
]) {
	const result = run("pnpm", pnpmArgs, { stdio: "inherit", env });
	if (result.status !== 0) process.exit(result.status ?? 1);
}
