import { spawnSync } from "node:child_process";

const dryRun = process.argv.slice(2);
if (dryRun.some((argument) => argument !== "--dry-run") || dryRun.length > 1) {
	console.error("Usage: pnpm deploy:web [--dry-run]");
	process.exit(2);
}

if (!process.env.VITE_CONVEX_URL) {
	console.error(
		"Set VITE_CONVEX_URL to the production Convex URL before deploying the web app.",
	);
	process.exit(1);
}

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
for (const args of [
	["--filter", "web", "build"],
	[
		"--filter",
		"web",
		"exec",
		"wrangler",
		"deploy",
		...(dryRun.length ? ["--dry-run"] : []),
	],
]) {
	const result = spawnSync(pnpm, args, { stdio: "inherit", env: process.env });
	if (result.error) throw result.error;
	if (result.status !== 0) process.exit(result.status ?? 1);
}
