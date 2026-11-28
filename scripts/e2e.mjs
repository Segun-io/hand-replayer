// Runs the web app's Playwright tests against servers that belong to this
// run and this checkout alone: `pnpm --filter web test:e2e [playwright args]`.
//
// - Each run picks free ports for the web server and the local Convex
//   backend, so two checkouts can run at once without sharing servers.
// - The local backend starts from no data, so it serves only the functions
//   this checkout pushes. It refuses to start if a Convex backend from this
//   checkout is already running (its data would be erased under it).
// - The servers run in their own process groups. They are stopped when the
//   run ends, when it is interrupted, and, through a watchdog process, when
//   this script is killed outright.
//
// E2E_NO_BACKEND=1 runs without the Convex backend (the table screenshots
// need none). The tests read the servers' URLs from E2E_WEB_URL and
// E2E_CONVEX_URL.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WEB = join(ROOT, "apps/web");
const BACKEND_STATE = join(ROOT, "packages/backend/.convex/local");
const TIMEOUT = 120_000;
const NO_BACKEND = Boolean(process.env.E2E_NO_BACKEND);

// The watchdog: this script writes the pid of each process group it starts
// to the watchdog's stdin. The pipe closes when this script ends, however it
// ends, even by SIGKILL, and the watchdog then stops every group.
if (process.argv[2] === "--watchdog") {
	const groups = [];
	process.stdin.setEncoding("utf8");
	process.stdin.on("data", (text) => {
		for (const line of text.split("\n")) if (line) groups.push(Number(line));
	});
	process.stdin.on("close", () => stopGroups(groups).then(() => process.exit(0)));
} else {
	await main();
}

function fail(message) {
	console.error(`\n${message}`);
	return 1;
}

async function freePort() {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.on("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		});
	});
}

/** Sends a signal to each process group, ignoring groups already gone. */
function signalGroups(groups, signal) {
	let any = false;
	for (const group of groups) {
		try {
			process.kill(-group, signal);
			any = true;
		} catch {}
	}
	return any;
}

/** Stops the groups: SIGTERM, then SIGKILL for whatever is left after 5 s. */
async function stopGroups(groups) {
	if (process.platform === "win32") return;
	if (!signalGroups(groups, "SIGTERM")) return;
	const deadline = Date.now() + 5_000;
	while (Date.now() < deadline) {
		if (!signalGroups(groups, 0)) return;
		await new Promise((done) => setTimeout(done, 100));
	}
	signalGroups(groups, "SIGKILL");
}

/** A Convex backend already running on this checkout's data, if any. */
function backendOfThisCheckout() {
	const ps = spawnSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" });
	if (ps.status !== 0) return undefined;
	const line = ps.stdout
		.split("\n")
		.find((line) => line.includes(join(BACKEND_STATE, "default")));
	return line?.trim().split(" ")[0];
}

/** Starts a server in its own process group, keeping what it prints. */
function startServer(guard, name, command, args, options) {
	const child = spawn(command, args, {
		...options,
		detached: process.platform !== "win32",
		stdio: ["ignore", "pipe", "pipe"],
	});
	guard(child);
	const server = { name, child, output: [], exited: undefined };
	const keep = (chunk) => {
		server.output.push(chunk.toString());
		if (server.output.length > 500) server.output.shift();
	};
	child.stdout.on("data", keep);
	child.stderr.on("data", keep);
	child.on("exit", (code, signal) => {
		server.exited = signal ?? `code ${code}`;
	});
	return server;
}

function printOutput(server) {
	const text = server.output.join("").trim();
	console.error(`\n--- ${server.name} output ---\n${text || "(none)"}\n`);
}

/** Waits until `ready()` is true, or the server exits, or time runs out. */
async function waitFor(server, ready, timeoutMessage) {
	const deadline = Date.now() + TIMEOUT;
	while (!(await ready())) {
		if (server.exited)
			throw new Error(`${server.name} exited (${server.exited}).`);
		if (Date.now() > deadline) throw new Error(timeoutMessage);
		await new Promise((done) => setTimeout(done, 250));
	}
}

async function main() {
	if (!NO_BACKEND) {
		const running = backendOfThisCheckout();
		if (running) {
			process.exitCode = fail(
				`A Convex backend from this checkout is running (pid ${running}). The tests start the local backend from no data, so stop it first.`,
			);
			return;
		}
		// With no project-local state, the Convex CLI would use this shared
		// folder instead, the same one for every checkout.
		const shared = join(
			homedir(),
			".convex/anonymous-convex-backend-state/anonymous-agent",
		);
		if (existsSync(shared)) {
			process.exitCode = fail(
				`${shared} exists, and the Convex CLI would use it for every checkout's backend. Move it away and run the tests again.`,
			);
			return;
		}
		rmSync(BACKEND_STATE, { recursive: true, force: true });
	}

	const webPort = await freePort();
	const [cloudPort, sitePort] = NO_BACKEND
		? [await freePort()]
		: [await freePort(), await freePort()];
	const webUrl = `http://127.0.0.1:${webPort}`;
	const convexUrl = `http://127.0.0.1:${cloudPort}`;
	const env = { ...process.env, E2E_WEB_URL: webUrl, E2E_CONVEX_URL: convexUrl };

	const watchdog = spawn(
		process.execPath,
		[fileURLToPath(import.meta.url), "--watchdog"],
		{ detached: true, stdio: ["pipe", "ignore", "ignore"] },
	);
	watchdog.unref();
	const groups = [];
	const guard = (child) => {
		groups.push(child.pid);
		watchdog.stdin.write(`${child.pid}\n`);
	};

	const servers = [];
	if (!NO_BACKEND) {
		servers.push(
			startServer(
				guard,
				"Convex",
				"sh",
				[
					join(ROOT, "scripts/start-local-convex.sh"),
					"--local-cloud-port",
					String(cloudPort),
					"--local-site-port",
					String(sitePort),
				],
				{ cwd: ROOT, env },
			),
		);
	}
	servers.push(
		startServer(
			guard,
			"Web server",
			"pnpm",
			["dev", "--host", "127.0.0.1", "--port", String(webPort), "--strictPort"],
			{
				cwd: WEB,
				env: { ...env, VITE_CONVEX_URL: convexUrl },
				shell: process.platform === "win32",
			},
		),
	);
	let tests;
	let stopping = false;
	const stop = async (code) => {
		if (stopping) return;
		stopping = true;
		await stopGroups(groups);
		process.exit(code);
	};
	for (const [signal, code] of [
		["SIGINT", 130],
		["SIGTERM", 143],
		["SIGHUP", 129],
	]) {
		process.on(signal, () => {
			// The tests run in their own group, so pass the signal on and let
			// Playwright stop; stop() then ends whatever is left.
			if (tests) signalGroups([tests.pid], signal);
			stop(code);
		});
	}

	try {
		await Promise.all(
			servers.map((server) =>
				server.name === "Convex"
					? waitFor(
							server,
							() => servesFunctions(convexUrl),
							`The local Convex backend at ${convexUrl} doesn't serve hands:get after ${TIMEOUT / 1000} s. This checkout's functions were not pushed; its output above says why.`,
						)
					: waitFor(
							server,
							() => answers(webUrl),
							`The web server at ${webUrl} didn't answer after ${TIMEOUT / 1000} s.`,
						),
			),
		);
	} catch (error) {
		for (const server of servers) printOutput(server);
		await stop(fail(error.message));
		return;
	}

	console.log(
		`Testing this checkout on ${webUrl}${NO_BACKEND ? "" : `, Convex on ${convexUrl}`}.`,
	);
	tests = spawn("pnpm", ["exec", "playwright", "test", ...process.argv.slice(2)], {
		cwd: WEB,
		env,
		detached: process.platform !== "win32",
		stdio: "inherit",
		shell: process.platform === "win32",
	});
	guard(tests);
	const code = await new Promise((done) =>
		tests.on("exit", (status, signal) => done(signal ? 1 : (status ?? 1))),
	);
	if (code !== 0) for (const server of servers) printOutput(server);
	const died = servers.find((server) => server.exited);
	await stop(died && code === 0 ? fail(`${died.name} exited during the tests.`) : code);
}

async function answers(url) {
	try {
		const response = await fetch(url);
		return response.status < 500;
	} catch {
		return false;
	}
}

/** True once the backend serves this checkout's functions. */
async function servesFunctions(url) {
	try {
		const response = await fetch(`${url}/api/query`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				path: "hands:get",
				args: { publicId: "" },
				format: "json",
			}),
		});
		const body = await response.json();
		return body.status === "success";
	} catch {
		return false;
	}
}
