import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { type HandRecord, parsePokerStars } from "@hand-replayer/engine";
import { type ThemeName, themes } from "@hand-replayer/table";
import {
	type Browser,
	type BrowserContext,
	expect,
	type Locator,
	type Page,
	test,
} from "@playwright/test";
import { openPaste, openStart, startScreen } from "./paste";
import { CLOUDFLARE_WAIT, saveInDialog, TEST_TOKEN } from "./person-check";
import { BACKEND } from "./servers";

// The hands this browser has saved, listed on the start screen (issue #102;
// docs/design/replayer.md, "The hands this browser has saved").
//
// Saves are few: this run's backend allows 300 an hour. Where a test only
// needs hands to be in the browser's storage, they are put there, with no
// hand behind them, and the server is not asked or is answered by the test.

const read = (file: string) =>
	readFileSync(
		new URL(`../../../docs/research/samples/${file}`, import.meta.url),
		"utf8",
	);
const mttText = read("pokerstars_mtt.txt");
const mtt: HandRecord = parsePokerStars(mttText).hands[0];
const cash: HandRecord = parsePokerStars(read("pokerstars_cash.txt")).hands[0];

const TOKENS = "hand-replayer.editTokens";
const SUMMARIES = "hand-replayer.savedHands";
const MTT_TITLE = "$3.00+$3.00+$0.60 USD";
const MTT_DETAIL =
	"PokerStars · Level 16 · Blinds 250/500 · Ante 60 · 9 players";
const CASH_TITLE = "$0.02/$0.05 cash game";
const WITH_HANDS =
	"Kept in this browser only. Clearing its site data, or using another browser or device, loses this list and the way to edit or delete these hands. The hands stay, and their links still work.";
const EMPTY =
	"A hand you save is listed here, to open, edit or delete later. The list is kept in this browser only: clearing its site data, or using another browser or device, loses the list, not the hands.";
const DAY = 24 * 60 * 60 * 1000;
/** How many rows the list shows before "Show all". */
const FIRST_ROWS = 10;
// The suit signs as the page writes them: with the selector that keeps them
// text and never an emoji.
const [HEART, DIAMOND, CLUB] = ["♥", "♦", "♣"].map((sign) => `${sign}\uFE0E`);

const css = (hex: string) =>
	`rgb(${[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
const table = (page: Page) => page.locator('canvas[data-ready="true"]');
const editor = (page: Page) => page.locator('[data-editor-ready="true"]');
const wordmark = (page: Page) =>
	page.getByRole("banner").getByRole("link", { name: "Hand Replayer" });
const path = (page: Page) => new URL(page.url()).pathname;
const way = (page: Page, name: string) =>
	page.getByRole("main").getByRole("link", { name, exact: true });

/** The section, which says by `data-saved` whether it is the list or empty. */
const section = (page: Page) => page.locator("[data-saved]");
const rows = (page: Page) => page.locator("[data-saved-hand]");
const row = (page: Page, publicId: string) =>
	page.locator(`[data-saved-hand="${publicId}"]`);
const titles = (page: Page) => rows(page).locator("[data-title]");
/**
 * The section's status line, by its attribute: while a dialog is open the
 * page behind it is hidden from a search by role.
 */
const said = (page: Page) => section(page).locator('[role="status"]');
const showAll = (page: Page) =>
	section(page).getByRole("button", { name: /^Show all \d+ hands$/ });
/** A row's parts: the words' link, and its three actions. */
const parts = (line: ReturnType<typeof row>) => ({
	open: line.locator("[data-open]"),
	edit: line.getByRole("link", { name: /^Edit / }),
	copy: line.getByRole("button", { name: /^Copy the link to / }),
	remove: line.getByRole("button", { name: /^Delete / }),
});

type Summary = {
	title: string;
	cards?: string[];
	detail: string;
	savedAt: number;
	checkedAt: number;
	content?: string;
};
type Stored = {
	tokens?: Record<string, string>;
	summaries?: Record<string, Summary>;
	/** Text to put under the keys as it is, for what isn't a list at all. */
	raw?: { tokens?: string; summaries?: string };
	theme?: ThemeName;
};

/**
 * Puts hands in the browser's storage before its first page loads, once:
 * what a page writes afterwards stays.
 */
const store = (context: BrowserContext, stored: Stored) =>
	context.addInitScript(
		([text, tokensKey, summariesKey]) => {
			if (localStorage.getItem("e2e.stored")) return;
			localStorage.setItem("e2e.stored", "1");
			const stored = JSON.parse(text);
			const put = (key: string, value: unknown, raw: string | undefined) => {
				if (raw !== undefined) localStorage.setItem(key, raw);
				else if (value) localStorage.setItem(key, JSON.stringify(value));
			};
			put(tokensKey, stored.tokens, stored.raw?.tokens);
			put(summariesKey, stored.summaries, stored.raw?.summaries);
			if (stored.theme)
				localStorage.setItem("hand-replayer.theme", stored.theme);
		},
		[JSON.stringify(stored), TOKENS, SUMMARIES],
	);

const storedTokens = (page: Page) =>
	page.evaluate(
		(key) => JSON.parse(localStorage.getItem(key) ?? "{}"),
		TOKENS,
	) as Promise<Record<string, string>>;
const storedSummaries = (page: Page) =>
	page.evaluate(
		(key) => JSON.parse(localStorage.getItem(key) ?? "{}"),
		SUMMARIES,
	) as Promise<Record<string, Summary>>;

/** An id and a token of the right form with no hand behind them. */
const fakeId = (n: number) => `fake${String(n).padStart(12, "0")}`;
const fakeToken = (n: number) => `fake-token-${n}-`.padEnd(43, "x");

const KINDS = [
	{ title: "$0.50/$1.00 cash game", cards: ["As", "Kd"], detail: "6 players" },
	{ title: MTT_TITLE, cards: ["Qh", "Qc"], detail: MTT_DETAIL },
	{
		title: "A tournament with a name far too long for one line of a phone",
		cards: ["Th", "9h"],
		detail:
			"GGPoker · Level 31 · Blinds 25,000/50,000 · Ante 6,000 · 9 players",
	},
	{ title: "Tournament hand", detail: "Blinds 100/200 · 3 players" },
];

/**
 * `count` hands that exist only in storage, each with a summary the server
 * confirmed just now, so the list asks nothing about them. Number 0 is the
 * newest, and each was saved about an hour before the one above it.
 */
function fakeHands(count: number, now = Date.now()) {
	const tokens: Record<string, string> = {};
	const summaries: Record<string, Summary> = {};
	// Stored oldest first, as saves are.
	for (let n = count - 1; n >= 0; n--) {
		tokens[fakeId(n)] = fakeToken(n);
		summaries[fakeId(n)] = {
			...KINDS[n % KINDS.length],
			savedAt: now - n * 3_700_000,
			checkedAt: now,
		};
	}
	return { tokens, summaries };
}

/** Saves the hand through the local backend, as the page's save does. */
async function saveDirectly(record: HandRecord = mtt) {
	const response = await fetch(`${BACKEND}/api/action`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			path: "hands:create",
			args: { record, turnstileToken: TEST_TOKEN },
			format: "json",
		}),
	});
	const body = (await response.json()) as {
		status: string;
		value?: { publicId: string; editToken: string };
	};
	expect(body.status).toBe("success");
	if (!body.value) throw new Error("hands:create gave no hand");
	return body.value;
}

/** Deletes a hand on the server, behind the browser's back. */
async function removeDirectly(hand: { publicId: string; editToken: string }) {
	const response = await fetch(`${BACKEND}/api/mutation`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ path: "hands:remove", args: hand, format: "json" }),
	});
	expect(((await response.json()) as { status: string }).status).toBe(
		"success",
	);
}

/** Whether the server has the hand. */
async function onServer(publicId: string) {
	const response = await fetch(`${BACKEND}/api/query`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			path: "hands:get",
			args: { publicId },
			format: "json",
		}),
	});
	const body = (await response.json()) as { status: string; value: unknown };
	expect(body.status).toBe("success");
	return body.value !== null;
}

type Answer =
	| "abort"
	| { status: number; body: string }
	| { hand: { record: HandRecord; updatedAt: number } | null };
const CORS = {
	"access-control-allow-origin": "*",
	"access-control-allow-headers": "*",
	"access-control-allow-methods": "POST, OPTIONS",
};

/**
 * Answers the page's `hands:get` reads in the server's place, and gives the
 * public ids it asked about, in order.
 */
async function answerReads(page: Page, answer: (publicId: string) => Answer) {
	const asked: string[] = [];
	await page.route(`${BACKEND}/api/query`, async (route) => {
		const request = route.request();
		if (request.method() === "OPTIONS")
			return route.fulfill({ status: 204, headers: CORS });
		const sent = request.postDataJSON() as {
			path: string;
			args: [{ publicId: string }];
		};
		expect(sent.path).toBe("hands:get");
		// The public id, and nothing else.
		expect(sent.args).toEqual([{ publicId: expect.any(String) }]);
		const [{ publicId }] = sent.args;
		asked.push(publicId);
		const said = answer(publicId);
		if (said === "abort") return route.abort("connectionfailed");
		if ("status" in said)
			return route.fulfill({
				status: said.status,
				headers: CORS,
				contentType: "application/json",
				body: said.body,
			});
		return route.fulfill({
			status: 200,
			headers: CORS,
			contentType: "application/json",
			body: JSON.stringify({
				status: "success",
				value: said.hand && {
					publicId,
					...said.hand,
					createdAt: said.hand.updatedAt,
				},
				logLines: [],
			}),
		});
	});
	return asked;
}

/**
 * The page's reads of the server (`hands:get` over HTTP), counted: every
 * request to the backend's query address, whatever is added to it.
 */
function readsOf(page: Page) {
	const reads: string[] = [];
	page.on("request", (request) => {
		if (
			request.url().startsWith(`${BACKEND}/api/query`) &&
			request.method() === "POST"
		)
			reads.push(request.postData() ?? "");
	});
	return reads;
}

/** What the two keys hold, as text: to see that nothing was written. */
const storedText = (page: Page) =>
	page.evaluate(
		(keys) => keys.map((key) => localStorage.getItem(key)),
		[TOKENS, SUMMARIES],
	);

/**
 * Stands on the page's live connection to the backend, where `hands:remove`
 * is sent, and keeps every delete from the server. `error` answers it in the
 * server's place with a failure that is no refusal of the backend's own (as
 * when the function throws). `drop` closes the connection on it and lets no
 * new one open, so the delete gets no answer at all. Everything else goes
 * through. Gives the count of deletes it kept and of connections it refused.
 */
async function failRemoves(page: Page, how: "error" | "drop") {
	const seen = { removes: 0, refused: 0 };
	let down = false;
	await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
		if (down) {
			seen.refused += 1;
			socket.close();
			return;
		}
		const server = socket.connectToServer();
		socket.onMessage((message) => {
			const sent =
				typeof message === "string"
					? (JSON.parse(message) as {
							type?: string;
							udfPath?: string;
							requestId?: number;
						})
					: {};
			if (sent.type !== "Mutation" || sent.udfPath !== "hands:remove")
				return server.send(message);
			seen.removes += 1;
			if (how === "drop") {
				down = true;
				socket.close();
				return;
			}
			socket.send(
				JSON.stringify({
					type: "MutationResponse",
					requestId: sent.requestId,
					success: false,
					result: "Server Error",
					logLines: [],
				}),
			);
		});
	});
	return seen;
}

/** Whether the focus is inside the element. */
const holdsFocus = (part: Locator) =>
	part.evaluate((element) => element.contains(document.activeElement));

/** Every error the page throws or logs, for a test to end with none. */
function errorsOf(page: Page) {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error" || message.type() === "warning")
			errors.push(message.text());
	});
	return errors;
}

/** Elements that reach past the sides of the page, described for the report. */
const tooWide = (page: Page) =>
	page.evaluate(() => {
		const width = document.documentElement.clientWidth;
		return [...document.querySelectorAll("body *")]
			.filter((element) => {
				const rect = element.getBoundingClientRect();
				return rect.width > 0 && (rect.left < -0.5 || rect.right > width + 0.5);
			})
			.map((element) => `${element.tagName}.${element.className}`);
	});
async function fitsThePage(page: Page, width: number) {
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(width);
	expect(await tooWide(page)).toEqual([]);
}

/** The time as the page writes it: in the browser's language and zone. */
const written = (page: Page, at: number) =>
	page.evaluate(
		(at) =>
			new Intl.DateTimeFormat(undefined, {
				dateStyle: "medium",
				timeStyle: "short",
			}).format(at),
		at,
	);

/**
 * The focus outline of the element that has the focus, once it has settled:
 * the kit's buttons have a transition on every property.
 */
const focusOutline = (page: Page) =>
	page.evaluate(async () => {
		const element = document.activeElement as HTMLElement;
		await Promise.all(element.getAnimations().map((moving) => moving.finished));
		const style = getComputedStyle(element);
		const rect = element.getBoundingClientRect();
		const reach =
			Number.parseFloat(style.outlineOffset) +
			Number.parseFloat(style.outlineWidth);
		return {
			visible: element.matches(":focus-visible"),
			drawn: [
				style.outlineStyle,
				style.outlineWidth,
				style.outlineOffset,
				style.outlineColor,
			],
			left: rect.left - reach,
			right: rect.right + reach,
			height: rect.height,
		};
	});

test("after Save & share the start screen lists the hand with its title; opening, editing, copying its link and deleting work from the list; and the edit token goes nowhere but hands:create, hands:update and hands:remove", async ({
	page,
	context,
	baseURL,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	// Everything the page sends or says, from before the hand is saved.
	const sent = {
		addresses: [] as string[],
		bodies: [] as { address: string; body: string }[],
		frames: [] as string[],
		logs: [] as string[],
	};
	page.on("request", (request) => {
		sent.addresses.push(request.url());
		sent.bodies.push({
			address: request.url(),
			body: request.postData() ?? "",
		});
	});
	page.on("framenavigated", (frame) => sent.addresses.push(frame.url()));
	page.on("websocket", (socket) => {
		sent.addresses.push(socket.url());
		socket.on("framesent", (frame) => sent.frames.push(String(frame.payload)));
	});
	page.on("console", (message) => sent.logs.push(message.text()));
	page.on("pageerror", (error) => sent.logs.push(error.message));

	// Save & share, in the replay of a pasted hand.
	const box = await openPaste(page);
	await box.fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await page.getByRole("button", { name: "Save & share" }).click();
	const dialog = page.getByRole("dialog");
	await saveInDialog(dialog);
	await expect(dialog).toHaveAccessibleName(
		/^(Saved\. The link is copied\.|Share this hand)$/,
		{ timeout: CLOUDFLARE_WAIT },
	);
	const link = await dialog.getByRole("textbox", { name: "Link" }).inputValue();
	const publicId = link.slice(-16);
	await dialog.getByRole("button", { name: "Close" }).click();
	const editToken = (await storedTokens(page))[publicId];
	expect(editToken).toMatch(/^[0-9A-Za-z_-]{43}$/);
	// The stored shape of the tokens is the one it always was.
	expect(await storedTokens(page)).toEqual({ [publicId]: editToken });
	const saved = (await storedSummaries(page))[publicId];

	// The start screen lists it, with what stands for its title.
	const reads = readsOf(page);
	await wordmark(page).click();
	await expect(startScreen(page)).toBeVisible();
	await expect(section(page)).toHaveAttribute("data-saved", "list");
	await expect(
		section(page).getByRole("heading", { level: 2, name: "Saved hands" }),
	).toBeVisible();
	await expect(section(page).locator("p").first()).toHaveText(WITH_HANDS);
	await expect(rows(page)).toHaveCount(1);
	const line = row(page, publicId);
	const { open, edit, copy, remove } = parts(line);
	await expect(titles(page)).toHaveText([MTT_TITLE]);
	const when = await written(page, saved.savedAt);
	await expect(open).toHaveText(
		`${MTT_TITLE}A${CLUB}K${DIAMOND}Saved ${when} · ${MTT_DETAIL}`,
	);
	// The hero's two cards, as card faces.
	await expect(open.getByRole("img")).toHaveCount(2);
	await expect(open.getByRole("img", { name: "Ace of clubs" })).toBeVisible();
	await expect(
		open.getByRole("img", { name: "King of diamonds" }),
	).toBeVisible();
	await expect(open.locator("time")).toHaveAttribute(
		"datetime",
		new Date(saved.savedAt).toISOString(),
	);
	// No player's name, no hand number and no tournament number in the row.
	const words = (await line.textContent()) ?? "";
	for (const seat of mtt.seats) expect(words).not.toContain(seat.name);
	expect(words).not.toContain(mtt.source?.originalHandId);
	expect(words).not.toContain(mtt.tournament?.id);
	// Each control is named with the hand it acts on.
	const name = `${MTT_TITLE}, A${CLUB} K${DIAMOND}, saved ${when}`;
	await expect(open).toHaveAccessibleName(
		`${MTT_TITLE} Ace of clubs King of diamonds Saved ${when} · ${MTT_DETAIL}`,
	);
	await expect(edit).toHaveAccessibleName(`Edit ${name}`);
	await expect(copy).toHaveAccessibleName(`Copy the link to ${name}`);
	await expect(remove).toHaveAccessibleName(`Delete ${name}`);
	// The words came from the summary kept at the save: the server wasn't asked.
	expect(reads).toEqual([]);

	// Copy link: the public link, and the button says so.
	await expect(copy).toHaveText("Copy link");
	await copy.click();
	await expect(copy).toHaveText("Copied");
	await expect(section(page).getByRole("status")).toHaveText(
		`Link copied: ${name}.`,
	);
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
		`${baseURL}/h/${publicId}`,
	);

	// Open: the replay of the saved hand.
	await expect(open).toHaveAttribute("href", `/h/${publicId}`);
	await open.click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	expect(path(page)).toBe(`/h/${publicId}`);
	await wordmark(page).click();
	await expect(rows(page)).toHaveCount(1);

	// Edit: the editor on that hand. A change saved there is in the list.
	await expect(edit).toHaveAttribute("href", `/h/${publicId}/edit`);
	await edit.click();
	await expect(editor(page)).toBeVisible();
	expect(path(page)).toBe(`/h/${publicId}/edit`);
	await page.getByRole("tab", { name: "Setup" }).click();
	await page.getByLabel("Name", { exact: true }).fill("Friday Night Special");
	await page.getByRole("button", { name: "Save changes" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	expect(path(page)).toBe(`/h/${publicId}`);
	await wordmark(page).click();
	await expect(titles(page)).toHaveText(["Friday Night Special"]);
	const edited = (await storedSummaries(page))[publicId];
	expect(edited.savedAt).toBeGreaterThanOrEqual(saved.savedAt);
	await expect(parts(line).edit).toHaveAccessibleName(
		`Edit Friday Night Special, A${CLUB} K${DIAMOND}, saved ${await written(page, edited.savedAt)}`,
	);

	// A read of this hand by the list, whose token the test knows. Its
	// summary is made one confirmed two days ago, so the next visit asks the
	// server about it, once. Every request to the query address is taken,
	// whatever is added to it.
	const queries: { address: string; body: string }[] = [];
	page.on("request", (request) => {
		if (
			request.url().startsWith(`${BACKEND}/api/query`) &&
			request.method() === "POST"
		)
			queries.push({ address: request.url(), body: request.postData() ?? "" });
	});
	await page.evaluate(
		([key, id, checkedAt]) => {
			const summaries = JSON.parse(localStorage.getItem(key) ?? "{}");
			summaries[id].checkedAt = checkedAt;
			localStorage.setItem(key, JSON.stringify(summaries));
		},
		[SUMMARIES, publicId, Date.now() - 2 * DAY] as const,
	);
	await page.reload();
	await expect(titles(page)).toHaveText(["Friday Night Special"]);
	await expect.poll(() => queries.length).toBe(1);
	// The token is in neither the read's address nor its body.
	for (const query of queries) {
		expect(query.address).not.toContain(editToken);
		expect(query.body).not.toContain(editToken);
	}
	// It is the public id alone, to the query address as it is.
	expect(
		queries.map((query) => [query.address, JSON.parse(query.body)]),
	).toEqual([
		[
			`${BACKEND}/api/query`,
			{
				path: "hands:get",
				format: "convex_encoded_json",
				args: [{ publicId }],
			},
		],
	]);
	// The server's answer is kept: the summary is confirmed as of now.
	await expect
		.poll(async () => (await storedSummaries(page))[publicId].checkedAt)
		.toBeGreaterThan(Date.now() - DAY);
	const confirmed = (await storedSummaries(page))[publicId];
	const nameNow = `Friday Night Special, A${CLUB} K${DIAMOND}, saved ${await written(page, confirmed.savedAt)}`;
	await expect(parts(line).remove).toHaveAccessibleName(`Delete ${nameNow}`);

	// Delete: the saved hand's page's confirmation. Cancel keeps the hand,
	// and gives the focus back to the button.
	await parts(line).remove.click();
	const confirm = page.getByRole("dialog", { name: "Delete this hand?" });
	await expect(confirm).toContainText(
		'The link stops working for everyone, and pages that embed it show "not found". This can\'t be undone.',
	);
	await confirm.getByRole("button", { name: "Cancel" }).click();
	await expect(confirm).toBeHidden();
	await expect(rows(page)).toHaveCount(1);
	await expect(parts(line).remove).toBeFocused();
	expect(await onServer(publicId)).toBe(true);
	// Nothing was deleted, so nothing is said.
	await expect(section(page).getByRole("status")).toHaveText("");

	// Delete hand: it leaves the list, the server and the browser's storage.
	await parts(line).remove.click();
	await confirm.getByRole("button", { name: "Delete hand" }).click();
	await expect(rows(page)).toHaveCount(0);
	await expect(confirm).toBeHidden();
	await expect(section(page)).toHaveAttribute("data-saved", "empty");
	await expect(section(page).locator("p").first()).toHaveText(EMPTY);
	// The focus is not dropped on the page: the section's heading has it.
	await expect(
		section(page).getByRole("heading", { name: "Saved hands" }),
	).toBeFocused();
	// A screen reader is told which hand went, and how many are left.
	await expect(section(page).getByRole("status")).toHaveText(
		`Hand deleted: ${nameNow}. No saved hands left.`,
	);
	expect(await onServer(publicId)).toBe(false);
	expect(await storedTokens(page)).toEqual({});
	expect(await storedSummaries(page)).toEqual({});

	// The edit token, in everything the page sent and said: in no address,
	// in no log, over HTTP only in the save that gave the hand its token (the
	// page makes it, issue #129), and over the live connection only in the
	// two calls that need it.
	for (const address of sent.addresses)
		expect(address).not.toContain(editToken);
	const withToken = sent.bodies.filter(({ body }) => body.includes(editToken));
	expect(
		withToken.map(({ address, body }) => [address, JSON.parse(body).path]),
	).toEqual([[`${BACKEND}/api/action`, "hands:create"]]);
	// In that save, it is the `editToken` argument and nothing else: once in
	// the text, not in the record, and gone from the call without it.
	const [create] = withToken;
	expect(create.body.split(editToken)).toHaveLength(2);
	const call = JSON.parse(create.body) as {
		args: { editToken?: unknown; record?: unknown }[];
	};
	expect(call.args).toHaveLength(1);
	const { editToken: argument, ...rest } = call.args[0];
	expect(argument).toBe(editToken);
	expect(JSON.stringify(call.args[0].record)).not.toContain(editToken);
	expect(JSON.stringify({ ...call, args: [rest] })).not.toContain(editToken);
	for (const log of sent.logs) expect(log).not.toContain(editToken);
	const carriers = sent.frames
		.filter((frame) => frame.includes(editToken))
		.map((frame) => (JSON.parse(frame) as { udfPath: string }).udfPath);
	expect(carriers).toEqual(["hands:update", "hands:remove"]);
	// The summaries never held it either.
	expect(JSON.stringify([saved, edited, confirmed])).not.toContain(editToken);
});

test("hands in storage with no summary, as every hand saved before the list existed, are listed with their titles from one read each, and a later visit asks nothing", async ({
	page,
	context,
}) => {
	const errors = errorsOf(page);
	const older = await saveDirectly(mtt);
	const newer = await saveDirectly(cash);
	// The stored shape before this change: tokens, and nothing else.
	await store(context, {
		tokens: {
			[older.publicId]: older.editToken,
			[newer.publicId]: newer.editToken,
		},
	});
	const reads = readsOf(page);
	await openStart(page);
	// The hand saved last is first, and both have their words.
	await expect(titles(page)).toHaveText([CASH_TITLE, MTT_TITLE]);
	await expect(rows(page).nth(0)).toHaveAttribute(
		"data-saved-hand",
		newer.publicId,
	);
	await expect(
		row(page, newer.publicId).getByRole("img", { name: "Queen of hearts" }),
	).toBeVisible();
	await expect(row(page, older.publicId).locator("[data-open]")).toContainText(
		MTT_DETAIL,
	);
	// One read each, by public id alone.
	expect(reads.map((body) => JSON.parse(body))).toEqual(
		expect.arrayContaining(
			[newer, older].map(({ publicId }) => ({
				path: "hands:get",
				format: "convex_encoded_json",
				args: [{ publicId }],
			})),
		),
	);
	expect(reads).toHaveLength(2);
	// Kept: the tokens as they were, and a summary beside each, dated by the
	// server.
	expect(await storedTokens(page)).toEqual({
		[older.publicId]: older.editToken,
		[newer.publicId]: newer.editToken,
	});
	const summaries = await storedSummaries(page);
	expect(Object.keys(summaries).sort()).toEqual(
		[older.publicId, newer.publicId].sort(),
	);
	expect(summaries[newer.publicId]).toMatchObject({
		title: CASH_TITLE,
		cards: ["Qh", "Jh"],
		detail: "PokerStars · 5 players",
	});
	expect(summaries[newer.publicId].savedAt).toBeGreaterThan(
		summaries[older.publicId].savedAt,
	);

	// A later visit draws the same list and asks the server nothing.
	await page.reload();
	await expect(page.getByRole("main")).toHaveAttribute("data-ready", "true");
	await expect(titles(page)).toHaveText([CASH_TITLE, MTT_TITLE]);
	await wordmark(page).click();
	await expect(titles(page)).toHaveText([CASH_TITLE, MTT_TITLE]);
	expect(reads).toHaveLength(2);
	expect(errors).toEqual([]);
});

/** The scripts the page loaded for the list of hands, its dialogs and the save. */
function listScriptsOf(page: Page) {
	const scripts: string[] = [];
	page.on("request", (request) => {
		const { pathname } = new URL(request.url());
		if (/\/(saved-list|saved-hands|share|person-check)\.tsx?$/.test(pathname))
			scripts.push(pathname.split("/").at(-1) ?? "");
	});
	return scripts;
}

test("a browser with no saved hands sees the empty state, and loads none of the list's script", async ({
	page,
}) => {
	const errors = errorsOf(page);
	const reads = readsOf(page);
	const scripts = listScriptsOf(page);
	await openStart(page);
	await expect(section(page)).toHaveAttribute("data-saved", "empty");
	// A heading and a sentence, and nothing else: no row, no control.
	await expect(section(page).locator("h2, p, li, button, a")).toHaveText([
		"Saved hands",
		EMPTY,
	]);
	await expect(rows(page)).toHaveCount(0);
	// It stands under the two choices, 24px down.
	const tile = await way(page, "Build a hand").boundingBox();
	const heading = await section(page).getByRole("heading").boundingBox();
	if (!tile || !heading) throw new Error("the page is not drawn");
	expect(heading.y - (tile.y + tile.height)).toBe(24);
	expect(reads).toEqual([]);
	expect(errors).toEqual([]);
	// The list, the delete dialog and the share dialog are for a browser
	// that holds a hand: this one loaded none of them (the tests run the
	// dev server, which serves each module by its own address).
	expect(scripts).toEqual([]);

	// A hand saved in another tab, as this app saves one (its words, then
	// its token): the list's script comes then, and the list with it, with
	// no reload.
	const other = await page.context().newPage();
	await other.goto("/replay");
	const saved = fakeHands(1);
	await other.evaluate(
		([tokensKey, summariesKey, tokens, summaries]) => {
			localStorage.setItem(summariesKey, summaries);
			localStorage.setItem(tokensKey, tokens);
		},
		[
			TOKENS,
			SUMMARIES,
			JSON.stringify(saved.tokens),
			JSON.stringify(saved.summaries),
		],
	);
	await expect(section(page)).toHaveAttribute("data-saved", "list");
	await expect(titles(page)).toHaveText([KINDS[0].title]);
	expect(scripts).toEqual(
		expect.arrayContaining(["saved-list.tsx", "share.tsx"]),
	);
	// The hand was listed from its summary: the server was asked nothing.
	expect(reads).toEqual([]);
	expect(errors).toEqual([]);
	await other.close();
});

for (const [what, raw] of [
	["text that isn't JSON", { tokens: "not json", summaries: "{{" }],
	["a list", { tokens: '["a","b"]', summaries: "[1,2]" }],
	["null", { tokens: "null", summaries: "null" }],
	[
		"an object of other things",
		{ tokens: '{"a":1,"b":{"token":"x"},"c":null}', summaries: '{"a":"b"}' },
	],
	[
		// Members of every object: looked up on one, they answer for a key
		// nobody stored a hand under.
		"keys named __proto__, constructor and toString",
		{
			tokens: '{"__proto__":"x","constructor":"x","toString":"x"}',
			summaries:
				'{"__proto__":{"title":"t","detail":"","savedAt":1,"checkedAt":1},"constructor":5}',
		},
	],
	["the key __proto__ alone", { tokens: '{"__proto__":"x"}' }],
	[
		"text under keys that are no hand's id",
		{ tokens: '{"x":"y","hand":"token","":"t"}', summaries: '{"x":{}}' },
	],
] as const)
	test(`storage that holds ${what} under the keys shows the empty state, and nothing throws`, async ({
		page,
		context,
	}) => {
		const errors = errorsOf(page);
		const reads = readsOf(page);
		await store(context, { raw });
		await openStart(page);
		await expect(section(page)).toHaveAttribute("data-saved", "empty");
		await expect(section(page).locator("p").first()).toHaveText(EMPTY);
		await expect(rows(page)).toHaveCount(0);
		// The two choices are as ever.
		await expect(startScreen(page)).toBeVisible();
		await expect(way(page, "Replay a hand history")).toBeVisible();
		await expect(way(page, "Build a hand")).toBeVisible();
		// Nothing in it is a hand, so the server is asked about nothing.
		expect(reads).toEqual([]);
		expect(errors).toEqual([]);
	});

// The names every object answers to: `{}["constructor"]` is a function and
// `{}["__proto__"]` an object, for a key nobody stored.
const MEMBERS = [
	"__proto__",
	"constructor",
	"toString",
	"hasOwnProperty",
	"valueOf",
];

test("keys named like what every object has are no hands: the hands beside them are listed, their pages say not found, and nothing throws or is written", async ({
	page,
	context,
}) => {
	const errors = errorsOf(page);
	const { tokens, summaries } = fakeHands(2);
	const junk = (value: unknown) =>
		MEMBERS.map((name) => `${JSON.stringify(name)}:${JSON.stringify(value)}`);
	const whole = (entries: Record<string, unknown>) =>
		Object.entries(entries).map(
			([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`,
		);
	// The junk first and last, around the two hands, under both keys.
	const raw = {
		tokens: `{${[...junk("x"), ...whole(tokens), '"__proto__":"again"'].join(",")}}`,
		summaries: `{${[...junk(summaries[fakeId(0)]), ...whole(summaries)].join(",")}}`,
	};
	await store(context, { raw });
	const reads = readsOf(page);
	await openStart(page);
	// The start screen, with its two choices and the two hands.
	await expect(startScreen(page)).toBeVisible();
	await expect(way(page, "Replay a hand history")).toBeVisible();
	await expect(way(page, "Build a hand")).toBeVisible();
	await expect(section(page)).toHaveAttribute("data-saved", "list");
	await expect(titles(page)).toHaveText([KINDS[0].title, KINDS[1].title]);
	await expect(rows(page).nth(0)).toHaveAttribute("data-saved-hand", fakeId(0));
	await expect(rows(page).nth(1)).toHaveAttribute("data-saved-hand", fakeId(1));
	await expect(page.getByText("Something went wrong")).toHaveCount(0);
	const before = await storedText(page);
	expect(before).toEqual([raw.tokens, raw.summaries]);

	// The pages that ask for a hand's token by its id, at each name: no
	// token, so no Delete, no Edit and no editor, and nothing forgotten.
	for (const name of MEMBERS) {
		await page.goto(`/h/${name}`);
		await expect(
			page.getByRole("heading", { name: "Hand not found" }),
		).toBeVisible();
		await expect(page.getByRole("button", { name: "Delete" })).toHaveCount(0);
		await expect(page.getByRole("link", { name: "Edit" })).toHaveCount(0);
		await page.goto(`/h/${name}/edit`);
		await expect(
			page.getByRole("heading", { name: "Hand not found" }),
		).toBeVisible();
		await expect(editor(page)).toHaveCount(0);
	}
	expect(await storedText(page)).toEqual(before);
	expect(errors).toEqual([]);

	// Back on the start screen, a delete from the list writes both keys
	// back: the junk stays as keys, and the other hand stays listed.
	await wordmark(page).click();
	await expect(rows(page)).toHaveCount(2);
	await parts(row(page, fakeId(0))).remove.click();
	await page
		.getByRole("dialog", { name: "Delete this hand?" })
		.getByRole("button", { name: "Delete hand" })
		.click();
	await expect(titles(page)).toHaveText([KINDS[1].title]);
	// Read in the page: an object with a key named `__proto__` doesn't come
	// back from it whole.
	const [tokensAfter, summariesAfter] = await page.evaluate(
		(keys) =>
			keys.map((key) =>
				Object.entries(JSON.parse(localStorage.getItem(key) ?? "{}")),
			),
		[TOKENS, SUMMARIES],
	);
	expect(tokensAfter).toEqual([
		["__proto__", "again"],
		...MEMBERS.slice(1).map((name) => [name, "x"]),
		[fakeId(1), fakeToken(1)],
	]);
	expect(summariesAfter).toEqual([[fakeId(1), summaries[fakeId(1)]]]);
	await page.reload();
	await expect(titles(page)).toHaveText([KINDS[1].title]);
	// The summaries were fresh: nothing was asked about, the junk least of all.
	expect(reads).toEqual([]);
	// The one thing logged is the server's refusal of that delete (it has
	// no such hand), which the backend's client writes to the console.
	expect(
		errors.filter((error) => !error.includes("[CONVEX M(hands:remove)]")),
	).toEqual([]);
	expect(errors).toHaveLength(1);
});

test("a hand whose stored summary is something else is listed as a saved hand, with its actions, and gets its words from the server; nothing throws", async ({
	page,
	context,
}) => {
	const errors = errorsOf(page);
	const fine = { title: "t", detail: "d", savedAt: 1, checkedAt: 1 };
	// One hand for each thing found where its summary should be.
	const BAD: unknown[] = [
		7,
		"text",
		[1, 2],
		{ ...fine, title: 5 },
		{ ...fine, title: "" },
		// A time no date can hold: asking such a date for its text throws.
		{ ...fine, savedAt: 1e300 },
		{ ...fine, savedAt: "yesterday" },
		{ ...fine, savedAt: null },
		{ ...fine, checkedAt: -1e300 },
	];
	const tokens: Record<string, string> = {};
	const summaries: Record<string, unknown> = {};
	BAD.forEach((bad, n) => {
		tokens[fakeId(n)] = fakeToken(n);
		summaries[fakeId(n)] = bad;
	});
	await store(context, {
		raw: {
			tokens: JSON.stringify(tokens),
			summaries: JSON.stringify(summaries),
		},
	});
	// The server's answers wait until the rows have been looked at.
	let answer = () => {};
	const held = new Promise<void>((resolve) => {
		answer = resolve;
	});
	const asked = await answerReads(page, () => ({
		hand: { record: cash, updatedAt: 1_700_000_000_000 },
	}));
	await page.route(`${BACKEND}/api/query`, async (route) => {
		if (route.request().method() === "POST") await held;
		await route.fallback();
	});
	await openStart(page);
	// Every hand has its row, with what stands for a title and all it can do.
	await expect(startScreen(page)).toBeVisible();
	await expect(way(page, "Build a hand")).toBeVisible();
	await expect(titles(page)).toHaveText(BAD.map(() => "Saved hand"));
	await expect(page.getByText("Something went wrong")).toHaveCount(0);
	for (const [n] of BAD.entries()) {
		const { open, edit, copy, remove } = parts(row(page, fakeId(n)));
		await expect(open).toHaveText("Saved handLoading its details…");
		await expect(open).toHaveAttribute("href", `/h/${fakeId(n)}`);
		await expect(open.locator("time")).toHaveCount(0);
		await expect(edit).toHaveAttribute("href", `/h/${fakeId(n)}/edit`);
		await expect(copy).toBeEnabled();
		await expect(remove).toBeEnabled();
	}
	expect(await storedTokens(page)).toEqual(tokens);
	expect(errors).toEqual([]);

	// The server's answers: each row gets its words, and what is kept now is
	// a summary.
	answer();
	await expect(titles(page)).toHaveText(BAD.map(() => CASH_TITLE));
	expect([...asked].sort()).toEqual(BAD.map((_, n) => fakeId(n)));
	const kept = await storedSummaries(page);
	for (const [n] of BAD.entries())
		expect(kept[fakeId(n)]).toMatchObject({
			title: CASH_TITLE,
			savedAt: 1_700_000_000_000,
		});
	expect(await storedTokens(page)).toEqual(tokens);
	await page.reload();
	await expect(titles(page)).toHaveText(BAD.map(() => CASH_TITLE));
	expect(asked).toHaveLength(BAD.length);
	expect(errors).toEqual([]);
});

test("where the browser refuses storage the start screen shows the empty state, and nothing throws", async ({
	page,
	context,
}) => {
	const errors = errorsOf(page);
	// Reading `localStorage` itself throws, as it does where a browser blocks
	// a site's data.
	await context.addInitScript(() =>
		Object.defineProperty(window, "localStorage", {
			get() {
				throw new DOMException("Access is denied.", "SecurityError");
			},
		}),
	);
	await openStart(page);
	expect(
		await page.evaluate(() => {
			try {
				return typeof localStorage;
			} catch (error) {
				return (error as Error).name;
			}
		}),
	).toBe("SecurityError");
	await expect(section(page)).toHaveAttribute("data-saved", "empty");
	await expect(section(page).locator("p").first()).toHaveText(EMPTY);
	await expect(way(page, "Replay a hand history")).toBeVisible();
	expect(errors).toEqual([]);
});

test("a hand the server no longer has leaves the list quietly, and the hand beside it stays and is brought up to date", async ({
	page,
	context,
}) => {
	const errors = errorsOf(page);
	const gone = await saveDirectly(mtt);
	const kept = await saveDirectly(cash);
	// Deleted on the server, as the owner does in the dashboard: this
	// browser still holds its token and its words.
	await removeDirectly(gone);
	const then = Date.now() - 2 * DAY;
	await store(context, {
		tokens: {
			[gone.publicId]: gone.editToken,
			[kept.publicId]: kept.editToken,
		},
		summaries: {
			[gone.publicId]: {
				title: "The deleted hand",
				detail: "9 players",
				savedAt: then + 1,
				checkedAt: then,
			},
			[kept.publicId]: {
				title: "An old title",
				detail: "5 players",
				savedAt: then,
				checkedAt: then,
			},
		},
	});
	const reads = readsOf(page);
	await openStart(page);
	// The hand that is gone leaves; the other gets the words the server has.
	await expect(titles(page)).toHaveText([CASH_TITLE]);
	await expect(rows(page)).toHaveCount(1);
	await expect(row(page, gone.publicId)).toHaveCount(0);
	// Quietly: no message, no dialog, no error.
	await expect(page.getByRole("alert")).toHaveCount(0);
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(section(page).getByRole("status")).toHaveText("");
	await expect(section(page).locator("p").first()).toHaveText(WITH_HANDS);
	expect(await storedTokens(page)).toEqual({ [kept.publicId]: kept.editToken });
	expect(Object.keys(await storedSummaries(page))).toEqual([kept.publicId]);
	expect(reads).toHaveLength(2);
	// Confirmed now: the next visit asks nothing.
	await page.reload();
	await expect(titles(page)).toHaveText([CASH_TITLE]);
	expect(reads).toHaveLength(2);
	expect(errors).toEqual([]);
});

const NOT_READ: [string, Answer][] = [
	["the request fails", "abort"],
	["the server answers with an error", { status: 500, body: "Server Error" }],
	[
		"the query itself fails",
		{
			status: 200,
			body: JSON.stringify({ status: "error", errorMessage: "It broke." }),
		},
	],
	["the answer isn't JSON", { status: 200, body: "<html>Sign in</html>" }],
	[
		"the answer isn't a hand",
		{ status: 200, body: JSON.stringify({ status: "success", value: 5 }) },
	],
	[
		"the answer has no value",
		{ status: 200, body: JSON.stringify({ status: "success" }) },
	],
];
for (const [what, answer] of NOT_READ)
	test(`a hand that couldn't be read is never dropped: when ${what}, both rows and both tokens stay`, async ({
		page,
		context,
	}) => {
		const then = Date.now() - 2 * DAY;
		// One hand with a summary that is due to be confirmed, one with none.
		const [due, bare] = [fakeId(1), fakeId(2)];
		await store(context, {
			tokens: { [due]: fakeToken(1), [bare]: fakeToken(2) },
			summaries: {
				[due]: {
					title: "Confirmed two days ago",
					detail: "6 players",
					savedAt: then,
					checkedAt: then,
				},
			},
		});
		const asked = await answerReads(page, () => answer);
		await openStart(page);
		// The hand with no summary says so, in the row; the other is as it was.
		const unread = row(page, bare);
		await expect(unread.locator("[data-open]")).toHaveText(
			"Saved handIts details couldn't be loaded. The hand is still saved.",
		);
		await expect(titles(page)).toHaveText([
			"Confirmed two days ago",
			"Saved hand",
		]);
		expect(asked.sort()).toEqual([due, bare].sort());
		await expect(page.getByRole("alert")).toHaveCount(0);
		// Nothing was forgotten: both tokens, and the summary there was.
		expect(await storedTokens(page)).toEqual({
			[due]: fakeToken(1),
			[bare]: fakeToken(2),
		});
		expect((await storedSummaries(page))[due].checkedAt).toBe(then);
		// Its actions need only the id and the token, so they are all there.
		const { open, edit, copy, remove } = parts(unread);
		await expect(open).toHaveAttribute("href", `/h/${bare}`);
		await expect(edit).toHaveAttribute("href", `/h/${bare}/edit`);
		// It has no words of its own, so it is named by its place in the list.
		await expect(open).toHaveAccessibleName(
			"Saved hand, number 2 in the list. Its details couldn't be loaded. The hand is still saved.",
		);
		await expect(edit).toHaveAccessibleName(
			"Edit Saved hand, number 2 in the list",
		);
		await expect(copy).toHaveAccessibleName(
			"Copy the link to Saved hand, number 2 in the list",
		);
		await expect(remove).toHaveAccessibleName(
			"Delete Saved hand, number 2 in the list",
		);
		await expect(copy).toBeEnabled();
		await expect(remove).toBeEnabled();

		// On a later visit, with the server answering, both are read.
		await page.unroute(`${BACKEND}/api/query`);
		const again = await answerReads(page, () => ({
			hand: { record: cash, updatedAt: then },
		}));
		await page.reload();
		await expect(titles(page)).toHaveText([CASH_TITLE, CASH_TITLE]);
		expect(again.sort()).toEqual([due, bare].sort());
	});

test("the server's own answer that there is no such hand is what forgets it, and a hand from a newer version of the app stays", async ({
	page,
	context,
}) => {
	const [gone, later, fine] = [fakeId(1), fakeId(2), fakeId(3)];
	await store(context, {
		tokens: {
			[gone]: fakeToken(1),
			[later]: fakeToken(2),
			[fine]: fakeToken(3),
		},
	});
	await answerReads(page, (publicId) => ({
		hand:
			publicId === gone
				? null
				: {
						record:
							publicId === later
								? ({ ...mtt, version: 3 } as unknown as HandRecord)
								: mtt,
						updatedAt: 1_700_000_000_000,
					},
	}));
	await openStart(page);
	await expect(titles(page)).toHaveText([MTT_TITLE, "Saved hand"]);
	await expect(row(page, later).locator("[data-open]")).toHaveText(
		"Saved handReload the page to see its details.",
	);
	expect(await storedTokens(page)).toEqual({
		[later]: fakeToken(2),
		[fine]: fakeToken(3),
	});
});

test("only the rows on screen are asked about: 10 reads for 60 hands with no summaries, the rest at Show all, and none on the next visit", async ({
	page,
	context,
}) => {
	const { tokens } = fakeHands(60);
	await store(context, { tokens });
	const asked = await answerReads(page, (publicId) => ({
		hand: {
			record: cash,
			// Hand 0 is the newest.
			updatedAt: 1_700_000_000_000 - Number(publicId.slice(4)) * 1000,
		},
	}));
	await openStart(page);
	await expect(rows(page)).toHaveCount(10);
	await expect(titles(page)).toHaveText(Array(10).fill(CASH_TITLE));
	// The ten on screen: the ten saved last.
	expect([...asked].sort()).toEqual(
		Array.from({ length: 10 }, (_, n) => fakeId(n)),
	);
	await expect(showAll(page)).toHaveText("Show all 60 hands");

	// The same visit again: the ten are kept, and nothing is asked.
	await page.reload();
	await expect(titles(page)).toHaveText(Array(10).fill(CASH_TITLE));
	expect(asked).toHaveLength(10);

	// Show all: the other fifty, once each.
	await showAll(page).click();
	await expect(rows(page)).toHaveCount(60);
	await expect(titles(page)).toHaveText(Array(60).fill(CASH_TITLE));
	expect([...asked].sort()).toEqual(
		Array.from({ length: 60 }, (_, n) => fakeId(n)),
	);
	await expect(showAll(page)).toHaveCount(0);
	await page.reload();
	await expect(titles(page)).toHaveText(Array(10).fill(CASH_TITLE));
	expect(asked).toHaveLength(60);
});

test("a summary the server confirmed less than a day ago is not asked about, and one confirmed longer ago is, once", async ({
	page,
	context,
}) => {
	const now = Date.now();
	const summary = (title: string, checkedAt: number): Summary => ({
		title,
		detail: "6 players",
		savedAt: now - 3 * DAY,
		checkedAt,
	});
	const [fresh, due] = [fakeId(1), fakeId(2)];
	await store(context, {
		tokens: { [fresh]: fakeToken(1), [due]: fakeToken(2) },
		summaries: {
			[fresh]: summary("Confirmed an hour ago", now - DAY / 24),
			[due]: summary("Confirmed two days ago", now - 2 * DAY),
		},
	});
	const asked = await answerReads(page, () => ({
		hand: { record: cash, updatedAt: now - 3 * DAY },
	}));
	await openStart(page);
	await expect(titles(page)).toHaveText([CASH_TITLE, "Confirmed an hour ago"]);
	expect(asked).toEqual([due]);
	expect((await storedSummaries(page))[due].checkedAt).toBeGreaterThanOrEqual(
		now,
	);
	await page.reload();
	await expect(titles(page)).toHaveText([CASH_TITLE, "Confirmed an hour ago"]);
	expect(asked).toEqual([due]);
});

/**
 * A record's content key as the page makes it (`contentOf`, issue #164): the
 * SHA-256, in hex, of its JSON with every object's keys sorted.
 */
function contentKey(record: HandRecord) {
	const sorted = (x: unknown): unknown =>
		Array.isArray(x)
			? x.map(sorted)
			: typeof x === "object" && x !== null
				? Object.fromEntries(
						Object.keys(x)
							.sort()
							.map((k) => [k, sorted((x as Record<string, unknown>)[k])]),
					)
				: x;
	return createHash("sha256")
		.update(JSON.stringify(sorted(record)))
		.digest("hex");
}

test("a summary asked about again keeps its content key only while the server has the record it was saved as (#178's review, R1)", async ({
	page,
	context,
}) => {
	const now = Date.now();
	const key = contentKey(mtt);
	const [same, edited] = [fakeId(1), fakeId(2)];
	const summary: Summary = {
		title: MTT_TITLE,
		detail: MTT_DETAIL,
		savedAt: now - 3 * DAY,
		checkedAt: now - 2 * DAY,
		content: key,
	};
	await store(context, {
		tokens: { [same]: fakeToken(1), [edited]: fakeToken(2) },
		summaries: { [same]: summary, [edited]: summary },
	});
	// Both were saved from `mtt`; one has been edited into `cash` since, in a
	// way this browser never heard of.
	const asked = await answerReads(page, (publicId) => ({
		hand:
			publicId === edited
				? { record: cash, updatedAt: now - DAY }
				: { record: mtt, updatedAt: now - 2 * DAY },
	}));
	await openStart(page);
	await expect(titles(page)).toHaveText([CASH_TITLE, MTT_TITLE]);
	expect([...asked].sort()).toEqual([same, edited]);
	const after = await storedSummaries(page);
	expect(after[same].content).toBe(key);
	expect(after[edited].content).toBeUndefined();
});

test("a row followed to a hand that is gone is not in the list on the way back", async ({
	page,
	context,
}) => {
	// A hand the server never had, with a summary confirmed just now, so
	// the list itself has no reason to ask about it.
	await store(context, fakeHands(1));
	await openStart(page);
	await expect(rows(page)).toHaveCount(1);
	await parts(row(page, fakeId(0))).open.click();
	await expect(
		page.getByRole("heading", { name: "Hand not found" }),
	).toBeVisible();
	await wordmark(page).click();
	await expect(section(page)).toHaveAttribute("data-saved", "empty");
	expect(await storedTokens(page)).toEqual({});
});

test("a hand deleted, saved or edited in another tab changes an open start screen at once, with no reload", async ({
	page,
	context,
}) => {
	const first = await saveDirectly(mtt);
	const second = await saveDirectly(cash);
	await store(context, { tokens: { [first.publicId]: first.editToken } });
	await openStart(page);
	await expect(titles(page)).toHaveText([MTT_TITLE]);

	// Deleted in another tab, on the saved hand's page.
	const other = await context.newPage();
	await other.goto(`/h/${first.publicId}`);
	await expect(table(other)).toHaveAttribute("data-step", "0");
	await other.getByRole("button", { name: "Delete" }).click();
	await other
		.getByRole("dialog", { name: "Delete this hand?" })
		.getByRole("button", { name: "Delete hand" })
		.click();
	await expect(
		other.getByRole("heading", { name: "Hand not found" }),
	).toBeVisible();
	await expect(section(page)).toHaveAttribute("data-saved", "empty");
	await expect(rows(page)).toHaveCount(0);

	// Saved in another tab that still runs the app as it was: it writes the
	// token and nothing else. The row appears, and gets its words.
	await other.evaluate(
		([key, publicId, editToken]) =>
			localStorage.setItem(key, JSON.stringify({ [publicId]: editToken })),
		[TOKENS, second.publicId, second.editToken],
	);
	await expect(section(page)).toHaveAttribute("data-saved", "list");
	await expect(titles(page)).toHaveText([CASH_TITLE]);

	// Edited in another tab: the summary it keeps is the row's words.
	await other.evaluate(
		([key, publicId]) => {
			const summaries = JSON.parse(localStorage.getItem(key) ?? "{}");
			summaries[publicId].title = "Edited in the other tab";
			localStorage.setItem(key, JSON.stringify(summaries));
		},
		[SUMMARIES, second.publicId],
	);
	await expect(titles(page)).toHaveText(["Edited in the other tab"]);
	await other.close();
});

test("where the browser won't let the page write to the clipboard, Copy link shows the link selected, to copy by hand", async ({
	page,
	context,
	baseURL,
}) => {
	await store(context, fakeHands(3));
	await context.addInitScript(() => {
		navigator.clipboard.writeText = () =>
			Promise.reject(new DOMException("Write permission denied."));
	});
	await page.setViewportSize({ width: 360, height: 740 });
	await openStart(page);
	const line = row(page, fakeId(1));
	const { copy } = parts(line);
	await copy.click();
	const field = line.getByRole("textbox");
	const link = `${baseURL}/h/${fakeId(1)}`;
	await expect(field).toHaveValue(link);
	await expect(field).toBeFocused();
	await expect(field).toHaveAttribute("readonly", "");
	expect(
		await field.evaluate((input: HTMLInputElement) =>
			input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0),
		),
	).toBe(link);
	await expect(line).toContainText("Selected: press Ctrl+C or ⌘C to copy");
	// It didn't copy, and doesn't say it did.
	await expect(copy).toHaveText("Copy link");
	await expect(section(page).getByRole("status")).toHaveText(
		/^The link is selected, press Ctrl\+C or ⌘C to copy: /,
	);
	// Only that row has the field, and the page is no wider for it.
	await expect(section(page).getByRole("textbox")).toHaveCount(1);
	await fitsThePage(page, 360);
});

test("a delete the server fails keeps the row, the token and the summary, and says so in the dialog, where the focus stays", async ({
	page,
	context,
}) => {
	await store(context, fakeHands(3));
	const seen = await failRemoves(page, "error");
	await openStart(page);
	await expect(rows(page)).toHaveCount(3);
	const before = await storedText(page);
	const line = row(page, fakeId(1));
	await parts(line).remove.click();
	const confirm = page.getByRole("dialog", { name: "Delete this hand?" });
	const go = confirm.getByRole("button", { name: "Delete hand" });
	await go.click();
	// The dialog says the delete failed, and stays open with the focus in it.
	await expect(confirm.getByRole("alert")).toHaveText(
		"Couldn't delete the hand. Try again.",
	);
	await expect(confirm).toBeVisible();
	await expect(go).toBeEnabled();
	await expect(go).toBeFocused();
	expect(await holdsFocus(confirm)).toBe(true);
	expect(seen.removes).toBe(1);
	// Nothing was forgotten: the row, and both keys as they were.
	await expect(rows(page)).toHaveCount(3);
	await expect(line).toBeAttached();
	expect(await storedText(page)).toEqual(before);
	await expect(said(page)).toHaveText("");

	// Again, by keyboard, from where the focus is: the same answer, the same
	// alert, nothing lost.
	await page.keyboard.press("Enter");
	await expect.poll(() => seen.removes).toBe(2);
	await expect(confirm.getByRole("alert")).toHaveText(
		"Couldn't delete the hand. Try again.",
	);
	await expect(go).toBeFocused();
	expect(await storedText(page)).toEqual(before);

	// Cancel: the row is there, with the focus back on its Delete, and a
	// dialog opened again starts with no alert.
	await confirm.getByRole("button", { name: "Cancel" }).click();
	await expect(confirm).toBeHidden();
	await expect(parts(line).remove).toBeFocused();
	await expect(rows(page)).toHaveCount(3);
	await parts(line).remove.click();
	await expect(confirm).toBeVisible();
	await expect(confirm.getByRole("alert")).toHaveCount(0);
	// On a later visit the hand is still listed.
	await page.reload();
	await expect(rows(page)).toHaveCount(3);
	expect(await storedText(page)).toEqual(before);
});

test("a delete that gets no answer, the connection having dropped, forgets nothing: the row, the token and the summary stay while the dialog waits", async ({
	page,
	context,
}) => {
	await store(context, fakeHands(3));
	const seen = await failRemoves(page, "drop");
	await openStart(page);
	await expect(rows(page)).toHaveCount(3);
	const before = await storedText(page);
	const line = row(page, fakeId(1));
	await parts(line).remove.click();
	const confirm = page.getByRole("dialog", { name: "Delete this hand?" });
	await confirm.getByRole("button", { name: "Delete hand" }).click();
	// The delete was sent and the connection went with it; the page tries
	// to connect again and can't.
	await expect.poll(() => seen.removes).toBe(1);
	await expect.poll(() => seen.refused, { timeout: 30_000 }).toBeGreaterThan(0);
	// The dialog is still waiting, with the focus in it, and nothing is
	// forgotten for an answer that hasn't come.
	await expect(confirm).toBeVisible();
	const waiting = confirm.getByRole("button", { name: "Deleting…" });
	await expect(waiting).toBeDisabled();
	await expect(waiting).toBeFocused();
	// Dimmed, and deaf to the pointer, as a disabled button is.
	await expect(waiting).toHaveCSS("opacity", "0.5");
	await expect(waiting).toHaveCSS("pointer-events", "none");
	await expect(confirm.getByRole("alert")).toHaveCount(0);
	expect(await holdsFocus(confirm)).toBe(true);
	// Pressing it again sends nothing more.
	await page.keyboard.press("Enter");
	expect(seen.removes).toBe(1);
	await expect(rows(page)).toHaveCount(3);
	await expect(line).toBeAttached();
	expect(await storedText(page)).toEqual(before);
	await expect(said(page)).toHaveText("");
});

test("on the saved hand's page a delete the server fails keeps the hand and its token, and says so in the dialog, where the focus stays", async ({
	page,
	context,
}) => {
	const hand = await saveDirectly(cash);
	await store(context, { tokens: { [hand.publicId]: hand.editToken } });
	const seen = await failRemoves(page, "error");
	await page.goto(`/h/${hand.publicId}`);
	await expect(table(page)).toHaveAttribute("data-step", "0");
	const before = await storedText(page);
	const remove = page.getByRole("button", { name: "Delete" });
	await remove.click();
	const confirm = page.getByRole("dialog", { name: "Delete this hand?" });
	const go = confirm.getByRole("button", { name: "Delete hand" });
	await go.click();
	await expect(confirm.getByRole("alert")).toHaveText(
		"Couldn't delete the hand. Try again.",
	);
	await expect(confirm).toBeVisible();
	await expect(go).toBeEnabled();
	await expect(go).toBeFocused();
	expect(await holdsFocus(confirm)).toBe(true);
	expect(seen.removes).toBe(1);
	// The hand is on the server and on the page, and the token in the browser.
	expect(await onServer(hand.publicId)).toBe(true);
	expect(await storedText(page)).toEqual(before);
	expect(await storedTokens(page)).toEqual({ [hand.publicId]: hand.editToken });
	await confirm.getByRole("button", { name: "Cancel" }).click();
	await expect(confirm).toBeHidden();
	await expect(remove).toBeFocused();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(
		page.getByRole("heading", { name: "Hand not found" }),
	).toHaveCount(0);
	// The start screen still lists it, and reads its words.
	await wordmark(page).click();
	await expect(titles(page)).toHaveText([CASH_TITLE]);
	expect(await storedTokens(page)).toEqual({ [hand.publicId]: hand.editToken });
});

test("rows with no words of their own are told apart by their place in the list, in the name of every control, and the names follow the list when a row leaves", async ({
	page,
	context,
}) => {
	// Twelve hands with no summary, as hands saved before the list existed.
	const { tokens } = fakeHands(12);
	await store(context, { tokens });
	// Their reads wait, then fail: the rows stay without words.
	let fail = () => {};
	const held = new Promise<void>((resolve) => {
		fail = resolve;
	});
	await answerReads(page, () => "abort");
	await page.route(`${BACKEND}/api/query`, async (route) => {
		if (route.request().method() === "POST") await held;
		await route.fallback();
	});
	await openStart(page);
	await expect(rows(page)).toHaveCount(10);
	/** The accessible name of every link and button in the section. */
	const names = () =>
		section(page)
			.getByRole("link")
			.or(section(page).getByRole("button"))
			.evaluateAll((controls) =>
				controls.map(
					(control) =>
						control.getAttribute("aria-label") ?? control.textContent ?? "",
				),
			);
	const expected = (line: string, count = 10) => [
		...Array.from({ length: count }, (_, n) => {
			const name = `Saved hand, number ${n + 1} in the list`;
			return [
				`${name}. ${line}`,
				`Edit ${name}`,
				`Copy the link to ${name}`,
				`Delete ${name}`,
			];
		}).flat(),
		"Show all 12 hands",
	];
	// While they load: 41 controls, 41 names.
	const loading = await names();
	expect(loading).toEqual(expected("Loading its details…"));
	expect(new Set(loading).size).toBe(41);
	// What is on the screen is as it was: the same words in every such row.
	await expect(titles(page)).toHaveText(Array(10).fill("Saved hand"));
	await expect(rows(page).nth(2).locator("[data-open]")).toHaveText(
		"Saved handLoading its details…",
	);
	// The names as the browser computes them, for the third row.
	const third = parts(rows(page).nth(2));
	await expect(third.open).toHaveAccessibleName(
		"Saved hand, number 3 in the list. Loading its details…",
	);
	await expect(third.edit).toHaveAccessibleName(
		"Edit Saved hand, number 3 in the list",
	);
	await expect(third.copy).toHaveAccessibleName(
		"Copy the link to Saved hand, number 3 in the list",
	);
	await expect(third.remove).toHaveAccessibleName(
		"Delete Saved hand, number 3 in the list",
	);

	// When the reads have failed: the same, with the row's new line.
	fail();
	await expect(rows(page).nth(9).locator("[data-open]")).toHaveText(
		"Saved handIts details couldn't be loaded. The hand is still saved.",
	);
	const failed = "Its details couldn't be loaded. The hand is still saved.";
	await expect.poll(names).toEqual(expected(failed));

	// The third row is deleted (the server has no such hand, and says so):
	// the row that was fourth is the third now, and is named so.
	const fourth = await rows(page).nth(3).getAttribute("data-saved-hand");
	await third.remove.click();
	const confirm = page.getByRole("dialog", { name: "Delete this hand?" });
	await confirm.getByRole("button", { name: "Delete hand" }).click();
	await expect(rows(page).nth(2)).toHaveAttribute(
		"data-saved-hand",
		String(fourth),
	);
	await expect(section(page).getByRole("status")).toHaveText(
		"Removed from the list: Saved hand, number 3 in the list. 11 saved hands left.",
	);
	await expect(parts(rows(page).nth(2)).remove).toHaveAccessibleName(
		"Delete Saved hand, number 3 in the list",
	);
	await expect(rows(page).nth(9).locator("[data-open]")).toHaveText(
		"Saved handIts details couldn't be loaded. The hand is still saved.",
	);
	const after = await names();
	expect(after.slice(0, -1)).toEqual(expected(failed).slice(0, -1));
	expect(after.at(-1)).toBe("Show all 11 hands");
	expect(new Set(after).size).toBe(41);
	// The row now third is deleted too: the same row name, and the status
	// line still changes, so it is said again.
	await parts(rows(page).nth(2)).remove.click();
	await confirm.getByRole("button", { name: "Delete hand" }).click();
	await expect(section(page).getByRole("status")).toHaveText(
		"Removed from the list: Saved hand, number 3 in the list. 10 saved hands left.",
	);
	await expect(rows(page)).toHaveCount(10);
	await expect(showAll(page)).toHaveCount(0);
});

test.describe("with scripts off", () => {
	test.use({ javaScriptEnabled: false });

	test("the server draws no list and no empty state: the start screen is the two choices", async ({
		page,
	}) => {
		await page.goto("/");
		await expect(startScreen(page)).toBeVisible();
		await expect(way(page, "Build a hand")).toBeVisible();
		await expect(section(page)).toHaveCount(0);
		await expect(page.getByText("Saved hands")).toHaveCount(0);
	});
});

/** The two choices' boxes, as they are drawn. */
const tiles = (page: Page) =>
	Promise.all(
		["Replay a hand history", "Build a hand"].map((name) =>
			way(page, name).boundingBox(),
		),
	);

/** Records every state the section is in from before the page's first script. */
const watchStates = (context: BrowserContext) =>
	context.addInitScript(() => {
		const states: string[] = [];
		Object.assign(window, { savedStates: states });
		new MutationObserver(() => {
			const state = document
				.querySelector("[data-saved]")
				?.getAttribute("data-saved");
			if (state && states.at(-1) !== state) states.push(state);
		}).observe(document, {
			subtree: true,
			childList: true,
			attributes: true,
		});
	});
const statesSeen = (page: Page) =>
	page.evaluate(
		() => (window as unknown as { savedStates: string[] }).savedStates,
	);

for (const [width, height] of [
	[360, 740],
	[768, 1024],
	[1440, 900],
])
	test(`at ${width}px the list comes in one step under the two choices: no empty state first, the choices where the server drew them, and no hydration warning`, async ({
		browser,
		baseURL,
	}) => {
		// As the server draws it: the same page with scripts off.
		const plain = await browser.newContext({
			baseURL,
			viewport: { width, height },
			javaScriptEnabled: false,
		});
		const drawn = await plain.newPage();
		await drawn.goto("/");
		await expect(startScreen(drawn)).toBeVisible();
		const before = await tiles(drawn);
		await plain.close();

		for (const count of [0, 60]) {
			const context = await browser.newContext({
				baseURL,
				viewport: { width, height },
			});
			await store(context, fakeHands(count));
			await watchStates(context);
			const page = await context.newPage();
			const errors = errorsOf(page);
			await openStart(page);
			await expect(rows(page)).toHaveCount(Math.min(count, 10));
			// One state, from the first time the section is drawn.
			expect(await statesSeen(page)).toEqual([count ? "list" : "empty"]);
			// The two choices are where they were, and first on the screen.
			expect(await tiles(page)).toEqual(before);
			const tile = before[1];
			const top = await section(page).boundingBox();
			if (!tile || !top) throw new Error("the page is not drawn");
			expect(top.y - (tile.y + tile.height)).toBe(24);
			// React says a hydration mismatch as a console error.
			expect(errors).toEqual([]);
			await context.close();
		}
	});

/** A browser at a width and in a theme, holding `count` hands in storage. */
async function listOf(
	browser: Browser,
	baseURL: string | undefined,
	options: { count: number; width: number; theme: ThemeName },
) {
	const context = await browser.newContext({
		baseURL,
		viewport: { width: options.width, height: 740 },
	});
	await store(context, {
		...fakeHands(options.count),
		theme: options.theme,
	});
	const page = await context.newPage();
	const reads = readsOf(page);
	await openStart(page);
	// The list's script is loaded once the page is alive, for a browser that
	// holds a hand: the rows are there a moment after.
	await expect(rows(page)).toHaveCount(Math.min(options.count, FIRST_ROWS));
	return { context, page, reads };
}

for (const theme of ["dark", "light"] as const)
	test(`with 0, 1, 3 and 60 hands in storage the start screen fits a 360px page in the ${theme} theme, and asks the server nothing`, async ({
		browser,
		baseURL,
	}) => {
		for (const count of [0, 1, 3, 60]) {
			const { context, page, reads } = await listOf(browser, baseURL, {
				count,
				width: 360,
				theme,
			});
			if (theme === "light")
				await expect(page.locator("html")).toHaveClass("light");
			else await expect(page.locator("html")).not.toHaveClass(/light/);
			await expect(page.locator("body")).toHaveCSS(
				"background-color",
				css(themes[theme].bg),
			);
			await expect(section(page)).toHaveAttribute(
				"data-saved",
				count ? "list" : "empty",
			);
			await expect(rows(page)).toHaveCount(Math.min(count, 10));
			await expect(showAll(page)).toHaveCount(count > 10 ? 1 : 0);
			await fitsThePage(page, 360);
			if (count) {
				// A row is the column's width, on the surface, with its three
				// actions on a line of their own under the words.
				const first = rows(page).first();
				const box = await first.boundingBox();
				expect([box?.x, box?.width]).toEqual([17, 326]);
				await expect(first.locator("xpath=../..")).toHaveCSS(
					"background-color",
					css(themes[theme].plate),
				);
				const { open, edit, copy, remove } = parts(first);
				const [words, ...actions] = await Promise.all(
					[open, edit, copy, remove].map((part) => part.boundingBox()),
				);
				if (!words || actions.some((action) => !action))
					throw new Error("a row is not drawn");
				for (const action of actions) {
					// 44px targets, on one line, under the words.
					expect(action?.height).toBe(44);
					expect(action?.y).toBe(actions[0]?.y);
					expect(action?.y).toBeGreaterThanOrEqual(words.y + words.height);
				}
				expect(words.height).toBeGreaterThanOrEqual(44);
				// The title in the text colour, the second line muted.
				await expect(first.locator("[data-title]")).toHaveCSS(
					"color",
					css(themes[theme].text),
				);
				await expect(open.locator("time").locator("xpath=..")).toHaveCSS(
					"color",
					css(themes[theme].muted),
				);
			}
			if (count > 10) {
				// Every row, and still no wider than the page.
				await showAll(page).click();
				await expect(rows(page)).toHaveCount(count);
				await fitsThePage(page, 360);
			}
			// Every summary is a fresh one: the visit asked the server nothing.
			expect(reads).toEqual([]);
			await context.close();
		}
	});

test("from 640px a row's actions stand at the end of the words' line", async ({
	browser,
	baseURL,
}) => {
	for (const width of [768, 1440]) {
		const { context, page } = await listOf(browser, baseURL, {
			count: 3,
			width,
			theme: "dark",
		});
		await fitsThePage(page, width);
		for (const line of await rows(page).all()) {
			const box = await line.boundingBox();
			// The column's width at both: 720px less its two 24px gutters.
			expect(box?.width).toBe(670);
			const { open, edit, copy, remove } = parts(line);
			const [words, ...actions] = await Promise.all(
				[open, edit, copy, remove].map((part) => part.boundingBox()),
			);
			if (!words || !box) throw new Error("a row is not drawn");
			let end = words.x + words.width;
			for (const action of actions) {
				if (!action) throw new Error("an action is not drawn");
				expect(action.height).toBe(44);
				// After the words, in order, inside the row.
				expect(action.x).toBeGreaterThanOrEqual(end);
				expect(action.y).toBeLessThan(words.y + words.height);
				end = action.x + action.width;
			}
			expect(end).toBeCloseTo(box.x + box.width - 12, 0);
		}
		await context.close();
	}
});

test("at 360px the list is worked by keyboard alone: each row's link and three actions in order with their focus drawn, Show all, and Delete", async ({
	browser,
	baseURL,
}) => {
	for (const theme of ["dark", "light"] as const) {
		const { context, page } = await listOf(browser, baseURL, {
			count: 60,
			width: 360,
			theme,
		});
		const focused = async (part: ReturnType<typeof row>) => {
			await expect(part).toBeFocused();
			const outline = await focusOutline(page);
			expect(outline.visible).toBe(true);
			expect(outline.drawn).toEqual([
				"solid",
				"2px",
				"2px",
				css(themes[theme].accent),
			]);
			// Whole: inside the page on both sides, and a 44px target.
			expect(outline.left).toBeGreaterThanOrEqual(0);
			expect(outline.right).toBeLessThanOrEqual(360);
			expect(outline.height).toBeGreaterThanOrEqual(44);
		};

		// Tab from the second choice: the first row's link, then its actions,
		// then the next row.
		await way(page, "Build a hand").focus();
		for (const n of [0, 1]) {
			const { open, edit, copy, remove } = parts(rows(page).nth(n));
			for (const part of [open, edit, copy, remove]) {
				await page.keyboard.press("Tab");
				await focused(part);
			}
		}
		// Every control in the list has a name of its own.
		const names = await section(page)
			.getByRole("link")
			.or(section(page).getByRole("button"))
			.evaluateAll((controls) =>
				controls.map(
					(control) =>
						control.getAttribute("aria-label") ?? control.textContent ?? "",
				),
			);
		expect(names).toHaveLength(41);
		expect(new Set(names).size).toBe(41);
		expect(names.filter((name) => /^Edit .+, saved /.test(name))).toHaveLength(
			10,
		);
		expect(
			names.filter((name) => /^Copy the link to .+, saved /.test(name)),
		).toHaveLength(10);
		expect(
			names.filter((name) => /^Delete .+, saved /.test(name)),
		).toHaveLength(10);
		const secondName = `${MTT_TITLE}, Q${HEART} Q${CLUB}, saved ${await written(
			page,
			(await storedSummaries(page))[fakeId(1)].savedAt,
		)}`;
		await expect(parts(row(page, fakeId(1))).edit).toHaveAccessibleName(
			`Edit ${secondName}`,
		);
		// The list is a list of its rows.
		await expect(section(page).getByRole("list")).toHaveCount(1);
		await expect(section(page).getByRole("listitem")).toHaveCount(10);

		// Show all, from the keyboard, is the stop after the last row's Delete;
		// pressing it puts the focus on the first row it added.
		await parts(rows(page).nth(9)).remove.focus();
		await page.keyboard.press("Tab");
		await focused(showAll(page));
		await page.keyboard.press("Enter");
		await expect(rows(page)).toHaveCount(60);
		await expect(parts(rows(page).nth(10)).open).toBeFocused();
		await expect(rows(page).nth(10)).toHaveAttribute(
			"data-saved-hand",
			fakeId(10),
		);
		await fitsThePage(page, 360);

		// Copy link, with Space.
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		const eleventh = parts(rows(page).nth(10));
		await page.keyboard.press("Tab");
		await page.keyboard.press("Tab");
		await focused(eleventh.copy);
		await page.keyboard.press("Space");
		await expect(eleventh.copy).toHaveText("Copied");
		await expect(eleventh.copy).toBeFocused();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
			`${baseURL}/h/${fakeId(10)}`,
		);
		// The button is as wide as before, so nothing in the row moved.
		expect((await eleventh.copy.boundingBox())?.width).toBe(96);
		expect((await parts(rows(page).nth(11)).copy.boundingBox())?.width).toBe(
			96,
		);

		// Delete, with Enter: the dialog, and Escape gives the focus back.
		await page.keyboard.press("Tab");
		await focused(eleventh.remove);
		await page.keyboard.press("Enter");
		const confirm = page.getByRole("dialog", { name: "Delete this hand?" });
		await expect(confirm).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(confirm).toBeHidden();
		await expect(eleventh.remove).toBeFocused();
		await expect(rows(page)).toHaveCount(60);

		// Delete hand. The server has no such hand, which is its own answer:
		// the row leaves, and the focus goes to the row that took its place.
		await page.keyboard.press("Enter");
		await confirm.getByRole("button", { name: "Delete hand" }).focus();
		await page.keyboard.press("Enter");
		await expect(rows(page)).toHaveCount(59);
		await expect(confirm).toBeHidden();
		await expect(row(page, fakeId(10))).toHaveCount(0);
		await expect(rows(page).nth(10)).toHaveAttribute(
			"data-saved-hand",
			fakeId(11),
		);
		await expect(parts(rows(page).nth(10)).open).toBeFocused();
		expect(Object.keys(await storedTokens(page))).toHaveLength(59);
		// Said for a screen reader, which the focus tells only of the next
		// row. The server had no such hand, so it doesn't say "deleted".
		await expect(section(page).getByRole("status")).toHaveText(
			/^Removed from the list: .+, saved .+\. 59 saved hands left\.$/,
		);

		// The last row deleted: the focus goes to the row now last.
		await parts(rows(page).nth(58)).remove.focus();
		await page.keyboard.press("Enter");
		await confirm.getByRole("button", { name: "Delete hand" }).focus();
		await page.keyboard.press("Enter");
		await expect(rows(page)).toHaveCount(58);
		await expect(parts(rows(page).nth(57)).open).toBeFocused();
		await expect(section(page).getByRole("status")).toHaveText(
			/^Removed from the list: .+, saved .+\. 58 saved hands left\.$/,
		);
		await context.close();
	}
});
