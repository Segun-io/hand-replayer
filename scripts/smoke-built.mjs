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
let shuttingDown = false;
let tests;
let preview;

async function shutdown(signal) {
	if (shuttingDown) return;
	shuttingDown = true;
	await stop(tests);
	await stop(preview);
	process.exit(signal ? 128 + ({ SIGINT: 2, SIGTERM: 15, SIGHUP: 1 }[signal]) : (process.exitCode ?? 0));
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
	process.on(signal, () => { void shutdown(signal); });
}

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
	if (!child) return;
	try {
		if (POSIX) process.kill(-child.pid, "SIGTERM");
		else child.kill("SIGTERM");
	} catch {}
	if (child.exitCode !== null) return;
	await new Promise((done) => {
		const timer = setTimeout(() => {
			try {
				if (POSIX) process.kill(-child.pid, "SIGKILL");
				else child.kill("SIGKILL");
			} catch {}
			done();
		}, 5_000);
		child.once("exit", () => {
			clearTimeout(timer);
			done();
		});
	});
}

const port = await freePort();
const url = `http://127.0.0.1:${port}`;
preview = process.env.SMOKE_BUILT_TEST_MODE === "hold"
	? spawn(process.execPath, ["-e", `require("node:fs").appendFileSync(process.env.SMOKE_BUILT_TEST_PIDS, process.pid + "\\n"); setInterval(() => {}, 1000)`], { stdio: "ignore", detached: POSIX })
	: spawn(
			process.execPath,
			[join(WEB, "node_modules/vite/bin/vite.js"), "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
			{ cwd: WEB, stdio: "inherit", detached: POSIX, env: { ...process.env, SMOKE_BUILT: "1" } },
		);
const smoke = () =>
	spawn(
		process.execPath,
		[join(WEB, "node_modules/@playwright/test/cli.js"), "test", "--config=playwright.smoke.config.ts"],
		{ cwd: WEB, stdio: "inherit", env: { ...process.env, SMOKE_URL: url }, detached: POSIX },
	);

try {
	if (process.env.SMOKE_BUILT_TEST_MODE !== "hold") await ready(url, preview);
	tests = process.env.SMOKE_BUILT_TEST_MODE === "hold"
		? spawn(process.execPath, ["-e", `require("node:fs").appendFileSync(process.env.SMOKE_BUILT_TEST_PIDS, process.pid + "\\n"); setInterval(() => {}, 1000)`], { stdio: "ignore", detached: POSIX })
		: smoke();
	const code = await new Promise((resolve) => tests.once("exit", (status) => resolve(status ?? 1)));
	process.exitCode = code;
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
} finally {
	if (!shuttingDown) {
		await stop(tests);
		await stop(preview);
	}
}
