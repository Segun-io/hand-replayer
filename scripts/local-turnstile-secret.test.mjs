// Security boundary tests: these reject before reading local backend state or
// making a request, so they need no backend and cannot contact Cloudflare.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setLocalTurnstileSecret } from "./local-turnstile-secret.mjs";

test("only the published pass/fail test secrets can be selected", async () => {
	await assert.rejects(setLocalTurnstileSecret("real"), /Expected "pass" or "fail"/);
});

test("the secret setter refuses hosts outside this machine", async () => {
	await assert.rejects(
		setLocalTurnstileSecret("pass", { url: "https://example.invalid" }),
		/Refusing to set a secret.*not on this machine/,
	);
});
