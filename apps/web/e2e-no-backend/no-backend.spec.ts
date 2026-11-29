import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { openStart } from "../e2e/paste";

// The app with no backend (playwright.no-backend.config.ts): what needs
// Convex is refused with a reason, and nothing else is lost.

const hand = readFileSync(
	new URL("../../../docs/research/samples/pokerstars_mtt.txt", import.meta.url),
	"utf8",
);
const NO_BACKEND =
	"This copy of the app has no backend, so it can't save hands. Replaying and building hands still work.";

/** Every error the page throws or logs, for a test to end with none. */
function errorsOf(page: Page) {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	return errors;
}

test("the start screen's replay way works with no backend: a pasted hand replays and steps, and Save & share says why it can't save", async ({
	page,
}) => {
	const errors = errorsOf(page);
	// From the start screen, as a visitor comes in.
	await openStart(page);
	await expect(page.getByRole("link", { name: "Build a hand" })).toBeVisible();
	await page.getByRole("link", { name: "Replay a hand history" }).click();
	// By its whole label: the link just pressed is named "Replay a hand history".
	const box = page.getByLabel("Hand history", { exact: true });
	await expect(box).toHaveAttribute("data-ready", "true");
	await expect(page).toHaveURL(/\/replay$/);
	await box.fill(hand);
	await page.getByRole("button", { name: "Replay hand" }).click();

	const table = page.locator('canvas[data-ready="true"]');
	await expect(table).toHaveAttribute("data-step", "0");
	await page.keyboard.press("ArrowRight");
	await expect(table).toHaveAttribute("data-step", "1");
	await expect(page.locator('[data-stat="pot"]')).toHaveText("1,290");

	await page.getByRole("button", { name: "Save & share" }).click();
	const dialog = page.getByRole("dialog", { name: "The hand wasn't saved" });
	await expect(dialog.getByRole("alert")).toHaveText(NO_BACKEND);
	await expect(dialog.getByRole("button", { name: "Save" })).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	// The replay is still there, at the same step.
	await expect(table).toHaveAttribute("data-step", "1");
	expect(errors).toEqual([]);
});

test("the start screen's build way works with no backend: a hand is built in the editor, and Save & share says why it can't save", async ({
	page,
}) => {
	const errors = errorsOf(page);
	await openStart(page);
	await page.getByRole("link", { name: "Build a hand" }).click();
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await expect(page).toHaveURL(/\/new$/);
	await page.getByRole("tab", { name: "Actions" }).click();
	const composer = page.getByRole("region", { name: "Next" });
	// Everyone folds to the big blind: a whole hand.
	for (const _ of [4, 5, 6, 1, 2])
		await composer.getByRole("button", { name: "Fold", exact: true }).click();

	await page.getByRole("button", { name: "Save & share" }).click();
	const dialog = page.getByRole("dialog", { name: "The hand wasn't saved" });
	await expect(dialog.getByRole("alert")).toHaveText(NO_BACKEND);
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	await expect(page).toHaveURL(/\/new$/);
	expect(errors).toEqual([]);
});
