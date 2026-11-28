/**
 * Waits until the local Convex backend serves this checkout's functions.
 * Playwright's web server is ready as soon as port 3210 answers, which is
 * seconds before the functions are pushed; and locally it may reuse a
 * backend that another checkout started, without them. Then gives the
 * backend Cloudflare's always-pass Turnstile test secret.
 */
import { setLocalTurnstileSecret } from "../../../scripts/local-turnstile-secret.mjs";

const BACKEND = "http://127.0.0.1:3210";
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

export default async function backendReady() {
	if (process.env.E2E_NO_BACKEND) return;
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
