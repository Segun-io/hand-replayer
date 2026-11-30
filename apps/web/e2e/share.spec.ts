import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
	formatAmount,
	type HandRecord,
	parsePokerStars,
	replay,
} from "@hand-replayer/engine";
import { buildTimeline, sceneAt } from "@hand-replayer/table";
import {
	expect,
	type Locator,
	type Page,
	type Route,
	test,
	type WebSocketRoute,
} from "@playwright/test";
import jsQR from "jsqr";
import { chooseExport } from "./export-menu";
import { openPaste } from "./paste";
import {
	CLOUDFLARE_WAIT,
	failingCheck,
	saveInDialog,
	switchableCheck,
} from "./person-check";
import { BACKEND } from "./servers";

// The words, once: the dialog says what a lost answer leaves (issue #129),
// and what a refusal after it adds, `then` after `busy` (#132's review, R5).
const NO_ANSWER_NEW =
	"No answer came from the server, so this page can't tell whether the hand was saved. Save again from this dialog: if the first save went through, a save that goes through now gets its link, not a second copy. If saving is paused, keep this dialog open and save again once it starts again. Once the dialog is closed, this page can't get that link.";
const afterNoAnswer = (message: string, then = false) =>
	`${message} The save that got no answer may have gone through. Keep this dialog open and save again${then ? " then" : ""}: if the first save went through, a save that goes through now gets its link, not a second copy. Once the dialog is closed, this page can't get that link.`;
// The backend's refusal of a token that has a hand with another record, as
// `hands.ts` words it (the deployed backend's own message says to close the
// dialog), and what the page says instead (#135's review, R1).
const TOKEN_USED = {
	code: "token_used",
	message:
		"This save's edit token already belongs to another hand, so the hand wasn't saved. Close the dialog and save again.",
};
const TOKEN_USED_NEW =
	"This save's edit token already belongs to another hand, so the hand wasn't saved. Save again: the next save that goes through makes a new hand, with an edit token of its own.";
// The backend's refusal once the hour's saves are used up, as `hands.ts`
// words it.
const BUSY = {
	code: "busy",
	message:
		"Saving is paused because many hands were saved this hour. It starts again within the hour.",
};

// These tests save hands in this run's local Convex backend.

const read = (path: string) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const mttText = read("docs/research/samples/pokerstars_mtt.txt");
const mtt: HandRecord = parsePokerStars(mttText).hands[0];
const hero = mtt.seats.find((s) => s.seat === mtt.heroSeat);
if (!hero) throw new Error("The fixture has a hero");

const cashText = read("docs/research/samples/pokerstars_cash.txt");
const ggText = read("docs/research/samples/ggpoker_cash.txt");
/** Three hands in one paste: hand 2 is the PokerStars cash hand. */
const threeText = `${mttText}\n\n${cashText}\n\n${ggText}`;
/** Hand 2's line in the list of pasted hands, as the dialog names it. */
const HAND_2 = /^Hand 2 · #999000000302 · Q♥\uFE0E? J♥\uFE0E?$/;

const handNumber = mtt.source?.originalHandId ?? "";
const tournamentNumber = mtt.tournament?.id ?? "";

/**
 * Puts the page's Convex connection through Playwright, so a test can read
 * and change what passes. Returns the connections so far.
 */
async function routeConvex(
	page: Page,
	options: {
		/** Answers a message from the page instead of the server, if it returns one. */
		answer?: (message: Record<string, unknown>) => unknown;
		/** Changes a message from the server before the page gets it. */
		change?: (message: Record<string, unknown>) => void;
	} = {},
) {
	const sockets: { page: WebSocketRoute; received: number }[] = [];
	// The page's WebSocket to this run's backend, and no other.
	const backendSocket = new RegExp(
		`^wss?://${new URL(BACKEND).host.replace(/\./g, "\\.")}/`,
	);
	await page.routeWebSocket(backendSocket, (ws) => {
		const socket = { page: ws, received: 0 };
		sockets.push(socket);
		const server = ws.connectToServer();
		ws.onMessage((text) => {
			const answer = options.answer?.(JSON.parse(String(text)));
			if (answer) ws.send(JSON.stringify(answer));
			else server.send(text);
		});
		server.onMessage((text) => {
			const message = JSON.parse(String(text));
			if (message.type === "Transition") socket.received++;
			options.change?.(message);
			ws.send(JSON.stringify(message));
		});
	});
	return sockets;
}

const table = (page: Page) => page.locator('canvas[data-ready="true"]');
const cell = (page: Page, seat: number, column: string) =>
	page.locator(`tr[data-seat="${seat}"] [data-col="${column}"]`);

/** Pastes the hand, saves it, and returns its link from the share dialog. */
async function saveHand(page: Page) {
	const box = await openPaste(page);
	await box.fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await page.getByRole("button", { name: "Save & share" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toHaveAccessibleName("Save this hand");
	// The person check runs with Cloudflare's always-pass test key, and the
	// local backend asks Cloudflare's real siteverify about its token.
	await saveInDialog(dialog);
	await expect(dialog).toHaveAccessibleName(
		/^(Saved\. The link is copied\.|Share this hand)$/,
		{ timeout: CLOUDFLARE_WAIT },
	);
	const link = await dialog.getByRole("textbox", { name: "Link" }).inputValue();
	expect(link).toMatch(/\/h\/[0-9A-Za-z]{16}$/);
	const publicId = link.slice(-16);
	// The embed code is folded away under "Embed on a website" (issue #158).
	const embed = dialog.getByRole("textbox", { name: "Embed code" });
	await expect(embed).toBeHidden();
	await dialog.getByText("Embed on a website").click();
	await expect(embed).toHaveValue(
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
	await expect(table(page)).toHaveAccessibleName(
		new RegExp(` Pot ${formatAmount(pot, mtt)}\\.`),
	);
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
		// With names hidden, so are the numbers that would identify the hand.
		await expect(
			viewer.getByRole("heading", { name: "Tournament hand" }),
		).toBeVisible();
		await expect(viewer.locator("body")).not.toContainText(handNumber);
		await expect(viewer.locator("body")).not.toContainText(tournamentNumber);
		await checkRiver(viewer);

		// Names start hidden, and the switch shows them.
		const names = viewer.getByRole("switch", { name: "Hide names" });
		await expect(names).toBeChecked();
		await expect(cell(viewer, hero.seat, "name")).toHaveText("Hero");
		await names.click();
		await expect(cell(viewer, hero.seat, "name")).toHaveText(hero.name);
		await expect(
			viewer.getByRole("heading", { name: `Tournament #${tournamentNumber}` }),
		).toBeVisible();
		await expect(viewer.locator("body")).toContainText(`Hand #${handNumber}`);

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

const DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

/** Saves a record through the local backend's HTTP API, as any client could. */
async function saveDirectly(record: unknown) {
	const response = await fetch(`${BACKEND}/api/action`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			path: "hands:create",
			// The token Cloudflare's test site key gives; the backend has the
			// matching test secret.
			args: { record, turnstileToken: DUMMY_TOKEN },
			format: "json",
		}),
	});
	const body = (await response.json()) as {
		status: string;
		value?: { publicId: string };
	};
	expect(body.status).toBe("success");
	return `/h/${body.value?.publicId}`;
}

const source = mtt.source;
if (!source) throw new Error("The fixture has a source");
const { rawText: _raw, ...withoutText } = source;

test("a hand saved as a version 1 record opens as version 2 and replays", async ({
	page,
}) => {
	// What version 1 kept: no table name, header time or fingerprint.
	const { tableName: _t, deductions: _d, ...rest } = mtt;
	const { headerTime: _h, fingerprint: _f, ...v1Source } = source;
	const path = await saveDirectly({
		...rest,
		version: 1,
		schemaVersion: 1,
		source: v1Source,
	});
	await page.goto(path);
	await expect(
		page.getByRole("heading", { name: "Tournament hand" }),
	).toBeVisible();
	await checkRiver(page);
});

test("a hand saved without its original text replays", async ({ page }) => {
	const path = await saveDirectly({ ...mtt, source: withoutText });
	await page.goto(path);
	await expect(
		page.getByRole("heading", { name: "Tournament hand" }),
	).toBeVisible();
	await checkRiver(page);
	await page.getByRole("switch", { name: "Hide names" }).click();
	await expect(cell(page, hero.seat, "name")).toHaveText(hero.name);
});

/** The seats whose cards are face up in the table's picture, in seat order. */
const faceUp = (page: Page) =>
	expect.poll(async () =>
		((await table(page).getAttribute("data-face-up")) ?? "")
			.split(" ")
			.filter(Boolean)
			.map(Number),
	);

test("a saved hand opens with cards hidden for every viewer, and one viewer's switch changes nobody else's page", async ({
	page,
	browser,
}) => {
	// The hero is in seat 8; seat 5 is all in against them and shows.
	expect(hero.seat).toBe(8);
	const path = await saveDirectly(mtt);
	const board = (p: Page) => p.getByRole("group", { name: "Cards and stats" });
	const showAll = (p: Page) =>
		board(p).getByRole("button", { name: "Show all cards" });
	const hidden = async (p: Page) => {
		await expect(table(p)).toHaveAttribute("data-step", "0");
		await expect(showAll(p)).toHaveAttribute("aria-pressed", "false");
		await expect(
			board(p).getByRole("button", { name: "Stats" }),
		).toHaveAttribute("aria-pressed", "false");
		await faceUp(p).toEqual([8]);
		await expect(cell(p, 5, "equity")).toHaveText("");
	};

	await page.goto(path);
	await hidden(page);
	const stored = () =>
		page.evaluate(() =>
			JSON.stringify([
				Object.entries(localStorage),
				Object.entries(sessionStorage),
			]),
		);
	const before = await stored();
	await showAll(page).click();
	await faceUp(page).toEqual([5, 8]);
	await expect(cell(page, 5, "equity")).toHaveText(/%$/);
	// The choice is in this page only: not in the address, not in storage.
	expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(path);
	expect(await stored()).toBe(before);

	// Another viewer, while the first has every hand shown.
	const other = await browser.newContext();
	try {
		const viewer = await other.newPage();
		await viewer.goto(path);
		await hidden(viewer);
		// The embed is the same: hidden, with the switch, and no parameter in
		// its address shows the cards.
		await viewer.goto(path.replace("/h/", "/embed/"));
		await hidden(viewer);
		await viewer.goto(`${path.replace("/h/", "/embed/")}?cards=all&showAll=1`);
		await hidden(viewer);
		// On a step with a seat to act, so the callout has somewhere to be.
		const timeline = buildTimeline(mtt);
		const acting = timeline.frames.find((f) =>
			sceneAt(timeline, f.settled).seats.some((s) => s.toAct),
		);
		const actor = acting
			? sceneAt(timeline, acting.settled).seats.find((s) => s.toAct)?.seat
			: undefined;
		if (!acting || actor === undefined)
			throw new Error("Expected a step with a seat to act");
		await viewer
			.getByRole("slider", { name: "Step" })
			.fill(String(acting.step));
		await expect(table(viewer)).toHaveAttribute(
			"data-step",
			String(acting.step),
		);
		await expect(table(viewer)).not.toHaveAttribute("data-turn-seat");
		const turnSeat = () =>
			expect(table(viewer)).toHaveAttribute("data-turn-seat", String(actor));
		// Stats on the board, as on the page, with the cards hidden: the
		// callout beside the seat to act, and no card turned up.
		const stats = board(viewer).getByRole("button", { name: "Stats" });
		await stats.click();
		await expect(stats).toHaveAttribute("aria-pressed", "true");
		await turnSeat();
		await faceUp(viewer).toEqual([8]);
		// Show all cards on and off leaves Stats on.
		await showAll(viewer).click();
		await faceUp(viewer).toEqual([5, 8]);
		await expect(stats).toHaveAttribute("aria-pressed", "true");
		await turnSeat();
		await showAll(viewer).click();
		await faceUp(viewer).toEqual([8]);
		await expect(stats).toHaveAttribute("aria-pressed", "true");
		await turnSeat();
		// Stats off leaves the cards as they are.
		await showAll(viewer).click();
		await stats.click();
		await expect(stats).toHaveAttribute("aria-pressed", "false");
		await expect(table(viewer)).not.toHaveAttribute("data-turn-seat");
		await faceUp(viewer).toEqual([5, 8]);
		await expect(showAll(viewer)).toHaveAttribute("aria-pressed", "true");
	} finally {
		await other.close();
	}

	// The first viewer's page still has it on, and a reload starts hidden.
	await faceUp(page).toEqual([5, 8]);
	await page.reload();
	await hidden(page);
});

test("the editor's preview shows every card that was entered, from the deal, with no switch", async ({
	page,
}) => {
	// Saved in this browser, so it holds the hand's edit token.
	const { path } = await saveHand(page);
	await page.goto(path);
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await faceUp(page).toEqual([8]);

	await page.getByRole("link", { name: "Edit" }).click();
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	// The preview, on the deal: the villain's cards, which the hand shows only
	// at the showdown, are face up for the person building the hand.
	await page.getByRole("slider", { name: "Step" }).fill("0");
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await faceUp(page).toEqual([5, 8]);
	await expect(
		page.getByRole("group", { name: "Cards and stats" }),
	).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Show all cards" }),
	).toHaveCount(0);
	await expect(
		page.getByRole("switch", { name: "Show all cards" }),
	).toHaveCount(0);
});

test("a link that was never saved says not found", async ({ page }) => {
	await page.goto("/h/0123456789abcdef");
	await expect(
		page.getByRole("heading", { name: "Hand not found" }),
	).toBeVisible();
	// It keeps its word: the paste view, not the start screen (whose link
	// "Replay a hand history" a loose label match would find too).
	await page.getByRole("link", { name: "Replay a hand" }).click();
	await expect(page.getByLabel("Hand history", { exact: true })).toBeVisible();
	await expect(page).toHaveURL(/\/replay$/);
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
		page.getByRole("heading", { name: "Tournament hand" }),
	).toBeVisible();
	await expect(page.locator("body")).not.toContainText(handNumber);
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

test("a saved hand's page exports its text with names hidden as the page hides them, and the embed has no Export", async ({
	page,
}) => {
	const { path, publicId } = await saveHand(page);
	await page.goto(path);
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await chooseExport(page, "Text");
	const dialog = page.getByRole("dialog", { name: "Export hand history" });
	// Names start hidden on the page, and so in the text.
	await expect(dialog.getByRole("switch")).toBeChecked();
	const box = dialog.getByLabel("PokerStars text");
	const text = await box.inputValue();
	expect(text).toContain("Dealt to Hero [");
	for (const seat of mtt.seats)
		if (seat.seat !== hero.seat) expect(text).not.toContain(seat.name);
	expect(text).not.toContain(handNumber);
	expect(text).not.toContain(tournamentNumber);
	// Shown, the names give the history's own text back, number and all.
	await dialog.getByRole("switch").click();
	await expect(box).toHaveValue(new RegExp(`^PokerStars Hand #${handNumber}:`));
	const shown = await box.inputValue();
	for (const seat of mtt.seats) expect(shown).toContain(`: ${seat.name} (`);
	await page.keyboard.press("Escape");

	await page.goto(`/embed/${publicId}`);
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(
		page.getByRole("button", { name: "Export", exact: true }),
	).toHaveCount(0);
});

test("the share dialog says what anyone with the link gets", async ({
	page,
}) => {
	await saveHand(page);
	await page.getByRole("button", { name: "Share" }).click();
	await expect(page.getByRole("dialog")).toContainText(
		"every player's screen name, which seat is the hero, and the original hand history",
	);
});

/**
 * Reads the dialog's QR code as a phone would: the SVG drawn in the colours
 * the page gives it, onto a canvas, and decoded by jsQR.
 */
async function readQr(dialog: Locator) {
	const qr = dialog.getByRole("img", { name: "QR code for the link" });
	await expect(qr).toBeVisible();
	const { width, pixels } = await qr.evaluate(async (svg) => {
		const width = 320;
		const style = getComputedStyle(svg);
		const copy = svg.cloneNode(true) as SVGSVGElement;
		copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
		copy.setAttribute("width", String(width));
		copy.setAttribute("height", String(width));
		copy.querySelector("path")?.setAttribute("fill", style.color);
		const tile = document.createElementNS(copy.namespaceURI, "rect");
		tile.setAttribute("width", "100%");
		tile.setAttribute("height", "100%");
		tile.setAttribute("fill", style.backgroundColor);
		copy.prepend(tile);
		const image = new Image();
		image.src = `data:image/svg+xml,${encodeURIComponent(copy.outerHTML)}`;
		await image.decode();
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = width;
		const context = canvas.getContext("2d");
		if (!context) throw new Error("No 2D context");
		context.drawImage(image, 0, 0);
		const data = context.getImageData(0, 0, width, width).data;
		return { width, pixels: Array.from(data) };
	});
	return jsQR(Uint8ClampedArray.from(pixels), width, width, {
		inversionAttempts: "dontInvert",
	})?.data;
}

test("the share dialog's QR code reads as its link in both themes, the embed code is folded away each time it opens, and Open the link opens a new tab (#158)", async ({
	page,
	context,
}) => {
	const { link } = await saveHand(page);
	const dialog = page.getByRole("dialog");
	const embed = dialog.getByRole("textbox", { name: "Embed code" });
	await page.getByRole("button", { name: "Share" }).click();
	await expect(dialog).toHaveAccessibleName("Share this hand");
	await expect(embed).toBeHidden();
	// Read as dark modules on a light square: no inversion is tried.
	expect(await readQr(dialog)).toBe(link);
	await dialog.getByRole("button", { name: "Close" }).click();

	await page.getByRole("button", { name: "Switch to light theme" }).click();
	await expect(page.locator("html")).toHaveClass(/\blight\b/);
	await page.getByRole("button", { name: "Share" }).click();
	expect(await readQr(dialog)).toBe(link);
	await expect(embed).toBeHidden();

	const open = dialog.getByRole("link", { name: "Open the link" });
	await expect(open).toHaveAttribute("target", "_blank");
	await expect(open).toHaveAttribute("rel", "noopener noreferrer");
	const [tab] = await Promise.all([context.waitForEvent("page"), open.click()]);
	await tab.waitForLoadState();
	expect(tab.url()).toBe(link);
	await expect(tab.locator('canvas[data-ready="true"]')).toBeVisible();
	// The page that saved the hand keeps its dialog and its replay.
	await expect(dialog).toHaveAccessibleName("Share this hand");
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await tab.close();
});

/** What lets the page, on another port, read an answer made up here. */
const CORS = {
	"access-control-allow-origin": "*",
	"access-control-allow-headers": "*",
	"access-control-allow-methods": "POST",
};

/**
 * Hands every call to `hands:create` (a new hand is saved over HTTP, not the
 * page's live connection) to `handle` instead of the backend, and returns
 * how many there were.
 */
async function routeCreate(
	page: Page,
	handle: (route: Route) => Promise<void> | void,
) {
	const calls = { count: 0 };
	await page.route(`${BACKEND}/api/action`, (route) => {
		const request = route.request();
		if (request.method() === "OPTIONS")
			return route.fulfill({ status: 204, headers: CORS });
		if (request.postDataJSON()?.path !== "hands:create")
			return route.continue();
		calls.count++;
		return handle(route);
	});
	return calls;
}

/** Pastes the hand, replays it and opens the save dialog with its check passed. */
async function openSaveDialog(page: Page) {
	const box = await openPaste(page);
	await box.fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await page.getByRole("button", { name: "Save & share" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toHaveAccessibleName("Save this hand");
	const save = dialog.getByRole("button", { name: "Save", exact: true });
	await expect(save).toBeEnabled({ timeout: CLOUDFLARE_WAIT });
	return { dialog, save };
}

/** The dialog is closed, and the hand is still on screen and still replays. */
async function handStillThere(page: Page) {
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await page.getByRole("button", { name: "Step forward" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "1");
	await expect(
		page.getByRole("button", { name: "Save & share" }),
	).toBeEnabled();
}

test("with the network cut after the dialog opens, Save says the hand wasn't saved, and the dialog closes on the hand", async ({
	page,
	context,
}) => {
	const calls = await routeCreate(page, (route) => route.continue());
	const { dialog, save } = await openSaveDialog(page);
	await context.setOffline(true);
	await save.click();
	// At once: nothing is sent while the browser is offline.
	await expect(dialog).toHaveAccessibleName("The hand wasn't saved", {
		timeout: 1000,
	});
	await expect(dialog.getByRole("alert")).toHaveText(
		"You're offline, so the hand wasn't saved. Save again once you're connected.",
	);
	expect(calls.count).toBe(0);
	// The check's token was never spent, so Save is ready again.
	await expect(save).toBeEnabled();
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await context.setOffline(false);
	await handStillThere(page);
});

test("a save that gets no answer gives up at its time limit, says the hand may have been saved, and doesn't save again by itself", async ({
	page,
}) => {
	// The time limit is 20 s (SAVE_TIME_LIMIT).
	test.setTimeout(90_000);
	// The call reaches no backend, and no answer ever comes.
	const calls = await routeCreate(page, () => new Promise<void>(() => {}));
	const { dialog, save } = await openSaveDialog(page);
	// Every person check drawn from now on, and every save request that fails.
	await page.evaluate(() => {
		const w = window as { checksDrawn?: number };
		w.checksDrawn = 0;
		new MutationObserver((records) => {
			for (const record of records)
				for (const node of record.addedNodes)
					if (
						node instanceof Element &&
						(node.matches("[data-person-check]") ||
							node.querySelector("[data-person-check]"))
					)
						w.checksDrawn = (w.checksDrawn ?? 0) + 1;
		}).observe(document.body, { childList: true, subtree: true });
	});
	const failed: string[] = [];
	page.on("requestfailed", (request) => {
		if (request.url().endsWith("/api/action"))
			failed.push(request.failure()?.errorText ?? "");
	});
	const sent = Date.now();
	await save.click();
	// The dialog stays until the save ends: Cancel and the X do nothing yet.
	await expect(dialog.getByRole("button", { name: "Saving…" })).toBeDisabled();
	await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
	await expect(dialog).toHaveAccessibleName("The hand may have been saved", {
		timeout: 30_000,
	});
	const waited = Date.now() - sent;
	expect(waited).toBeGreaterThanOrEqual(19_000);
	expect(waited).toBeLessThan(30_000);
	await expect(dialog.getByRole("alert")).toHaveText(NO_ANSWER_NEW);
	// The page gave up on the request: it is aborted, so it can't reach the
	// server later (#98's review, N4).
	await expect.poll(() => failed).toEqual(["net::ERR_ABORTED"]);
	// A token is good for one attempt: a new check is drawn for the next one,
	// which only the person starts.
	expect(
		await page.evaluate(() => (window as { checksDrawn?: number }).checksDrawn),
	).toBe(1);
	await expect(save).toBeEnabled({ timeout: CLOUDFLARE_WAIT });
	expect(calls.count).toBe(1);
	// The next attempt doesn't get through either (offline): what it says is
	// about itself, then that the first may have gone through, and the title
	// still says so (#98's review, N3; #132's review, R5).
	await page.context().setOffline(true);
	await save.click();
	await expect(dialog.getByRole("alert")).toHaveText(
		afterNoAnswer(
			"You're offline, so the hand wasn't saved. Save again once you're connected.",
		),
	);
	await expect(dialog).toHaveAccessibleName("The hand may have been saved");
	await page.context().setOffline(false);
	expect(calls.count).toBe(1);
	expect(
		await page.evaluate(() => localStorage.getItem("hand-replayer.editTokens")),
	).toBeNull();
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await handStillThere(page);
	expect(calls.count).toBe(1);
	await page.unrouteAll({ behavior: "ignoreErrors" });
});

type Refusal = { code: string; message: string };

/** What the backend answers a call it refuses with. */
const refusedWith = (route: Route, refusal: Refusal) =>
	route.fulfill({
		status: 560,
		headers: CORS,
		contentType: "application/json",
		body: JSON.stringify({
			status: "error",
			errorMessage: refusal.message,
			errorData: refusal,
			logLines: [],
		}),
	});

/**
 * Lets the first call to `hands:create` reach the backend, which saves the
 * hand, and then drops its answer, as a connection lost in the second the
 * save takes would; later calls go through, except that with `thenRefuse`
 * the second is answered with that refusal (the second and those after it,
 * in order, with a list) and never reaches the backend.
 * Returns the arguments each call sent and the hand the first one made,
 * which the page never heard of.
 */
async function loseFirstAnswer(page: Page, thenRefuse?: Refusal | Refusal[]) {
	const refusals = thenRefuse === undefined ? [] : [thenRefuse].flat();
	const sent: { record: unknown; editToken?: unknown }[] = [];
	const lost: { publicId?: string } = {};
	const calls = await routeCreate(page, async (route) => {
		// The HTTP client sends the arguments as a list of one.
		sent.push(route.request().postDataJSON().args[0]);
		const refusal = refusals[sent.length - 2];
		if (refusal) return refusedWith(route, refusal);
		if (sent.length > 1) return route.continue();
		const response = await route.fetch();
		const body = (await response.json()) as { value?: { publicId: string } };
		lost.publicId = body.value?.publicId;
		await route.abort();
	});
	return { calls, sent, lost };
}

const editTokens = (page: Page) =>
	page.evaluate(() => {
		const stored = localStorage.getItem("hand-replayer.editTokens");
		return stored === null ? null : JSON.parse(stored);
	});

/** The link the share dialog shows, once the save is done. */
async function savedLink(dialog: Locator) {
	await expect(dialog).toHaveAccessibleName(
		/^(Saved\. The link is copied\.|Share this hand)$/,
		{ timeout: CLOUDFLARE_WAIT },
	);
	const link = await dialog.getByRole("textbox", { name: "Link" }).inputValue();
	expect(link).toMatch(/\/h\/[0-9A-Za-z]{16}$/);
	return link;
}

test("a save whose answer was lost, saved again from the same dialog, gets the hand it made: one hand, whose link and edit token this browser holds (#129)", async ({
	page,
}) => {
	const { calls, sent, lost } = await loseFirstAnswer(page);
	const { dialog, save } = await openSaveDialog(page);
	await save.click();
	await expect(dialog).toHaveAccessibleName("The hand may have been saved", {
		timeout: CLOUDFLARE_WAIT,
	});
	await expect(dialog.getByRole("alert")).toHaveText(NO_ANSWER_NEW);
	// The save reached the backend and made a hand the page never heard of.
	expect(lost.publicId).toMatch(/^[0-9A-Za-z]{16}$/);
	expect(await editTokens(page)).toBeNull();

	// Saved again from the same dialog, with a fresh check.
	await saveInDialog(dialog);
	const link = await savedLink(dialog);
	expect(calls.count).toBe(2);
	const [first, second] = sent;
	expect(first.editToken).toMatch(/^[0-9A-Za-z_-]{43}$/);
	expect(second.editToken).toBe(first.editToken);
	// The link of the hand the first save made: a new save always gets a new
	// id, so no second hand was made.
	expect(link.slice(-16)).toBe(lost.publicId);
	// This browser holds that hand's token, and only that one.
	expect(await editTokens(page)).toEqual({
		[link.slice(-16)]: first.editToken,
	});
	// And the server has that hand under that token, with this record: sent
	// once more, the same save gets the same hand, and another record is
	// refused.
	const again = await createDirectly({
		record: first.record,
		turnstileToken: DUMMY_TOKEN,
		editToken: first.editToken,
	});
	expect(again.value?.publicId).toBe(lost.publicId);
	const other = await createDirectly({
		record: { ...mtt, bb: mtt.bb * 2 },
		turnstileToken: DUMMY_TOKEN,
		editToken: first.editToken,
	});
	expect(other.errorData?.code).toBe("token_used");

	// The hand's own page offers this browser Edit and Delete.
	await dialog.getByRole("button", { name: "Close" }).click();
	await page.goto(new URL(link).pathname);
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(page.getByRole("link", { name: "Edit" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Delete" })).toBeVisible();
	await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("after a lost answer, a save refused as busy still says to keep the dialog open, and a save once saving starts again gets the hand the first one made (#132's review, R5)", async ({
	page,
}) => {
	const { calls, sent, lost } = await loseFirstAnswer(page, BUSY);
	const { dialog, save } = await openSaveDialog(page);
	await save.click();
	await expect(dialog).toHaveAccessibleName("The hand may have been saved", {
		timeout: CLOUDFLARE_WAIT,
	});
	await expect(dialog.getByRole("alert")).toHaveText(NO_ANSWER_NEW);
	expect(lost.publicId).toMatch(/^[0-9A-Za-z]{16}$/);

	// The hour's saves are used up: the save sent again is refused, and the
	// dialog still says the first may have gone through and to keep it open.
	await saveInDialog(dialog);
	await expect(dialog.getByRole("alert")).toHaveText(
		afterNoAnswer(BUSY.message, true),
	);
	await expect(dialog).toHaveAccessibleName("The hand may have been saved");
	await expect(dialog.getByRole("button", { name: "Cancel" })).toBeEnabled();
	expect(calls.count).toBe(2);
	expect(await editTokens(page)).toBeNull();

	// Saving has started again: the next save from this dialog reaches the
	// backend and gets the hand the first one made, its link and its token.
	await saveInDialog(dialog);
	const link = await savedLink(dialog);
	expect(calls.count).toBe(3);
	expect(sent.map((args) => args.editToken)).toEqual([
		sent[0].editToken,
		sent[0].editToken,
		sent[0].editToken,
	]);
	expect(sent[0].editToken).toMatch(/^[0-9A-Za-z_-]{43}$/);
	expect(link.slice(-16)).toBe(lost.publicId);
	expect(await editTokens(page)).toEqual({
		[link.slice(-16)]: sent[0].editToken,
	});
	await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("after a lost answer, a save refused as token_used never says to close the dialog, the next save sends a new token, and a refusal of it promises nothing about the old one's link (#135's review, R1)", async ({
	page,
}) => {
	const { calls, sent, lost } = await loseFirstAnswer(page, [TOKEN_USED, BUSY]);
	const { dialog, save } = await openSaveDialog(page);
	await save.click();
	await expect(dialog).toHaveAccessibleName("The hand may have been saved", {
		timeout: CLOUDFLARE_WAIT,
	});
	await expect(dialog.getByRole("alert")).toHaveText(NO_ANSWER_NEW);
	expect(lost.publicId).toMatch(/^[0-9A-Za-z]{16}$/);

	// The save sent again is refused as `token_used`, in the backend's words:
	// the page says it in its own, which say to save again and not to close.
	await saveInDialog(dialog);
	await expect(dialog.getByRole("alert")).toHaveText(TOKEN_USED_NEW);
	await expect(dialog.getByRole("alert")).not.toContainText(/close/i);
	await expect(dialog).toHaveAccessibleName("The hand wasn't saved");
	expect(calls.count).toBe(2);
	expect(sent[1].editToken).toBe(sent[0].editToken);

	// The next save sends a new token, and its refusal says only its own
	// words: nothing about the link of the hand under the old token.
	await saveInDialog(dialog);
	await expect(dialog.getByRole("alert")).toHaveText(BUSY.message);
	await expect(dialog).toHaveAccessibleName("The hand wasn't saved");
	expect(calls.count).toBe(3);
	expect(sent[2].editToken).toMatch(/^[0-9A-Za-z_-]{43}$/);
	expect(sent[2].editToken).not.toBe(sent[0].editToken);

	// The one after it goes through, with that new token, and makes a new
	// hand, whose token is the one this browser keeps.
	await saveInDialog(dialog);
	const link = await savedLink(dialog);
	expect(calls.count).toBe(4);
	expect(sent[3].editToken).toBe(sent[2].editToken);
	expect(link.slice(-16)).not.toBe(lost.publicId);
	expect(await editTokens(page)).toEqual({
		[link.slice(-16)]: sent[2].editToken,
	});
	await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("after a lost answer, a person check that fails says nothing about closing the dialog, and tried again in place it lets a save get the hand the first one made (#133)", async ({
	page,
}) => {
	const fail = await switchableCheck(page);
	const { calls, sent, lost } = await loseFirstAnswer(page);
	const { dialog, save } = await openSaveDialog(page);
	// The check drawn for the next attempt fails.
	await fail(true);
	await save.click();
	await expect(dialog).toHaveAccessibleName("The hand may have been saved", {
		timeout: CLOUDFLARE_WAIT,
	});
	expect(lost.publicId).toMatch(/^[0-9A-Za-z]{16}$/);
	const check = dialog.locator("[data-person-check]");
	await expect(check).toHaveAttribute("data-person-check", "failed", {
		timeout: CLOUDFLARE_WAIT,
	});
	// Two alerts, the lost answer's and the check's, and neither says to
	// close the dialog, which would drop the token that gets the hand's link.
	await expect(dialog.getByRole("alert")).toHaveText([
		NO_ANSWER_NEW,
		"The check that you're a person didn't work. Try it again; the hand stays on the page.",
	]);
	for (const alert of await dialog.getByRole("alert").allTextContents())
		expect(alert).not.toMatch(/\b(close|open) (this|it)\b/i);
	await expect(save).toBeDisabled();

	// Tried again in place, the check passes, and the save gets the first hand.
	await fail(false);
	await dialog.getByRole("button", { name: "Try the check again" }).click();
	await expect(check).toHaveAttribute("data-person-check", "passed", {
		timeout: CLOUDFLARE_WAIT,
	});
	await expect(dialog.getByRole("alert")).toHaveText([NO_ANSWER_NEW]);
	await saveInDialog(dialog);
	const link = await savedLink(dialog);
	expect(calls.count).toBe(2);
	expect(sent[1].editToken).toBe(sent[0].editToken);
	expect(link.slice(-16)).toBe(lost.publicId);
	expect(await editTokens(page)).toEqual({
		[link.slice(-16)]: sent[0].editToken,
	});
	await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("after a lost answer, a dialog opened again saves a new hand, as its message says (#129)", async ({
	page,
}) => {
	const { sent, lost } = await loseFirstAnswer(page);
	const { dialog, save } = await openSaveDialog(page);
	await save.click();
	await expect(dialog).toHaveAccessibleName("The hand may have been saved", {
		timeout: CLOUDFLARE_WAIT,
	});
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await page.getByRole("button", { name: "Save & share" }).click();
	await saveInDialog(page.getByRole("dialog"));
	const link = await savedLink(page.getByRole("dialog"));
	// Its own token, so its own hand; the first is the one whose link this
	// page never got.
	expect(sent).toHaveLength(2);
	expect(sent[1].editToken).toMatch(/^[0-9A-Za-z_-]{43}$/);
	expect(sent[1].editToken).not.toBe(sent[0].editToken);
	expect(lost.publicId).toMatch(/^[0-9A-Za-z]{16}$/);
	expect(link.slice(-16)).not.toBe(lost.publicId);
	expect(await editTokens(page)).toEqual({
		[link.slice(-16)]: sent[1].editToken,
	});
	await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a gateway's server error says the hand may have been saved, since nothing can tell (#98's review, N3)", async ({
	page,
}) => {
	const calls = await routeCreate(page, (route) =>
		route.fulfill({
			status: 502,
			headers: CORS,
			contentType: "text/plain",
			body: "Bad Gateway",
		}),
	);
	const { dialog, save } = await openSaveDialog(page);
	await save.click();
	await expect(dialog).toHaveAccessibleName("The hand may have been saved");
	await expect(dialog.getByRole("alert")).toHaveText(NO_ANSWER_NEW);
	expect(calls.count).toBe(1);
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await handStillThere(page);
});

for (const check of ["passes", "fails"] as const)
	test(`Tab stays in the save dialog while the person check ${check} (#115's review, N21)`, async ({
		page,
	}) => {
		if (check === "fails") await failingCheck(page);
		const box = await openPaste(page);
		await box.fill(mttText);
		await page.getByRole("button", { name: "Replay hand" }).click();
		await expect(table(page)).toHaveAttribute("data-step", "0");
		await page.getByRole("button", { name: "Save & share" }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog.locator("[data-person-check]")).toHaveAttribute(
			"data-person-check",
			check === "passes" ? "passed" : "failed",
			{ timeout: CLOUDFLARE_WAIT },
		);
		if (check === "fails")
			await expect(dialog.getByRole("alert")).toContainText(
				"The check that you're a person didn't work.",
			);
		// Round the dialog twice and more, a key every 100 ms: quicker than a
		// held key repeats. (Presses closer than about 20 ms apart beat the
		// dialog's own focus guard, in either state, as no person can.)
		const where: boolean[] = [];
		for (let i = 0; i < 12; i++) {
			await page.keyboard.press(i % 4 === 3 ? "Shift+Tab" : "Tab");
			await page.waitForTimeout(100);
			where.push(
				await page.evaluate(() => {
					const at = document.activeElement;
					return (
						at?.closest("[role=dialog]") !== null ||
						// Cloudflare's frame, in the widget's own closed shadow root.
						at?.closest("[data-person-check]") !== null
					);
				}),
			);
		}
		expect(where).toEqual(where.map(() => true));
	});

// The backend's two refusals, as `hands.ts` words them.
const paused = [
	BUSY,
	{
		code: "full",
		message:
			"Saving is paused because the space for saved hands is full. Hands already saved, and their links, still work.",
	},
];

for (const refusal of paused)
	test(`when saving is paused (${refusal.code}), the page says so and the replay goes on`, async ({
		page,
	}) => {
		await routeCreate(page, (route) => refusedWith(route, refusal));
		const box = await openPaste(page);
		await box.fill(mttText);
		await page.getByRole("button", { name: "Replay hand" }).click();
		await expect(table(page)).toHaveAttribute("data-step", "0");
		await page.getByRole("button", { name: "Save & share" }).click();
		await saveInDialog(page.getByRole("dialog"));
		const dialog = page.getByRole("dialog", { name: "The hand wasn't saved" });
		await expect(dialog.getByRole("alert")).toHaveText(refusal.message);
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		// Opened again, it is a new attempt: the old refusal is gone.
		await page.getByRole("button", { name: "Save & share" }).click();
		await expect(
			page.getByRole("dialog", { name: "Save this hand" }),
		).toBeVisible();
		await expect(page.getByRole("dialog").getByRole("alert")).toHaveCount(0);
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Step forward" }).click();
		await expect(table(page)).toHaveAttribute("data-step", "1");
		await expect(
			page.getByRole("button", { name: "Save & share" }),
		).toBeEnabled();
	});

test("a reconnect keeps the replay where it was", async ({ page, browser }) => {
	const { path } = await saveHand(page);
	const other = await browser.newContext();
	try {
		const viewer = await other.newPage();
		const sockets = await routeConvex(viewer);
		await viewer.goto(path);
		await expect(table(viewer)).toHaveAttribute("data-step", "0");
		await viewer.getByRole("button", { name: "Step forward" }).click();
		await viewer.getByRole("button", { name: "Step forward" }).click();
		await expect(table(viewer)).toHaveAttribute("data-step", "2");
		await viewer.getByRole("switch", { name: "Hide names" }).click();
		await expect(cell(viewer, hero.seat, "name")).toHaveText(hero.name);
		await viewer
			.getByRole("group", { name: "Cards and stats" })
			.getByRole("button", { name: "Show all cards" })
			.click();
		await faceUp(viewer).toEqual([5, 8]);

		// The server drops the connection; the page connects again and is sent
		// the same hand.
		await sockets[0].page.close({ code: 1011, reason: "test" });
		await expect.poll(() => sockets[1]?.received ?? 0).toBeGreaterThan(0);
		await expect(table(viewer)).toHaveAttribute("data-step", "2");
		await expect(cell(viewer, hero.seat, "name")).toHaveText(hero.name);
		await faceUp(viewer).toEqual([5, 8]);
	} finally {
		await other.close();
	}
});

test("a hand saved by a newer version asks for a reload", async ({
	page,
	browser,
}) => {
	const { path } = await saveHand(page);
	const other = await browser.newContext();
	try {
		const viewer = await other.newPage();
		// As if the backend were a version ahead of this build of the page.
		const bump = (value: unknown) => {
			if (typeof value !== "object" || value === null) return;
			if ("schemaVersion" in value && "version" in value)
				(value as { version: number }).version = 3;
			for (const child of Object.values(value)) bump(child);
		};
		await routeConvex(viewer, { change: bump });
		await viewer.goto(path);
		await expect(
			viewer.getByRole("heading", { name: "Reload to see this hand" }),
		).toBeVisible();
		await expect(viewer.getByRole("main")).toContainText(
			"This hand was saved with a newer version of the replayer. Reload the page to see it.",
		);
	} finally {
		await other.close();
	}
});

// Cloudflare Turnstile (issue #52). The page runs with Cloudflare's
// always-pass test site key and the local backend with the matching test
// secret; turnstile-refused.spec.ts runs with the always-fail secret.

const CLOUDFLARE = /^https:\/\/challenges\.cloudflare\.com\//;

/** Every request the page makes to Cloudflare, from now on. */
function cloudflareRequests(page: Page) {
	const urls: string[] = [];
	page.on("request", (request) => {
		if (CLOUDFLARE.test(request.url())) urls.push(request.url());
	});
	return urls;
}

/** Calls `hands:create` through the local backend's HTTP API. */
async function createDirectly(args: Record<string, unknown>) {
	const response = await fetch(`${BACKEND}/api/action`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ path: "hands:create", args, format: "json" }),
	});
	return (await response.json()) as {
		status: string;
		value?: { publicId: string };
		errorData?: { code: string };
	};
}

test("a page that never opens the share dialog makes no request to Cloudflare, and /embed/ never does", async ({
	browser,
}) => {
	const path = await saveDirectly(mtt);
	const publicId = path.slice(-16);
	const context = await browser.newContext();
	try {
		const page = await context.newPage();
		const requests = cloudflareRequests(page);
		// The replay of a pasted hand, used but never saved.
		const box = await openPaste(page);
		await box.fill(mttText);
		await page.getByRole("button", { name: "Replay hand" }).click();
		await expect(table(page)).toHaveAttribute("data-step", "0");
		await page.getByRole("button", { name: "Step forward" }).click();
		await expect(table(page)).toHaveAttribute("data-step", "1");
		// A saved hand, with its share dialog open: it is saved already.
		await page.goto(path);
		await expect(table(page)).toHaveAttribute("data-step", "0");
		await page.getByRole("button", { name: "Share" }).click();
		await expect(
			page.getByRole("dialog", { name: "Share this hand" }),
		).toBeVisible();
		// The embed, and its "not found".
		await page.goto(`/embed/${publicId}`);
		await expect(table(page)).toHaveAttribute("data-step", "0");
		await page.goto("/embed/0000000000000000");
		await expect(
			page.getByRole("heading", { name: "Hand not found" }),
		).toBeVisible();
		await page.waitForLoadState("networkidle");
		expect(requests).toEqual([]);
		expect(await page.evaluate(() => "turnstile" in window)).toBe(false);
		// Opening the save dialog is what loads it.
		await openPaste(page);
		await box.fill(mttText);
		await page.getByRole("button", { name: "Replay hand" }).click();
		await page.getByRole("button", { name: "Save & share" }).click();
		await expect
			.poll(() => requests.some((url) => url.includes("/turnstile/v0/api.js")))
			.toBe(true);
	} finally {
		await context.close();
	}
});

test("the server refuses a save without a token, before it asks Cloudflare", async () => {
	expect(await createDirectly({ record: mtt })).toMatchObject({
		status: "error",
		errorData: { code: "unverified" },
	});
	expect(
		await createDirectly({ record: mtt, turnstileToken: "x".repeat(2049) }),
	).toMatchObject({ status: "error", errorData: { code: "unverified" } });
});

test("Save waits for the person check, and says so when Cloudflare can't be reached", async ({
	page,
}) => {
	await page.route(CLOUDFLARE, (route) => route.abort());
	const box = await openPaste(page);
	await box.fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await page.getByRole("button", { name: "Save & share" }).click();
	const dialog = page.getByRole("dialog", { name: "Save this hand" });
	await expect(dialog.getByRole("alert")).toContainText(
		"The check that you're a person couldn't load, so the hand can't be saved.",
	);
	await expect(
		dialog.getByRole("button", { name: "Save", exact: true }),
	).toBeDisabled();
	await expect(dialog.getByRole("alert")).not.toContainText(/close|open this/i);
	// "Try the check again" loads it again in place, and so does closing and
	// opening the dialog again.
	await page.unroute(CLOUDFLARE);
	await dialog.getByRole("button", { name: "Try the check again" }).click();
	await expect(
		dialog.getByRole("button", { name: "Save", exact: true }),
	).toBeEnabled({ timeout: CLOUDFLARE_WAIT });
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await page.getByRole("button", { name: "Save & share" }).click();
	await expect(
		dialog.getByRole("button", { name: "Save", exact: true }),
	).toBeEnabled({ timeout: CLOUDFLARE_WAIT });
});

/** Pastes the three hands, replays them and gives back the list to pick from. */
async function replayThree(page: Page) {
	const box = await openPaste(page);
	await box.fill(threeText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	return page.getByLabel(/^Hand \d of 3$/);
}

/** In a save dialog that just saved: waits for the link, and gives it back. */
async function linkOnceSaved(dialog: Locator) {
	await expect(dialog).toHaveAccessibleName(
		/^(Saved\. The link is copied\.|Share hand 2 of 3)$/,
		{ timeout: CLOUDFLARE_WAIT },
	);
	const link = await dialog.getByRole("textbox", { name: "Link" }).inputValue();
	expect(link).toMatch(/\/h\/[0-9A-Za-z]{16}$/);
	return link;
}

test("with several hands, Save names the hand, and a hand saved once is shared again when it is picked again, never saved twice (#164)", async ({
	page,
}) => {
	// The original hand number of each record sent with a save.
	const sent: unknown[] = [];
	const calls = await routeCreate(page, (route) => {
		const { args } = route.request().postDataJSON() as { args: unknown };
		const [first] = Array.isArray(args) ? args : [args];
		sent.push(
			(first as { record?: HandRecord }).record?.source?.originalHandId,
		);
		return route.continue();
	});
	const picker = await replayThree(page);
	await picker.selectOption("1");
	await expect(page.getByRole("button", { name: "Save & share" })).toHaveCount(
		0,
	);
	await page.getByRole("button", { name: "Save hand 2 of 3" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toHaveAccessibleName("Save hand 2 of 3");
	await expect(dialog.getByText(HAND_2)).toBeVisible();
	await saveInDialog(dialog);
	const link = await linkOnceSaved(dialog);
	await expect(dialog.getByText(HAND_2)).toBeVisible();
	expect(calls.count).toBe(1);
	// The record saved is the hand the dialog names (#178's review, R3).
	expect(sent).toEqual(["999000000302"]);
	await dialog.getByRole("button", { name: "Close" }).click();

	// The list marks the hand saved, and only that one.
	const saved = page.getByRole("button", { name: "Saved · Share" });
	await expect(saved).toBeVisible();
	await expect(picker.locator("option")).toHaveText([
		/^1 · #999000000301 · [^·]+$/,
		/^2 · #999000000302 · Q♥\uFE0E? J♥\uFE0E? · saved$/,
		/^3 · #HD9990000201 · [^·]+$/,
	]);

	// Another hand is a hand to save; back on hand 2, it is shared.
	await picker.selectOption("2");
	await expect(
		page.getByRole("button", { name: "Save hand 3 of 3" }),
	).toBeVisible();
	await picker.selectOption("1");
	await saved.click();
	await expect(dialog).toHaveAccessibleName("Share hand 2 of 3");
	await expect(dialog.getByText(HAND_2)).toBeVisible();
	await expect(dialog.getByRole("textbox", { name: "Link" })).toHaveValue(link);
	await expect(
		dialog.getByRole("button", { name: "Save", exact: true }),
	).toHaveCount(0);
	expect(calls.count).toBe(1);
	await dialog.getByRole("button", { name: "Close" }).click();

	// Below 640px the button shows one word, and its name still says which
	// hand it saves and whether it is saved (#178's review, R2).
	await page.setViewportSize({ width: 360, height: 740 });
	const narrow = page.getByRole("button", {
		name: "Saved · Share hand 2 of 3",
		exact: true,
	});
	await expect(narrow).toBeVisible();
	await expect(narrow).toHaveText("Share", { useInnerText: true });
	await picker.selectOption("2");
	const next = page.getByRole("button", {
		name: "Save hand 3 of 3",
		exact: true,
	});
	await expect(next).toBeVisible();
	await expect(next).toHaveText("Save", { useInnerText: true });
	expect(calls.count).toBe(1);
});

test("the same hand pasted again in a new visit offers the link this browser saved it under, and Save another copy makes a new one; a summary without its key is listed and never matched (#164)", async ({
	page,
}) => {
	const calls = await routeCreate(page, (route) => route.continue());
	let picker = await replayThree(page);
	await picker.selectOption("1");
	await page.getByRole("button", { name: "Save hand 2 of 3" }).click();
	const dialog = page.getByRole("dialog");
	await saveInDialog(dialog);
	const first = await linkOnceSaved(dialog);
	expect(calls.count).toBe(1);

	// A new visit: the page knows nothing of the save, the browser does.
	picker = await replayThree(page);
	await picker.selectOption("2");
	await page.getByRole("button", { name: "Save hand 3 of 3" }).click();
	await expect(dialog).toHaveAccessibleName("Save hand 3 of 3");
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await picker.selectOption("1");
	await page.getByRole("button", { name: "Save hand 2 of 3" }).click();
	await expect(dialog).toHaveAccessibleName("You saved this hand before");
	await expect(dialog.getByText(HAND_2)).toBeVisible();
	await expect(dialog).toContainText(
		"This browser saved this same hand before, under this link. Share it, or save another copy with a link of its own.",
	);
	await expect(dialog.getByRole("textbox", { name: "Link" })).toHaveValue(
		first,
	);
	expect(calls.count).toBe(1);

	await dialog.getByRole("button", { name: "Save another copy" }).click();
	await expect(dialog).toHaveAccessibleName("Save hand 2 of 3");
	await saveInDialog(dialog);
	const second = await linkOnceSaved(dialog);
	expect(second).not.toBe(first);
	expect(calls.count).toBe(2);
	await dialog.getByRole("button", { name: "Close" }).click();
	await expect(
		page.getByRole("button", { name: "Saved · Share" }),
	).toBeVisible();

	// Summaries as a tab of the app before #164 writes them back: with their
	// known fields only. Both hands are still listed, and neither is offered.
	const ids = await page.evaluate(() => {
		const key = "hand-replayer.savedHands";
		const kept = JSON.parse(localStorage.getItem(key) ?? "{}");
		for (const summary of Object.values(kept))
			delete (summary as { content?: string }).content;
		localStorage.setItem(key, JSON.stringify(kept));
		return Object.keys(kept);
	});
	expect(ids.sort()).toEqual([first.slice(-16), second.slice(-16)].sort());
	await page.goto("/");
	for (const id of ids)
		await expect(page.locator(`[data-saved-hand="${id}"]`)).toBeVisible();
	picker = await replayThree(page);
	await picker.selectOption("1");
	await page.getByRole("button", { name: "Save hand 2 of 3" }).click();
	await expect(dialog).toHaveAccessibleName("Save hand 2 of 3");
	expect(calls.count).toBe(2);
});
