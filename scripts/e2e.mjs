// Runs the web app's Playwright tests against servers that belong to this
// run and this checkout alone: `pnpm --filter web test:e2e [playwright args]`.
//
// - Each run picks free ports for the web server and the local Convex
//   backend, so two checkouts can run at once without sharing servers.
// - The local backend starts from no data, so it serves only the functions
//   this checkout pushes. It refuses to start if a Convex backend from this
//   checkout is already running (its data would be erased under it), or if
//   `ps` can't be run to find out.
// - When the run ends, the checkout is left as a dev backend expects it: the
//   backend's data is erased again and packages/backend/.env.local is put
//   back as it was, so `sh scripts/start-local-convex.sh` starts as usual.
// - Two runs that start together would both start the Convex CLI's dashboard
//   on the same port, and the CLI then waits forever without pushing. So a run
//   holds a lock, shared by every run on this machine, from starting
//   `convex dev` until its dashboard is up (START_LOCK_PORT). The web server
//   and the tests don't wait for it.
// - Each server, and the tests, run in a process group of their own, led by
//   this script run as `--lead`. Only that leader signals the group, and only
//   while it is alive, so the group is still this run's. A leader stops its
//   group when its command ends or when the pipe from this script closes,
//   which happens however this script ends, even by SIGKILL.
//
// E2E_NO_BACKEND=1 runs without the Convex backend (the table screenshots
// need none). The tests read the servers' URLs from E2E_WEB_URL and
// E2E_CONVEX_URL.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const ROOT = dirname(dirname(SELF));
const WEB = join(ROOT, "apps/web");
const BACKEND_STATE = join(ROOT, "packages/backend/.convex/local");
const ENV_FILE = join(ROOT, "packages/backend/.env.local");
const TIMEOUT = 120_000;
const NO_BACKEND = Boolean(process.env.E2E_NO_BACKEND);
const POSIX = process.platform !== "win32";
// The leader of the backend's group gets .env.local as it was before the run:
// "b" and its bytes in base64, or "" when there was no file.
const SAVED = "E2E_SAVED_ENV_LOCAL";
// The start lock is this port, listened on by the run whose Convex CLI is
// starting. The system frees it when that process ends, however it ends. It
// is below the ports the system hands out for port 0 (freePort) and below
// 6790, where the CLI's dashboard ports start.
const START_LOCK_PORT = 6780;

function fail(message) {
	console.error(`\n${message}`);
	return 1;
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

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

/**
 * A Convex backend running on this checkout's data: its pid, null if there is
 * none, or undefined if `ps` couldn't be run to find out.
 */
function backendOfThisCheckout() {
	const ps = spawnSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" });
	if (ps.status !== 0) return undefined;
	const line = ps.stdout
		.split("\n")
		.find((line) => line.includes(join(BACKEND_STATE, "default")));
	return line ? line.trim().split(" ")[0] : null;
}

/** .env.local as it was, from the SAVED variable: its bytes, or null. */
function savedEnvFile() {
	const value = process.env[SAVED] ?? "";
	return value === "" ? null : Buffer.from(value.slice(1), "base64");
}

/** Erases the backend's data and puts .env.local back, if no backend uses them. */
function tidy(saved) {
	if (backendOfThisCheckout() !== null) return;
	rmSync(BACKEND_STATE, { recursive: true, force: true });
	if (saved === null) rmSync(ENV_FILE, { force: true });
	else writeFileSync(ENV_FILE, saved);
}

// --- The leader of one process group -------------------------------------

/** True while a process other than this one and `ps` is in this group. */
function othersInGroup() {
	const ps = spawnSync("ps", ["-axo", "pid=,pgid=,stat="], { encoding: "utf8" });
	if (ps.status !== 0) return true;
	return ps.stdout.split("\n").some((line) => {
		const [pid, group, stat = ""] = line.trim().split(/\s+/);
		return (
			Number(group) === process.pid &&
			Number(pid) !== process.pid &&
			Number(pid) !== ps.pid &&
			!stat.startsWith("Z")
		);
	});
}

/**
 * Runs `command` in this process's group, which this process leads (it was
 * started detached). Every signal it sends to the group is sent while it is
 * alive and in it, so the group can only be this run's.
 */
function lead(backend, command, args) {
	for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});
	const saved = backend ? savedEnvFile() : undefined;
	const env = { ...process.env };
	delete env[SAVED];
	const child = spawn(command, args, {
		env,
		stdio: ["ignore", "inherit", "inherit"],
		shell: !POSIX,
	});
	let code;
	let ending;
	const end = () => {
		ending ??= stopGroup(child, backend).then(() => {
			if (backend) tidy(saved);
			process.exit(code ?? 1);
		});
	};
	child.on("error", () => {
		code = 1;
		end();
	});
	child.on("exit", (status, signal) => {
		code = signal ? 1 : (status ?? 1);
		end();
	});
	// Passed on to the command, so Playwright can stop by itself. The SIGTERM
	// this leader sends its own group while ending is ignored here.
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
		process.on(signal, () => {
			if (!ending) child.kill(signal);
		});
	}
	process.stdin.on("end", end);
	process.stdin.on("error", end);
	process.stdin.resume();
}

/** SIGTERM to the group, then SIGKILL if anything is left after 5 s. */
async function stopGroup(child, backend) {
	if (!POSIX) {
		child.kill();
		return;
	}
	process.kill(-process.pid, "SIGTERM");
	const deadline = Date.now() + 5_000;
	while (othersInGroup()) {
		if (Date.now() > deadline) {
			// SIGKILL ends this leader too, so the tidying is left to a process
			// outside the group, which waits for the group to be gone.
			if (backend) {
				spawn(process.execPath, [SELF, "--tidy", String(process.pid)], {
					detached: true,
					stdio: "ignore",
				}).unref();
			}
			process.kill(-process.pid, "SIGKILL");
		}
		await sleep(100);
	}
}

/** Tidies once the group is gone; does nothing if it isn't gone in 15 s. */
async function tidyAfter(group) {
	const deadline = Date.now() + 15_000;
	const exists = () => {
		try {
			process.kill(-group, 0); // sends no signal; only asks if it exists
			return true;
		} catch (error) {
			return error.code === "EPERM";
		}
	};
	while (exists()) {
		if (Date.now() > deadline) return;
		await sleep(100);
	}
	tidy(savedEnvFile());
}

// --- The run ------------------------------------------------------------

/** Starts a command in a process group of its own, under a leader. */
function startGroup(name, command, args, { cwd, env, backend = false, inherit = false }) {
	const child = spawn(
		process.execPath,
		[SELF, "--lead", backend ? "backend" : "-", command, ...args],
		{
			cwd,
			env,
			detached: POSIX,
			stdio: ["pipe", inherit ? "inherit" : "pipe", inherit ? "inherit" : "pipe"],
		},
	);
	child.stdin.on("error", () => {});
	const group = { name, child, output: [], exited: undefined };
	group.done = new Promise((done) =>
		child.on("exit", (code, signal) => {
			group.exited = signal ?? `code ${code}`;
			done(signal ? 1 : (code ?? 1));
		}),
	);
	if (!inherit) {
		const keep = (chunk) => {
			group.output.push(chunk.toString());
			if (group.output.length > 500) group.output.shift();
		};
		child.stdout.on("data", keep);
		child.stderr.on("data", keep);
	}
	return group;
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
		await sleep(250);
	}
}

async function main() {
	let saved = null;
	if (!NO_BACKEND) {
		const running = backendOfThisCheckout();
		if (running === undefined) {
			process.exitCode = fail(
				"Couldn't run `ps` to check that no Convex backend from this checkout is running. The tests erase that backend's data, so they didn't start.",
			);
			return;
		}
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
		if (existsSync(ENV_FILE)) saved = readFileSync(ENV_FILE);
		rmSync(BACKEND_STATE, { recursive: true, force: true });
	}

	const webPort = await freePort();
	const [cloudPort, sitePort] = NO_BACKEND
		? [await freePort()]
		: [await freePort(), await freePort()];
	const webUrl = `http://127.0.0.1:${webPort}`;
	const convexUrl = `http://127.0.0.1:${cloudPort}`;
	const env = { ...process.env, E2E_WEB_URL: webUrl, E2E_CONVEX_URL: convexUrl };

	const groups = [];
	const servers = [];
	const web = startGroup(
		"Web server",
		"pnpm",
		["dev", "--host", "127.0.0.1", "--port", String(webPort), "--strictPort"],
		{
			cwd: WEB,
			env: {
				...env,
				VITE_CONVEX_URL: convexUrl,
				// Cloudflare's always-pass test site key; the backend has the
				// matching test secret (scripts/local-turnstile-secret.mjs).
				VITE_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
			},
		},
	);
	servers.push(web);
	groups.push(web);
	const startConvex = () => {
		const convex = startGroup(
			"Convex",
			"sh",
			[
				join(ROOT, "scripts/start-local-convex.sh"),
				"--local-cloud-port",
				String(cloudPort),
				"--local-site-port",
				String(sitePort),
			],
			{
				cwd: ROOT,
				// "b" keeps an empty file apart from no file.
				env: { ...env, [SAVED]: saved === null ? "" : `b${saved.toString("base64")}` },
				backend: true,
			},
		);
		servers.unshift(convex);
		groups.push(convex);
		return convex;
	};
	let tests;
	let stopping = false;
	// Closing a leader's pipe tells it to stop its group; it exits once that's done.
	const stop = async (code) => {
		if (stopping) return;
		stopping = true;
		for (const group of groups) group.child.stdin.end();
		await Promise.all(groups.map((group) => group.done));
		process.exit(code);
	};
	for (const [signal, code] of [
		["SIGINT", 130],
		["SIGTERM", 143],
		["SIGHUP", 129],
	]) {
		process.on(signal, () => {
			// The tests run in their own group, so pass the signal on and let
			// Playwright stop; stop() then ends whatever is left. kill() does
			// nothing once the leader has exited.
			tests?.child.kill(signal);
			stop(code);
		});
	}

	const backendReady = async () => {
		const lock = await takeStartLock();
		let convex;
		try {
			if (stopping) return;
			convex = startConvex();
			await waitFor(
				convex,
				() => dashboardIsUp(convexUrl),
				`The Convex CLI didn't start its dashboard after ${TIMEOUT / 1000} s, so it hasn't begun to push this checkout's functions. Its output above says why.`,
			);
		} finally {
			lock.close();
		}
		if (!convex) return;
		await waitFor(
			convex,
			() => servesFunctions(convexUrl),
			`The local Convex backend at ${convexUrl} doesn't serve hands:get after ${TIMEOUT / 1000} s. This checkout's functions were not pushed; its output above says why.`,
		);
	};
	try {
		await Promise.all([
			waitFor(
				web,
				() => answers(webUrl),
				`The web server at ${webUrl} didn't answer after ${TIMEOUT / 1000} s.`,
			),
			...(NO_BACKEND ? [] : [backendReady()]),
		]);
	} catch (error) {
		for (const server of servers) printOutput(server);
		await stop(fail(error.message));
		return;
	}

	if (stopping) return;
	console.log(
		`Testing this checkout on ${webUrl}${NO_BACKEND ? "" : `, Convex on ${convexUrl}`}.`,
	);
	tests = startGroup("Tests", "pnpm", ["exec", "playwright", "test", ...process.argv.slice(2)], {
		cwd: WEB,
		env,
		inherit: true,
	});
	groups.push(tests);
	const code = await tests.done;
	if (code !== 0) for (const server of servers) printOutput(server);
	const died = servers.find((server) => server.exited);
	await stop(died && code === 0 ? fail(`${died.name} exited during the tests.`) : code);
}

/**
 * Takes the start lock: listens on START_LOCK_PORT once no other run does.
 * Close the returned server to let the lock go.
 */
async function takeStartLock() {
	const deadline = Date.now() + TIMEOUT;
	for (;;) {
		const server = createServer();
		const error = await new Promise((done) => {
			server.once("error", done);
			server.listen(START_LOCK_PORT, "127.0.0.1", () => done(null));
		});
		if (error === null) return server.unref();
		if (error.code !== "EADDRINUSE") {
			throw new Error(`Couldn't listen on 127.0.0.1:${START_LOCK_PORT}, the lock runs take while a Convex backend starts (${error.code}).`);
		}
		if (Date.now() > deadline) {
			throw new Error(
				`127.0.0.1:${START_LOCK_PORT}, the lock runs take while a Convex backend starts, was held for ${TIMEOUT / 1000} s. Each run holds it for a few seconds; \`lsof -nP -iTCP:${START_LOCK_PORT} -sTCP:LISTEN\` shows what holds it.`,
			);
		}
		await sleep(200);
	}
}

/**
 * True once the Convex CLI's dashboard for this run's backend answers, which
 * the CLI starts just before its first push. Throws if the dashboard's port
 * answers for another backend: the CLI (1.51, `handleDashboard`) picks the
 * first free port from 6790 and, if another process takes that port first,
 * waits for it forever and never pushes.
 */
async function dashboardIsUp(url) {
	if (await servesFunctions(url)) return true;
	let port;
	try {
		const file = join(BACKEND_STATE, "default/dashboard.json");
		({ port } = JSON.parse(readFileSync(file, "utf8")));
	} catch {
		return false; // not written yet
	}
	let deployment;
	try {
		const response = await fetch(`http://127.0.0.1:${port}/api/current_deployment`);
		deployment = await response.json().catch(() => ({}));
	} catch {
		return false; // not listening yet
	}
	if (deployment.url === url) return true;
	throw new Error(
		`The Convex CLI chose port ${port} for its dashboard, but another process answers there${deployment.url ? ` (the dashboard of the backend at ${deployment.url})` : ""}. The CLI then waits forever without pushing. A Convex backend started outside a test run at the same moment, such as \`sh scripts/start-local-convex.sh\`, does this; run the tests again.`,
	);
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

if (process.argv[2] === "--lead") {
	lead(process.argv[3] === "backend", process.argv[4], process.argv.slice(5));
} else if (process.argv[2] === "--tidy") {
	await tidyAfter(Number(process.argv[3]));
} else {
	await main();
}
