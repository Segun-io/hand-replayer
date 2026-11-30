// Runs the web app's Playwright tests against servers that belong to this run
// alone: `pnpm --filter web test:e2e [playwright args]`, and
// `pnpm --filter web test:e2e:no-backend` for the tests with no backend.
//
// - Each run picks free ports for its web server and its local Convex
//   backend, and never reuses a server, so checkouts can run at once and each
//   tests its own code.
// - The backend runs in a copy of packages/backend made for this run, in a
//   folder of its own under the system's temporary folder, so it starts from
//   no data and serves only the functions this run pushed. The checkout's own
//   packages/backend/.convex/local (the data of `sh scripts/start-local-convex.sh`)
//   is never read, changed or erased. The copy goes when the run ends.
// - Two Convex CLIs starting together would both choose the same dashboard
//   port, and one then waits forever without pushing. So a run holds a lock,
//   shared by every run on this machine, from starting `convex dev` until its
//   dashboard is up (START_LOCK_PORT). The web server and the tests don't
//   wait for it.
// - Each server, and the tests, run in a process group of their own, led by
//   this script run as `--lead`. The runner and cleanup guardian signal these
//   groups; the guardian checks for a member that still names this run folder
//   before signaling, to avoid acting on a reused group id. A leader stops its
//   group when its command ends or when the pipe from this script closes,
//   which happens however this script ends, even by SIGKILL.
//
// `--no-backend` (or E2E_NO_BACKEND=1, as the table screenshots in Docker
// set it) runs with no backend and a web server built with no
// VITE_CONVEX_URL. The tests read the servers' URLs from E2E_WEB_URL and
// E2E_CONVEX_URL.
import { spawn, spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const ROOT = dirname(dirname(SELF));
const WEB = join(ROOT, "apps/web");
const BACKEND = join(ROOT, "packages/backend");
const TIMEOUT = 120_000;
const POSIX = process.platform !== "win32";
// Every run's folder is in here, named PREFIX and random letters.
const RUNS = realpathSync(tmpdir());
const PREFIX = "hand-replayer-e2e-";
// The start lock is this port, listened on by the run whose Convex CLI is
// starting. The system frees it when that process ends, however it ends. It
// is below the ports the system hands out for port 0 (freePort) and below
// 6790, where the CLI's dashboard ports start.
const START_LOCK_PORT = 6780;
// Variables that would point the Convex CLI at a cloud or self-hosted
// deployment (Convex CLI 1.51, `getDeploymentSelectionFromEnv`). The test
// backend never gets them; the copy has no .env.local or .env either.
const CLOUD_VARIABLES = [
	"CONVEX_DEPLOYMENT",
	"CONVEX_DEPLOY_KEY",
	"CONVEX_DEPLOYMENT_TOKEN",
	"CONVEX_SELF_HOSTED_URL",
	"CONVEX_SELF_HOSTED_ADMIN_KEY",
];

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

const alive = (pid) => {
	try {
		process.kill(pid, 0); // sends no signal; only asks if it exists
		return true;
	} catch (error) {
		return error.code === "EPERM";
	}
};

/** True only for a run's folder: a direct child of RUNS named PREFIX…. */
function isRunFolder(path) {
	return dirname(path) === RUNS && basename(path).startsWith(PREFIX);
}

function removeRunFolder(path) {
	if (path && isRunFolder(path)) rmSync(path, { recursive: true, force: true });
}

/**
 * Removes the folders of earlier runs that ended without removing theirs
 * (a leader killed by SIGKILL): those whose runner is gone and that no
 * process still names. Another run's folder, or a folder in use, stays.
 */
function sweepEndedRuns() {
	const ps = spawnSync("ps", ["-axo", "command="], { encoding: "utf8" });
	if (ps.status !== 0) return;
	for (const name of readdirSync(RUNS)) {
		if (!name.startsWith(PREFIX)) continue;
		const folder = join(RUNS, name);
		let pid;
		try {
			pid = Number(readFileSync(join(folder, "runner.pid"), "utf8"));
		} catch {
			continue; // not written yet, or not a run's folder
		}
		if (alive(pid) || ps.stdout.includes(folder)) continue;
		removeRunFolder(folder);
	}
}

function requirePs() {
	const ps = spawnSync("ps", ["-axo", "command="], { encoding: "utf8" });
	if (ps.status !== 0)
		throw new Error("The e2e runner needs `ps` to check and clean up its server processes; `ps -axo command=` failed.");
}

/**
 * Copies what `convex dev` reads from packages/backend into the run's folder:
 * the functions, package.json, and convex.json when present. node_modules is
 * a link to the checkout's, so functions use its own dependencies.
 */
export function copyBackend(folder, source = BACKEND) {
	const copy = join(folder, "backend");
	mkdirSync(copy);
	cpSync(join(source, "convex"), join(copy, "convex"), { recursive: true });
	cpSync(join(source, "package.json"), join(copy, "package.json"));
	const convexJson = join(source, "convex.json");
	if (existsSync(convexJson)) cpSync(convexJson, join(copy, "convex.json"));
	symlinkSync(
		join(source, "node_modules"),
		join(copy, "node_modules"),
		POSIX ? "dir" : "junction",
	);
	return copy;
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
 * alive and in it, so the group can only be this run's. The backend's leader
 * removes the run's folder once its group is gone.
 */
function lead(backend, command, args) {
	for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});
	const folder = backend ? dirname(process.env.E2E_BACKEND_DIR ?? "") : undefined;
	const child = spawn(command, args, {
		stdio: ["ignore", "inherit", "inherit"],
		shell: !POSIX,
	});
	let code;
	let ending;
	const end = () => {
		ending ??= stopGroup(child, folder).then(() => {
			removeRunFolder(folder);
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
async function stopGroup(child, folder) {
	if (!POSIX) {
		child.kill();
		return;
	}
	process.kill(-process.pid, "SIGTERM");
	const deadline = Date.now() + 5_000;
	while (othersInGroup()) {
		if (Date.now() > deadline) {
			// SIGKILL ends this leader too, so removing the run's folder is left
			// to a process outside the group, which waits for the group to go.
			if (folder) {
				spawn(process.execPath, [SELF, "--tidy", String(process.pid), folder], {
					detached: true,
					stdio: "ignore",
				}).unref();
			}
			process.kill(-process.pid, "SIGKILL");
		}
		await sleep(100);
	}
}

/** Removes the folder once the group is gone; leaves it if not gone in 15 s. */
async function tidyAfter(group, folder) {
	const deadline = Date.now() + 15_000;
	const exists = () => {
		try {
			process.kill(-group, 0);
			return true;
		} catch (error) {
			return error.code === "EPERM";
		}
	};
	while (exists()) {
		if (Date.now() > deadline) return;
		await sleep(100);
	}
	removeRunFolder(folder);
}

// --- The run ------------------------------------------------------------

/** Starts a command in a process group of its own, under a leader. */
function startGroup(name, command, args, { cwd, env, backend = false, inherit = false }) {
	const child = spawn(
		process.execPath,
		[SELF, "--lead", backend ? "backend" : "-", env?.E2E_RUN_FOLDER ?? "", command, ...args],
		{
			cwd,
			env,
			detached: POSIX,
			stdio: ["pipe", inherit ? "inherit" : "pipe", inherit ? "inherit" : "pipe"],
		},
	);
	child.stdin.on("error", () => {});
	const group = { name, child, output: [], exited: undefined };
	if (env?.E2E_RUN_FOLDER) {
		const pidsFile = join(env.E2E_RUN_FOLDER, "groups");
		writeFileSync(pidsFile, `${group.child.pid}\n`, { flag: "a" });
	}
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

/**
 * A server's output, for a run that failed. The local backend prints its
 * instance secret and admin key when it starts; those lines are left out.
 */
function printOutput(server) {
	const text = server.output
		.join("")
		.split("\n")
		.filter((line) => !/instance.secret|admin.key/i.test(line))
		.join("\n")
		.trim();
	console.error(`\n--- ${server.name} output ---\n${text || "(none)"}\n`);
}

/** Waits until `ready()` is true, or the server exits, or time runs out. */
export function serverExitMessage(server, phase = "") {
	return `${server.name} exited (${server.exited})${phase ? ` ${phase}` : ""}.`;
}

export async function waitFor(server, ready, timeoutMessage) {
	const deadline = Date.now() + TIMEOUT;
	for (;;) {
		if (server.exited) throw new Error(serverExitMessage(server));
		if (await ready()) {
			if (server.exited) throw new Error(serverExitMessage(server));
			return;
		}
		if (Date.now() > deadline) throw new Error(timeoutMessage);
		await sleep(250);
	}
}

export async function main(args) {
	try {
		requirePs();
	} catch (error) {
		process.exitCode = fail(error.message);
		return;
	}
	const noBackend = args.includes("--no-backend") || Boolean(process.env.E2E_NO_BACKEND);
	const playwrightArgs = args.filter((arg) => arg !== "--no-backend");

	let folder;
	let backendDir;
	{
		// With no data of its own, the Convex CLI would use this shared folder
		// instead, the same one for every run.
		const shared = join(homedir(), ".convex/anonymous-convex-backend-state/anonymous-agent");
		if (!noBackend && existsSync(shared)) {
			process.exitCode = fail(
				`${shared} exists, and the Convex CLI would use it for every run's backend. Move it away and run the tests again.`,
			);
			return;
		}
		sweepEndedRuns();
		folder = mkdtempSync(join(RUNS, PREFIX));
		writeFileSync(join(folder, "runner.pid"), String(process.pid));
		spawn(process.execPath, [SELF, "--cleanup", String(process.pid), folder], {
			detached: true,
			stdio: "ignore",
			env: { ...process.env },
		}).unref();
		if (!noBackend) backendDir = copyBackend(folder);
	}

	const webPort = await freePort();
	const [cloudPort, sitePort] = noBackend
		? [await freePort()]
		: [await freePort(), await freePort()];
	const webUrl = `http://127.0.0.1:${webPort}`;
	const convexUrl = `http://127.0.0.1:${cloudPort}`;
	const env = { ...process.env, E2E_WEB_URL: webUrl, E2E_RUN_FOLDER: folder };
	if (noBackend) {
		env.E2E_NO_BACKEND = "1";
		delete env.E2E_CONVEX_URL;
		delete env.E2E_BACKEND_DIR;
	} else {
		env.E2E_CONVEX_URL = convexUrl;
		env.E2E_BACKEND_DIR = backendDir;
	}

	const groups = [];
	const servers = [];
	const web = startGroup(
		"Web server",
		process.execPath,
		[
			join(WEB, "node_modules/vite/bin/vite.js"),
			"dev",
			"--host",
			"127.0.0.1",
			"--port",
			String(webPort),
			"--strictPort",
		],
		{
			cwd: WEB,
			env: {
				...env,
				// Empty with no backend, so a value in the shell doesn't give
				// this server one.
				VITE_CONVEX_URL: noBackend ? "" : convexUrl,
				// Cloudflare's always-pass test site key; the backend has the
				// matching test secret (scripts/local-turnstile-secret.mjs).
				VITE_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
				E2E_VITE_CACHE_DIR: join(folder, "vite-cache"),
			},
		},
	);
	servers.push(web);
	groups.push(web);
	const startConvex = () => {
		const backendEnv = { ...env, CONVEX_AGENT_MODE: "anonymous" };
		for (const name of CLOUD_VARIABLES) delete backendEnv[name];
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
			{ cwd: ROOT, env: backendEnv, backend: true },
		);
		servers.unshift(convex);
		groups.push(convex);
		return convex;
	};
	let tests;
	let stopping = false;
	let stopCode;
	// Closing a leader's pipe tells it to stop its group; it exits once that's
	// done. The backend's leader removes the run's folder; this does too, for
	// a run that stopped before its backend started.
	const stop = async (code) => {
		if (stopCode === undefined || (stopCode === 0 && code !== 0)) stopCode = code;
		if (stopping) return;
		stopping = true;
		for (const group of groups) group.child.stdin.end();
		for (const group of groups) await stopProcessGroup(group.child.pid);
		await Promise.all(groups.map((group) => group.done));
		removeRunFolder(folder);
		process.exit(stopCode);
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
				() => dashboardIsUp(convexUrl, backendDir),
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
			...(noBackend ? [] : [backendReady()]),
		]);
	} catch (error) {
		for (const server of servers) printOutput(server);
		await stop(fail(error.message));
		return;
	}

	if (stopping) return;
	console.log(`Testing this checkout on ${webUrl}${noBackend ? "" : `, Convex on ${convexUrl}`}.`);
	tests = startGroup(
		"Tests",
		process.execPath,
		[join(WEB, "node_modules/@playwright/test/cli.js"), "test", ...playwrightArgs],
		{
		cwd: WEB,
		env,
		inherit: true,
		},
	);
	groups.push(tests);
	const first = await Promise.race([
		tests.done.then((code) => ({ code })),
		Promise.race(servers.map((server) => server.done.then(() => ({ server })))),
	]);
	let code = "code" in first ? first.code : 1;
	const died = ("server" in first ? first.server : undefined) ?? servers.find((server) => server.exited);
	if (died) {
		const message = serverExitMessage(died, "during the tests");
		if (code === 0) code = fail(message);
		else console.error(`\n${message}`);
	}
	if (code !== 0) for (const server of servers) printOutput(server);
	await stop(code);
}

async function stopProcessGroup(group) {
	if (!POSIX || !group) return;
	try { process.kill(-group, "SIGTERM"); } catch (error) { if (error.code === "ESRCH") return; }
	const deadline = Date.now() + 5_000;
	while (Date.now() < deadline) {
		try { process.kill(-group, 0); } catch { return; }
		await sleep(100);
	}
	try { process.kill(-group, "SIGKILL"); } catch {}
	while (true) {
		try { process.kill(-group, 0); } catch { return; }
		await sleep(100);
	}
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
			throw new Error(
				`Couldn't listen on 127.0.0.1:${START_LOCK_PORT}, the lock runs take while a Convex backend starts (${error.code}).`,
			);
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
async function dashboardIsUp(url, backendDir) {
	if (await servesFunctions(url)) return true;
	let port;
	try {
		const file = join(backendDir, ".convex/local/default/dashboard.json");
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
	lead(process.argv[3] === "backend", process.argv[5], process.argv.slice(6));
} else if (process.argv[2] === "--tidy") {
	await tidyAfter(Number(process.argv[3]), process.argv[4]);
} else if (process.argv[2] === "--cleanup") {
	await cleanupAfterRunner(Number(process.argv[3]), process.argv[4]);
} else if (process.argv[1] && realpathSync(process.argv[1]) === SELF) {
	await main(process.argv.slice(2));
}

async function cleanupAfterRunner(runner, folder) {
	while (alive(runner)) await sleep(250);
	let groups = [];
	try { groups = readFileSync(join(folder, "groups"), "utf8").trim().split(/\s+/).map(Number).filter(Number.isFinite); } catch {}
	const ownsGroup = (group) => {
		const ps = spawnSync("ps", ["-axo", "pid=,pgid=,command="], { encoding: "utf8" });
		if (ps.status !== 0) return false;
		return ps.stdout.split("\n").some((line) => {
			const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/);
			return match && Number(match[2]) === group && match[3].includes(folder);
		});
	};
	for (const group of groups) if (ownsGroup(group)) { try { process.kill(-group, "SIGTERM"); } catch {} }
	const deadline = Date.now() + 5_000;
	while (Date.now() < deadline && groups.some(ownsGroup)) await sleep(100);
	for (const group of groups) if (ownsGroup(group)) { try { process.kill(-group, "SIGKILL"); } catch {} }
	await sleep(300);
	removeRunFolder(folder);
}
