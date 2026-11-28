import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { setLocalTurnstileSecret } from "../../../scripts/local-turnstile-secret.mjs";

// Runs after every other test (its own project in playwright.config.ts),
// with the local backend on Cloudflare's always-fail test secret, so that
// Cloudflare's siteverify refuses every token. The page still has the
// always-pass site key: the widget passes, and the server says no.

const mttText = readFileSync(
	new URL("../../../docs/research/samples/pokerstars_mtt.txt", import.meta.url),
	"utf8",
);

test.describe.configure({ mode: "serial" });
test.beforeAll(() => setLocalTurnstileSecret("fail"));
test.afterAll(() => setLocalTurnstileSecret("pass"));

test("a token Cloudflare refuses: the dialog says so and the hand is not saved", async ({
	page,
}) => {
	await page.goto("/");
	const box = page.getByLabel("Hand history");
	await expect(box).toHaveAttribute("data-ready", "true");
	await box.fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(page.locator('canvas[data-ready="true"]')).toBeVisible();
	await page.getByRole("button", { name: "Save & share" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("button", { name: "Save", exact: true }).click();

	await expect(dialog).toHaveAccessibleName("The hand wasn't saved");
	await expect(dialog.getByRole("alert")).toHaveText(
		"The check that you're a person didn't pass, so the hand wasn't saved. Complete the check again, then save.",
	);
	// Not saved: no link, no edit token kept, and the button still saves.
	await expect(dialog.getByRole("textbox", { name: "Link" })).toHaveCount(0);
	expect(
		await page.evaluate(() => localStorage.getItem("hand-replayer.editTokens")),
	).toBeNull();
	// A new check runs for the next attempt, which is refused again.
	await expect(
		dialog.getByRole("button", { name: "Save", exact: true }),
	).toBeEnabled();
	await dialog.getByRole("button", { name: "Save", exact: true }).click();
	await expect(dialog.getByRole("alert")).toHaveText(/didn't pass/);
	await page.keyboard.press("Escape");
	await expect(
		page.getByRole("button", { name: "Save & share" }),
	).toBeEnabled();
});

test("the server asks Cloudflare, and refuses what it refuses", async () => {
	// Through the local backend's HTTP API, as any client could: the token
	// the test site key gives, which the always-fail secret refuses.
	const response = await fetch("http://127.0.0.1:3210/api/action", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			path: "hands:create",
			args: { record: {}, turnstileToken: "XXXX.DUMMY.TOKEN.XXXX" },
			format: "json",
		}),
	});
	// `unverified`, not `invalid`: the record (empty here) was never looked
	// at, and not `check_unavailable`: Cloudflare answered.
	expect(await response.json()).toMatchObject({
		status: "error",
		errorData: { code: "unverified" },
	});
});
