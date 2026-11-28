/**
 * Waits until the local Convex backend serves this checkout's functions.
 * Playwright's web server is ready as soon as port 3210 answers, which is
 * seconds before the functions are pushed; and locally it may reuse a
 * backend that another checkout started, without them. Then gives the
 * backend Cloudflare's always-pass Turnstile test secret.
 */
import { setLocalTurnstileSecret } from "../../../scripts/local-turnstile-secret.mjs";

/** The local backend. PR #59 gives each run its own, in `E2E_CONVEX_URL`. */
export const BACKEND = "http://127.0.0.1:3210";
const TIMEOUT = 120_000;

async function served() {
	try {
		const response = await fetch(`${BACKEND}/api/query`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				path: "hands:get",
				args: { publicId: "" },
				format: "json",
			}),
		});
		const body = (await response.json()) as { status?: string };
		return body.status === "success";
	} catch {
		return false;
	}
}

/**
 * The saves in these tests need the internet: the page loads Cloudflare's
 * Turnstile script, and the local backend calls Cloudflare's siteverify. Say
 * so up front, not as a save that times out.
 */
async function cloudflareReachable() {
	const url = "https://challenges.cloudflare.com/turnstile/v0/api.js";
	try {
		const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
		if (response.ok) return;
		throw new Error(`HTTP ${response.status}`);
	} catch (error) {
		throw new Error(
			`These tests need the internet: they reach Cloudflare Turnstile at challenges.cloudflare.com, from the browser and from the local backend, and ${url} couldn't be fetched (${error instanceof Error ? error.message : error}).`,
		);
	}
}

export default async function backendReady() {
	if (process.env.E2E_NO_BACKEND) return;
	await cloudflareReachable();
	const deadline = Date.now() + TIMEOUT;
	while (!(await served())) {
		if (Date.now() > deadline)
			throw new Error(
				`The Convex backend at ${BACKEND} doesn't serve hands:get. If another checkout started it, stop that backend and run the tests again.`,
			);
		await new Promise((done) => setTimeout(done, 250));
	}
	// Cloudflare's always-pass test secret, whatever a run before left.
	await setLocalTurnstileSecret("pass", { url: BACKEND });
}
