// Builds the web app against production Convex and deploys it to Cloudflare
// Workers with wrangler's own login. The owner runs this by hand; CI does not.
import { spawnSync } from "node:child_process";

const PRODUCTION_CONVEX_URL = "https://accurate-gerbil-318.convex.cloud";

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

// A real deploy ships exactly what is on origin/main, so the live web app
// always matches the backend that CI deployed from the same commit.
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
