import { exportPokerStars } from "@hand-replayer/engine";
import { foldShows } from "@hand-replayer/table/fixtures";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { openPaste } from "./paste";

// A note written from the editor's preview (issue #154): "Add note" or "Edit
// note" beside the preview's step controls opens the note of the action on
// screen, the same field as the action editor's. These tests save nothing;
// that a saved hand's page has no such button is checked where
// editor.spec.ts opens one.

const NOTE = "Folds the ace-ten off: too loose from early position.";

const table = (page: Page) => page.locator('canvas[data-ready="true"]');
const preview = (page: Page) => page.getByRole("region", { name: "Preview" });
const log = (page: Page) => page.getByRole("region", { name: "Hand so far" });
const tab = (page: Page, name: string) => page.getByRole("tab", { name });
const noteButton = (page: Page) =>
	preview(page).getByRole("button", { name: /^(Add|Edit) note$/ });
const dialog = (page: Page) => page.getByRole("dialog");

async function boxOf(locator: Locator) {
	const box = await locator.boundingBox();
	if (!box) throw new Error("Not on screen");
	return box;
}

async function openEditor(page: Page) {
	await page.goto("/new");
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
}

/** Folds the first player to act, from the Actions tab, by its key. */
async function foldFirst(page: Page) {
	await tab(page, "Actions").click();
	await page.keyboard.press("f");
	await expect(log(page).getByRole("button", { name: / folds$/ })).toHaveCount(
		1,
	);
}

test("a note is added from the preview to an earlier action, shows on its action alone, and is edited and cleared from the same button", async ({
	page,
}) => {
	await openEditor(page);
	// Three folds, and the preview stepped back from the last to the first:
	// the note goes on the action on screen, not on the hand's last one
	// (review of #154, R2).
	await tab(page, "Actions").click();
	for (let n = 1; n <= 3; n++) {
		await page.keyboard.press("f");
		await expect(
			log(page).getByRole("button", { name: / folds$/ }),
		).toHaveCount(n);
	}
	const rows = log(page).getByRole("button", { name: / folds/ });
	const texts = (await rows.allTextContents()).map((t) => t.trim());
	expect(new Set(texts).size).toBe(3);
	const last = Number(await table(page).getAttribute("data-step"));
	const back = page.getByRole("button", { name: "Step back" });
	await back.click();
	await back.click();
	const step = String(last - 2);
	await expect(table(page)).toHaveAttribute("data-step", step);
	await expect(rows.first()).toHaveAttribute("aria-current", "step");

	// The preview is on the first fold: its note button is there to press.
	await expect(noteButton(page)).toHaveText("Add note");
	await expect(noteButton(page)).toBeEnabled();
	await noteButton(page).click();

	// The dialog names the action and puts the focus in the note.
	await expect(dialog(page)).toBeVisible();
	await expect(
		dialog(page).getByRole("heading", { name: "Add note" }),
	).toBeVisible();
	await expect(dialog(page)).toContainText(`On “${texts[0]}”.`);
	const note = dialog(page).getByLabel("Note", { exact: true });
	await expect(note).toBeFocused();
	await page.keyboard.type(NOTE);
	await expect(dialog(page)).toContainText(`${NOTE.length} / 280`);
	// The hand changed as it was typed, and the preview stayed on its step
	// and reads the note out there.
	await expect(table(page)).toHaveAttribute("data-step", step);
	await expect(table(page)).toHaveAttribute(
		"aria-label",
		new RegExp(`Note: ${NOTE}$`),
	);
	await dialog(page).getByRole("button", { name: "Done" }).click();
	await expect(dialog(page)).toBeHidden();

	// The note is on its action in the Actions tab's log and on no other,
	// the table stayed on the action, and the preview reads it out as the
	// replay does.
	await expect(log(page).locator("[data-note]")).toHaveCount(1);
	await expect(rows.first().locator("[data-note]")).toHaveText(`Note${NOTE}`);
	await expect(rows.nth(1).locator("[data-note]")).toHaveCount(0);
	await expect(rows.nth(2).locator("[data-note]")).toHaveCount(0);
	await expect(table(page)).toHaveAttribute("data-step", step);
	await expect(table(page)).toHaveAttribute(
		"aria-label",
		new RegExp(`Note: ${NOTE}$`),
	);
	// The next action has none: there the button adds one.
	await page.getByRole("button", { name: "Step forward" }).click();
	await expect(table(page)).not.toHaveAttribute("aria-label", /Note:/);
	await expect(noteButton(page)).toHaveText("Add note");
	await back.click();
	await expect(table(page)).toHaveAttribute("data-step", step);

	// The same button now edits it; the row's own editor shows the same note.
	await expect(noteButton(page)).toHaveText("Edit note");
	await noteButton(page).click();
	await expect(
		dialog(page).getByRole("heading", { name: "Edit note" }),
	).toBeVisible();
	await expect(note).toHaveValue(NOTE);
	await note.fill("");
	await expect(dialog(page)).toContainText("0 / 280");
	await dialog(page).getByRole("button", { name: "Done" }).click();

	// Cleared, the action has no note any more.
	await expect(log(page).locator("[data-note]")).toHaveCount(0);
	await expect(table(page)).not.toHaveAttribute("aria-label", /Note:/);
	await expect(table(page)).toHaveAttribute("data-step", step);
	await expect(noteButton(page)).toHaveText("Add note");
});

test("an input method's composition is kept in either editor of a note after the other one changed it", async ({
	page,
	context,
}) => {
	await openEditor(page);
	await foldFirst(page);
	const cdp = await context.newCDPSession(page);
	/** Commits `text` over the field's whole text through an input method. */
	async function compose(field: Locator, text: string) {
		await field.focus();
		await field.evaluate((box: HTMLTextAreaElement) => box.select());
		for (let n = 1; n <= text.length; n++)
			await cdp.send("Input.imeSetComposition", {
				text: text.slice(0, n),
				selectionStart: n,
				selectionEnd: n,
			});
		await cdp.send("Input.insertText", { text });
	}
	const noted = log(page).locator("[data-note]");

	// The row's editor is open and has measured "abc" as typed.
	await log(page)
		.getByRole("button", { name: / folds$/ })
		.click();
	const row = log(page).getByLabel("Note", { exact: true });
	await row.click();
	await page.keyboard.type("abc");
	await expect(noted).toHaveText("Noteabc");

	// The preview's dialog changes the note while the row's editor stays
	// open.
	await noteButton(page).click();
	const inDialog = dialog(page).getByLabel("Note", { exact: true });
	await expect(inDialog).toHaveValue("abc");
	await inDialog.fill("xyz");
	await dialog(page).getByRole("button", { name: "Done" }).click();
	await expect(dialog(page)).toBeHidden();
	await expect(row).toHaveValue("xyz");

	// Back in the row, a composition that ends with the text the row last
	// measured is taken (review of #154, R1).
	await compose(row, "abc");
	await expect(row).toHaveValue("abc");
	await expect(noted).toHaveText("Noteabc");

	// And the other way: composed in the dialog, then in the row again.
	await noteButton(page).click();
	await expect(inDialog).toHaveValue("abc");
	await compose(inDialog, "xyz");
	await expect(inDialog).toHaveValue("xyz");
	await dialog(page).getByRole("button", { name: "Done" }).click();
	await expect(noted).toHaveText("Notexyz");
	await expect(row).toHaveValue("xyz");
	await compose(row, "abc");
	await expect(row).toHaveValue("abc");
	await expect(noted).toHaveText("Noteabc");

	// With no change made elsewhere, a composition in the row is taken once,
	// as before.
	await compose(row, "かな");
	await expect(row).toHaveValue("かな");
	await expect(noted).toHaveText("Noteかな");
});

test("on a step that is no player's action the note button is disabled and says why", async ({
	page,
}) => {
	await openEditor(page);
	// A new hand is on its blinds: no player's action yet.
	await tab(page, "Actions").click();
	await expect(table(page)).toHaveAttribute(
		"aria-label",
		/preflop, step 2 of 2\./,
	);
	const button = noteButton(page);
	await expect(button).toBeDisabled();
	await expect(button).toHaveAccessibleDescription(
		"Notes go on a player's action. Step to one to add a note.",
	);
	await expect(button).toHaveAttribute(
		"title",
		"Notes go on a player's action. Step to one to add a note.",
	);
	// Pressed, it opens nothing.
	await button.click({ force: true });
	await expect(dialog(page)).toHaveCount(0);

	// On the fold it can be pressed; back on the deal it can't.
	await page.keyboard.press("f");
	await expect(button).toBeEnabled();
	const back = page.getByRole("button", { name: "Step back" });
	await back.click();
	await expect(button).toBeDisabled();
	// Nor on the deal.
	await back.click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(button).toBeDisabled();
});

test("the note button and its dialog work with the keyboard alone", async ({
	page,
}) => {
	await openEditor(page);
	await foldFirst(page);
	const button = noteButton(page);
	await button.focus();
	await page.keyboard.press("Enter");
	const note = dialog(page).getByLabel("Note", { exact: true });
	await expect(note).toBeFocused();
	await page.keyboard.type(NOTE);
	// Escape closes it, keeping what was typed, and the focus goes back.
	await page.keyboard.press("Escape");
	await expect(dialog(page)).toBeHidden();
	await expect(button).toBeFocused();
	await expect(log(page).locator("[data-note]")).toHaveText(`Note${NOTE}`);
	await expect(button).toHaveText("Edit note");

	// Done is reached by Tab from the note, and Enter presses it.
	await page.keyboard.press("Enter");
	await expect(note).toBeFocused();
	await page.keyboard.press("End");
	await page.keyboard.type(" Again.");
	await page.keyboard.press("Tab");
	await expect(
		dialog(page).getByRole("button", { name: "Done" }),
	).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(dialog(page)).toBeHidden();
	await expect(log(page).locator("[data-note]")).toHaveText(
		`Note${NOTE} Again.`,
	);
});

for (const width of [375, 360])
	test(`at ${width}px the note button fits beside the step controls, and its dialog fits the screen`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 812 });
		await openEditor(page);
		await foldFirst(page);
		await tab(page, "Preview").click();
		const button = noteButton(page);
		await expect(button).toBeVisible();
		const forward = page.getByRole("button", { name: "Step forward" });
		// On the same row as the step controls, and inside the screen.
		const own = await boxOf(button);
		const beside = await boxOf(forward);
		expect(own.y).toBe(beside.y);
		expect(own.x + own.width).toBeLessThanOrEqual(width - 16);
		expect(own.height).toBeGreaterThanOrEqual(44);

		// Typed at once, before the focus is in the note, "f" is no fold: the
		// composer's keys are off while a dialog is open.
		await button.click();
		await page.keyboard.type("ff");
		const note = dialog(page).getByLabel("Note", { exact: true });
		await expect(note).toBeFocused();
		await expect(table(page)).toHaveAttribute("aria-label", /step 3 of 3\./);
		const box = await boxOf(dialog(page));
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(width);
		await note.fill(NOTE);
		await dialog(page).getByRole("button", { name: "Done" }).click();
		await expect(button).toHaveText("Edit note");
		// Nothing on the page is wider than the screen.
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(width);
		await tab(page, "Actions").click();
		await expect(log(page).locator("[data-note]")).toHaveText(`Note${NOTE}`);
	});

test("the replay has no note button", async ({ page }) => {
	const box = await openPaste(page);
	await box.fill(exportPokerStars(foldShows));
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	const forward = page.getByRole("button", { name: "Step forward" }).first();
	// The forced posts, then the first player's action (review of #154, R3).
	await forward.click();
	await expect(table(page)).toHaveAttribute("data-step", "1");
	await expect(page.getByRole("button", { name: /note/i })).toHaveCount(0);
	await forward.click();
	await expect(table(page)).toHaveAttribute("data-step", "2");
	await expect(
		page.getByRole("button", { name: "Maro folds", exact: true }),
	).toHaveAttribute("aria-current", "step");
	await expect(page.getByRole("button", { name: /note/i })).toHaveCount(0);
});
