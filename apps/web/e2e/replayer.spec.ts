import { readFileSync } from "node:fs";
import {
	equity,
	formatAmount,
	formatRatio,
	type HandRecord,
	type ParseResult,
	parseGGPoker,
	parsePokerStars,
	replay,
	stats,
} from "@hand-replayer/engine";
import { buildTimeline, themes } from "@hand-replayer/table";
import { expect, type Page, test } from "@playwright/test";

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
only(threeWayText);
const gg = only(ggText, parseGGPoker);
const runTwice = only(runTwiceText, parseGGPoker);

const table = (page: Page) => page.locator('canvas[data-ready="true"]');
const stat = (page: Page, id: string) => page.locator(`[data-stat="${id}"]`);
const cell = (page: Page, seat: number, column: string) =>
	page.locator(`tr[data-seat="${seat}"] [data-col="${column}"]`);
const streetTab = (page: Page, name: string) =>
	page
		.getByRole("group", { name: "Jump to a street" })
		.getByRole("button", { name, exact: true });

/** Opens the page and waits until the paste box is alive. */
async function openPaste(page: Page) {
	await page.goto("/");
	const box = page.getByLabel("Hand history");
	await expect(box).toHaveAttribute("data-ready", "true");
	return box;
}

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

			await expect(stat(page, "pot")).toHaveText(formatAmount(pot, mtt));
			await expect(stat(page, "pot")).toHaveText("17,450");
			for (const player of state.players)
				await expect(cell(page, player.seat, "stack")).toHaveText(
					formatAmount(player.stack, mtt),
				);
			await expect(cell(page, 5, "stack")).toHaveText("17,137");
			await expect(cell(page, 8, "stack")).toHaveText("0");
			await expect(table(page)).toHaveAccessibleName(/river.*Pot 17,450\./);

			// The same step in big blinds.
			await page.getByRole("switch", { name: "BB" }).click();
			await expect(stat(page, "pot")).toHaveText(formatAmount(pot, mtt, "bb"));
			await expect(stat(page, "pot")).toHaveText("34.9 BB");
			for (const player of state.players)
				await expect(cell(page, player.seat, "stack")).toHaveText(
					formatAmount(player.stack, mtt, "bb"),
				);
			await expect(cell(page, 5, "stack")).toHaveText("34.27 BB");
			await expect(table(page)).toHaveAccessibleName(/Pot 34\.9 BB\./);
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
			await expect(stat(page, "effective")).toHaveText(
				formatAmount(figures.effectiveStack ?? 0, mtt),
			);
			await expect(stat(page, "spr")).toHaveText(formatRatio(figures.spr));
			await expect(stat(page, "to-call")).toHaveText(
				formatAmount(figures.facing.toCall, mtt),
			);
			await expect(stat(page, "pot-odds")).toHaveText(
				formatRatio(figures.facing.potOdds, "percent"),
			);
			await expect(stat(page, "bet-size")).toHaveText(
				formatRatio(figures.facing.betPct, "percent"),
			);
			await expect(stat(page, "to-act")).toHaveText("UTG+1HRdoc_Gil");
			for (const stack of figures.stacks)
				await expect(cell(page, stack.seat, "m")).toHaveText(
					formatRatio(stack.m),
				);
			await expect(
				page.getByRole("region", { name: "Action log" }).getByRole("listitem"),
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

	// The same on the two-handed sample hand.
	await page.getByRole("button", { name: "New hand" }).click();
	await page.getByLabel("Hand history").fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await streetTab(page, "Flop").click();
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

	await expect(stat(page, "pot")).toHaveText("1,290");
	await page.keyboard.press("b");
	await expect(stat(page, "pot")).toHaveText("2.58 BB");
	await expect(page.getByRole("switch", { name: "BB" })).toBeChecked();
	await page.keyboard.press("b");
	await expect(stat(page, "pot")).toHaveText("1,290");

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
			.all();
		expect(controls.length).toBeGreaterThanOrEqual(12);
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
	const picker = page.getByLabel("Hand 1 of 2");
	await expect(picker.locator("option")).toHaveText([
		/^1 · #999000000301 · A♣︎ K♦︎$/,
		/^2 · #999000000302 · Q♥︎ J♥︎$/,
	]);
	await expect(stat(page, "pot")).toHaveText("0");
	await page.keyboard.press("ArrowRight");
	await expect(stat(page, "pot")).toHaveText("1,290");

	// The second hand starts from its own deal, in dollars.
	await picker.selectOption("1");
	await expect(
		page.getByRole("heading", { name: "$0.02/$0.05 cash game" }),
	).toBeVisible();
	await expect(page.getByLabel("Hand 2 of 2")).toBeVisible();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await page.keyboard.press("ArrowRight");
	await expect(stat(page, "pot")).toHaveText("$0.07");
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
	await expect(stat(page, "pot")).toHaveText(formatAmount(pot, gg));
	await expect(stat(page, "pot")).toHaveText("$5.75");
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
	await expect(log.getByRole("button").last()).toHaveText(/^Turn · run 1/);
	await expect(log.getByRole("button").last()).toContainText("Q♣︎");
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
	await expect(log).toContainText("Run 1: 5e6f7a8b wins $8.08");
	await expect(log).not.toContainText("Run 2");
	await expect(stat(page, "pot")).toHaveText("$8.07");
	await expect(cell(page, villain, "stack")).toHaveText("$8.08");
	await expect(page.locator(`tr[data-seat="${villain}"]`)).toContainText(
		"Wins run 1",
	);
	await expect(table(page)).toHaveAccessibleName(
		/river, run 1, step \d+ of \d+\. Run 1: 5e6f7a8b wins \$8\.08\. Pot \$8\.07\./,
	);

	// The second run's turn comes after it, with the second board's card and
	// equity on the second board: the first run's cards are out of the deck.
	await goTo(stepOf("street", "turn", 2));
	await expect(page.getByRole("status")).toHaveText(
		`Turn · run 2 · Step ${stepOf("street", "turn", 2) + 1} of ${total}`,
	);
	await expect(log.getByRole("button").last()).toHaveText(/^Turn · run 2/);
	await expect(log.getByRole("button").last()).toContainText("K♣︎");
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
	await expect(log).toContainText("Run 1: 5e6f7a8b wins $8.08");
	await expect(log).toContainText("Run 2: Hero wins $8.07");
	await expect(page.locator(`tr[data-seat="${hero}"]`)).toContainText(
		"Wins run 2",
	);
	await expect(cell(page, hero, "stack")).toHaveText("$12.12");
	await expect(cell(page, villain, "stack")).toHaveText("$8.08");
	await expect(stat(page, "pot")).toHaveText("$0.00");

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
	const picker = page.getByLabel("Hand 1 of 3");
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
		page.getByLabel("Hand 1 of 2,000").locator("option"),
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
		test.use({ colorScheme: scheme });

		test("the page is the colour of the table's background", async ({
			page,
		}) => {
			await replayHand(page, mttText);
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

		// At half speed the deal stands for two seconds before the next step.
		await page.getByLabel("Speed").selectOption("0.5");
		await page.getByRole("button", { name: "Play" }).click();
		await expect(canvas).toHaveAttribute("data-step", "0");
		for (let i = 0; i < 8; i++) {
			expect(await canvas.getAttribute("data-step")).toBe("0");
			expect(await canvas.getAttribute("data-settled")).toBe("true");
			await page.waitForTimeout(100);
		}
		await expect(canvas).toHaveAttribute("data-step", "1");
		expect(await canvas.getAttribute("data-settled")).toBe("true");
	});
});
