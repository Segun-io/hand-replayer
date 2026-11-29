// The restore process of scripts/local-turnstile-secret.mjs: it waits for
// the run that started it, and never longer than its limit. Run by
// `pnpm test:scripts` (in `pnpm verify`). Nothing here talks to a backend.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { RESTORE_LIMIT, restoreAfter } from "./local-turnstile-secret.mjs";

/** A clock that moves only when the waiting process sleeps. */
function fakeClock() {
	let time = 0;
	return {
		now: () => time,
		sleep: async (ms) => {
			time += ms;
		},
		elapsed: () => time,
	};
}

test("a pid that never ends: it stops at its limit and restores", async () => {
	const clock = fakeClock();
	let restored = 0;
	const outcome = await restoreAfter(4242, {
		alive: () => true,
		now: clock.now,
		sleep: clock.sleep,
		restore: async () => {
			restored += 1;
		},
	});
	assert.equal(outcome, "limit");
	assert.equal(restored, 1);
	assert.equal(clock.elapsed(), RESTORE_LIMIT);
});

test("the run ends: it restores then, before the limit", async () => {
	const clock = fakeClock();
	let checks = 0;
	let restoredAt = null;
	const outcome = await restoreAfter(4242, {
		alive: () => ++checks < 4,
		now: clock.now,
		sleep: clock.sleep,
		restore: async () => {
			restoredAt = clock.elapsed();
		},
	});
	assert.equal(outcome, "gone");
	assert.equal(restoredAt, 1500);
});

test("pid 0, pid 1 or no pid: nothing to wait for", async () => {
	for (const pid of [0, 1, -1, Number.NaN]) {
		const clock = fakeClock();
		let restored = false;
		const outcome = await restoreAfter(pid, {
			alive: () => true,
			now: clock.now,
			sleep: clock.sleep,
			restore: async () => {
				restored = true;
			},
		});
		assert.equal(outcome, "gone", `pid ${pid}`);
		assert.ok(restored, `pid ${pid}`);
		assert.equal(clock.elapsed(), 0, `pid ${pid}`);
	}
});

test("a limit that isn't a number is the default limit", async () => {
	const clock = fakeClock();
	await restoreAfter(4242, {
		limit: Number.NaN,
		alive: () => true,
		now: clock.now,
		sleep: clock.sleep,
		restore: async () => {},
	});
	assert.equal(clock.elapsed(), RESTORE_LIMIT);
});

test(
	"the process itself exits at --limit-ms while the pid lives on",
	{ timeout: 20_000 },
	async () => {
		const script = fileURLToPath(
			new URL("./local-turnstile-secret.mjs", import.meta.url),
		);
		const started = Date.now();
		// This test's own pid outlives the child. The restore goes to a port
		// nothing listens on, never to a real backend.
		const child = spawn(
			process.execPath,
			[script, "pass", "--after-pid", String(process.pid), "--limit-ms", "300"],
			{
				stdio: "ignore",
				env: { ...process.env, E2E_CONVEX_URL: "http://127.0.0.1:9" },
			},
		);
		const code = await new Promise((done) => child.on("exit", done));
		assert.equal(code, 0);
		assert.ok(Date.now() - started < 15_000);
	},
);
