// Sets TURNSTILE_SECRET_KEY on the local Convex backend that
// scripts/start-local-convex.sh runs, to one of Cloudflare's published
// Turnstile test secrets
// (https://developers.cloudflare.com/turnstile/troubleshooting/testing/).
// It talks only to a backend on this machine, with the admin key that the
// local backend keeps in this checkout, so it can never reach a Convex cloud
// deployment or hold a real secret.
//
//   node scripts/local-turnstile-secret.mjs [pass|fail] [--wait]
//
// `pass` (the default) accepts the token the test site key gives; `fail`
// refuses every token. `--wait` waits up to two minutes for the backend to
// start. Playwright uses this; start-local-convex.sh runs it with `--wait`.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const TEST_SECRETS = {
	pass: "1x0000000000000000000000000000000AA",
	fail: "2x0000000000000000000000000000000AA",
};
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const STATE = new URL(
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
			const { adminKey } = JSON.parse(await readFile(STATE, "utf8"));
			const response = await fetch(`${url}/api/update_environment_variables`, {
				method: "POST",
				headers: {
					authorization: `Convex ${adminKey}`,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					changes: [{ name: "TURNSTILE_SECRET_KEY", value }],
				}),
			});
			if (response.ok) return;
			throw new Error(
				`The local backend answered ${response.status}. If another checkout started it, stop that backend and run again.`,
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
	await setLocalTurnstileSecret(which, {
		wait: args.includes("--wait") ? 120_000 : 0,
	});
	console.log(`Local Convex: TURNSTILE_SECRET_KEY is Cloudflare's "${which}" test secret.`);
}
