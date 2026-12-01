import { readFileSync } from "node:fs";
import {
	equity,
	exportGGPoker,
	exportPokerStars,
	formatAmount,
	formatRatio,
	type HandRecord,
	type ParseResult,
	parseGGPoker,
	parsePokerStars,
	replay,
	stats,
} from "@hand-replayer/engine";
import {
	buildTimeline,
	plateForm,
	themes,
	timingAt,
} from "@hand-replayer/table";
import { foldShows, foldShowsLate } from "@hand-replayer/table/fixtures";
import { expect, type Page, test } from "@playwright/test";
import { openPaste } from "./paste";

const read = (path: string) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

/** A nine-handed tournament hand: all in before the flop, two hands shown. */
const mttText = read("docs/research/samples/pokerstars_mtt.txt");
const cashText = read("docs/research/samples/pokerstars_cash.txt");
/** A four-handed GGPoker cash hand that goes to a showdown on the river. */
const ggText = read("docs/research/samples/ggpoker_cash.txt");
/** A GGPoker hand run twice, with a different winner on each board. */
const runTwiceText = read(
	"packages/engine/src/ggpoker/fixtures/run_it_twice.txt",
);
/** Three players all in before the flop, every hand shown; a fourth folds unseen. */
const threeWayText = read(
	"packages/engine/src/pokerstars/fixtures/side_pots_3way_allin.txt",
);

const only = (
	text: string,
	parse: (text: string) => ParseResult = parsePokerStars,
): HandRecord => {
	const { hands, errors } = parse(text);
	expect(errors).toEqual([]);
	expect(hands).toHaveLength(1);
	return hands[0];
};
const mtt = only(mttText);
const threeWay = only(threeWayText);
const gg = only(ggText, parseGGPoker);
const runTwice = only(runTwiceText, parseGGPoker);

/**
 * A four-handed cash hand, built in code, as the PokerStars text of it: one
 * player folds and shows ("folds [As Ks]"), one mucks at the showdown with
 * cards the summary gives, and one folds unseen.
 */
const foldShowsText = exportPokerStars(foldShows);
expect(only(foldShowsText).showdown).toEqual(foldShows.showdown);
/**
 * The same hand as GGPoker's text, where the player who folded shows after
 * the betting ("Okafor: shows [As Ks]" with the showdown's lines), and the
 * hand again with the big blind folding the turn too, so that it ends
 * without a showdown and the only `shows` line is the folded player's.
 */
const foldShowsLateText = exportGGPoker(foldShowsLate);
const foldShowsNoShowdown: HandRecord = {
	...foldShowsLate,
	actions: [
		...foldShowsLate.actions.slice(0, 14),
		{ seat: 3, street: "turn", type: "fold" },
	],
	board: { flop: ["9d", "7s", "2s"], turn: "Qc" },
	showdown: [{ seat: 2, type: "show", cards: ["As", "Ks"] }],
};
const foldShowsNoShowdownText = exportGGPoker(foldShowsNoShowdown);
expect(only(foldShowsLateText, parseGGPoker).showdown).toEqual(
	foldShowsLate.showdown,
);
expect(only(foldShowsNoShowdownText, parseGGPoker).showdown).toEqual(
	foldShowsNoShowdown.showdown,
);

const table = (page: Page) => page.locator('canvas[data-ready="true"]');
/** The seats whose cards are face up in the table's picture, in seat order. */
const faceUp = (page: Page) =>
	expect.poll(async () =>
		((await table(page).getAttribute("data-face-up")) ?? "")
			.split(" ")
			.filter(Boolean)
			.map(Number),
	);
/** The board's button that shows every hand the record knows from the deal. */
const showAllCards = (page: Page) =>
	page
		.getByRole("group", { name: "Cards and stats" })
		.getByRole("button", { name: "Show all cards" });
/** What the page says while no two hands are face up, with the way out. */
const NEEDS_TWO_HANDS =
	"Equity needs two hands face up, and cards stay face down until they were shown. Show all cards turns up every known hand from the deal.";
/** The table's picture, as the PNG of its canvas. */
const picture = (page: Page) =>
	table(page).evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
/**
 * The pot the canvas's description gives, which is the table's: `null` for
 * a step with nothing in the pot, which the description leaves out.
 */
const potIs = (page: Page, text: string | null) =>
	expect(table(page)).toHaveAccessibleName(
		text === null
			? /^(?![\s\S]*\bPot )/
			: new RegExp(`Pot ${text.replace(/[.$]/g, "\\$&")}\\.`),
	);
const cell = (page: Page, seat: number, column: string) =>
	page.locator(`tr[data-seat="${seat}"] [data-col="${column}"]`);
const streetTab = (page: Page, name: string) =>
	page
		.getByRole("group", { name: "Jump to a street" })
		.getByRole("button", { name, exact: true });

/** Puts a hand history in the paste box and opens its replay. */
async function replayHand(page: Page, text: string) {
	const box = await openPaste(page);
	await box.fill(text);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
}

/** Elements that reach past the sides of the page, described for the report. */
const tooWide = (page: Page) =>
	page.evaluate(() => {
		const width = document.documentElement.clientWidth;
		return [...document.querySelectorAll("body *")]
			.filter((element) => {
				const box = element.getBoundingClientRect();
				return box.width > 0 && (box.left < -0.5 || box.right > width + 0.5);
			})
			.map((element) => {
				const box = element.getBoundingClientRect();
				return `${element.tagName.toLowerCase()}.${element.className} ${Math.round(box.left)}–${Math.round(box.right)}`;
			});
	});

for (const [name, viewport] of [
	["360px", { width: 360, height: 740 }],
	["1280px", { width: 1280, height: 720 }],
] as const)
	test.describe(`at ${name}`, () => {
		test.use({ viewport });

		test("a pasted hand steps to the river with the engine's pot and stacks, in chips and in BB", async ({
			page,
		}) => {
			await replayHand(page, mttText);
			await expect(
				page.getByRole("heading", { name: "Tournament #999000301" }),
			).toBeVisible();

			// What the engine says the table holds once the river is dealt.
			const timeline = buildTimeline(mtt, { showCards: "known" });
			const river = timeline.frames.find(
				(f) => f.kind === "street" && f.street === "river",
			);
			if (!river) throw new Error("The hand has no river");
			const states = replay(mtt);
			const state = states[river.state];
			expect(state.street).toBe("river");
			const pot = state.pots.reduce((sum, p) => sum + p.amount, 0);
			expect(pot).toBe(17450);

			// Step there one step at a time.
			const forward = page.getByRole("button", { name: "Step forward" });
			for (let step = 1; step <= river.step; step++) {
				await forward.click();
				await expect(table(page)).toHaveAttribute("data-step", String(step));
			}
			await expect(page.getByRole("status")).toHaveText(
				`River · Step ${river.step + 1} of ${timeline.frames.length}`,
			);

			await potIs(page, formatAmount(pot, mtt));
			await potIs(page, "17,450");
			for (const player of state.players)
				await expect(cell(page, player.seat, "stack")).toHaveText(
					formatAmount(player.stack, mtt),
				);
			await expect(cell(page, 5, "stack")).toHaveText("17,137");
			await expect(cell(page, 8, "stack")).toHaveText("0");
			await expect(table(page)).toHaveAccessibleName(/river.*Pot 17,450\./);

			// The same step in big blinds.
			await page.getByRole("switch", { name: "BB" }).click();
			await potIs(page, formatAmount(pot, mtt, "bb"));
			await potIs(page, "34.9 BB");
			for (const player of state.players)
				await expect(cell(page, player.seat, "stack")).toHaveText(
					formatAmount(player.stack, mtt, "bb"),
				);
			await expect(cell(page, 5, "stack")).toHaveText("34.27 BB");
			await expect(table(page)).toHaveAccessibleName(/Pot 34\.9 BB\./);
		});

		test("cards are face down until the showdown, and the equity column is empty until then", async ({
			page,
		}) => {
			// A river showdown between seats 3 and 6; the hero, seat 2, folds
			// before the flop.
			await replayHand(page, ggText);
			const timeline = buildTimeline(gg);
			const showdown = timeline.frames.findIndex((f) => f.kind === "showdown");
			const last = timeline.frames.length - 1;
			expect(timeline.frames[showdown - 1].street).toBe("river");
			const goTo = async (step: number) => {
				await page.getByRole("slider", { name: "Step" }).fill(String(step));
				await expect(table(page)).toHaveAttribute("data-step", String(step));
			};
			const players = page.getByRole("region", { name: "Players" });
			const log = page.getByRole("region", { name: "Action log" });
			const equities = page.locator('[data-col="equity"]');

			// It is the default: nothing was switched.
			await expect(showAllCards(page)).toHaveAttribute("aria-pressed", "false");
			// Every step before the showdown: only the hero's cards are face up
			// (until the hero folds), no player has an equity, and the cells of
			// the two players whose cards the record knows are empty, like those
			// of the players it doesn't know.
			const heroFolds = timeline.frames.findIndex(
				(f) => f.kind === "action" && gg.actions[f.actions[0]].seat === 2,
			);
			for (let step = 0; step < showdown; step++) {
				await goTo(step);
				await faceUp(page).toEqual(step < heroFolds ? [2] : []);
				for (const seat of [1, 3, 5, 6]) {
					const folded = timeline.states[
						timeline.frames[step].state
					].players.find((p) => p.seat === seat)?.folded;
					await expect(cell(page, seat, "equity")).toHaveText(
						folded ? "–" : "",
					);
				}
				await expect(cell(page, 2, "equity")).toHaveText("–");
				await expect(equities.filter({ hasText: /%|unknown|…/ })).toHaveCount(
					0,
				);
				await expect(players.locator("[data-equity-line]")).toHaveText(
					NEEDS_TWO_HANDS,
				);
				// No row names a card of a hand that hasn't been shown.
				for (const name of [
					"10 of diamonds",
					"9 of diamonds",
					"Queen of hearts",
					"King of clubs",
				])
					await expect(log.getByRole("img", { name })).toHaveCount(0);
			}
			const before = await picture(page);

			// The showdown step turns both hands over, and equity is theirs: a
			// straight against a pair, on a board with all five cards.
			const result = equity({
				hands: [
					["Qh", "Kc"],
					["Td", "9d"],
				],
				board: ["7c", "8d", "Qs", "Jh", "3c"],
			});
			expect(result.hands.map((h) => h.equity)).toEqual([0, 1]);
			for (const step of [showdown, last]) {
				await goTo(step);
				await faceUp(page).toEqual([3, 6]);
				await expect(cell(page, 3, "equity")).toHaveText("0%");
				await expect(cell(page, 6, "equity")).toHaveText("100%");
				await expect(players.locator("[data-equity-line]")).toHaveCount(0);
			}
			// The showdown's row names the hands, in the order they were shown,
			// and the canvas's label reads the same.
			await goTo(showdown);
			const row = log.locator('[aria-current="step"]');
			await expect(row).toHaveText(
				/^Showdown\s*a2a3a4a5 shows.*e1e2e3e4 shows/,
			);
			await expect(
				row.locator("[data-hand]").nth(0).getByRole("img"),
			).toHaveText(["10♦︎", "9♦︎"]);
			await expect(
				row.locator("[data-hand]").nth(1).getByRole("img"),
			).toHaveText(["Q♥︎", "K♣︎"]);
			await expect(table(page)).toHaveAccessibleName(
				/Showdown: a2a3a4a5 shows 10♦︎ 9♦︎, e1e2e3e4 shows Q♥︎ K♣︎\./,
			);
			const atShowdown = await picture(page);
			expect(await tooWide(page)).toEqual([]);

			// Switched on, every known hand is face up from the deal, with
			// equity from the deal, as before this option existed.
			await showAllCards(page).click();
			await expect(showAllCards(page)).toHaveAttribute("aria-pressed", "true");
			// The step and the picture of the showdown stay: there the two
			// views draw the same table.
			await expect(table(page)).toHaveAttribute("data-step", String(showdown));
			await expect(cell(page, 6, "equity")).toHaveText("100%");
			expect(await picture(page)).toBe(atShowdown);
			await goTo(showdown - 1);
			await faceUp(page).toEqual([3, 6]);
			await expect(cell(page, 6, "equity")).toHaveText("100%");
			// The step before the showdown is another picture with them up.
			await expect.poll(() => picture(page)).not.toBe(before);
			await goTo(0);
			await faceUp(page).toEqual([2, 3, 6]);
			await expect(cell(page, 3, "equity")).toHaveText(/^\d+(\.\d)?%$/);
			await expect(cell(page, 1, "equity")).toHaveText("unknown");
			await expect(players.locator("[data-equity-line]")).toHaveText(
				"Equity counts only the hands that are known.",
			);
			expect(await tooWide(page)).toEqual([]);
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth),
			).toBeLessThanOrEqual(viewport.width);

			// And off again, on the same step: face down, with no equity.
			await showAllCards(page).click();
			await faceUp(page).toEqual([2]);
			await expect(cell(page, 3, "equity")).toHaveText("");
			await expect(equities.filter({ hasText: "%" })).toHaveCount(0);

			// The line under the players says the way out, and its "Show all
			// cards" is a button that does it there: on a phone the switch is
			// out of sight above the line. It is a 44px target inside the line,
			// and pressing it moves the focus to the switch without taking the
			// page there: the players stay in view.
			const line = players.locator("[data-equity-line]");
			await expect(line).toHaveText(NEEDS_TWO_HANDS);
			const way = line.getByRole("button", { name: "Show all cards" });
			await way.scrollIntoViewIfNeeded();
			const box = await way.boundingBox();
			expect(box?.height).toBeGreaterThanOrEqual(44);
			const lineBox = await line.boundingBox();
			if (!box || !lineBox) throw new Error("The line is not on the page");
			expect(box.x).toBeGreaterThanOrEqual(lineBox.x);
			expect(box.x + box.width).toBeLessThanOrEqual(
				lineBox.x + lineBox.width + 0.5,
			);
			if (viewport.width < 1024)
				await expect(showAllCards(page)).not.toBeInViewport();
			await way.click();
			await expect(showAllCards(page)).toHaveAttribute("aria-pressed", "true");
			await expect(showAllCards(page)).toBeFocused();
			// Stats is a toggle of its own, and stays off.
			await expect(
				page
					.getByRole("group", { name: "Cards and stats" })
					.getByRole("button", { name: "Stats" }),
			).toHaveAttribute("aria-pressed", "false");
			// The page may move by the lines the sentence loses, where it was
			// scrolled to its end, but not to the switch.
			await expect(cell(page, 3, "equity")).toBeInViewport();
			if (viewport.width < 1024)
				await expect(showAllCards(page)).not.toBeInViewport();
			await faceUp(page).toEqual([2, 3, 6]);
			await expect(cell(page, 3, "equity")).toHaveText(/^\d+(\.\d)?%$/);
			await expect(line).toHaveText(
				"Equity counts only the hands that are known.",
			);
			await expect(way).toHaveCount(0);
			expect(await tooWide(page)).toEqual([]);
			// Reached with the keyboard too: Space on it presses it.
			await showAllCards(page).click();
			await expect(line).toHaveText(NEEDS_TWO_HANDS);
			await way.focus();
			await page.keyboard.press("Space");
			await expect(showAllCards(page)).toHaveAttribute("aria-pressed", "true");
			await expect(table(page)).toHaveAttribute("data-step", "0");
		});

		test("the equity column waits for the showdown's cards to turn over, as the plates do (#125)", async ({
			page,
		}) => {
			// The river showdown between seats 3 and 6 turns both hands over
			// in its move. A step's equity holds from the step's start, so the
			// column had their numbers while the cards were still face down.
			await replayHand(page, ggText);
			const timeline = buildTimeline(gg);
			const showdown = timeline.frames.findIndex((f) => f.kind === "showdown");
			expect(timeline.faceUpFrom[3]).toBe(showdown);
			expect(timeline.faceUpFrom[6]).toBe(showdown);
			const goTo = async (step: number) => {
				await page.getByRole("slider", { name: "Step" }).fill(String(step));
				await expect(table(page)).toHaveAttribute("data-step", String(step));
			};
			// The showdown's equity is worked out first, so the move below
			// doesn't wait on the worker.
			await goTo(showdown);
			await expect(cell(page, 6, "equity")).toHaveText("100%");
			await goTo(showdown - 1);
			await expect(cell(page, 6, "equity")).toHaveText("");

			// Every state of the page from here on: the step, whether it has
			// settled, the hands face up in the picture and the column's cells,
			// read whenever the canvas or the players' table changes.
			await page.evaluate(() => {
				type Seen = {
					step: string;
					settled: string;
					faceUp: string;
					cells: Record<string, string>;
				};
				const seen: Seen[] = [];
				const canvas = document.querySelector("canvas[data-step]");
				const players = document.querySelector('[aria-label="Players"]');
				if (!canvas || !players) throw new Error("No table or players");
				const note = () =>
					seen.push({
						step: canvas.getAttribute("data-step") ?? "",
						settled: canvas.getAttribute("data-settled") ?? "",
						faceUp: canvas.getAttribute("data-face-up") ?? "",
						cells: Object.fromEntries(
							[...players.querySelectorAll("tr[data-seat]")].map((row) => [
								row.getAttribute("data-seat"),
								row.querySelector('[data-col="equity"]')?.textContent ?? "",
							]),
						),
					});
				const observer = new MutationObserver(note);
				observer.observe(canvas, { attributes: true });
				observer.observe(players, {
					subtree: true,
					childList: true,
					characterData: true,
				});
				(window as unknown as { seen: Seen[] }).seen = seen;
			});
			// At half speed, so the move is drawn over many frames.
			await page.getByLabel("Speed").selectOption("0.5");
			await page.getByRole("button", { name: "Step forward" }).click();
			await expect(table(page)).toHaveAttribute("data-step", String(showdown));
			await expect(table(page)).toHaveAttribute("data-settled", "true");
			await faceUp(page).toEqual([3, 6]);
			await expect(cell(page, 3, "equity")).toHaveText("0%");
			await expect(cell(page, 6, "equity")).toHaveText("100%");
			const seen = await page.evaluate(
				() =>
					(
						window as unknown as {
							seen: {
								step: string;
								settled: string;
								faceUp: string;
								cells: Record<string, string>;
							}[];
						}
					).seen,
			);
			const ofShowdown = seen.filter((s) => s.step === String(showdown));
			const turning = ofShowdown.filter((s) => s.faceUp !== "3 6");
			// The move was seen from its start and in its middle.
			expect(turning.length).toBeGreaterThanOrEqual(2);
			expect(turning[0].faceUp).toBe("");
			expect(turning[0].settled).toBe("false");
			// While a hand is face down or turning, no cell has a figure: the
			// two hands being turned have empty cells, as face-down hands do.
			for (const s of turning) {
				expect(s.cells, JSON.stringify(s)).toMatchObject({ 3: "", 6: "" });
				expect(Object.values(s.cells).join(" ")).not.toMatch(/%|…/);
			}
			// Once both are up, the plates' numbers, up to the step settled.
			const up = ofShowdown.filter((s) => s.faceUp === "3 6");
			expect(up.length).toBeGreaterThan(0);
			for (const s of up)
				expect(s.cells, JSON.stringify(s)).toMatchObject({
					3: "0%",
					6: "100%",
				});
		});

		test("the stats of a step are the engine's, and M is shown in a tournament", async ({
			page,
		}) => {
			await replayHand(page, mttText);
			// The first raise: the next player faces it.
			const timeline = buildTimeline(mtt, { showCards: "known" });
			const raise = timeline.frames.find((f) => f.kind === "action");
			if (!raise) throw new Error("The hand has no action");
			await page.getByRole("slider", { name: "Step" }).fill(String(raise.step));
			await expect(table(page)).toHaveAttribute(
				"data-step",
				String(raise.step),
			);

			const figures = stats(timeline.states, raise.state, mtt);
			if (!figures.facing) throw new Error("Nobody faces the raise");
			// The canvas's description names the player to act. The figures
			// are on the board with Stats, which needs no card face up, and the
			// description says them then too.
			const words = `Effective ${formatAmount(figures.effectiveStack ?? 0, mtt)}, SPR ${formatRatio(figures.spr)}, to call ${formatAmount(figures.facing.toCall, mtt)}, pot odds ${formatRatio(figures.facing.potOdds, "percent")}, bet size ${formatRatio(figures.facing.betPct, "percent")}.`;
			expect(words).toBe(
				"Effective 19,164, SPR 23.5, to call 1,100, pot odds 31.5%, bet size 33.5%.",
			);
			await expect(table(page)).toHaveAccessibleName(
				/ To act: HRdoc_Gil, UTG\+1\.$/,
			);
			await page
				.getByRole("group", { name: "Cards and stats" })
				.getByRole("button", { name: "Stats" })
				.click();
			await expect(table(page)).toHaveAccessibleName(
				new RegExp(
					` To act: HRdoc_Gil, UTG\\+1\\. ${words.replace(/[.+%]/g, "\\$&")}$`,
				),
			);
			await expect(page.locator("[data-stat]")).toHaveCount(0);
			for (const stack of figures.stacks)
				await expect(cell(page, stack.seat, "m")).toHaveText(
					formatRatio(stack.m),
				);
			await expect(
				page
					.getByRole("region", { name: "Action log" })
					.locator("button:not([data-later])"),
			).toHaveText([
				"Preflop",
				/^SB 250 · BB 500 · Antes 540$/,
				"HRdoc_Fen raises to 1,100",
			]);
		});
	});

test("equity on the flop matches the engine to within 0.1%, and is worked out in a worker", async ({
	page,
}) => {
	await replayHand(page, threeWayText);
	// With every known hand shown, the page is what it was before cards
	// were hidden until they were shown: equity from the deal.
	await showAllCards(page).click();
	const hands = { 2: ["Kh", "Kd"], 3: ["9h", "9d"], 4: ["Ah", "Ad"] } as const;
	const seats = [2, 3, 4] as const;
	const shown = async (seat: number) => {
		const text = (await cell(page, seat, "equity").textContent()) ?? "";
		expect(text).toMatch(/^\d+(\.\d)?%$/);
		return Number.parseFloat(text);
	};

	// Before the flop: the player whose cards were never shown is unknown.
	await expect(cell(page, 1, "equity")).toHaveText("unknown");
	await expect(
		page.getByText("Equity counts only the hands that are known."),
	).toBeVisible();
	const preflop = equity({ hands: seats.map((seat) => hands[seat]) });
	for (const [i, seat] of seats.entries()) {
		await expect(cell(page, seat, "equity")).toHaveText(/%$/);
		expect(
			Math.abs((await shown(seat)) - preflop.hands[i].equity * 100),
		).toBeLessThanOrEqual(0.1);
	}

	await streetTab(page, "Flop").click();
	await expect(page.getByRole("status")).toContainText("Flop");
	const flop = equity({
		hands: seats.map((seat) => hands[seat]),
		board: ["Kc", "9s", "4d"],
	});
	// A set of kings is far ahead on this flop, where it was far behind the
	// aces before it: the page must show the flop's numbers, not the deal's.
	expect(preflop.hands[0].equity).toBeLessThan(0.4);
	expect(flop.hands[0].equity).toBeGreaterThan(0.8);
	for (const [i, seat] of seats.entries()) {
		await expect(cell(page, seat, "equity")).toHaveText(/%$/);
		expect(
			Math.abs((await shown(seat)) - flop.hands[i].equity * 100),
		).toBeLessThanOrEqual(0.1);
	}
	// The player who folded has no equity.
	await expect(cell(page, 1, "equity")).toHaveText("–");
	await expect.poll(() => page.workers().length).toBe(1);

	// The same on the two-handed sample hand. A new paste opens with cards
	// hidden again; its two players are all in before the flop, so their
	// hands are face up by the flop without the switch.
	await page.getByRole("button", { name: "New hand" }).click();
	await page.getByLabel("Hand history").fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(showAllCards(page)).toHaveAttribute("aria-pressed", "false");
	await expect(cell(page, 5, "equity")).toHaveText("");
	await streetTab(page, "Flop").click();
	await faceUp(page).toEqual([5, 8]);
	const headsUp = equity({
		hands: [
			["Jc", "Jd"],
			["Ac", "Kd"],
		],
		board: ["Kh", "8h", "3h"],
	});
	// Neither hand holds a heart, so a heart on the turn and the river is a
	// flush on the board that ties them: the equity is more than the share of
	// boards won outright, and the page must show the equity.
	expect(headsUp.hands[1].equity - headsUp.hands[1].win).toBeGreaterThan(0.02);
	expect(headsUp.hands[0].equity - headsUp.hands[0].win).toBeGreaterThan(0.02);
	await expect(cell(page, 5, "equity")).toHaveText(/%$/);
	expect(
		Math.abs((await shown(5)) - headsUp.hands[0].equity * 100),
	).toBeLessThanOrEqual(0.1);
	expect(
		Math.abs((await shown(8)) - headsUp.hands[1].equity * 100),
	).toBeLessThanOrEqual(0.1);
});

test("the plates write equity in one form for the whole hand: it changes with the units, never with the step or with which cards are shown", async ({
	page,
}) => {
	// The GGPoker hand: in dollars every stack has room for one decimal of
	// equity beside it. In big blinds every step alone has too, until the
	// last, where the winner's stack doesn't; so the whole hand is in whole
	// percents from its first step.
	const timeline = buildTimeline(gg);
	const alone = (step: number) =>
		plateForm({ record: gg, stills: [timeline.stills[step]] }, "bb").equity;
	const last = timeline.frames.length - 1;
	expect(plateForm(timeline, "chips").equity).toBe("decimal");
	expect(plateForm(timeline, "bb").equity).toBe("whole");
	expect([alone(0), alone(last)]).toEqual(["decimal", "whole"]);

	await replayHand(page, ggText);
	const canvas = table(page);
	const form = (name: "decimal" | "whole") =>
		expect(canvas).toHaveAttribute("data-equity-form", name);
	await form("decimal");
	await page.keyboard.press("b");
	await expect(page.getByRole("switch", { name: "BB" })).toBeChecked();
	await form("whole");
	// Every known hand face up, and back: the same form.
	await showAllCards(page).click();
	await expect(showAllCards(page)).toHaveAttribute("aria-pressed", "true");
	await form("whole");
	for (let step = 1; step <= last; step++) {
		await page.keyboard.press("ArrowRight");
		await expect(canvas).toHaveAttribute("data-step", String(step));
		await form("whole");
	}
	await showAllCards(page).click();
	await expect(showAllCards(page)).toHaveAttribute("aria-pressed", "false");
	await form("whole");
	// In dollars the last step has the decimal, as the first had.
	await page.keyboard.press("b");
	await expect(page.getByRole("switch", { name: "BB" })).not.toBeChecked();
	await form("decimal");
});

test("Play at 1× keeps betting actions longer than folds", async ({ page }) => {
	await replayHand(page, mttText);
	const timeline = buildTimeline(mtt);
	const action = timeline.frames.find(
		(f) => timingAt(timeline, f.step) === "action",
	);
	const fold = timeline.frames.find(
		(f) => timingAt(timeline, f.step) === "fold",
	);
	if (!action || !fold) throw new Error("Expected a betting action and a fold");
	const last = Math.max(action.step, fold.step) + 1;
	const canvas = table(page);
	const observed = canvas.evaluate(
		(element, lastStep) =>
			new Promise<Record<number, number>>((resolve) => {
				const times: Record<number, number> = {};
				const observer = new MutationObserver(() => {
					const step = Number(element.getAttribute("data-step"));
					times[step] ??= performance.now();
					if (step >= lastStep) {
						observer.disconnect();
						resolve(times);
					}
				});
				observer.observe(element, {
					attributes: true,
					attributeFilter: ["data-step"],
				});
			}),
		last,
	);
	await page.getByRole("button", { name: "Play", exact: true }).click();
	const times = await observed;
	const elapsed = (frame: { step: number }) =>
		times[frame.step + 1] - times[frame.step];
	for (const frame of [action, fold])
		expect(Math.abs(elapsed(frame) - (frame.end - frame.start))).toBeLessThan(
			250,
		);
	// A bet stands a second longer than a fold (1.6 s against 0.6 s).
	expect(elapsed(action) - elapsed(fold)).toBeGreaterThan(750);
});

test("the keyboard steps, plays and switches to big blinds", async ({
	page,
}) => {
	await replayHand(page, mttText);
	const canvas = table(page);

	await page.keyboard.press("ArrowRight");
	await expect(canvas).toHaveAttribute("data-step", "1");
	await page.keyboard.press("ArrowRight");
	await expect(canvas).toHaveAttribute("data-step", "2");
	await page.keyboard.press("ArrowLeft");
	await expect(canvas).toHaveAttribute("data-step", "1");
	// A step back lands on the settled step, with no tween.
	await expect(canvas).toHaveAttribute("data-settled", "true");

	await potIs(page, "1,290");
	await page.keyboard.press("b");
	await potIs(page, "2.58 BB");
	await expect(page.getByRole("switch", { name: "BB" })).toBeChecked();
	await page.keyboard.press("b");
	await potIs(page, "1,290");

	await page.keyboard.press("Space");
	await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
	await expect(canvas).not.toHaveAttribute("data-step", "1");
	await page.keyboard.press("Space");
	await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
	const paused = await canvas.getAttribute("data-step");
	await page.waitForTimeout(1500);
	await expect(canvas).toHaveAttribute("data-step", String(paused));

	// On the scrubber the arrow keys step as they do anywhere else.
	await page.getByRole("slider", { name: "Step" }).focus();
	await page.keyboard.press("ArrowRight");
	await expect(canvas).toHaveAttribute("data-step", String(Number(paused) + 1));

	// A field keeps its keys. On the speed select they are not shortcuts:
	// neither steps the hand nor switches to big blinds, so the next arrow
	// key, pressed outside the field, is one step on from before and not two.
	const before = Number(paused) + 1;
	const speed = page.getByLabel("Speed");
	await speed.focus();
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("b");
	// On macOS an arrow key opens the select's list; close it.
	await page.keyboard.press("Escape");
	await speed.blur();
	await page.keyboard.press("ArrowRight");
	await expect(canvas).toHaveAttribute("data-step", String(before + 1));
	await expect(canvas).toHaveAttribute("data-settled", "true");
	await expect(canvas).toHaveAttribute("data-step", String(before + 1));
	await expect(page.getByRole("switch", { name: "BB" })).not.toBeChecked();
});

test.describe("on a 360px phone", () => {
	test.use({ viewport: { width: 360, height: 740 } });

	test("no element is wider than the page, in either view", async ({
		page,
	}) => {
		const fits = async () => {
			expect(await tooWide(page)).toEqual([]);
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth),
			).toBeLessThanOrEqual(360);
		};
		const box = await openPaste(page);
		await fits();

		// With a list of problems under the paste box.
		await box.fill(mttText.replace("(13090 in chips)", "(130x0 in chips)"));
		await page.getByRole("button", { name: "Replay hand" }).click();
		await expect(page.getByRole("alert")).toBeVisible();
		await fits();

		// The replay, at its first step, in the middle and at the end. It opens
		// at the top of the page, wherever the paste view was scrolled to.
		await box.fill(`${mttText}\n\n${cashText}`);
		await page.evaluate(() => window.scrollTo(0, 200));
		await page.getByRole("button", { name: "Replay hand" }).click();
		await expect(table(page)).toBeVisible();
		await fits();
		// The table spans the page, and the scrubber and the transport row are
		// on the first screen.
		const canvas = await table(page).boundingBox();
		expect(canvas?.x).toBe(0);
		expect(canvas?.width).toBe(360);
		expect(await page.evaluate(() => window.scrollY)).toBe(0);
		const play = await page.getByRole("button", { name: "Play" }).boundingBox();
		expect((play?.y ?? 0) + (play?.height ?? 0)).toBeLessThanOrEqual(740);
		await streetTab(page, "Flop").click();
		await fits();
		// The longest amounts and names the page shows.
		await page.getByRole("switch", { name: "BB" }).click();
		await page.getByRole("switch", { name: "Hide names" }).click();
		await showAllCards(page).click();
		await fits();
		const last = await page
			.getByRole("slider", { name: "Step" })
			.getAttribute("max");
		await page.getByRole("slider", { name: "Step" }).fill(String(last));
		await expect(
			page.getByRole("region", { name: "Action log" }),
		).toContainText("wins");
		await fits();
	});

	test("every control is a touch target of at least 44px", async ({ page }) => {
		await replayHand(page, `${mttText}\n\n${cashText}`);
		const controls = await page
			.locator(
				"header button, [aria-label=Replay] button, select, input[type=range], label:has([role=switch])",
			)
			// The bar's buttons for wider screens aren't drawn here.
			.filter({ visible: true })
			.all();
		expect(controls.length).toBeGreaterThanOrEqual(13);
		await expect(
			page.locator("label:has([role=switch])").filter({ hasText: /./ }),
		).toHaveText(["BB", "Hide names", "Sound"]);
		for (const control of controls)
			expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
	});
});

test("pasting into the box opens the replay at once", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const box = await openPaste(page);
	await page.evaluate((text) => navigator.clipboard.writeText(text), mttText);
	await box.focus();
	await page.keyboard.press("ControlOrMeta+V");
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(
		page.getByRole("heading", { name: "Tournament #999000301" }),
	).toBeVisible();
});

test("several hands in one paste give a list to pick from", async ({
	page,
}) => {
	await replayHand(page, `${mttText}\n\n${cashText}`);
	const picker = page.getByLabel("Hand 1 of 2", { exact: true });
	await expect(picker.locator("option")).toHaveText([
		/^1 · #999000000301 · A♣︎ K♦︎$/,
		/^2 · #999000000302 · Q♥︎ J♥︎$/,
	]);
	await potIs(page, null);
	await page.keyboard.press("ArrowRight");
	await potIs(page, "1,290");

	// The second hand starts from its own deal, in dollars.
	await picker.selectOption("1");
	await expect(
		page.getByRole("heading", { name: "$0.02/$0.05 cash game" }),
	).toBeVisible();
	await expect(page.getByLabel("Hand 2 of 2", { exact: true })).toBeVisible();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await page.keyboard.press("ArrowRight");
	await potIs(page, "$0.07");
	// No M-ratio in a cash game.
	await expect(page.locator('[data-col="m"]')).toHaveCount(0);
});

test("a problem in the text is shown with its line", async ({ page }) => {
	const broken = mttText.replace("(13090 in chips)", "(130x0 in chips)");
	const { hands, errors } = parsePokerStars(broken);
	expect(hands).toHaveLength(0);
	// The seat line, and the two lines of the player it would have seated.
	expect(errors).toHaveLength(3);
	const [problem] = errors;
	const line = "Seat 2: HRdoc_Bram (130x0 in chips)";
	expect(broken.split("\n")[problem.line - 1]).toBe(line);

	const box = await openPaste(page);
	await box.fill(broken);
	await page.getByRole("button", { name: "Replay hand" }).click();
	const alert = page.getByRole("alert");
	await expect(alert).toContainText("3 problems in this text");
	await expect(alert.getByRole("button")).toHaveCount(3);
	const row = alert.getByRole("button").first();
	await expect(row).toContainText(`Line ${problem.line}`);
	await expect(row).toContainText(problem.message);
	await expect(row).toContainText(line);
	await expect(table(page)).toHaveCount(0);

	// The row selects that line in the box.
	await row.click();
	expect(
		await box.evaluate((area: HTMLTextAreaElement) =>
			area.value.slice(area.selectionStart, area.selectionEnd),
		),
	).toBe(line);

	// One good hand and one broken: the replay opens and says so.
	const mixed = `${cashText}\n\n${broken}`;
	const [later] = parsePokerStars(mixed).errors;
	expect(mixed.split("\n")[later.line - 1]).toBe(line);
	await box.fill(mixed);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toBeVisible();
	await expect(
		page.getByText("Imported 1 hand. 3 problems in the text."),
	).toBeVisible();
	await page.getByRole("button", { name: "Review" }).click();
	await expect(page.getByRole("alert")).toContainText(`Line ${later.line}`);
	await page.getByRole("button", { name: "Back to the replay" }).click();
	await expect(table(page)).toBeVisible();
});

test("a pasted GGPoker hand replays with the engine's pot and stacks", async ({
	page,
}) => {
	await replayHand(page, ggText);
	await expect(
		page.getByRole("heading", { name: "$0.25/$0.50 cash game" }),
	).toBeVisible();
	await expect(page.getByRole("banner")).toContainText(
		"GGPoker · Hand #HD9990000201 · 5 players",
	);

	// What the engine says the table holds once the river is dealt.
	const timeline = buildTimeline(gg, { showCards: "known" });
	const river = timeline.frames.find(
		(f) => f.kind === "street" && f.street === "river",
	);
	if (!river) throw new Error("The hand has no river");
	const state = replay(gg)[river.state];
	expect(state.street).toBe("river");
	const pot = state.pots.reduce((sum, p) => sum + p.amount, 0);
	expect(pot).toBe(575);

	await streetTab(page, "River").click();
	await expect(table(page)).toHaveAttribute("data-step", String(river.step));
	await potIs(page, formatAmount(pot, gg));
	await potIs(page, "$5.75");
	for (const player of state.players)
		await expect(cell(page, player.seat, "stack")).toHaveText(
			formatAmount(player.stack, gg),
		);
	await expect(cell(page, 3, "stack")).toHaveText("$58.60");
	await expect(cell(page, 6, "stack")).toHaveText("$48.00");

	// The last step: the winner collects the pot less the rake, as the text says.
	await page
		.getByRole("slider", { name: "Step" })
		.fill(String(timeline.frames.length - 1));
	await expect(page.getByRole("region", { name: "Action log" })).toContainText(
		"a2a3a4a5 wins $13.54",
	);
	await expect(cell(page, 6, "stack")).toHaveText("$57.29");
	// This hand has one board, so no step, row or line names a run.
	await expect(page.getByRole("status")).toHaveText(
		`River · Step ${timeline.frames.length} of ${timeline.frames.length}`,
	);
	await expect(page.getByText(/\brun [12]\b/i)).toHaveCount(0);
});

test("a hand run twice replays both boards, with each run's winner and equity", async ({
	page,
}) => {
	const timeline = buildTimeline(runTwice, { showCards: "known" });
	const stepOf = (kind: string, street: string, run?: 1 | 2) => {
		const frame = timeline.frames.find(
			(f) => f.kind === kind && f.street === street && f.run === run,
		);
		if (!frame) throw new Error(`No ${kind} step on the ${street}`);
		return frame.step;
	};
	const total = timeline.frames.length;
	const goTo = (step: number) =>
		page.getByRole("slider", { name: "Step" }).fill(String(step));
	const log = page.getByRole("region", { name: "Action log" });
	const players = page.getByRole("region", { name: "Players" });
	// The hero is in seat 2 and the villain in seat 3.
	const [hero, villain] = [2, 3];

	await replayHand(page, runTwiceText);
	// Nothing says a board is missing.
	await expect(page.getByText(/not shown/)).toHaveCount(0);
	await expect(page.getByText("Run twice.")).toHaveCount(0);

	// The first run's turn: its own step, named in the status line, the log
	// and the canvas's label. Equity is on the first board.
	await goTo(stepOf("street", "turn", 1));
	await expect(page.getByRole("status")).toHaveText(
		`Turn · run 1 · Step ${stepOf("street", "turn", 1) + 1} of ${total}`,
	);
	await expect(log.locator('[aria-current="step"]')).toHaveText(
		/^Turn · run 1/,
	);
	await expect(log.locator('[aria-current="step"]')).toContainText("Q♣︎");
	await expect(table(page)).toHaveAccessibleName(/^Poker table, turn, run 1, /);
	await expect(players).toContainText("Equity is for run 1.");
	const first = equity({
		hands: [
			["Ah", "Kh"],
			["7d", "7c"],
		],
		board: ["Kd", "7s", "2h", "Qc"],
	});
	await expect(cell(page, hero, "equity")).toHaveText(
		formatRatio(first.hands[0].equity * 100, "percent"),
	);

	// The first run is paid: its winner, and half the pot left in the middle.
	await goTo(stepOf("award", "river", 1));
	await expect(log).toContainText("Run 1: 5e6f7a8b wins $8.07");
	// The second run's rows are listed, after this one, muted.
	await expect(
		log.locator("button:not([data-later])", { hasText: "Run 2" }),
	).toHaveCount(0);
	await potIs(page, "$8.08");
	await expect(cell(page, villain, "stack")).toHaveText("$8.07");
	await expect(page.locator(`tr[data-seat="${villain}"]`)).toContainText(
		"Wins run 1",
	);
	await expect(table(page)).toHaveAccessibleName(
		/river, run 1, step \d+ of \d+\. Run 1: 5e6f7a8b wins \$8\.07\. Pot \$8\.08\./,
	);

	// The second run's turn comes after it, with the second board's card and
	// equity on the second board: the first run's cards are out of the deck.
	await goTo(stepOf("street", "turn", 2));
	await expect(page.getByRole("status")).toHaveText(
		`Turn · run 2 · Step ${stepOf("street", "turn", 2) + 1} of ${total}`,
	);
	await expect(log.locator('[aria-current="step"]')).toHaveText(
		/^Turn · run 2/,
	);
	await expect(log.locator('[aria-current="step"]')).toContainText("K♣︎");
	await expect(players).toContainText("Equity is for run 2.");
	const second = equity({
		hands: [
			["Ah", "Kh"],
			["7d", "7c"],
		],
		board: ["Kd", "7s", "2h", "Kc"],
		dead: ["Qc", "Ad"],
	});
	await expect(cell(page, hero, "equity")).toHaveText(
		formatRatio(second.hands[0].equity * 100, "percent"),
	);
	await expect(cell(page, hero, "equity")).toHaveText("14.3%");
	// The first run's winner is still marked.
	await expect(page.locator(`tr[data-seat="${villain}"]`)).toContainText(
		"Wins run 1",
	);

	// The last step: the second run's winner, and the stacks the text gives.
	await goTo(total - 1);
	await expect(page.getByRole("status")).toHaveText(
		`River · run 2 · Step ${total} of ${total}`,
	);
	await expect(log).toContainText("Run 1: 5e6f7a8b wins $8.07");
	await expect(log).toContainText("Run 2: Hero wins $8.08");
	await expect(page.locator(`tr[data-seat="${hero}"]`)).toContainText(
		"Wins run 2",
	);
	await expect(cell(page, hero, "stack")).toHaveText("$12.13");
	await expect(cell(page, villain, "stack")).toHaveText("$8.07");
	await potIs(page, null);

	// The street buttons go to the first run's streets; the one of the step
	// on screen is the current one in either run.
	await expect(streetTab(page, "River")).toHaveAttribute(
		"aria-current",
		"step",
	);
	await streetTab(page, "Turn").click();
	await expect(table(page)).toHaveAttribute(
		"data-step",
		String(stepOf("street", "turn", 1)),
	);
});

test("a raked hand whose side pot another player wins pays GGPoker's split of the rake, and says it is an estimate", async ({
	page,
}) => {
	// `side_pot_rake.txt` with the big blind's three Jacks winning the main
	// pot and the hero's Kings the side pot (issue #97). GGPoker's split
	// (`splitRake`) pays $11.05 and $0.23, which the text written here says;
	// the whole rake off the main pot would pay $11.04 and $0.24.
	const pairs: [string, string][] = [
		[
			"7c8d9e0f: shows [Jd Td] (Pair of Jacks)",
			"7c8d9e0f: shows [Jd Jh] (Three Jacks)",
		],
		[
			"Hero collected $11.05 from pot\nHero collected $0.23 from pot",
			"7c8d9e0f collected $11.05 from pot\nHero collected $0.23 from pot",
		],
		[
			"showed [Kd Ks] and won ($11.28) with Pair of Kings",
			"showed [Kd Ks] and won ($0.23) with Pair of Kings",
		],
		[
			"showed [Jd Td] and lost with Pair of Jacks",
			"showed [Jd Jh] and won ($11.05) with Three Jacks",
		],
	];
	const text = pairs.reduce((t, [from, to]) => {
		expect(t).toContain(from);
		return t.replace(from, to);
	}, read("packages/engine/src/ggpoker/fixtures/side_pot_rake.txt"));
	const timeline = buildTimeline(only(text, parseGGPoker));
	const award = timeline.frames.findIndex((f) => f.kind === "award");
	const goTo = (step: number) =>
		page.getByRole("slider", { name: "Step" }).fill(String(step));
	const line = page.locator("[data-estimate-line]");
	const log = page.getByRole("region", { name: "Action log" });

	await replayHand(page, text);
	await goTo(award - 1);
	await expect(table(page)).toHaveAttribute("data-step", String(award - 1));
	await expect(line).toHaveCount(0);

	await goTo(award);
	await expect(line).toHaveText(
		"The hand keeps only its total rake, not how GGPoker took it from each pot, so what each pot pays here is an estimate and may differ from the history's.",
	);
	await expect(log).toContainText("7c8d9e0f wins $11.05");
	await expect(cell(page, 3, "stack")).toHaveText("$11.05");
	// The hero put in $3.98 of $5.32 and takes back the side pot.
	await expect(cell(page, 1, "stack")).toHaveText("$1.57");
	await goTo(timeline.frames.length - 1);
	await expect(line).toBeVisible();
	// It stands under the players, as the equity line does.
	await expect(
		page
			.getByRole("region", { name: "Players" })
			.locator("[data-estimate-line]"),
	).toBeVisible();
});

test("a GGPoker hand whose raked pot the two runs pay to two players says the split is an estimate", async ({
	page,
}) => {
	// `run_it_twice.txt`: each run's winner is another player, and the hand is
	// raked, which GGPoker splits by no rule real hands show (review of #127,
	// R2).
	const timeline = buildTimeline(runTwice);
	const award = timeline.frames.findIndex((f) => f.kind === "award");
	const goTo = (step: number) =>
		page.getByRole("slider", { name: "Step" }).fill(String(step));
	const line = page.locator("[data-estimate-line]");

	await replayHand(page, runTwiceText);
	await goTo(award - 1);
	await expect(table(page)).toHaveAttribute("data-step", String(award - 1));
	await expect(line).toHaveCount(0);
	await goTo(timeline.frames.length - 1);
	await expect(line).toHaveText(
		"GGPoker doesn't always split a pot between players as the table does, so what each of them is paid here is an estimate and may differ from the history's.",
	);
});

test("the log lists every step of the hand: later rows muted and without cards, the current one in view, and a row goes to its step", async ({
	page,
}) => {
	const timeline = buildTimeline(foldShows);
	const stepOf = (kind: string, street: string) =>
		timeline.frames.findIndex((f) => f.kind === kind && f.street === street);
	const flop = stepOf("street", "flop");
	const turn = stepOf("street", "turn");
	const river = stepOf("street", "river");
	const showdown = timeline.frames.findIndex((f) => f.kind === "showdown");
	const fold = timeline.frames.findIndex(
		(f) =>
			f.kind === "action" &&
			foldShows.actions[f.actions[0]].type === "fold" &&
			foldShows.actions[f.actions[0]].seat === 2,
	);
	const last = timeline.frames.length - 1;
	expect(flop).toBeGreaterThan(0);
	expect(fold).toBeGreaterThan(turn);
	expect(showdown).toBeGreaterThan(river);
	const slider = page.getByRole("slider", { name: "Step" });
	const goTo = async (step: number) => {
		await slider.fill(String(step));
		await expect(table(page)).toHaveAttribute("data-step", String(step));
	};
	const log = page.getByRole("region", { name: "Action log" });
	const rows = log.getByRole("button");
	const current = log.locator('[aria-current="step"]');
	/** Whether the current row is wholly inside the log's scroll box. */
	const currentInBox = () =>
		expect
			.poll(() =>
				current.evaluate((row) => {
					const box = row.closest("ol")?.getBoundingClientRect();
					const own = row.getBoundingClientRect();
					return (
						!!box && own.top >= box.top - 0.5 && own.bottom <= box.bottom + 0.5
					);
				}),
			)
			.toBe(true);

	// A phone, where the log is a box of about eight rows.
	await page.setViewportSize({ width: 390, height: 844 });
	await replayHand(page, foldShowsText);

	// The flop: every row of the hand is listed, the turn's and the river's
	// too, and the ones after the flop are muted.
	await goTo(flop);
	await expect(rows).toHaveCount(timeline.frames.length);
	await expect(rows.nth(turn)).toHaveText(/^Turn/);
	await expect(rows.nth(river)).toHaveText(/^River/);
	await expect(rows.nth(last)).toContainText("wins");
	await expect(current).toHaveCount(1);
	await expect(current).toHaveText(/^Flop/);
	await expect(log.locator("[data-later]")).toHaveCount(last - flop);
	for (const step of [turn, river, showdown, last])
		await expect(rows.nth(step)).toHaveAttribute("data-later", "true");
	await expect(rows.nth(flop - 1)).not.toHaveAttribute("data-later");
	const colour = (step: number) =>
		rows.nth(step).evaluate((row) => getComputedStyle(row).color);
	expect(await colour(river)).not.toBe(await colour(flop - 1));

	// No later row shows a card: not the turn's or the river's board, not the
	// fold that shows, not the showdown's hands, which it names in words only.
	await expect(rows.nth(flop).getByRole("img")).toHaveCount(3);
	await expect(log.locator("[data-later]").getByRole("img")).toHaveCount(0);
	await expect(rows.nth(fold)).toHaveText(/^Okafor folds and shows$/);
	await expect(rows.nth(showdown)).toHaveText(
		/^Showdown\s*Brannigan shows\s*Lindqvist mucks$/,
	);
	await expect(log.getByRole("img", { name: "Ace of spades" })).toHaveCount(0);
	await expect(log.getByRole("img", { name: "Nine of hearts" })).toHaveCount(0);
	await currentInBox();

	// The last step, then back to the flop: the current row is in the box each
	// time, not left where the box last scrolled.
	await goTo(last);
	await expect(log.locator("[data-later]")).toHaveCount(0);
	await expect(rows.nth(showdown).getByRole("img")).toHaveCount(2);
	await currentInBox();
	await goTo(flop);
	await expect(current).toHaveText(/^Flop/);
	await currentInBox();

	// A later row goes to its step: the table, the scrubber and the log move.
	await rows.nth(river).click();
	await expect(table(page)).toHaveAttribute("data-step", String(river));
	await expect(slider).toHaveValue(String(river));
	await expect(current).toHaveText(/^River/);
	await expect(rows.nth(river)).not.toHaveAttribute("data-later");
	await expect(rows.nth(river).getByRole("img")).toHaveCount(1);
	await expect(log.locator("[data-later]")).toHaveCount(last - river);
	// And by the keyboard.
	await rows.nth(showdown).focus();
	await page.keyboard.press("Enter");
	await expect(table(page)).toHaveAttribute("data-step", String(showdown));
	await expect(slider).toHaveValue(String(showdown));
	await currentInBox();
});

test("a seek forward to a tall row shows all of it in the log when it fits, and its start when it doesn't, without moving the page", async ({
	page,
}) => {
	// Seat 2 folds and shows on the turn. A long name wraps that row over
	// many lines in the phone's log, which is about 288px tall.
	const withName = (words: number): HandRecord => ({
		...foldShows,
		seats: foldShows.seats.map((p) =>
			p.seat === 2 ? { ...p, name: `Okafor${" Wide".repeat(words)}` } : p,
		),
	});
	const timeline = buildTimeline(foldShows);
	const fold = timeline.frames.findIndex(
		(f) =>
			f.kind === "action" &&
			foldShows.actions[f.actions[0]].type === "fold" &&
			foldShows.actions[f.actions[0]].seat === 2,
	);
	expect(fold).toBeGreaterThan(8);
	const log = page.getByRole("region", { name: "Action log" });
	const current = log.locator('[aria-current="step"]');
	/** The current row's top and bottom and the box's height, in the box. */
	const place = () =>
		current.evaluate((row) => {
			const box = row.closest("ol") as HTMLElement;
			const inner = box.getBoundingClientRect().top + box.clientTop;
			const own = row.getBoundingClientRect();
			return {
				top: own.top - inner,
				bottom: own.bottom - inner,
				height: box.clientHeight,
				pageY: window.scrollY,
			};
		});

	await page.setViewportSize({ width: 360, height: 740 });
	for (const [words, fits] of [
		[50, true],
		[120, false],
	] as const) {
		await replayHand(page, exportPokerStars(withName(words)));
		const pageY = await page.evaluate(() => window.scrollY);
		await page.getByRole("slider", { name: "Step" }).fill(String(fold));
		await expect(table(page)).toHaveAttribute("data-step", String(fold));
		await expect(current).toHaveText(/^Okafor( Wide)+ folds and shows/);
		await expect
			.poll(async () => {
				const at = await place();
				const tall = at.bottom - at.top;
				// The row is as tall as the case needs: more than half the box
				// when it fits, more than the box when it doesn't.
				if (
					fits ? tall <= at.height / 2 || tall > at.height : tall <= at.height
				)
					return `row ${tall}px in a ${at.height}px box`;
				if (at.pageY !== pageY) return "the page scrolled";
				if (fits)
					return at.top >= -0.5 && at.bottom <= at.height + 0.5
						? "in view"
						: `row at ${at.top}–${at.bottom} of ${at.height}`;
				return Math.abs(at.top) <= 0.5 ? "in view" : `row starts at ${at.top}`;
			})
			.toBe("in view");
		await page.goto("about:blank");
	}
});

test("a fold that shows turns the cards over at the fold; a mucked hand the text knows stays face down", async ({
	page,
}) => {
	const timeline = buildTimeline(foldShows);
	const stepOfFold = (seat: number) =>
		timeline.frames.findIndex((f) => {
			const action = foldShows.actions[f.actions[0]];
			return (
				f.kind === "action" && action.type === "fold" && action.seat === seat
			);
		});
	const fold = stepOfFold(2);
	const showdown = timeline.frames.findIndex((f) => f.kind === "showdown");
	const last = timeline.frames.length - 1;
	const goTo = async (step: number) => {
		await page.getByRole("slider", { name: "Step" }).fill(String(step));
		await expect(table(page)).toHaveAttribute("data-step", String(step));
	};
	const log = page.getByRole("region", { name: "Action log" });
	const players = page.getByRole("region", { name: "Players" });

	// The hero is seat 1. Seat 2 folds on the turn and shows; seat 3 mucks at
	// the showdown, with its cards in the summary; seat 5 folds unseen.
	await replayHand(page, foldShowsText);
	await goTo(fold - 1);
	await faceUp(page).toEqual([1]);
	await expect(log.getByRole("img", { name: "Ace of spades" })).toHaveCount(0);

	// The fold: the cards are face up from this step to the end of the hand,
	// and the row says so, with the cards.
	await goTo(fold);
	await faceUp(page).toEqual([1, 2]);
	const row = log.locator('[aria-current="step"]');
	await expect(row).toHaveText(/^Okafor folds and shows/);
	await expect(row.getByRole("img")).toHaveText(["A♠︎", "K♠︎"]);
	await expect(table(page)).toHaveAccessibleName(
		/Okafor folds and shows A♠︎ K♠︎\./,
	);
	await expect(page.getByRole("slider", { name: "Step" })).toHaveAttribute(
		"aria-valuetext",
		/Okafor folds and shows A♠︎ K♠︎$/,
	);
	// A fold that shows nothing says only that.
	await expect(log.getByRole("button").nth(stepOfFold(5))).toHaveText(
		"Maro folds",
	);

	// To the end: the mucked hand never turns, though the text gave its cards
	// ("mucked [Qd Js]"), and no number is worked out from it. The folded
	// player's shown cards stay on the table.
	for (let step = fold; step <= last; step++) {
		await goTo(step);
		await faceUp(page).toEqual([1, 2]);
		await expect(
			page.locator('[data-col="equity"]').filter({ hasText: /%|unknown/ }),
		).toHaveCount(0);
		await expect(players.locator("[data-equity-line]")).toHaveText(
			NEEDS_TWO_HANDS,
		);
	}
	for (const name of ["Queen of diamonds", "Jack of spades"])
		await expect(log.getByRole("img", { name })).toHaveCount(0);
	await expect(log.getByRole("button").nth(showdown)).toHaveText(
		/^Showdown\s*Brannigan shows.*Lindqvist mucks$/,
	);
	// The winner collects, with the stacks the engine gives.
	await expect(log.locator('[aria-current="step"]')).toHaveText(
		"Brannigan wins $215.00",
	);
	await expect(cell(page, 1, "stack")).toHaveText("$237.00");

	// With every known hand shown: all three are up from the deal with
	// equity, the fold's cards leave with the fold as before, and the row
	// still says what was shown.
	await showAllCards(page).click();
	await goTo(0);
	await faceUp(page).toEqual([1, 2, 3]);
	const preflop = equity({
		hands: [
			["9h", "9c"],
			["As", "Ks"],
			["Qd", "Js"],
		],
	});
	for (const [i, seat] of [1, 2, 3].entries())
		await expect(cell(page, seat, "equity")).toHaveText(
			formatRatio(preflop.hands[i].equity * 100, "percent"),
		);
	await expect(cell(page, 5, "equity")).toHaveText("unknown");
	await goTo(fold);
	await faceUp(page).toEqual([1, 3]);
	await expect(log.locator('[aria-current="step"]')).toHaveText(
		/^Okafor folds and shows/,
	);
});

test("in a GGPoker hand a folded player's cards turn up after the betting, where the text shows them, not at the fold", async ({
	page,
}) => {
	const late = only(foldShowsLateText, parseGGPoker);
	const noShowdown = only(foldShowsNoShowdownText, parseGGPoker);
	const stepOfFold = (record: HandRecord, seat: number) =>
		buildTimeline(record).frames.findIndex((f) => {
			const action = record.actions[f.actions[0]];
			return (
				f.kind === "action" && action.type === "fold" && action.seat === seat
			);
		});
	const goTo = async (step: number) => {
		await page.getByRole("slider", { name: "Step" }).fill(String(step));
		await expect(table(page)).toHaveAttribute("data-step", String(step));
	};
	const log = page.getByRole("region", { name: "Action log" });
	const aceOfSpades = log.getByRole("img", { name: "Ace of spades" });
	const noEquity = () =>
		expect(
			page.locator('[data-col="equity"]').filter({ hasText: /%|unknown|…/ }),
		).toHaveCount(0);

	// The hero is seat 1. Seat 2 folds on the turn, and its `shows` line is
	// with the showdown's, after the river.
	await replayHand(page, `${foldShowsLateText}\n\n${foldShowsNoShowdownText}`);
	const timeline = buildTimeline(late);
	const fold = stepOfFold(late, 2);
	const showdown = timeline.frames.findIndex((f) => f.kind === "showdown");
	const last = timeline.frames.length - 1;
	expect(timeline.frames[fold].street).toBe("turn");
	expect(showdown).toBeGreaterThan(fold + 1);
	// From the deal to the step before the showdown, through the fold and the
	// river: the cards are never up and no row names them.
	for (let step = 0; step < showdown; step++) {
		await goTo(step);
		await faceUp(page).toEqual([1]);
		await expect(aceOfSpades).toHaveCount(0);
		await noEquity();
	}
	await expect(log.getByRole("button").nth(fold)).toHaveText("Okafor folds");
	// The showdown turns them up with the hero's, on a seat that has folded,
	// and its row says so after the hands still in. They stay to the end.
	await goTo(showdown);
	await faceUp(page).toEqual([1, 2]);
	const row = log.locator('[aria-current="step"]');
	await expect(row).toHaveText(
		/^Showdown\s*Brannigan shows.*Lindqvist mucks\s*Okafor shows/,
	);
	await expect(row.locator("[data-hand]").nth(2).getByRole("img")).toHaveText([
		"A♠︎",
		"K♠︎",
	]);
	await expect(table(page)).toHaveAccessibleName(
		/Showdown: Brannigan shows 9♥︎ 9♣︎, Lindqvist mucks, Okafor shows A♠︎ K♠︎\./,
	);
	await expect(page.locator('tr[data-seat="2"]')).toContainText("Fold");
	await goTo(last);
	await faceUp(page).toEqual([1, 2]);
	await noEquity();

	// The second hand ends on the turn without a showdown: the folded
	// player's cards turn up on the step that pays the pot, and its row says
	// so after the winner.
	await page.getByLabel("Hand 1 of 2", { exact: true }).selectOption("1");
	await expect(table(page)).toHaveAttribute("data-step", "0");
	const award = buildTimeline(noShowdown).frames.length - 1;
	expect(buildTimeline(noShowdown).frames[award].kind).toBe("award");
	for (const step of [stepOfFold(noShowdown, 2), award - 1]) {
		await goTo(step);
		await faceUp(page).toEqual([1]);
		await expect(aceOfSpades).toHaveCount(0);
	}
	await goTo(award);
	await faceUp(page).toEqual([1, 2]);
	const paid = log.locator('[aria-current="step"]');
	await expect(paid).toHaveText(/^Brannigan wins \$63\.00\s*Okafor shows/);
	await expect(paid.locator("[data-hand]").getByRole("img")).toHaveText([
		"A♠︎",
		"K♠︎",
	]);
	await expect(table(page)).toHaveAccessibleName(
		/Brannigan wins \$63\.00\. Okafor shows A♠︎ K♠︎\./,
	);
	expect(await tooWide(page)).toEqual([]);

	// With every known hand shown the cards leave at the fold, as before, and
	// the rows still say when they were shown.
	await showAllCards(page).click();
	await goTo(award);
	await faceUp(page).toEqual([1]);
	await expect(log.locator('[aria-current="step"]')).toHaveText(
		/^Brannigan wins \$63\.00\s*Okafor shows/,
	);
});

test("one paste can hold hands from both sites, and problems keep their lines", async ({
	page,
}) => {
	const broken = mttText.replace("(13090 in chips)", "(130x0 in chips)");
	const [problem] = parsePokerStars(broken).errors;
	const mixed = `${cashText}\n\n${ggText}\n\n${broken}\n\n${runTwiceText}`;
	// The broken hand's lines, counted in the whole paste.
	const before = `${cashText}\n\n${ggText}\n\n`.split("\n").length - 1;
	const line = "Seat 2: HRdoc_Bram (130x0 in chips)";
	expect(mixed.split("\n")[before + problem.line - 1]).toBe(line);

	await replayHand(page, mixed);
	await expect(
		page.getByText("Imported 3 hands. 3 problems in the text."),
	).toBeVisible();
	const picker = page.getByLabel("Hand 1 of 3", { exact: true });
	await expect(picker.locator("option")).toHaveText([
		/^1 · #999000000302 · Q♥︎ J♥︎$/,
		/^2 · #HD9990000201 · 6♠︎ 4♣︎$/,
		/^3 · #HD9990000101 · A♥︎ K♥︎$/,
	]);
	await expect(page.getByRole("banner")).toContainText("PokerStars · Hand #");
	await picker.selectOption("1");
	await expect(page.getByRole("banner")).toContainText(
		"GGPoker · Hand #HD9990000201",
	);

	await page.getByRole("button", { name: "Review" }).click();
	const row = page.getByRole("alert").getByRole("button").first();
	await expect(row).toContainText(`Line ${before + problem.line}`);
	await expect(row).toContainText(problem.message);
	await expect(row).toContainText(line);
});

test("text from no site it knows is turned down with the sites it reads", async ({
	page,
}) => {
	const box = await openPaste(page);
	await box.fill("\njust some words");
	await page.getByRole("button", { name: "Replay hand" }).click();
	const row = page.getByRole("alert").getByRole("button");
	await expect(row).toHaveCount(1);
	await expect(row).toContainText("Line 2");
	await expect(row).toContainText(
		"Expected a PokerStars or GGPoker hand header",
	);
	await expect(table(page)).toHaveCount(0);
});

test("a long paste shows its progress, can be stopped, and gives up to 2,000 hands", async ({
	page,
	context,
}) => {
	test.slow();
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const box = await openPaste(page);
	const samples = [ggText, cashText, mttText].map((text) => text.trim());
	const long = Array.from({ length: 2003 }, (_, i) => samples[i % 3]).join(
		"\n\n\n",
	);
	// The line the 2,001st hand starts on.
	let starts = 0;
	const cut = long
		.split("\n")
		.findIndex((l) => /^(PokerStars|Poker) Hand #/.test(l) && ++starts > 2000);
	await page.evaluate((text) => navigator.clipboard.writeText(text), long);
	// A fast machine reads 2,000 hands in about a second. Slow the processor
	// down, as a phone's is, so there is time to look and to press Cancel.
	const cdp = await context.newCDPSession(page);
	await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
	await box.focus();
	await page.keyboard.press("ControlOrMeta+V");

	// The page draws while it reads: the count is on screen and moves on.
	// The slowed processor also takes its time to put 3 MB in the box.
	const reading = page.getByText(/^Reading hands · [\d,]+ of 2,000$/);
	await expect(reading).toBeVisible({ timeout: 30_000 });
	const first = await reading.textContent();
	await expect(reading).not.toHaveText(first ?? "", { timeout: 30_000 });
	await expect(page.getByRole("progressbar")).toHaveAttribute("max", "2000");
	await expect(
		page.getByRole("button", { name: "Replay hand" }),
	).toBeDisabled();

	// And it takes a click while it reads: Cancel stops the import.
	await page.getByRole("button", { name: "Cancel" }).click();
	await expect(reading).toHaveCount(0);
	await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
	await page.waitForTimeout(500);
	await expect(table(page)).toHaveCount(0);
	expect(await box.evaluate((area: HTMLTextAreaElement) => area.value)).toBe(
		long,
	);

	// At full speed a fast machine reads the paste before an assertion has
	// had its first look, so an observer this test puts in the page keeps the
	// first reading line that is drawn. Nothing in the app does this.
	await page.evaluate(() => {
		const seen = window as Window & { readingSeen?: string };
		new MutationObserver(() => {
			seen.readingSeen ??= [...document.querySelectorAll("p")]
				.map((line) => line.textContent ?? "")
				.find((line) => line.startsWith("Reading hands"));
		}).observe(document.body, {
			childList: true,
			subtree: true,
			characterData: true,
		});
	});
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0", {
		timeout: 60_000,
	});
	// The second read showed its progress too.
	expect(
		await page.evaluate(
			() => (window as Window & { readingSeen?: string }).readingSeen,
		),
	).toMatch(/^Reading hands · [\d,]+ of 2,000$/);
	await expect(
		page.getByText("Imported 2,000 hands. 1 problem in the text."),
	).toBeVisible();
	await expect(
		page.getByLabel("Hand 1 of 2,000", { exact: true }).locator("option"),
	).toHaveCount(2000);
	await page.getByRole("button", { name: "Review" }).click();
	const row = page.getByRole("alert").getByRole("button");
	await expect(row).toHaveCount(1);
	await expect(row).toContainText(`Line ${cut + 1}`);
	await expect(row).toContainText(
		"Only the first 2,000 hands of a paste are imported: the 3 from this line on were left out",
	);
});

test("a read stops when the history moves off the paste view, so forward keeps the hand", async ({
	page,
	context,
}) => {
	test.slow();
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const box = await openPaste(page);
	const banner = page.getByRole("banner");
	await box.fill(ggText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(banner).toContainText("GGPoker");
	const entries = await page.evaluate(() => history.length);

	// Back to the paste box, and paste a long text of other hands: PokerStars
	// first, so a hand it opened would show.
	await page.goBack();
	await expect(box).toHaveValue(ggText);
	const samples = [cashText, mttText, ggText].map((text) => text.trim());
	const long = Array.from({ length: 2000 }, (_, i) => samples[i % 3]).join(
		"\n\n\n",
	);
	await page.evaluate((text) => navigator.clipboard.writeText(text), long);
	// Slowed as a phone is, so the read is still going when forward is pressed.
	const cdp = await context.newCDPSession(page);
	await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
	// The paste takes the place of the hand that is in the box.
	await box.focus();
	await page.keyboard.press("ControlOrMeta+A");
	await page.keyboard.press("ControlOrMeta+V");
	const reading = page.getByText(/^Reading hands · [\d,]+ of 2,000$/);
	await expect(reading).toBeVisible({ timeout: 30_000 });

	// Forward, while it reads: the hand that was open is back, and stays.
	await page.goForward();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(banner).toContainText("GGPoker");
	await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

	// One press of "New hand" is the paste view, and the read is not going on
	// there: it stopped when the view changed, so it never opened its hands.
	await page.getByRole("button", { name: "New hand" }).click();
	await expect(box).toBeVisible();
	expect(await reading.count()).toBe(0);
	expect(await table(page).count()).toBe(0);
	await expect(page.getByRole("button", { name: "Replay hand" })).toBeEnabled();
	expect(await box.evaluate((area: HTMLTextAreaElement) => area.value)).toBe(
		long,
	);
	// History still holds one replay entry, of the first hand.
	expect(await page.evaluate(() => history.length)).toBe(entries);
	await page.goForward();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(banner).toContainText("GGPoker");
	expect(await page.evaluate(() => history.length)).toBe(entries);
});

test("back from the replay returns to the paste view with its text, and a reload starts again", async ({
	page,
}) => {
	const box = await openPaste(page);
	const home = page.url();
	await box.fill(ggText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	// The replay has no address of its own.
	expect(page.url()).toBe(home);

	await page.goBack();
	await expect(box).toHaveValue(ggText);
	expect(page.url()).toBe(home);
	await page.goForward();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(page.getByRole("banner")).toContainText("GGPoker");

	// "New hand" is the same step back, and the hand can be opened again.
	await page.getByRole("button", { name: "New hand" }).click();
	await expect(box).toHaveValue(ggText);
	await page.getByRole("button", { name: "Back to the replay" }).click();
	await expect(table(page)).toBeVisible();
	await page.goBack();
	await expect(box).toHaveValue(ggText);
	await page.goForward();
	await expect(table(page)).toBeVisible();

	// Nothing is saved: a reload forgets the hand and opens the empty paste
	// view, and going back from there stays on the paste view.
	await page.reload();
	await expect(box).toHaveAttribute("data-ready", "true");
	await expect(box).toHaveValue("");
	await expect(table(page)).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Back to the replay" }),
	).toHaveCount(0);
	await page.goBack();
	await expect(box).toHaveAttribute("data-ready", "true");
	expect(page.url()).toBe(home);
	await expect(table(page)).toHaveCount(0);
});

test("hiding names shows Hero and villains by position, in the page and on the table", async ({
	page,
}) => {
	await replayHand(page, mttText);
	const panel = page.getByRole("complementary");
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("ArrowRight");
	await expect(panel).toContainText("HRdoc_Fen raises to 1,100");
	await expect(table(page)).toHaveAccessibleName(/HRdoc_Fen raises to 1,100\./);

	await page.getByRole("switch", { name: "Hide names" }).click();
	await expect(panel).toContainText("Villain UTG raises to 1,100");
	await expect(table(page)).toHaveAccessibleName(
		/Villain UTG raises to 1,100\./,
	);
	await expect(page.locator('tr[data-seat="8"] [data-col="name"]')).toHaveText(
		"Hero",
	);
	await expect(page.locator('tr[data-seat="1"] [data-col="name"]')).toHaveText(
		"Villain",
	);
	for (const { name } of mtt.seats.filter((s) => s.seat !== mtt.heroSeat))
		await expect(page.locator("body")).not.toContainText(name);
});

for (const scheme of ["dark", "light"] as const)
	test.describe(`in the ${scheme} theme`, () => {
		// The system says the other one, and chooses nothing: the page is dark
		// until the control in the top bar is pressed (issue #103).
		test.use({ colorScheme: scheme === "dark" ? "light" : "dark" });

		test("the page is the colour of the table's background", async ({
			page,
		}) => {
			await replayHand(page, mttText);
			if (scheme === "light")
				await page
					.getByRole("button", { name: "Switch to light theme" })
					.click();
			const hex = themes[scheme].bg;
			const rgb = [1, 3, 5].map((i) =>
				Number.parseInt(hex.slice(i, i + 2), 16),
			);
			await expect(page.locator("body")).toHaveCSS(
				"background-color",
				`rgb(${rgb.join(", ")})`,
			);
			// The canvas is drawn in that theme: its corner pixel is that colour.
			expect(
				await table(page).evaluate((canvas: HTMLCanvasElement) => [
					...(canvas.getContext("2d")?.getImageData(1, 1, 1, 1).data ?? []),
				]),
			).toEqual([...rgb, 255]);
		});
	});

test.describe("with reduced motion", () => {
	test.use({ contextOptions: { reducedMotion: "reduce" } });

	test("a step lands settled and Play goes from one settled step to the next", async ({
		page,
	}) => {
		await replayHand(page, threeWayText);
		const canvas = table(page);
		await page.getByRole("button", { name: "Step forward" }).click();
		await expect(canvas).toHaveAttribute("data-step", "1");
		expect(await canvas.getAttribute("data-settled")).toBe("true");

		await page.getByLabel("Speed").selectOption("4");
		await page.getByRole("button", { name: "Play" }).click();
		const steps = new Set<string | null>();
		for (let i = 0; i < 12; i++) {
			expect(await canvas.getAttribute("data-settled")).toBe("true");
			steps.add(await canvas.getAttribute("data-step"));
			await page.waitForTimeout(100);
		}
		expect(steps.size).toBeGreaterThanOrEqual(3);
	});

	test("Play on the last step starts again from the deal already settled", async ({
		page,
	}) => {
		await replayHand(page, threeWayText);
		const canvas = table(page);
		const scrubber = page.getByRole("slider", { name: "Step" });
		const last = await scrubber.getAttribute("max");
		await scrubber.fill(String(last));
		await expect(canvas).toHaveAttribute("data-step", String(last));

		// Every picture the canvas is given from here on, with its time: the
		// page tells a step and whether it has settled in two attributes.
		await canvas.evaluate((element) => {
			const seen: { at: number; step: string; settled: string }[] = [];
			const note = () =>
				seen.push({
					at: performance.now(),
					step: element.getAttribute("data-step") ?? "",
					settled: element.getAttribute("data-settled") ?? "",
				});
			new MutationObserver(note).observe(element, {
				attributes: true,
				attributeFilter: ["data-step", "data-settled"],
			});
			(window as unknown as { seen: typeof seen }).seen = seen;
		});
		// At half speed the deal stands for as long as it takes with motion at
		// that speed, its move and its hold, and then the blinds are there.
		const deal = buildTimeline(threeWay).frames[0];
		const stands = (deal.end - deal.start) / 0.5;
		expect(stands).toBeGreaterThanOrEqual(1000);
		await page.getByLabel("Speed").selectOption("0.5");
		await page.getByRole("button", { name: "Play" }).click();
		await expect(canvas).toHaveAttribute("data-step", "0");
		await expect(canvas).toHaveAttribute("data-step", "1");
		const seen = await page.evaluate(
			() =>
				(
					window as unknown as {
						seen: { at: number; step: string; settled: string }[];
					}
				).seen,
		);
		// Nothing but settled steps was drawn: the deal, then the blinds.
		expect(seen.map((s) => s.settled)).not.toContain("false");
		expect([...new Set(seen.map((s) => s.step))].slice(0, 2)).toEqual([
			"0",
			"1",
		]);
		const at = (step: string) => seen.find((s) => s.step === step)?.at ?? 0;
		// The clock counts from the first frame after Play, so the deal is on
		// screen a frame or two longer than its length, never shorter.
		expect(at("1") - at("0")).toBeGreaterThanOrEqual(stands - 20);
		expect(at("1") - at("0")).toBeLessThan(stands + 1000);
	});
});
