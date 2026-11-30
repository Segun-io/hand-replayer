import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { copyBackend, serverExitMessage, waitFor } from "./e2e.mjs";

// What scripts/e2e.mjs allows a server to start (TIMEOUT there): a Vite with an
// empty cache can take most of it while another checkout's run starts beside it.
const START = 120_000;

const scratch = mkdtempSync(join(tmpdir(), "hand-replayer-e2e-tests-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("copyBackend includes convex.json when the backend has one", async () => {
	const source = join(scratch, "source");
	const run = join(scratch, "run");
	mkdirSync(join(source, "convex"), { recursive: true });
	mkdirSync(join(source, "node_modules"));
	mkdirSync(run);
	writeFileSync(join(source, "package.json"), "{}\n");
	writeFileSync(join(source, "convex.json"), '{"functions":"convex/"}\n');
	const copy = copyBackend(run, source);
	assert.equal(readFileSync(join(copy, "convex.json"), "utf8"), '{"functions":"convex/"}\n');
});

test("runner refuses a failing ps before it creates a run folder", () => {
	const bin = join(scratch, "fake-bin");
	mkdirSync(bin);
	const ps = join(bin, "ps");
	writeFileSync(ps, "#!/bin/sh\nexit 3\n");
	chmodSync(ps, 0o755);
	const before = new Set(readdirSync(tmpdir()));
	const runner = spawnSync(process.execPath, [join(import.meta.dirname, "e2e.mjs"), "--no-backend"], {
		encoding: "utf8",
		env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
	});
	assert.equal(runner.status, 1);
	assert.match(runner.stderr, /needs `ps`.*failed/);
	assert.deepEqual(readdirSync(tmpdir()).filter((name) => name.startsWith("hand-replayer-e2e-") && !before.has(name)), []);
});

test("readiness fails immediately when a server has already exited", async () => {
	const server = new EventEmitter();
	server.name = "Web server";
	await assert.rejects(waitFor(server, async () => {
		server.exited = "SIGKILL";
		return true;
	}, "timed out"), /Web server exited \(SIGKILL\)/);
});

test("a Vite dev server with an isolated cache runs beside another in this checkout", async () => {
	const web = join(import.meta.dirname, "../apps/web");
	const vite = join(web, "node_modules/vite/bin/vite.js");
	const ports = [await freePort(), await freePort()];
	const output = ["", ""];
	const servers = [];
	const start = (port, index) => {
		const server = spawn(process.execPath, [vite, "dev", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
		cwd: web,
		stdio: ["ignore", "pipe", "pipe"],
		detached: process.platform !== "win32",
		env: {
			...process.env,
			E2E_WEB_URL: `http://127.0.0.1:${port}`,
			...(index === 1 ? { E2E_VITE_CACHE_DIR: join(scratch, "vite-cache") } : {}),
		},
		});
		server.stdout.on("data", (chunk) => { output[index] += chunk; });
		server.stderr.on("data", (chunk) => { output[index] += chunk; });
		servers.push(server);
	};
	try {
		for (const [index, port] of ports.entries()) {
			// Match real use: the e2e server starts after an existing dev server
			// is already serving. Concurrent workerd startup races on .wrangler/state.
			start(port, index);
			const deadline = Date.now() + START;
			let response;
			while (Date.now() < deadline) {
				if (servers[index].exitCode !== null) throw new Error(`Vite ${index + 1} exited before it served the app: ${output[index]}`);
				try { response = await fetch(`http://127.0.0.1:${port}`); } catch {}
				if (response?.ok) break;
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			assert.equal(response?.status, 200, `Vite ${index + 1} serves the app`);
			if (index === 0) assert.equal(servers.length, 1, "start the second Vite only after the first serves");
		}
	} finally {
		await Promise.all(servers.map(stopChild));
	}
});

test("a killed web-server leader fails the e2e run and cleans its process group", async () => {
	const before = new Set(readdirSync(tmpdir()).filter((name) => name.startsWith("hand-replayer-e2e-")));
	const runner = spawn(process.execPath, [join(import.meta.dirname, "e2e.mjs"), "--no-backend", "--grep", "the start screen's build way"], {
		stdio: ["ignore", "pipe", "pipe"],
		env: process.env,
	});
	let output = "";
	runner.stdout.on("data", (chunk) => { output += chunk; });
	runner.stderr.on("data", (chunk) => { output += chunk; });
	let folder;
	let group;
	try {
		const deadline = Date.now() + START;
		while (Date.now() < deadline) {
			const name = readdirSync(tmpdir()).find((entry) => entry.startsWith("hand-replayer-e2e-") && !before.has(entry));
			if (name) {
				const candidate = join(tmpdir(), name);
				try {
					if (Number(readFileSync(join(candidate, "runner.pid"), "utf8")) === runner.pid) {
						folder = candidate;
						group = Number(readFileSync(join(folder, "groups"), "utf8").trim().split(/\s+/)[0]);
						break;
					}
				} catch {}
			}
			if (runner.exitCode !== null) throw new Error(`runner exited before its web group started: ${output}`);
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		assert.ok(group, "the runner recorded its web-server leader");
		await waitUntil(() => output.includes("Testing this checkout on"), START);
		assert.ok(readdirSync(folder).includes("vite-cache"), "runner gives the web server a cache folder inside its run folder");
		process.kill(group, "SIGKILL");
		const code = await new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error(`e2e runner did not stop after server death: ${output}`)), 30_000);
			runner.once("exit", (status) => { clearTimeout(timer); resolve(status); });
		});
		assert.notEqual(code, 0);
		assert.match(output, /Web server exited \(SIGKILL\) during the tests/);
		await waitUntil(() => !readdirSync(tmpdir()).includes(folder.split("/").at(-1)));
		const ps = spawnSync("ps", ["-axo", "pid=,pgid="], { encoding: "utf8" });
		assert.equal(ps.status, 0);
		assert.equal(ps.stdout.split("\n").some((line) => Number(line.trim().split(/\s+/)[1]) === group), false, "no process remains in the killed leader's group");
	} finally {
		// Killed by a signal, the runner has a signalCode and no exitCode, and its
		// exit event has already fired: waiting for it again would hang here.
		if (runner.exitCode === null && runner.signalCode === null) {
			runner.kill("SIGTERM");
			await new Promise((resolve) => runner.once("exit", resolve));
		}
	}
});

test("mid-test server exit names the server in the failure", () => {
	assert.equal(serverExitMessage({ name: "Convex", exited: "SIGKILL" }, "during the tests"), "Convex exited (SIGKILL) during the tests.");
});

test("built smoke stops its detached preview and test groups on SIGTERM", async () => {
	const pidsFile = join(scratch, "smoke-child-pids");
	const runner = spawn(process.execPath, [join(import.meta.dirname, "smoke-built.mjs")], {
		stdio: "ignore",
		env: { ...process.env, SMOKE_BUILT_TEST_MODE: "hold", SMOKE_BUILT_TEST_PIDS: pidsFile },
	});
	let pids = [];
	try {
		const started = Date.now();
		while (Date.now() - started < 5_000) {
			try { pids = readFileSync(pidsFile, "utf8").trim().split(/\s+/).map(Number); } catch {}
			if (pids.length >= 2) break;
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		assert.equal(pids.length, 2, "both detached groups started");
		runner.kill("SIGTERM");
		const code = await new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error("smoke runner did not exit")), 7_000);
			runner.once("exit", (status, signal) => {
				clearTimeout(timer);
				resolve(signal ? 128 + 15 : status);
			});
		});
		assert.equal(code, 143);
		for (const pid of pids) assert.throws(() => process.kill(pid, 0), (error) => error.code === "ESRCH", `smoke child ${pid} exited`);
	} finally {
		// Killed by a signal, the runner has a signalCode and no exitCode, and its
		// exit event has already fired: waiting for it again would hang here.
		if (runner.exitCode === null && runner.signalCode === null) {
			runner.kill("SIGTERM");
			await new Promise((resolve) => runner.once("exit", resolve));
		}
		try { pids = [...new Set([...pids, ...readFileSync(pidsFile, "utf8").trim().split(/\s+/).map(Number)])]; } catch {}
		await Promise.all(pids.filter(Number.isFinite).map(stopProcessGroup));
	}
});

async function stopProcessGroup(pid) {
	const target = process.platform === "win32" ? pid : -pid;
	try { process.kill(target, "SIGTERM"); } catch {}
	const alive = () => {
		try { process.kill(target, 0); return true; } catch { return false; }
	};
	const waitUntilGone = async (timeout) => {
		const deadline = Date.now() + timeout;
		while (alive() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
	};
	await waitUntilGone(250);
	if (alive()) {
		try { process.kill(target, "SIGKILL"); } catch {}
		await waitUntilGone(1_000);
	}
	assert.equal(alive(), false, `smoke child group ${pid} exited`);
}

async function freePort() {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const port = server.address().port;
			server.close(() => resolve(port));
		});
	});
}

async function waitUntil(condition, timeout = 10_000) {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		if (condition()) return;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	assert.fail(`condition did not become true within ${timeout / 1000} seconds`);
}

async function stopChild(child) {
	try {
		if (process.platform === "win32") child.kill("SIGTERM");
		else process.kill(-child.pid, "SIGTERM");
	} catch {}
	if (child.exitCode !== null) return;
	await new Promise((resolve) => {
		const timer = setTimeout(() => {
			try {
				if (process.platform === "win32") child.kill("SIGKILL");
				else process.kill(-child.pid, "SIGKILL");
			} catch {}
			resolve();
		}, 5_000);
		child.once("exit", () => { clearTimeout(timer); resolve(); });
	});
}
