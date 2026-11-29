// Smoke-test the production build with Vite's local preview server. This is
// local-only: it does not use Wrangler, Cloudflare, or a deployed site.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WEB = join(ROOT, "apps/web");
const POSIX = process.platform !== "win32";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function freePort() {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		});
	});
}

async function ready(url, server) {
	const deadline = Date.now() + 30_000;
	while (Date.now() < deadline) {
		if (server.exitCode !== null) throw new Error("Vite preview exited before it was ready.");
		try {
			const response = await fetch(url);
			if (response.ok) return;
		} catch {}
		await sleep(100);
	}
	throw new Error("Vite preview did not serve the production build within 30 seconds.");
}

async function stop(child) {
	if (!child || child.exitCode !== null) return;
	try {
		if (POSIX) process.kill(-child.pid, "SIGTERM");
		else child.kill("SIGTERM");
	} catch {}
	await Promise.race([
		new Promise((done) => child.once("exit", done)),
	sleep(5_000).then(() => {
		try {
			if (POSIX) process.kill(-child.pid, "SIGKILL");
			else child.kill("SIGKILL");
		} catch {}
	}),
	]);
}

const port = await freePort();
const url = `http://127.0.0.1:${port}`;
const preview = spawn(
	process.execPath,
	[join(WEB, "node_modules/vite/bin/vite.js"), "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
	{ cwd: WEB, stdio: "inherit", detached: POSIX },
);
const smoke = () =>
	spawn(
		process.execPath,
		[join(WEB, "node_modules/@playwright/test/cli.js"), "test", "--config=playwright.smoke.config.ts"],
		{ cwd: WEB, stdio: "inherit", env: { ...process.env, SMOKE_URL: url }, detached: POSIX },
	);

let tests;
try {
	await ready(url, preview);
	tests = smoke();
	const code = await new Promise((resolve) => tests.once("exit", (status) => resolve(status ?? 1)));
	process.exitCode = code;
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
} finally {
	await stop(tests);
	await stop(preview);
}
