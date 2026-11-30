// Sets TURNSTILE_SECRET_KEY on the local Convex backend that
// scripts/start-local-convex.sh runs, to one of Cloudflare's published
// Turnstile test secrets
// (https://developers.cloudflare.com/turnstile/troubleshooting/testing/).
// It talks only to a backend on this machine, with the admin key that the
// local backend keeps in this checkout (or in a test run's copy of it), so
// it can never reach a Convex cloud deployment or hold a real secret.
//
//   node scripts/local-turnstile-secret.mjs [pass|fail] [--wait]
//
// `pass` (the default) accepts the token the test site key gives; `fail`
// refuses every token. `--wait` waits up to two minutes for the backend to
// start. Playwright uses this; start-local-convex.sh runs it with `--wait`.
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	const which = args.find((a) => !a.startsWith("--")) ?? "pass";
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
