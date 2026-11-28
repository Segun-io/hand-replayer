import { readFileSync } from "node:fs";
import {
	exportGGPoker,
	exportPokerStars,
	type HandRecord,
	type ParseResult,
	parseGGPoker,
	parsePokerStars,
} from "@hand-replayer/engine";
import { expect, type Page, test } from "@playwright/test";

const read = (path: string) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

/** The GGPoker tournament hand GTO Wizard imported, ante from every player. */
const ggText = read("docs/research/gtow/ggpoker_mtt_8max.txt");
/** A GGPoker cash hand that three players take to the flop and bet on. */
const multiwayText = read(
	"packages/engine/src/ggpoker/fixtures/side_pot_rake.txt",
);
/** A GGPoker hand run twice, which PokerStars text can't hold. */
const runTwiceText = read(
	"packages/engine/src/ggpoker/fixtures/run_it_twice.txt",
);

const only = (result: ParseResult): HandRecord => {
	expect(result.errors).toEqual([]);
	expect(result.hands).toHaveLength(1);
	return result.hands[0];
};

/**
 * A record apart from where it came from. `source` is the site, hand id and
 * original text. Written as the other site's text, a tournament table is
 * named in that site's form ("<tournament id> 7" in PokerStars, "7" in
 * GGPoker), PokerStars lists the rake as one figure where GGPoker lists
 * its parts, and a tournament name PokerStars can't carry is written as the
 * buy-in, which is still there.
 */
const played = (h: HandRecord) => {
	const { source: _source, deductions: _deductions, ...rest } = h;
	return {
		...rest,
		tournament: rest.tournament && { ...rest.tournament, name: "" },
		tableName: rest.tableName?.replace(/^\d+ /, ""),
		showdown:
			rest.showdown && [...rest.showdown].sort((a, b) => a.seat - b.seat),
	};
};

async function replayHand(page: Page, text: string) {
	await page.goto("/");
	const box = page.getByLabel("Hand history");
	await expect(box).toHaveAttribute("data-ready", "true");
	await box.fill(text);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(page.locator('canvas[data-ready="true"]')).toHaveAttribute(
		"data-step",
		"0",
	);
}

async function openExport(page: Page) {
	await page.getByRole("button", { name: "Export text" }).click();
	const dialog = page.getByRole("dialog", { name: "Export hand history" });
	await expect(dialog).toBeVisible();
	return dialog;
}

test("a GGPoker hand downloads as PokerStars text that parses back to the same hand", async ({
	page,
}) => {
	const gg = only(parseGGPoker(ggText));
	await replayHand(page, ggText);
	const dialog = await openExport(page);
	await expect(dialog.getByRole("radio", { name: /PokerStars/ })).toBeChecked();

	const downloading = page.waitForEvent("download");
	await dialog.getByRole("button", { name: "Download .txt" }).click();
	const file = await downloading;
	expect(file.suggestedFilename()).toMatch(/^hand-\d+-pokerstars\.txt$/);
	const bytes = readFileSync(await file.path());
	const text = bytes.toString("utf8");

	// Exactly the exporter's text: no byte order mark, trailing spaces and
	// line endings as it wrote them.
	expect(text).toBe(exportPokerStars(gg));
	expect(bytes[0]).not.toBe(0xef);
	const back = only(parsePokerStars(text));
	expect(back.source?.site).toBe("PokerStars");
	expect(played(back)).toEqual(played(gg));
});

test("copy puts the exporter's text on the clipboard unchanged", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const gg = only(parseGGPoker(ggText));
	await replayHand(page, ggText);
	const dialog = await openExport(page);
	await dialog.getByText("GGPoker", { exact: true }).click();
	await dialog.getByRole("button", { name: "Copy text" }).click();
	await expect(dialog.getByText("Copied", { exact: true })).toBeVisible();
	const copied = await page.evaluate(() => navigator.clipboard.readText());
	expect(copied).toBe(exportGGPoker(gg));
	// The GGPoker file GTO Wizard imported ends seven lines with a space.
	expect(copied.split("\n").filter((l) => l.endsWith(" "))).toHaveLength(7);
	// It is the file GTO Wizard imported, byte for byte.
	expect(copied).toBe(ggText);
});

test("a multiway hand shows the multiway warning", async ({ page }) => {
	await replayHand(page, multiwayText);
	const dialog = await openExport(page);
	const warning = dialog.locator('[data-warning="multiway"]');
	await expect(warning).toContainText("3 players see the flop");
	await expect(warning).toContainText("Not checked");
	// A heads-up hand has no such warning.
	await page.keyboard.press("Escape");
	await replayHand(page, ggText);
	const other = await openExport(page);
	await expect(other.locator('[data-warning="anteEach"]')).toContainText(
		"not confirmed",
	);
	await expect(other.locator('[data-warning="multiway"]')).toHaveCount(0);
});

test("hidden names leave no screen name in the text and keep the hero", async ({
	page,
}) => {
	const gg = only(parseGGPoker(multiwayText));
	await replayHand(page, multiwayText);
	await page.getByText("Hide names", { exact: true }).click();
	const dialog = await openExport(page);
	const names = dialog.getByRole("switch");
	await expect(names).toBeChecked();
	const text = await dialog.getByLabel("PokerStars text").inputValue();
	for (const seat of gg.seats)
		if (seat.name !== "Hero") expect(text).not.toContain(seat.name);
	expect(text).toContain("Dealt to Hero [Kd Ks]");
	expect(text).not.toContain(gg.source?.originalHandId.replace(/\D/g, ""));
	const back = only(parsePokerStars(text));
	expect(back.seats.find((s) => s.seat === back.heroSeat)?.name).toBe("Hero");
	// Turning it off in the dialog gives the real names.
	await names.click();
	await expect(dialog.getByLabel("PokerStars text")).toHaveValue(
		exportPokerStars(gg),
	);
});

test("a hand the format can't hold says why instead of giving text", async ({
	page,
}) => {
	await replayHand(page, runTwiceText);
	const dialog = await openExport(page);
	await expect(dialog.getByRole("alert")).toContainText(
		"This hand can't be written as PokerStars text.",
	);
	await expect(
		dialog.getByRole("button", { name: "Download .txt" }),
	).toBeDisabled();
	await dialog.getByText("GGPoker", { exact: true }).click();
	await expect(dialog.getByRole("alert")).toHaveCount(0);
	await expect(
		dialog.getByRole("button", { name: "Download .txt" }),
	).toBeEnabled();
});
