// Sets TURNSTILE_SECRET_KEY on the local Convex backend that
// scripts/start-local-convex.sh runs, to one of Cloudflare's published
// Turnstile test secrets
// (https://developers.cloudflare.com/turnstile/troubleshooting/testing/).
// It talks only to a backend on this machine, with the admin key that the
// local backend keeps in this checkout (or in a test run's copy of it), so
// it can never reach a Convex cloud deployment or hold a real secret.
//
//   node scripts/local-turnstile-secret.mjs [pass|fail] [--wait]
//   node scripts/local-turnstile-secret.mjs pass --after-pid <pid>
//
// `pass` (the default) accepts the token the test site key gives; `fail`
// refuses every token. `--wait` waits up to two minutes for the backend to
// start. Playwright uses this; start-local-convex.sh runs it with `--wait`.
// `--after-pid` waits until that process is gone, then sets `pass`: the
// always-fail test starts it, so a killed run doesn't leave saving refused.
// It waits at most `RESTORE_LIMIT` (or `--limit-ms`), so a pid that never
// ends (one reused by another process) can't keep it running; it sets
// `pass` then too.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const TEST_SECRETS = {
	pass: "1x0000000000000000000000000000000AA",
	fail: "2x0000000000000000000000000000000AA",
};
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const NOT_OURS =
	"If another checkout started the backend on this port, stop that backend and run again.";
// A test run's backend keeps its state in the copy of packages/backend that
// scripts/e2e.mjs made for the run (E2E_BACKEND_DIR); the backend you develop
// against keeps it in this checkout.
const STATE = process.env.E2E_BACKEND_DIR
	? pathToFileURL(
			join(process.env.E2E_BACKEND_DIR, ".convex/local/default/config.json"),
		)
	: new URL(
			"../packages/backend/.convex/local/default/config.json",
			import.meta.url,
		);

export async function setLocalTurnstileSecret(
	which = "pass",
	{ url = process.env.E2E_CONVEX_URL ?? "http://127.0.0.1:3210", wait = 0 } = {},
) {
	const value = TEST_SECRETS[which];
	if (!value) throw new Error(`Expected "pass" or "fail", not "${which}".`);
	if (!LOCAL_HOSTS.has(new URL(url).hostname))
		throw new Error(`Refusing to set a secret on ${url}: not on this machine.`);
	const deadline = Date.now() + wait;
	for (;;) {
		try {
			let state;
			try {
				state = await readFile(STATE, "utf8");
			} catch (error) {
				if (error?.code !== "ENOENT") throw error;
				throw new Error(
					`This checkout has no local backend (no ${fileURLToPath(STATE)}), so it can't set the backend's Turnstile secret. ${NOT_OURS}`,
				);
			}
			const { adminKey } = JSON.parse(state);
			const response = await fetch(`${url}/api/update_environment_variables`, {
				method: "POST",
				headers: {
					authorization: `Convex ${adminKey}`,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					changes: [{ name: "TURNSTILE_SECRET_KEY", value }],
				}),
				// A backend on this machine answers at once; one that doesn't is stuck.
				signal: AbortSignal.timeout(10_000),
			});
			if (response.ok) return;
			throw new Error(
				`The local backend answered ${response.status}. ${NOT_OURS}`,
			);
		} catch (error) {
			if (Date.now() >= deadline) throw error;
			await new Promise((done) => setTimeout(done, 500));
		}
	}
}

/**
 * Starts a process of its own that sets the always-pass secret once `pid`
 * is gone, however it ended. It exits then, and doesn't keep this one alive.
 */
export function restorePassWhenGone(pid) {
	spawn(
		process.execPath,
		[fileURLToPath(import.meta.url), "pass", "--after-pid", String(pid)],
		{
			detached: true,
			stdio: "ignore",
			env: { ...process.env },
		},
	).unref();
}

const alive = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error?.code === "EPERM";
	}
};

/**
 * The longest the restore process waits. The always-fail project runs last
 * and takes well under a minute; the whole e2e run takes a few minutes.
 */
export const RESTORE_LIMIT = 30 * 60_000;

/**
 * Waits until `pid` is gone, for at most `limit` ms, then runs `restore`.
 * Gives `"gone"`, or `"limit"` when it stopped waiting. A pid that can't be
 * one run's process (0 is the process group, 1 never ends) is not waited
 * for. `alive`, `now` and `sleep` are there for the test.
 */
export async function restoreAfter(
	pid,
	{
		limit = RESTORE_LIMIT,
		restore = () => setLocalTurnstileSecret("pass").catch(() => {}),
		alive: isAlive = alive,
		now = Date.now,
		sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
	} = {},
) {
	// A limit that isn't a number of ms would never be reached.
	const deadline =
		now() + (Number.isFinite(limit) && limit >= 0 ? limit : RESTORE_LIMIT);
	let outcome = "gone";
	if (Number.isInteger(pid) && pid > 1)
		while (isAlive(pid)) {
			const left = deadline - now();
			if (left <= 0) {
				outcome = "limit";
				break;
			}
			await sleep(Math.min(500, left));
		}
	// The run may have stopped its backend too; then there is nothing to fix.
	await restore();
	return outcome;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	const after = args.indexOf("--after-pid");
	// The values of `--after-pid` and `--limit-ms` are not the secret's name.
	const values = new Set(
		["--after-pid", "--limit-ms"]
			.filter((flag) => args.includes(flag))
			.map((flag) => args.indexOf(flag) + 1),
	);
	const which =
		args.find((a, i) => !a.startsWith("--") && !values.has(i)) ?? "pass";
	if (after >= 0) {
		const limitAt = args.indexOf("--limit-ms");
		await restoreAfter(Number(args[after + 1]), {
			limit: limitAt >= 0 ? Number(args[limitAt + 1]) : RESTORE_LIMIT,
		});
		process.exit(0);
	}
	try {
		await setLocalTurnstileSecret(which, {
			wait: args.includes("--wait") ? 120_000 : 0,
		});
	} catch (error) {
		console.error(`Local Convex: ${error?.message ?? error}`);
		process.exit(1);
	}
	console.log(
		`Local Convex: TURNSTILE_SECRET_KEY is Cloudflare's "${which}" test secret.`,
	);
}
