import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
	formatAmount,
	type HandRecord,
	parsePokerStars,
	replay,
} from "@hand-replayer/engine";
import { buildTimeline } from "@hand-replayer/table";
import { expect, type Page, test } from "@playwright/test";

// These tests save hands in the local Convex backend that Playwright starts.

const read = (path: string) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const mttText = read("docs/research/samples/pokerstars_mtt.txt");
const mtt: HandRecord = parsePokerStars(mttText).hands[0];
const hero = mtt.seats.find((s) => s.seat === mtt.heroSeat);
if (!hero) throw new Error("The fixture has a hero");

const table = (page: Page) => page.locator('canvas[data-ready="true"]');
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"]`);
const cell = (page: Page, seat: number, column: string) =>
	page.locator(`tr[data-seat="${seat}"] [data-col="${column}"]`);

/** Pastes the hand, saves it, and returns its link from the share dialog. */
async function saveHand(page: Page) {
	await page.goto("/");
	const box = page.getByLabel("Hand history");
	await expect(box).toHaveAttribute("data-ready", "true");
	await box.fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await page.getByRole("button", { name: "Save & share" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toBeVisible();
	const link = await dialog.getByRole("textbox", { name: "Link" }).inputValue();
	expect(link).toMatch(/\/h\/[0-9A-Za-z]{16}$/);
	const publicId = link.slice(-16);
	await expect(dialog.getByRole("textbox", { name: "Embed code" })).toHaveValue(
		`<iframe src="${new URL(`/embed/${publicId}`, link).href}" width="960" height="600" style="border:0;max-width:100%" title="Poker hand replay" loading="lazy"></iframe>`,
	);
	await dialog.getByRole("button", { name: "Close" }).click();
	// Saved once: the button now shares the same link.
	await expect(page.getByRole("button", { name: "Share" })).toBeVisible();
	return { link, publicId, path: new URL(link).pathname };
}

/** Steps the replay on screen to the river and checks it against the engine. */
async function checkRiver(page: Page) {
	const timeline = buildTimeline(mtt, { showCards: "known" });
	const river = timeline.frames.find(
		(f) => f.kind === "street" && f.street === "river",
	);
	if (!river) throw new Error("The hand has no river");
	const state = replay(mtt)[river.state];
	await page.getByRole("slider", { name: "Step" }).fill(String(river.step));
	await expect(table(page)).toHaveAttribute("data-step", String(river.step));
	await expect(page.getByRole("status")).toHaveText(
		`River · Step ${river.step + 1} of ${timeline.frames.length}`,
	);
	const pot = state.pots.reduce((sum, p) => sum + p.amount, 0);
	await expect(stat(page, "pot")).toHaveText(formatAmount(pot, mtt));
	for (const player of state.players)
		await expect(cell(page, player.seat, "stack")).toHaveText(
			formatAmount(player.stack, mtt),
		);
}

test("a saved hand opens in another browser with the same replay, names hidden, and no Delete", async ({
	page,
	browser,
}) => {
	const { link, path } = await saveHand(page);
	expect(
		await page.evaluate(() => localStorage.getItem("hand-replayer.editTokens")),
	).toContain(link.slice(-16));

	const other = await browser.newContext();
	try {
		const viewer = await other.newPage();
		const response = await viewer.goto(path);
		// Nobody may frame the page that has Delete on it.
		expect(response?.headers()["content-security-policy"]).toBe(
			"frame-ancestors 'none'",
		);
		await expect(table(viewer)).toHaveAttribute("data-step", "0");
		await expect(
			viewer.getByRole("heading", { name: "Tournament #1618015625" }),
		).toBeVisible();
		await checkRiver(viewer);

		// Names start hidden, and the switch shows them.
		const names = viewer.getByRole("switch", { name: "Hide names" });
		await expect(names).toBeChecked();
		await expect(cell(viewer, hero.seat, "name")).toHaveText("Hero");
		await names.click();
		await expect(cell(viewer, hero.seat, "name")).toHaveText(hero.name);

		await expect(viewer.getByRole("button", { name: "Share" })).toBeVisible();
		await expect(viewer.getByRole("button", { name: "Delete" })).toHaveCount(0);
	} finally {
		await other.close();
	}
});

test("Delete in the browser that saved the hand makes its link say not found", async ({
	page,
	browser,
}) => {
	const { path, publicId } = await saveHand(page);
	const other = await browser.newContext();
	try {
		const viewer = await other.newPage();
		await viewer.goto(path);
		await expect(table(viewer)).toHaveAttribute("data-step", "0");

		await page.goto(path);
		await expect(table(page)).toHaveAttribute("data-step", "0");
		await page.getByRole("button", { name: "Delete" }).click();
		const confirm = page.getByRole("dialog", { name: "Delete this hand?" });
		// Cancel keeps it.
		await confirm.getByRole("button", { name: "Cancel" }).click();
		await expect(confirm).toBeHidden();
		await expect(table(page)).toBeVisible();

		await page.getByRole("button", { name: "Delete" }).click();
		await confirm.getByRole("button", { name: "Delete hand" }).click();
		await expect(
			page.getByRole("heading", { name: "Hand not found" }),
		).toBeVisible();
		expect(
			await page.evaluate(() =>
				localStorage.getItem("hand-replayer.editTokens"),
			),
		).not.toContain(publicId);

		// A browser that had it open sees it go, and so does a new visit.
		await expect(
			viewer.getByRole("heading", { name: "Hand not found" }),
		).toBeVisible();
		await viewer.goto(path);
		await expect(
			viewer.getByRole("heading", { name: "Hand not found" }),
		).toBeVisible();
		await viewer.goto(`/embed/${publicId}`);
		await expect(
			viewer.getByRole("heading", { name: "Hand not found" }),
		).toBeVisible();
	} finally {
		await other.close();
	}
});

test("a link that was never saved says not found", async ({ page }) => {
	await page.goto("/h/0123456789abcdef");
	await expect(
		page.getByRole("heading", { name: "Hand not found" }),
	).toBeVisible();
	await page.getByRole("link", { name: "Replay a hand" }).click();
	await expect(page.getByLabel("Hand history")).toBeVisible();
});

test("/embed/:id renders the replayer alone, and any site may frame it", async ({
	page,
}) => {
	const { publicId } = await saveHand(page);
	const response = await page.goto(`/embed/${publicId}`);
	expect(response?.headers()["content-security-policy"]).toBe(
		"frame-ancestors *",
	);
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(
		page.getByRole("heading", { name: "Tournament #1618015625" }),
	).toBeVisible();
	await checkRiver(page);
	// No site chrome, and nothing that changes the hand.
	await expect(page.getByRole("banner")).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Delete" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Share" })).toHaveCount(0);

	// In another site's iframe, too: a page from another origin frames the
	// embed, and can't frame the hand's own page, which has Delete on it.
	const embed = new URL(`/embed/${publicId}`, page.url()).href;
	const own = new URL(`/h/${publicId}`, page.url()).href;
	const site = createServer((_, response) => {
		response.setHeader("content-type", "text/html");
		response.end(
			`<iframe id="embed" src="${embed}" width="960" height="600"></iframe><iframe id="own" src="${own}" width="960" height="600"></iframe>`,
		);
	});
	await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
	try {
		const { port } = site.address() as AddressInfo;
		await page.goto(`http://127.0.0.1:${port}/`);
		await expect(
			page.frameLocator("#embed").locator('canvas[data-ready="true"]'),
		).toHaveAttribute("data-step", "0");
		// The browser refused the hand's own page: nothing of it is drawn.
		await expect(
			page.frameLocator("#own").getByRole("link", { name: "Hand Replayer" }),
		).toHaveCount(0);
		expect(page.frames().map((f) => f.url())).toContain(
			"chrome-error://chromewebdata/",
		);
	} finally {
		site.close();
	}
});
