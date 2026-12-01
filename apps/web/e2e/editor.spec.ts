import { readFileSync } from "node:fs";
import { type HandRecord, parsePokerStars } from "@hand-replayer/engine";
import {
	type Browser,
	expect,
	type Locator,
	type Page,
	test,
} from "@playwright/test";
import { namePlayers, sixNamedPlayers } from "./editor-hand";
import { openPaste, startScreen } from "./paste";
import { CLOUDFLARE_WAIT, saveInDialog, TEST_TOKEN } from "./person-check";
import { BACKEND } from "./servers";

const read = (path: string) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
/** A GGPoker hand whose straddle comes from the button, not the usual seat. */
const straddleFromButton = read(
	"packages/engine/src/ggpoker/fixtures/straddle_button.txt",
);
/** A GGPoker hand run twice from the turn. */
const runTwice = read("packages/engine/src/ggpoker/fixtures/run_it_twice.txt");
const mtt: HandRecord = parsePokerStars(
	read("docs/research/samples/pokerstars_mtt.txt"),
).hands[0];

// The hand editor, at /new and /h/<id>/edit. These tests save hands in the
// local Convex backend that Playwright starts.

const NOTE = "Sizing up: the nine changes nothing, and queens have to call.";

const table = (page: Page) => page.locator('canvas[data-ready="true"]');
const cell = (page: Page, seat: number, column: string) =>
	page.locator(`tr[data-seat="${seat}"] [data-col="${column}"]`);
const field = (page: Page, name: string) =>
	page.getByLabel(name, { exact: true });
/**
 * The name field of the player in `seat` of the record. The form shows no
 * seat number: a row is named by its position ("Name of the SB"), and carries
 * the record's seat for tests like these, which follow one player.
 */
const seatName = (page: Page, seat: number) =>
	page.locator(`li[data-seat="${seat}"] input[aria-label^="Name of"]`);
/** The composer: what the hand needs next. */
const composer = (page: Page) => page.getByRole("region", { name: "Next" });
const next = (page: Page) => composer(page).locator("[data-next]");
const log = (page: Page) => page.getByRole("region", { name: "Hand so far" });
const tab = (page: Page, name: string) => page.getByRole("tab", { name });

/**
 * Opens "More settings" in the setup's Blinds section, where the ante, the
 * straddle and the rake are, when it is closed.
 */
async function openMoreSettings(page: Page) {
	const more = page.getByRole("button", {
		name: "More settings for the blinds",
	});
	if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
	await expect(more).toHaveAttribute("aria-expanded", "true");
}

/**
 * Opens the editor on a new hand, waits until it is alive, and makes the hand
 * six players named "Player 1" to "Player 6", as these tests were written for.
 */
async function openEditor(page: Page) {
	await page.goto("/new");
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await expect(tab(page, "Setup")).toHaveAttribute("aria-selected", "true");
	await sixNamedPlayers(page);
}

/** Presses one of the composer's action buttons, by its whole name. */
const act = (page: Page, name: string) =>
	composer(page).getByRole("button", { name, exact: true }).click();

/** Types an amount and makes the bet or raise. */
async function size(page: Page, verb: "Bet" | "Raise to", amount: string) {
	await field(page, verb).fill(amount);
	await composer(page)
		.getByRole("button", { name: new RegExp(`^${verb} `) })
		.click();
}

/** Picks cards in the open picker and confirms. */
async function pick(page: Page, cards: string[], confirm: string) {
	const dialog = page.getByRole("dialog");
	for (const card of cards)
		await dialog.locator(`[data-card="${card}"]`).click();
	await dialog.getByRole("button", { name: confirm }).click();
	await expect(dialog).toBeHidden();
}

/**
 * Sets up an 8-max tournament with a big blind ante: blinds 100/200, ante
 * 200, the button on seat 1. Seat 4, under the gun, is short with 3,000; the
 * big blind on seat 3 has 15,000 and the hero on seat 6 has 20,000.
 */
async function setUpTournament(page: Page) {
	await page.getByRole("radio", { name: "Tournament" }).check();
	await field(page, "Number of players").selectOption("8");
	await namePlayers(page);
	await field(page, "Small blind").fill("100");
	await field(page, "Big blind").fill("200");
	await openMoreSettings(page);
	await field(page, "Ante").selectOption({ label: "Big blind ante" });
	await field(page, "Ante amount").fill("200");
	await page.getByRole("radio", { name: "Chips" }).check();
	const stacks: Record<number, string> = { 3: "15000", 4: "3000", 6: "20000" };
	for (let seat = 1; seat <= 8; seat++)
		await field(page, `Stack of Player ${seat}`).fill(stacks[seat] ?? "10000");
	// The hero is the sixth player: the lojack, five from the button. Who the
	// hero is is behind the Players section's More settings.
	await page
		.getByRole("button", { name: "More settings for the players" })
		.click();
	await field(page, "Hero").selectOption({ label: "Player 6" });
	await expect(field(page, "Hero's position")).toHaveValue("LJ");
	await page.getByRole("button", { name: /^Cards of Player 6/ }).click();
	await pick(page, ["Ah", "Ad"], "Done");
}

/**
 * Plays the hand: seat 4 shoves 3,000, the hero and the big blind call, and
 * the two of them bet every street. `riverBet` is what the hero bets on the
 * river.
 */
async function playTournamentHand(page: Page) {
	await tab(page, "Actions").click();
	await expect(next(page)).toHaveText("To actUTGPlayer 4");
	await composer(page).getByRole("button", { name: "All-in" }).click();
	await act(page, "Raise to 3,000 All-in");
	await act(page, "Fold"); // seat 5
	await expect(next(page)).toContainText("Player 6");
	await act(page, "Call 3,000");
	for (const seat of [7, 8, 1, 2]) {
		await expect(next(page)).toContainText(`Player ${seat}`);
		await act(page, "Fold");
	}
	await expect(next(page)).toContainText("Player 3");
	await act(page, "Call 2,800");

	await act(page, "Deal the flop");
	await pick(page, ["Ks", "7d", "2c"], "Deal the flop");
	await act(page, "Check");
	await size(page, "Bet", "2000");
	await act(page, "Call 2,000");

	await act(page, "Deal the turn");
	await pick(page, ["9h"], "Deal the turn");
	await act(page, "Check");
	await size(page, "Bet", "4000");
	await act(page, "Call 4,000");

	await act(page, "Deal the river");
	await pick(page, ["3s"], "Deal the river");
	await act(page, "Check");
	await size(page, "Bet", "3000");
	await act(page, "Call 3,000");
	await expect(next(page)).toHaveText("Showdown");
}

/** A showdown row's choice: the player shows, giving the cards if nobody has them. */
async function shows(page: Page, seat: number, cards?: string[]) {
	const row = composer(page).locator(`li[data-seat="${seat}"]`);
	await row.getByRole("radio", { name: "Shows" }).click();
	if (cards) await pick(page, cards, "Done");
	await expect(row.getByRole("radio", { name: "Shows" })).toBeChecked();
}

/**
 * Saves the new hand through the save dialog's person check, and returns its
 * link from the share dialog it lands on.
 */
async function saveNewHand(page: Page) {
	await page.getByRole("button", { name: "Save & share" }).click();
	await saveInDialog(page.getByRole("dialog"));
	await page.waitForURL(/\/h\/[0-9A-Za-z]{16}$/, { timeout: CLOUDFLARE_WAIT });
	const dialog = page.getByRole("dialog");
	const link = await dialog.getByRole("textbox", { name: "Link" }).inputValue();
	expect(link).toBe(page.url());
	await dialog.getByRole("button", { name: "Close" }).click();
	return new URL(link).pathname;
}

/** Puts the replay on its last step. */
async function toTheEnd(page: Page) {
	const slider = page.getByRole("slider", { name: "Step" });
	const last = (await slider.getAttribute("max")) ?? "";
	await slider.fill(last);
	await expect(table(page)).toHaveAttribute("data-step", last);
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
			.map((element) => `${element.tagName}.${element.className}`.slice(0, 80));
	});

test("a tournament hand with a side pot is built, noted, saved and shared, then edited", async ({
	page,
	browser,
}) => {
	test.slow();
	const socket = await throughSocket(page);
	await openEditor(page);
	await setUpTournament(page);
	await playTournamentHand(page);

	// The preview is the hand so far: the river, with all the bets in.
	await expect(page.getByRole("status")).toContainText("River");
	// Three stacks of 3,000, the small blind's 100 and the ante's 200 make the
	// main pot; the side pot is 2,000 + 4,000 + 3,000 from each of two players.
	await expect(composer(page)).toContainText(
		"Main pot 9,300 · Side pot 18,000",
	);

	// Nobody has seen the villains' hands: the pots can't be awarded yet.
	await expect(composer(page)).toContainText("Say who shows and who mucks");
	await shows(page, 3, ["Qs", "Qh"]);
	await shows(page, 4, ["Kc", "Kd"]);
	await shows(page, 6);
	// Kings make a set on K 7 2 9 3 and take the main pot; the hero's aces
	// beat the queens for the side pot. The evaluator awards both.
	await expect(composer(page).locator("[data-result] li")).toHaveText([
		"WinsPlayer 49,300",
		"WinsPlayer 618,000",
	]);

	// A note on the turn bet.
	await log(page).getByRole("button", { name: "Player 6 bets 4,000" }).click();
	await field(page, "Note").fill(NOTE);
	await expect(log(page)).toContainText(`${NOTE.length} / 280`);
	await log(page).getByRole("button", { name: "Done" }).click();
	await expect(log(page).locator("[data-note]")).toHaveText(`Note${NOTE}`);

	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	// The new tournament has an id of its own, all digits (issue #168): it is
	// written into an export as it is, and never shown.
	const tournamentId = (await storedHand(page, publicId)).record.tournament?.id;
	expect(tournamentId).toMatch(/^9\d{9}$/);

	// The share link, in a browser that never saw the editor.
	const other = await browser.newContext();
	try {
		const viewer = await other.newPage();
		await viewer.goto(path);
		await expect(table(viewer)).toHaveAttribute("data-step", "0");
		await toTheEnd(viewer);
		const replayLog = viewer.getByRole("region", { name: "Action log" });
		await expect(replayLog).toContainText(
			"Villain UTG wins 9,300 · Hero wins 18,000",
		);
		// Each stack after the award: what was left, plus what was won.
		await expect(cell(viewer, 4, "stack")).toHaveText("9,300");
		await expect(cell(viewer, 6, "stack")).toHaveText("26,000");
		await expect(cell(viewer, 3, "stack")).toHaveText("2,800");
		// The note is on its action in the log, and read out with the table.
		await expect(replayLog.locator("[data-note]")).toHaveText(`Note${NOTE}`);
		await replayLog.getByRole("button", { name: /^Hero bets 4,000/ }).click();
		await expect(table(viewer)).toHaveAttribute(
			"aria-label",
			new RegExp(`Hero bets 4,000\\. .*Note: ${NOTE}$`),
		);
		// Nobody but the browser that saved the hand is offered Edit.
		await expect(viewer.getByRole("link", { name: "Edit" })).toHaveCount(0);
		// A note is written only in the editor: the saved hand's page, on the
		// noted action, has no note button (issue #154).
		await expect(
			viewer.getByRole("button", { name: /^(Add|Edit) note$/ }),
		).toHaveCount(0);

		// Back in the browser that saved it: edit the hand.
		await page.getByRole("link", { name: "Edit" }).click();
		await page.waitForURL(/\/h\/[0-9A-Za-z]{16}\/edit$/);
		await expect(tab(page, "Actions")).toHaveAttribute("aria-selected", "true");
		await expect(page.locator("body")).not.toContainText(tournamentId ?? "");
		// It opens as it was saved: at its showdown, with its note.
		await expect(next(page)).toHaveText("Showdown");
		await expect(log(page).locator("[data-note]")).toHaveText(`Note${NOTE}`);

		// Change the river bet from 3,000 to 5,000. The call follows it.
		await log(page)
			.getByRole("button", { name: "Player 6 bets 3,000" })
			.click();
		await field(page, "Bet").fill("5000");
		await log(page).getByRole("button", { name: "Change amount" }).click();
		await expect(
			log(page).getByRole("button", { name: "Player 3 calls 5,000" }),
		).toBeVisible();
		await expect(composer(page).locator("[data-result] li")).toHaveText([
			"WinsPlayer 49,300",
			"WinsPlayer 622,000",
		]);
		// The page hears nothing new from the server until released: its live
		// query still has the hand as it was before this save.
		socket.hold();
		await page.getByRole("button", { name: "Save changes" }).click();
		await page.waitForURL(new RegExp(`${path}$`));

		// The saved page shows the changed hand at once, never the one its
		// query still has (issue #65).
		const saverLog = page.getByRole("region", { name: "Action log" });
		await toTheEnd(page);
		await expect(saverLog).toContainText("Hero bets 5,000");
		const end = await table(page).getAttribute("data-step");
		// When the server's copy arrives it is the hand that was saved: the
		// replay keeps its place.
		const at = await storedAt(page, publicId);
		// The edit kept the tournament's id.
		expect((await storedHand(page, publicId)).record.tournament?.id).toBe(
			tournamentId,
		);
		socket.release();
		await expect(page.locator(`[data-stored-at="${at}"]`)).toBeAttached();
		await expect(table(page)).toHaveAttribute("data-step", end ?? "");
		await expect(saverLog).toContainText("Hero bets 5,000");
		// Where it was open, the hand changed underneath: the replay starts
		// again with the changed hand (it was on the turn bet).
		await expect(viewer.locator(`[data-stored-at="${at}"]`)).toBeAttached();
		await expect(table(viewer)).toHaveAttribute("data-step", "0");
		await toTheEnd(viewer);

		// The share link now shows the changed hand, also where it was open.
		for (const reader of [page, viewer]) {
			const text = reader.getByRole("region", { name: "Action log" });
			await expect(text).toContainText("Hero bets 5,000");
			await expect(text).toContainText(
				"Villain UTG wins 9,300 · Hero wins 22,000",
			);
			await expect(text.locator("[data-note]")).toHaveText(`Note${NOTE}`);
			await expect(cell(reader, 6, "stack")).toHaveText("28,000");
			await expect(cell(reader, 3, "stack")).toHaveText("800");
		}
	} finally {
		await other.close();
	}
});

test("an amount below the minimum raise can't be entered", async ({ page }) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	// A new hand: $0.50/$1.00, so the smallest raise is to $2.00.
	await expect(next(page)).toHaveText("To actUTGPlayer 4");
	const raise = composer(page).getByRole("button", { name: /^Raise to/ });
	await expect(raise).toHaveText("Raise to$2.00");
	await expect(composer(page)).toContainText("Min $2.00 · Max $100.00");

	const amount = field(page, "Raise to");
	await amount.fill("1.50");
	await expect(amount).toHaveAttribute("aria-invalid", "true");
	await expect(composer(page)).toContainText("The minimum raise is to $2.00.");
	await expect(raise).toBeDisabled();
	// Neither the button nor Enter makes the raise.
	await raise.click({ force: true });
	await amount.press("Enter");
	await expect(next(page)).toHaveText("To actUTGPlayer 4");
	await expect(log(page).getByRole("listitem")).toHaveCount(2);

	// More than the stack is refused too.
	await amount.fill("100.01");
	await expect(composer(page)).toContainText(
		"The most this player can put in is $100.00.",
	);
	await expect(raise).toBeDisabled();

	// The same amount in big blinds, and as a share of the pot.
	await page.getByRole("radio", { name: "BB", exact: true }).check();
	await amount.fill("1.5");
	await expect(raise).toBeDisabled();
	await amount.fill("3");
	await expect(raise).toHaveText("Raise to$3.00");
	await page.getByRole("radio", { name: "% pot" }).check();
	// The pot is $1.50 and the call $1.00: a pot-sized raise is to $3.50.
	await composer(page)
		.getByRole("button", { name: "Pot", exact: true })
		.click();
	await expect(raise).toHaveText("Raise to$3.50");
	await expect(amount).toHaveValue("100");

	// A legal amount goes in, by Enter.
	await amount.press("Enter");
	await expect(
		log(page).getByRole("button", { name: "Player 4 raises to $3.50" }),
	).toBeVisible();
	await expect(next(page)).toHaveText("To actHJPlayer 5");
	// Now the smallest raise is by another $2.50, to $6.00.
	await expect(composer(page)).toContainText("Min $6.00");
	await field(page, "Raise to").fill("5.99");
	await expect(
		composer(page).getByRole("button", { name: /^Raise to/ }),
	).toBeDisabled();
});

test("the card picker blocks a card that is already in the hand", async ({
	page,
}) => {
	await openEditor(page);
	const picker = page.getByRole("dialog");
	const card = (name: string): Locator =>
		picker.getByRole("button", { name, exact: false }).first();

	await page.getByRole("button", { name: /^Cards of Player 1/ }).click();
	await pick(page, ["As", "Kd"], "Done");
	await expect(
		page.getByRole("button", { name: "Cards of Player 1: A♠︎ K♦︎" }),
	).toBeVisible();

	// Another player can't hold either card.
	await page.getByRole("button", { name: /^Cards of Player 2/ }).click();
	for (const taken of ["As", "Kd"]) {
		const button = picker.locator(`[data-card="${taken}"]`);
		await expect(button).toBeDisabled();
		await expect(button).toHaveAccessibleName(/, already in the hand$/);
		await button.click({ force: true });
	}
	await expect(card("Card 1: empty")).toBeVisible();
	// A card picked here can't fill the second slot as well: picking it again
	// puts it back.
	await picker.locator('[data-card="Qh"]').click();
	await expect(card("Card 1: Queen of hearts")).toBeVisible();
	await picker.locator('[data-card="Qh"]').click();
	await expect(card("Card 1: empty")).toBeVisible();
	await pick(page, ["Qh", "Qc"], "Done");

	// Nor can the board: play to the flop and look at the picker again.
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1]) await act(page, "Fold");
	await act(page, "Call $0.50");
	await act(page, "Check");
	await act(page, "Deal the flop");
	for (const taken of ["As", "Kd", "Qh", "Qc"])
		await expect(picker.locator(`[data-card="${taken}"]`)).toBeDisabled();
	// Two cards are not a flop.
	await picker.locator('[data-card="2c"]').click();
	await picker.locator('[data-card="7d"]').click();
	await expect(
		picker.getByRole("button", { name: "Deal the flop" }),
	).toBeDisabled();
	await pick(page, ["Ts"], "Deal the flop");

	// The flop's cards are now taken for the turn, and for a player's hand.
	await act(page, "Check");
	await act(page, "Check");
	await act(page, "Deal the turn");
	for (const taken of ["2c", "7d", "Ts", "As"])
		await expect(picker.locator(`[data-card="${taken}"]`)).toBeDisabled();
	await picker.getByRole("button", { name: "Cancel" }).click();
	// Changing the flop offers its own cards again, and no others in use.
	await log(page).getByRole("button", { name: /^Flop/ }).click();
	await expect(picker.locator('[data-card="2c"]')).toBeEnabled();
	await expect(picker.locator('[data-card="2c"]')).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(picker.locator('[data-card="Qc"]')).toBeDisabled();
});

test("problems are shown where they are, and stop a save", async ({ page }) => {
	await openEditor(page);
	// A big blind below the small blind: the engine's reason, at the field.
	// The small blind is typed first, so that the big blind doesn't fill it in.
	await field(page, "Small blind").fill("0.5");
	await field(page, "Big blind").fill("0.25");
	await expect(field(page, "Small blind")).toHaveValue("0.5");
	await expect(field(page, "Big blind")).toHaveAttribute(
		"aria-invalid",
		"true",
	);
	await expect(page.getByRole("tabpanel")).toContainText(
		"The big blind can't be smaller than the small blind.",
	);
	await expect(tab(page, "Setup")).toContainText("1 problem");
	await expect(page.getByRole("status")).toHaveText(
		"Finish the setup to see the table.",
	);

	// Save lists what is in the way instead of saving, and goes to it.
	await page.getByRole("button", { name: "Save & share" }).click();
	const list = page.getByRole("alert");
	await expect(list).toContainText("1 problem to fix before saving");
	await expect(page).toHaveURL(/\/new$/);
	await tab(page, "Actions").click();
	await expect(composer(page)).toContainText("Finish the setup");
	await list.getByRole("button").click();
	await expect(field(page, "Big blind")).toBeFocused();
	await field(page, "Big blind").fill("1");
	await expect(list).toBeHidden();

	// An action that a later change makes impossible stays, with the reason.
	await tab(page, "Actions").click();
	await size(page, "Raise to", "3");
	await act(page, "Call $3.00");
	await tab(page, "Setup").click();
	await field(page, "Stack of Player 4").fill("2");
	await expect(tab(page, "Actions")).toContainText("1 problem");
	await tab(page, "Actions").click();
	await expect(log(page)).toContainText(
		"Player 4 raises to $3.00. This amount isn't allowed here. The 1 action after it waits on it.",
	);
	await expect(next(page)).toHaveText("Problem");
	await log(page).getByRole("button", { name: "Remove from here" }).click();
	await expect(next(page)).toHaveText("To actUTGPlayer 4");
	// Player 4 has two big blinds: the only raise is all in.
	await expect(composer(page)).toContainText("Min $2.00 · Max $2.00");
});

test("undo takes back the last thing, and a hand that ends by folds awards the pot", async ({
	page,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	const undo = composer(page).getByRole("button", { name: /^Undo/ });
	await expect(undo).toBeDisabled();
	// Keys: F folds, C calls, U undoes.
	await page.keyboard.press("f");
	await page.keyboard.press("c");
	await expect(
		log(page).getByRole("button", { name: "Player 5 calls $1.00" }),
	).toBeVisible();
	await expect(undo).toHaveAccessibleName("Undo: Player 5 calls");
	await page.keyboard.press("u");
	await expect(next(page)).toHaveText("To actHJPlayer 5");
	for (const _ of [5, 6, 1, 2]) await act(page, "Fold");
	// The big blind's uncalled half goes back; the pot is $1.00.
	await expect(next(page)).toHaveText("Hand over");
	await expect(composer(page).locator("[data-result] li")).toHaveText(
		"WinsPlayer 3$1.00",
	);

	// A rake larger than that pot is refused where it is typed.
	await tab(page, "Setup").click();
	await openMoreSettings(page);
	await field(page, "Rake").fill("5");
	await expect(field(page, "Rake")).toHaveAttribute("aria-invalid", "true");
	await expect(page.getByRole("tabpanel")).toContainText(
		"The rake can't be more than the pot, which is $1.00.",
	);
	await field(page, "Rake").fill("0.05");
	await tab(page, "Actions").click();
	await expect(composer(page).locator("[data-result] li")).toHaveText(
		"WinsPlayer 3$0.95",
	);
	await undo.click();
	await expect(next(page)).toHaveText("To actSBPlayer 2");
});

test("leaving with unsaved changes asks first", async ({ page }) => {
	// The new hand as it opens: `openEditor` would change it.
	await page.goto("/new");
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	// Untouched, the page just leaves: the wordmark goes to the start screen.
	await page.getByRole("link", { name: "Hand Replayer" }).click();
	await expect(startScreen(page)).toBeVisible();
	await page.getByRole("link", { name: "Build a hand" }).click();
	await expect(tab(page, "Setup")).toBeVisible();

	await seatName(page, 2).fill("Somebody");
	await page.getByRole("link", { name: "Hand Replayer" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("Leave without saving?");
	await dialog.getByRole("button", { name: "Stay" }).click();
	await expect(seatName(page, 2)).toHaveValue("Somebody");
	await page.getByRole("link", { name: "Hand Replayer" }).click();
	await dialog.getByRole("button", { name: "Leave" }).click();
	await expect(startScreen(page)).toBeVisible();
	await expect(page).toHaveURL(/\/$/);
});

test("a saved hand can be edited only in the browser that saved it", async ({
	page,
	browser,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	// The dialog belonged to the save: a reload doesn't open it again.
	await page.reload();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Edit" })).toBeVisible();

	const other = await browser.newContext();
	try {
		const stranger = await other.newPage();
		await stranger.goto(`${path}/edit`);
		await expect(
			stranger.getByRole("heading", { name: "This hand can't be edited here" }),
		).toBeVisible();
		await stranger.getByRole("link", { name: "Back to the hand" }).click();
		await expect(table(stranger)).toHaveAttribute("data-step", "0");
	} finally {
		await other.close();
	}

	// A link that was never saved has no editor either.
	await page.goto("/h/0000000000000000/edit");
	await expect(
		page.getByRole("heading", { name: "Hand not found" }),
	).toBeVisible();
});

/**
 * Records every input the browser makes in a text field from now on: each
 * `beforeinput`, and whether it was refused, and each `input`, with the
 * field's length after it. `take` gives what was recorded since it was last
 * called. It tells an input refused before it went in from one taken out
 * after: the second has an `input` past the limit, and a `historyUndo`.
 * What fits of a refused input is put in from inside the field's own
 * `beforeinput` listener, so its `input` is recorded before the
 * `beforeinput`, which the window hears last.
 */
async function recordInputs(page: Page) {
	await page.evaluate(() => {
		const w = window as { inputs?: string[] };
		w.inputs = [];
		// On the window, so these run after the field's own listeners.
		addEventListener("beforeinput", (event) => {
			if (event.target instanceof HTMLTextAreaElement)
				w.inputs?.push(
					`before ${event.inputType}${event.defaultPrevented ? " refused" : ""}`,
				);
		});
		addEventListener("input", (event) => {
			if (event.target instanceof HTMLTextAreaElement)
				w.inputs?.push(
					`input ${(event as InputEvent).inputType} ${event.target.value.length}`,
				);
		});
	});
	return () =>
		page.evaluate(() => {
			const w = window as { inputs?: string[] };
			const taken = w.inputs ?? [];
			w.inputs = [];
			return taken;
		});
}

/** Types into a field key by key, as a person does, after emptying it. */
async function type(input: Locator, text: string) {
	await input.fill("");
	await input.pressSequentially(text);
}

/** Opens the editor on a saved hand, on its setup. */
async function openSaved(page: Page, path: string) {
	await page.goto(`${path}/edit`);
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await tab(page, "Setup").click();
}

const problemCounts = (page: Page) =>
	page.getByRole("tablist").getByText(/problem/);

test("the unit a stack or a bet is typed in never changes the chips", async ({
	page,
}) => {
	await openEditor(page);
	await page.getByRole("radio", { name: "Tournament" }).check();
	await field(page, "Small blind").fill("300");
	await field(page, "Big blind").fill("600");
	const chips = page.getByRole("radio", { name: "Chips" });
	const bigBlinds = page.getByRole("radio", { name: "Big blinds" });
	const stack = field(page, "Stack of Player 1");
	const exact = page.locator('li[data-seat="1"] [data-exact]');
	await chips.check();
	await stack.fill("12345");
	await expect(exact).toHaveCount(0);

	// In big blinds the field is rounded, and the row says the stack.
	await bigBlinds.check();
	await expect(stack).toHaveValue("20.58");
	await expect(exact).toHaveText("Exactly 12,345 chips.");
	await expect(stack).toHaveAccessibleDescription("Exactly 12,345 chips.");
	// Typing the same number again is still the same stack.
	await type(stack, "20.58");
	await expect(exact).toHaveText("Exactly 12,345 chips.");
	await chips.check();
	await expect(stack).toHaveValue("12345");

	// Big blinds that aren't a whole chip are rounded where they are typed.
	await bigBlinds.check();
	await type(stack, "20.581");
	await expect(exact).toHaveText("Exactly 12,349 chips.");
	await chips.check();
	await expect(stack).toHaveValue("12349");
	await bigBlinds.check();
	await expect(stack).toHaveValue("20.581");
	// A whole number of chips needs no second line.
	await type(stack, "20.5");
	await expect(exact).toHaveCount(0);
	await chips.check();
	await expect(stack).toHaveValue("12300");

	// A comma is a thousands separator only where one can stand.
	await stack.fill("12,300");
	await expect(stack).not.toHaveAttribute("aria-invalid", "true");
	await stack.fill("12,30");
	await expect(stack).toHaveAttribute("aria-invalid", "true");
	await expect(page.locator('li[data-seat="1"]')).toContainText(
		"A comma only separates thousands, as in 1,500.",
	);
	await stack.fill("12300");
	await expect(problemCounts(page)).toHaveCount(0);

	// A bet typed in big blinds or percent: the form says what it comes to.
	await tab(page, "Actions").click();
	await expect(next(page)).toHaveText("To actUTGPlayer 4");
	const raise = field(page, "Raise to");
	const comesTo = composer(page).locator("[data-exact]");
	await composer(page).getByRole("radio", { name: "BB" }).check();
	await raise.fill("2.501");
	await expect(comesTo).toHaveText("· Exactly 1,501");
	await expect(
		composer(page).getByRole("button", { name: "Raise to 1,501" }),
	).toBeVisible();
	await raise.fill("2.5");
	await expect(comesTo).toHaveCount(0);
	// A quick size keeps its amount in any unit, and when typed again.
	await composer(page)
		.getByRole("button", { name: "Pot", exact: true })
		.click();
	await expect(raise).toHaveValue("3.5");
	await composer(page).getByRole("radio", { name: "% pot" }).check();
	await expect(raise).toHaveValue("100");
	// A third of 1,500 on top of the 600 to call: 1,099.5, so 1,100.
	await raise.fill("33.3");
	await expect(composer(page)).toContainText(
		"The minimum raise is to 1,200. This comes to 1,100.",
	);
	await raise.fill("45.5");
	await expect(comesTo).toHaveText("· Exactly 1,283");
	await composer(page).getByRole("radio", { name: "Chips" }).check();
	await expect(raise).toHaveValue("1283");
	await composer(page).getByRole("button", { name: "Raise to 1,283" }).click();
	await expect(
		log(page).getByRole("button", { name: "Player 4 raises to 1,283" }),
	).toBeVisible();
});

test("an imported hand keeps its own blinds through an edit, and gets them back after a change that replaces them", async ({
	page,
}) => {
	const box = await openPaste(page);
	await box.fill(straddleFromButton);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await page.getByRole("button", { name: "Save & share" }).click();
	await saveInDialog(page.getByRole("dialog"));
	const link = await page
		.getByRole("dialog")
		.getByRole("textbox", { name: "Link" })
		.inputValue();
	const path = new URL(link).pathname;
	await openSaved(page, path);

	const setup = page.locator("#editor-panel-setup");
	await expect(setup).toContainText(
		"Blinds and antes are kept as they were posted, which is not the usual way",
	);
	await expect(problemCounts(page)).toHaveCount(0);
	// Typing a stack again, and changing one, leaves the hand as it is.
	const stack = page.locator('li[data-seat="1"] input[aria-label^="Stack of"]');
	await expect(stack).toHaveValue("5");
	await type(stack, "5");
	await expect(problemCounts(page)).toHaveCount(0);
	await type(stack, "6.50");
	await expect(problemCounts(page)).toHaveCount(0);
	await expect(setup).toContainText("Blinds and antes are kept");
	await tab(page, "Actions").click();
	await expect(next(page)).toHaveText("Showdown");
	await expect(composer(page).locator("[data-result] li")).toHaveCount(1);

	// Another position for the hero moves the button, which posts the blinds
	// the usual way, and the page says so.
	await tab(page, "Setup").click();
	await expect(field(page, "Hero's position")).toHaveValue("HJ");
	await field(page, "Hero's position").selectOption("CO");
	const notice = setup.getByRole("status");
	await expect(notice).toContainText(
		"Blinds and antes are now posted the usual way, because the button changed.",
	);
	await expect(notice).toContainText(
		"Putting them back also puts the button back.",
	);
	await setup
		.getByRole("button", { name: "Put them back as they were" })
		.click();
	await expect(field(page, "Hero's position")).toHaveValue("HJ");
	await expect(setup).toContainText("Blinds and antes are kept");
	await expect(problemCounts(page)).toHaveCount(0);
	await expect(stack).toHaveValue("6.50");

	// Saved, it is the hand it was, with the one stack changed.
	await page.getByRole("button", { name: "Save changes" }).click();
	await page.waitForURL(new RegExp(`${path}$`));
	await expect(cell(page, 1, "stack")).toHaveText("$6.50");
	await openSaved(page, path);
	await expect(setup).toContainText("Blinds and antes are kept");
	await openMoreSettings(page);
	await expect(field(page, "Straddle")).toHaveValue("0.10");
	await expect(problemCounts(page)).toHaveCount(0);
});

test("a note longer than the editor allows is kept whole, and can only get shorter", async ({
	page,
	request,
	context,
}) => {
	// Another program saves a hand with a 5,000-character note.
	const posts = mtt.actions.findIndex((a) => a.type !== "post");
	// And a second one of 263 families of four with skin tones (19 code
	// units each) and "end": 5,000 code units in 266 characters.
	const family = "👨🏻‍👩🏻‍👧🏻‍👦🏻";
	const families = `${family.repeat(263)}end`;
	const record = {
		...mtt,
		notes: { [posts]: "n".repeat(5000), [posts + 1]: families },
	};
	const response = await request.post(`${BACKEND}/api/action`, {
		data: {
			path: "hands:create",
			args: { record, turnstileToken: TEST_TOKEN },
			format: "json",
		},
	});
	const { value } = (await response.json()) as {
		value: { publicId: string; editToken: string };
	};
	await page.addInitScript(
		(tokens) =>
			localStorage.setItem("hand-replayer.editTokens", JSON.stringify(tokens)),
		{ [value.publicId]: value.editToken },
	);
	await page.goto(`/h/${value.publicId}/edit`);
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await log(page)
		.getByRole("button", { name: /nnnnnnnn/ })
		.click();
	const note = field(page, "Note");
	const editor = log(page).locator("li", { has: note });
	await expect(note).toHaveValue("n".repeat(5000));
	await expect(editor).toContainText("5000 / 280");
	await expect(editor).toContainText(
		"This note is longer than the editor's 280 characters. It is kept whole as it is. A change here can only make it shorter.",
	);
	// A key that adds does nothing; a backspace takes one character.
	await note.focus();
	await note.evaluate((box: HTMLTextAreaElement) =>
		box.setSelectionRange(box.value.length, box.value.length),
	);
	await page.keyboard.press("x");
	await expect(editor).toContainText("5000 / 280");
	await page.keyboard.press("Backspace");
	await expect(editor).toContainText("4999 / 280");
	await expect(note).toHaveValue("n".repeat(4999));
	// The backspace can be undone, and the undo redone (review N15).
	await page.keyboard.press("ControlOrMeta+Z");
	await expect(note).toHaveValue("n".repeat(5000));
	await expect(editor).toContainText("5000 / 280");
	await page.keyboard.press("ControlOrMeta+Shift+Z");
	await expect(note).toHaveValue("n".repeat(4999));
	await expect(editor).toContainText("4999 / 280");

	// Brought down to 280, a composition is refused, and a redo can't put it
	// back: the note never holds more than the limit after the user's own
	// input made it fit (review of #100, N11).
	await note.evaluate((box: HTMLTextAreaElement) =>
		box.setSelectionRange(280, box.value.length),
	);
	await page.keyboard.press("Backspace");
	await expect(note).toHaveValue("n".repeat(280));
	await expect(editor).toContainText("280 / 280");
	const cdp = await context.newCDPSession(page);
	await cdp.send("Input.imeSetComposition", {
		text: "k".repeat(15),
		selectionStart: 15,
		selectionEnd: 15,
	});
	await cdp.send("Input.insertText", { text: "k".repeat(15) });
	await expect(note).toHaveValue("n".repeat(280));
	await page.keyboard.press("ControlOrMeta+Shift+Z");
	await expect(note).toHaveValue("n".repeat(280));
	await expect(editor).toContainText("280 / 280");
	await editor.getByRole("button", { name: "Done", exact: true }).click();
	await expect(log(page)).toContainText("n".repeat(280));

	// In the note of families, one family replaced by 18 letters gives more
	// characters and fewer code units, and is taken. A backspace after it
	// can be undone, since the note has been that long in this editor
	// (review of #100, N8 and N15).
	await log(page).getByRole("button", { name: /end$/ }).click();
	await expect(note).toHaveValue(families);
	await expect(editor).toContainText("266 / 280");
	await note.focus();
	await note.evaluate(
		(box: HTMLTextAreaElement, units) => box.setSelectionRange(0, units),
		family.length,
	);
	const replaced = `${"r".repeat(18)}${family.repeat(262)}end`;
	await page.keyboard.insertText("r".repeat(18));
	await expect(note).toHaveValue(replaced);
	await expect(editor).toContainText("283 / 280");
	await page.keyboard.press("Backspace");
	await expect(note).toHaveValue(`${"r".repeat(17)}${family.repeat(262)}end`);
	await page.keyboard.press("ControlOrMeta+Z");
	await expect(note).toHaveValue(replaced);
	await expect(editor).toContainText("283 / 280");
});

test("a key or a paste at a note's limit never removes the note's own text", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await openEditor(page);
	await tab(page, "Actions").click();
	await page.keyboard.press("f");
	await log(page).getByRole("button", { name: "Player 4 folds" }).click();
	const note = field(page, "Note");
	const editor = log(page).locator("li", { has: note });
	const full = editor.locator("[data-note-full]");
	const caret = () =>
		note.evaluate((box: HTMLTextAreaElement) => [
			box.selectionStart,
			box.selectionEnd,
		]);
	const caretAt = (at: number) =>
		note.evaluate(
			(box: HTMLTextAreaElement, at) => box.setSelectionRange(at, at),
			at,
		);
	const paste = async (text: string) => {
		await page.evaluate((t) => navigator.clipboard.writeText(t), text);
		await page.keyboard.press("ControlOrMeta+V");
	};

	// A full note: a key in the middle is refused, and the caret stays.
	const note280 = `${"a".repeat(140)}${"b".repeat(140)}`;
	await note.fill(note280);
	await expect(editor).toContainText("280 / 280");
	await expect(full).toHaveCount(0);
	await caretAt(140);
	await page.keyboard.press("X");
	await expect(full).toHaveText(
		"The note is full. A note has at most 280 characters, so what didn't fit wasn't added.",
	);
	await expect(note).toHaveAccessibleDescription(/^The note is full\./);
	await expect(note).toHaveValue(note280);
	expect(await caret()).toEqual([140, 140]);
	await page.keyboard.press("Y");
	await expect(note).toHaveValue(note280);
	expect(await caret()).toEqual([140, 140]);
	// A backspace goes in whole, and the line goes.
	await page.keyboard.press("Backspace");
	await expect(full).toHaveCount(0);
	await expect(editor).toContainText("279 / 280");

	// A paste near the limit keeps what fits of its start, where it was put.
	const note250 = `${"a".repeat(125)}${"b".repeat(125)}`;
	await note.fill(note250);
	await caretAt(125);
	await paste("P".repeat(100));
	await expect(note).toHaveValue(
		`${"a".repeat(125)}${"P".repeat(30)}${"b".repeat(125)}`,
	);
	expect(await caret()).toEqual([155, 155]);
	await expect(full).toHaveAttribute("data-note-full", "length");

	// Joined emoji go in whole or not at all.
	const family = "👨‍👩‍👧";
	const families = `${family.repeat(125)}${"b".repeat(153)}`;
	await note.fill(families);
	await caretAt(family.length * 60);
	await paste(`${family}🇺🇸${family}`);
	await expect(note).toHaveValue(
		`${family.repeat(61)}🇺🇸${family.repeat(65)}${"b".repeat(153)}`,
	);
	await expect(editor).toContainText("280 / 280");

	// The code units stop a note of long emoji, on a whole one, and say so.
	const tones = "👨🏻‍👩🏻‍👧🏻‍👦🏻";
	await note.fill("");
	await paste(tones.repeat(300));
	await expect(note).toHaveValue(tones.repeat(235));
	await expect(editor).toContainText("235 / 280");
	await expect(full).toHaveText(
		"The note is full. Its characters are joined from many parts, such as an emoji family or a letter with stacked marks, and a note holds 4,480 parts, so what didn't fit wasn't added.",
	);
});

test("a refused key, a cut paste and a cut drop leave the note's undo whole (review N9)", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await openEditor(page);
	await tab(page, "Actions").click();
	await page.keyboard.press("f");
	await log(page).getByRole("button", { name: "Player 4 folds" }).click();
	const note = field(page, "Note");
	const editor = log(page).locator("li", { has: note });
	const full = editor.locator("[data-note-full]");
	const caret = () =>
		note.evaluate((box: HTMLTextAreaElement) => [
			box.selectionStart,
			box.selectionEnd,
		]);
	const caretAt = (at: number) =>
		note.evaluate(
			(box: HTMLTextAreaElement, at) => box.setSelectionRange(at, at),
			at,
		);
	const paste = async (text: string) => {
		await page.evaluate((t) => navigator.clipboard.writeText(t), text);
		await page.keyboard.press("ControlOrMeta+V");
	};
	const undo = () => page.keyboard.press("ControlOrMeta+Z");
	const redo = () => page.keyboard.press("ControlOrMeta+Shift+Z");
	// Each of these is refused before it goes in, and what fits of it is put
	// in by one command: none is let in and taken out after (review of #100,
	// N2), which in Firefox and WebKit loses the undo history.
	const inputs = await recordInputs(page);

	// Typed to the limit, the last part key by key: a refused key changes
	// nothing, and undo still takes back what was typed before it.
	await note.focus();
	await page.keyboard.insertText("a".repeat(264));
	await page.keyboard.insertText("b".repeat(10));
	await page.keyboard.type("cccccc");
	const typed = `${"a".repeat(264)}${"b".repeat(10)}${"c".repeat(6)}`;
	await expect(note).toHaveValue(typed);
	await inputs();
	await page.keyboard.press("x");
	await expect(full).toHaveAttribute("data-note-full", "length");
	await expect(note).toHaveValue(typed);
	expect(await inputs()).toEqual(["before insertText refused"]);
	await page.keyboard.press("Enter");
	await expect(note).toHaveValue(typed);
	expect(await inputs()).toEqual(["before insertLineBreak refused"]);
	expect(await caret()).toEqual([280, 280]);
	await undo();
	const undone = await note.inputValue();
	expect(undone.length).toBeLessThan(280);
	expect(undone.length).toBeGreaterThanOrEqual(264);
	expect(typed.startsWith(undone)).toBe(true);
	await expect(editor).toContainText(`${undone.length} / 280`);
	await redo();
	await expect(note).toHaveValue(typed);

	// A paste cut to what fits: one undo takes out exactly what went in, and
	// a redo puts it back, with the caret after it.
	await note.fill("");
	const note250 = `${"a".repeat(125)}${"b".repeat(125)}`;
	await page.keyboard.insertText(note250);
	await caretAt(125);
	await inputs();
	await paste("P".repeat(100));
	const pasted = `${"a".repeat(125)}${"P".repeat(30)}${"b".repeat(125)}`;
	await expect(note).toHaveValue(pasted);
	expect(await caret()).toEqual([155, 155]);
	expect(await inputs()).toEqual([
		"input insertText 280",
		"before insertFromPaste refused",
	]);
	await expect(full).toHaveAttribute("data-note-full", "length");
	await expect(editor).toContainText("280 / 280");
	await undo();
	await expect(note).toHaveValue(note250);
	expect(await caret()).toEqual([125, 125]);
	await expect(editor).toContainText("250 / 280");
	await redo();
	await expect(note).toHaveValue(pasted);
	expect(await caret()).toEqual([155, 155]);

	// A full note selected and pasted over with a longer text comes back.
	await note.fill("");
	const own = `MY OWN NOTE ${"o".repeat(268)}`;
	await page.keyboard.insertText(own);
	await page.keyboard.press("ControlOrMeta+A");
	const over = `PASTED OVER ${"p".repeat(300)}`;
	await inputs();
	await paste(over);
	await expect(note).toHaveValue(over.slice(0, 280));
	expect(await inputs()).toEqual([
		"input insertText 280",
		"before insertFromPaste refused",
	]);
	expect(await caret()).toEqual([280, 280]);
	await undo();
	await expect(note).toHaveValue(own);
	expect(await caret()).toEqual([0, 280]);

	// A text dropped at the start of a 276-character note keeps its first 4
	// characters, where it was dropped, and one undo takes them out.
	await note.fill("");
	const note276 = "d".repeat(276);
	await page.keyboard.insertText(note276);
	await note.evaluate((box: HTMLTextAreaElement) => {
		box.scrollTop = 0;
	});
	const at = await note.boundingBox();
	if (!at) throw new Error("The note has no box.");
	const cdp = await context.newCDPSession(page);
	await inputs();
	for (const type of ["dragEnter", "dragOver", "drop"] as const) {
		await cdp.send("Input.dispatchDragEvent", {
			type,
			x: at.x + 14,
			y: at.y + 12,
			data: {
				items: [{ mimeType: "text/plain", data: "DROPPED" }],
				dragOperationsMask: 1,
			},
		});
	}
	await expect(note).toHaveValue(`DROP${note276}`);
	expect(await caret()).toEqual([4, 4]);
	expect(await inputs()).toEqual([
		"input insertText 280",
		"before insertFromDrop refused",
	]);
	await expect(editor).toContainText("280 / 280");
	await undo();
	await expect(note).toHaveValue(note276);

	// What is put in never takes a character the note had with it (N10): a
	// paste ending in a lone regional indicator, before the note's own one.
	await note.fill("");
	const flagHalf = `${"a".repeat(279)}🇷`;
	await page.keyboard.insertText(flagHalf);
	await caretAt(279);
	await paste("xy🇫");
	await expect(full).toHaveAttribute("data-note-full", "length");
	await expect(note).toHaveValue(flagHalf);
	expect(await caret()).toEqual([279, 279]);

	// An input method's composition can't be refused before it goes in: below
	// the limit it arrives whole and once, and at the limit the note stays.
	await note.fill("e".repeat(100));
	await caretAt(50);
	for (const text of ["k", "か", "かn", "かん", "かんj", "かんじ"]) {
		await cdp.send("Input.imeSetComposition", {
			text,
			selectionStart: text.length,
			selectionEnd: text.length,
		});
	}
	await cdp.send("Input.insertText", { text: "漢字" });
	await expect(note).toHaveValue(`${"e".repeat(50)}漢字${"e".repeat(50)}`);
	expect(await caret()).toEqual([52, 52]);
	await note.fill("e".repeat(280));
	await caretAt(50);
	for (const text of ["k", "か"]) {
		await cdp.send("Input.imeSetComposition", {
			text,
			selectionStart: text.length,
			selectionEnd: text.length,
		});
	}
	await cdp.send("Input.insertText", { text: "か" });
	await expect(note).toHaveValue("e".repeat(280));
});

test("an input method's composition, a yank and a browser without execCommand keep the note's text (issue #93)", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await openEditor(page);
	await tab(page, "Actions").click();
	await page.keyboard.press("f");
	await log(page).getByRole("button", { name: "Player 4 folds" }).click();
	const note = field(page, "Note");
	const editor = log(page).locator("li", { has: note });
	const full = editor.locator("[data-note-full]");
	const caret = () =>
		note.evaluate((box: HTMLTextAreaElement) => [
			box.selectionStart,
			box.selectionEnd,
		]);
	const paste = async (text: string) => {
		await page.evaluate((t) => navigator.clipboard.writeText(t), text);
		await page.keyboard.press("ControlOrMeta+V");
	};
	const undo = () => page.keyboard.press("ControlOrMeta+Z");
	const redo = () => page.keyboard.press("ControlOrMeta+Shift+Z");
	/** A note of `text`, typed as one input, with the caret at `at`. */
	const fresh = async (text: string, at: number) => {
		await note.fill("");
		await note.focus();
		await page.keyboard.insertText(text);
		await note.evaluate(
			(box: HTMLTextAreaElement, at) => box.setSelectionRange(at, at),
			at,
		);
	};
	const cdp = await context.newCDPSession(page);
	/** An input method's composition through `steps`, ending in `text`. */
	const compose = async (steps: string[], text: string) => {
		for (const step of steps) {
			await cdp.send("Input.imeSetComposition", {
				text: step,
				selectionStart: step.length,
				selectionEnd: step.length,
			});
		}
		await cdp.send("Input.insertText", { text });
	};
	const e = (n: number) => "e".repeat(n);
	const letters = "abcdefghijklmnop";

	// A composition can't be refused before it goes in, so it is measured
	// when it ends, and when it doesn't fit the field is written: its undo
	// history is lost, and no undo is asked of the browser, which could take
	// back an edit in another field (review of #100, N9). With room for ten
	// it keeps its first ten, and the caret is after them. A redo puts
	// nothing back.
	await fresh(e(270), 100);
	await compose(["a", "ab", letters], letters);
	const cut = `${e(100)}${letters.slice(0, 10)}${e(170)}`;
	await expect(note).toHaveValue(cut);
	expect(await caret()).toEqual([110, 110]);
	await expect(editor).toContainText("280 / 280");
	await expect(full).toHaveAttribute("data-note-full", "length");
	await redo();
	await expect(note).toHaveValue(cut);
	await expect(editor).toContainText("280 / 280");

	// Keys typed just before it stay when it is cut.
	await fresh(e(260), 260);
	await page.keyboard.type("abcd");
	await compose(["x", "xyz".repeat(7)], "xyz".repeat(7));
	await expect(note).toHaveValue(`${e(260)}abcd${"xyz".repeat(5)}x`);
	await expect(editor).toContainText("280 / 280");

	// At the limit it is refused whole, and the caret is where it was. A redo
	// can't bring it back (review of #100, N4 and N11).
	await fresh(e(275), 275);
	await page.keyboard.insertText("12345");
	await note.evaluate((box: HTMLTextAreaElement) =>
		box.setSelectionRange(50, 50),
	);
	await compose(["k", "か"], "か");
	await expect(note).toHaveValue(`${e(275)}12345`);
	expect(await caret()).toEqual([50, 50]);
	await expect(full).toHaveAttribute("data-note-full", "length");
	await redo();
	await expect(note).toHaveValue(`${e(275)}12345`);
	await expect(editor).toContainText("280 / 280");

	// Refused in the middle of a full note, nothing is left selected: the
	// next key or composition is refused too, and the note's own characters
	// after the caret stay (review of #100, N1).
	const middle = `${"a".repeat(140)}0123456789${"b".repeat(130)}`;
	const whole = async (why: string) => {
		await expect(note, why).toHaveValue(middle);
		expect(await caret(), why).toEqual([140, 140]);
		await expect(editor, why).toContainText("280 / 280");
	};
	await fresh(middle, 140);
	await compose(["か", "かん", "かんじ"], "漢字");
	await whole("a refused composition");
	await page.keyboard.press("x");
	await whole("a key after it");
	await compose(["に", "にほ", "日本"], "日本");
	await whole("a second composition");
	await compose(["´"], "é");
	await whole("a dead key");
	await page.keyboard.press("x");
	await whole("a key after the dead key");
	for (const [steps, syllable] of [
		[["ㅎ", "하", "한"], "한"],
		[["ㄱ", "그", "글"], "글"],
		[["ㅎ", "하", "한"], "한"],
	] as const) {
		await compose([...steps], syllable);
		await whole(`the syllable ${syllable}`);
	}
	await page.keyboard.press("Backspace");
	await expect(note).toHaveValue(`${middle.slice(0, 139)}${middle.slice(140)}`);
	await undo();
	await expect(note).toHaveValue(middle);

	// Over a selection, what fits takes its place.
	await fresh(middle, 140);
	await note.evaluate((box: HTMLTextAreaElement) =>
		box.setSelectionRange(140, 145),
	);
	await compose(["a", letters], letters);
	const over5 = `${"a".repeat(140)}${letters.slice(0, 5)}56789${"b".repeat(130)}`;
	await expect(note).toHaveValue(over5);
	expect(await caret()).toEqual([145, 145]);

	// Over a selection with none of it fitting (one character too big for the
	// 4,480 code units), it is refused whole and the selection stays, so the
	// next key replaces only what the user selected (review of #100, N15).
	await fresh(middle, 140);
	await note.evaluate((box: HTMLTextAreaElement) =>
		box.setSelectionRange(140, 141),
	);
	const heavy = `a${"\u0301".repeat(4300)}`;
	await compose([heavy], heavy);
	await expect(note).toHaveValue(middle);
	expect(await caret()).toEqual([140, 141]);
	await expect(full).toHaveAttribute("data-note-full", "units");
	await page.keyboard.press("x");
	await expect(note).toHaveValue(
		`${middle.slice(0, 140)}x${middle.slice(141)}`,
	);

	// While a composition past the limit is under way, the counter shows it
	// and the status line says already that it won't all go in, so nothing
	// moves when a click ends it: one click on "Done" closes the editor
	// (review of #100, N6). Nothing of it went into the note.
	await fresh(e(275), 275);
	await expect(full).toHaveCount(0);
	await cdp.send("Input.imeSetComposition", {
		text: letters.slice(0, 10),
		selectionStart: 10,
		selectionEnd: 10,
	});
	await expect(editor).toContainText("285 / 280");
	await expect(full).toHaveAttribute("data-note-full", "length");
	// Shortened until it fits, the status line goes; past the limit again, it
	// comes back; cancelled, it goes (review of #100, N14).
	const composing = async (text: string) =>
		cdp.send("Input.imeSetComposition", {
			text,
			selectionStart: text.length,
			selectionEnd: text.length,
		});
	await composing(letters.slice(0, 3));
	await expect(editor).toContainText("278 / 280");
	await expect(full).toHaveCount(0);
	await composing(letters.slice(0, 10));
	await expect(full).toHaveAttribute("data-note-full", "length");
	await composing("");
	await expect(editor).toContainText("275 / 280");
	await expect(full).toHaveCount(0);
	await expect(note).toHaveValue(e(275));
	await composing(letters.slice(0, 10));
	await expect(full).toHaveAttribute("data-note-full", "length");
	await editor.getByRole("button", { name: "Done", exact: true }).click();
	await expect(note).toHaveCount(0);
	await log(page).getByRole("button", { name: "Player 4 folds" }).click();
	await expect(note).toHaveValue(`${e(275)}${letters.slice(0, 5)}`);

	// Below the limit it arrives whole and once, and the counter follows it.
	await fresh(e(100), 50);
	await compose(["k", "か", "かん"], "漢字");
	await expect(note).toHaveValue(`${e(50)}漢字${e(50)}`);
	await expect(editor).toContainText("102 / 280");
	await expect(full).toHaveCount(0);

	// A full note selected, and pasted over with one character too big for
	// the 4,480 code units: refused whole, the note and its selection stay.
	await fresh(e(280), 0);
	await page.keyboard.press("ControlOrMeta+A");
	await paste(`a${"\u0301".repeat(5000)}`);
	await expect(full).toHaveAttribute("data-note-full", "units");
	await expect(note).toHaveValue(e(280));
	expect(await caret()).toEqual([0, 280]);

	// macOS's yank (Control-K, then Control-Y) is refused before it goes in
	// when it doesn't fit, as a paste is. Only macOS has a kill ring.
	if (process.platform === "darwin") {
		await fresh(`${"k".repeat(20)}${e(250)}`, 0);
		await page.keyboard.press("Control+K");
		await expect(note).toHaveValue("");
		await page.keyboard.insertText(e(270));
		const inputs = await recordInputs(page);
		await page.keyboard.press("Control+Y");
		await expect(note).toHaveValue(`${e(270)}${"k".repeat(10)}`);
		expect(await inputs()).toEqual([
			"input insertText 280",
			"before insertFromYank refused",
		]);
		await expect(full).toHaveAttribute("data-note-full", "length");
		await undo();
		await expect(note).toHaveValue(e(270));
	}

	// A browser whose execCommand can't insert, or that has none: the field
	// is written instead, with what fits where it was put, and nothing of the
	// note is lost (review N12).
	for (const stub of ["false", "missing"] as const) {
		await note.evaluate((_: HTMLTextAreaElement, stub) => {
			// The page's own command, put back below.
			(window as { ownExec?: unknown }).ownExec ??= document.execCommand;
			Object.defineProperty(document, "execCommand", {
				configurable: true,
				value: stub === "false" ? () => false : undefined,
			});
		}, stub);
		await fresh(`${"a".repeat(125)}${"b".repeat(125)}`, 125);
		await paste("P".repeat(100));
		await expect(note, stub).toHaveValue(
			`${"a".repeat(125)}${"P".repeat(30)}${"b".repeat(125)}`,
		);
		expect(await caret(), stub).toEqual([155, 155]);
		await expect(editor, stub).toContainText("280 / 280");
		await expect(full, stub).toHaveAttribute("data-note-full", "length");
		// A composition cut after it went in is written too, with the caret
		// after what was kept.
		await fresh(e(270), 100);
		await expect(editor, stub).toContainText("270 / 280");
		await compose(["a", "ab", letters], letters);
		await expect(note, stub).toHaveValue(cut);
		expect(await caret(), stub).toEqual([110, 110]);
	}
	await note.evaluate(() => {
		Object.defineProperty(document, "execCommand", {
			configurable: true,
			value: (window as { ownExec?: unknown }).ownExec,
		});
	});
});

test("an input a script makes in the note is cut without touching another field (review of #100, N3)", async ({
	page,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	await page.keyboard.press("f");
	await log(page).getByRole("button", { name: "Player 4 folds" }).click();
	const note = field(page, "Note");
	const editor = log(page).locator("li", { has: note });
	await note.focus();
	await page.keyboard.insertText("e".repeat(270));
	// The last edit the browser can undo is in another field.
	const raise = field(page, "Raise to");
	await raise.click();
	await raise.press("ControlOrMeta+A");
	await page.keyboard.type("7.25");
	await expect(raise).toHaveValue("7.25");
	// As a text expander or a password manager writes a field: the value set
	// by script and an input event sent, with no beforeinput.
	await note.focus();
	await note.evaluate((box: HTMLTextAreaElement) => {
		const set = Object.getOwnPropertyDescriptor(
			HTMLTextAreaElement.prototype,
			"value",
		)?.set;
		set?.call(box, `${box.value}${"s".repeat(20)}`);
		box.setSelectionRange(box.value.length, box.value.length);
		box.dispatchEvent(new Event("input", { bubbles: true }));
	});
	await expect(note).toHaveValue(`${"e".repeat(270)}${"s".repeat(10)}`);
	await expect(editor).toContainText("280 / 280");
	await expect(raise).toHaveValue("7.25");
	await expect(note).toBeFocused();
});

/**
 * A note of 270 with "Raise to" typed in last, so that the last edit the
 * browser can undo is in another field, and focus back in the note.
 */
async function noteAfterRaise(page: Page) {
	await openEditor(page);
	await tab(page, "Actions").click();
	await page.keyboard.press("f");
	await log(page).getByRole("button", { name: "Player 4 folds" }).click();
	const note = field(page, "Note");
	const editor = log(page).locator("li", { has: note });
	await note.focus();
	await page.keyboard.insertText("e".repeat(270));
	const raise = field(page, "Raise to");
	await raise.click();
	await raise.press("ControlOrMeta+A");
	await page.keyboard.type("7.25");
	await expect(raise).toHaveValue("7.25");
	await note.focus();
	return { note, editor, raise };
}

test("a script that answers a key with an input of its own never changes another field (review of #100, N9)", async ({
	page,
}) => {
	const e270 = "e".repeat(270);
	// A script, as an extension might be, answers a real key in the same task
	// by writing the note 20 longer and sending an `input` typed like the
	// key's. The editor asks the browser for no undo, so nothing can take
	// back the edit in "Raise to".
	for (const [where, refuse, kept] of [
		["input, capture, document", false, `${e270}q${"s".repeat(9)}`],
		["input, textarea", false, `${e270}q${"s".repeat(9)}`],
		["beforeinput, document", true, `${e270}${"s".repeat(10)}`],
		["beforeinput, document", false, `${e270}${"s".repeat(10)}`],
	] as const) {
		const why = `${where}${refuse ? ", the key refused" : ""}`;
		// A fresh editor each time, so that the last edit the browser can
		// undo is the one in "Raise to".
		const { note, editor, raise } = await noteAfterRaise(page);
		await note.evaluate(
			(box: HTMLTextAreaElement, [where, refuse]) => {
				const set = Object.getOwnPropertyDescriptor(
					HTMLTextAreaElement.prototype,
					"value",
				)?.set;
				let done = false;
				const answer = (event: Event) => {
					if (done || event.target !== box) return;
					done = true;
					if (refuse) event.preventDefault();
					set?.call(box, `${box.value}${"s".repeat(20)}`);
					box.setSelectionRange(box.value.length, box.value.length);
					box.dispatchEvent(
						new InputEvent("input", { bubbles: true, inputType: "insertText" }),
					);
				};
				if (where === "input, textarea") box.addEventListener("input", answer);
				else if (where === "input, capture, document")
					document.addEventListener("input", answer, true);
				else document.addEventListener("beforeinput", answer);
			},
			[where, refuse] as const,
		);
		await note.evaluate((box: HTMLTextAreaElement) =>
			box.setSelectionRange(270, 270),
		);
		await page.keyboard.press("q");
		await expect(note, why).toHaveValue(kept);
		await expect(editor, why).toContainText("280 / 280");
		await expect(raise, why).toHaveValue("7.25");
	}
});

test("an input aimed at the note never goes into another field (review of #100, N10)", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const { note, editor, raise } = await noteAfterRaise(page);
	const e270 = "e".repeat(270);
	// A script's `beforeinput` at the note while "Raise to" has focus: no
	// browser puts anything in for it, and neither does the editor.
	await raise.focus();
	await note.evaluate((box: HTMLTextAreaElement) =>
		box.dispatchEvent(
			new InputEvent("beforeinput", {
				bubbles: true,
				cancelable: true,
				inputType: "insertText",
				data: "s".repeat(20),
			}),
		),
	);
	await expect(raise).toHaveValue("7.25");
	await expect(note).toHaveValue(e270);
	await expect(editor).toContainText("270 / 280");
	// A real paste into the note, cut, while a script moves focus to "Raise
	// to" during its `beforeinput`: what fits goes into the note.
	await note.focus();
	await note.evaluate((box: HTMLTextAreaElement) =>
		box.setSelectionRange(270, 270),
	);
	await raise.evaluate((other: HTMLInputElement) => {
		const away = () => {
			document.removeEventListener("beforeinput", away, true);
			other.focus();
		};
		document.addEventListener("beforeinput", away, true);
	});
	await page.evaluate(() => navigator.clipboard.writeText("P".repeat(100)));
	await page.keyboard.press("ControlOrMeta+V");
	await expect(note).toHaveValue(`${e270}${"P".repeat(10)}`);
	await expect(editor).toContainText("280 / 280");
	await expect(raise).toHaveValue("7.25");
	await expect(raise).toBeFocused();
});

test("a script that moves focus when the editor's own insert announces itself leaves another field alone, and the note gets what fits (review of #100, N19)", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const { note, editor, raise } = await noteAfterRaise(page);
	const e270 = "e".repeat(270);
	await note.evaluate((box: HTMLTextAreaElement) =>
		box.setSelectionRange(270, 270),
	);
	// A paste of 100 into room for 10: the browser announces the paste, the
	// editor refuses it and puts in what fits, which announces itself too.
	// At that second `beforeinput` a script moves focus to "Raise to".
	await raise.evaluate((other: HTMLInputElement) => {
		let seen = 0;
		const away = () => {
			seen += 1;
			if (seen < 2) return;
			document.removeEventListener("beforeinput", away, true);
			other.focus();
		};
		document.addEventListener("beforeinput", away, true);
	});
	await page.evaluate(() => navigator.clipboard.writeText("P".repeat(100)));
	await page.keyboard.press("ControlOrMeta+V");
	await expect(note).toHaveValue(`${e270}${"P".repeat(10)}`);
	await expect(editor).toContainText("280 / 280");
	await expect(raise).toHaveValue("7.25");
});

test("several characters put in at once keep what fits, with the caret after it and the status line (review of #100, N13)", async ({
	page,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	await page.keyboard.press("f");
	await log(page).getByRole("button", { name: "Player 4 folds" }).click();
	const note = field(page, "Note");
	const editor = log(page).locator("li", { has: note });
	const full = editor.locator("[data-note-full]");
	const caret = () =>
		note.evaluate((box: HTMLTextAreaElement) => [
			box.selectionStart,
			box.selectionEnd,
		]);
	const e = (n: number) => "e".repeat(n);
	// One input of ten characters (as dictation or an emoji picker might
	// make: Playwright's `insertText`), with room for five, while no status
	// line shows.
	await note.focus();
	await page.keyboard.insertText(e(275));
	await expect(full).toHaveCount(0);
	await note.evaluate((box: HTMLTextAreaElement) =>
		box.setSelectionRange(100, 100),
	);
	await page.keyboard.insertText("abcdefghij");
	await expect(note).toHaveValue(`${e(100)}abcde${e(175)}`);
	expect(await caret()).toEqual([105, 105]);
	await expect(editor).toContainText("280 / 280");
	await expect(full).toHaveAttribute("data-note-full", "length");
	// With the status line already showing, the next such input that fits
	// in part keeps it: twenty over ten selected keep ten.
	await note.evaluate((box: HTMLTextAreaElement) =>
		box.setSelectionRange(0, 10),
	);
	await page.keyboard.insertText("y".repeat(20));
	await expect(note).toHaveValue(`${"y".repeat(10)}${e(90)}abcde${e(175)}`);
	expect(await caret()).toEqual([10, 10]);
	await expect(full).toHaveAttribute("data-note-full", "length");
	// And one that fits whole clears it.
	await page.keyboard.press("Backspace");
	await page.keyboard.insertText("z");
	await expect(full).toHaveCount(0);
});

test("a stack waiting for the big blind can't be typed over, and comes back as it was", async ({
	page,
}) => {
	await openEditor(page);
	await page.getByRole("radio", { name: "Tournament" }).check();
	await field(page, "Small blind").fill("300");
	await field(page, "Big blind").fill("600");
	await page.getByRole("radio", { name: "Big blinds" }).check();
	const stack = field(page, "Stack of Player 2");
	await stack.fill("100");
	await field(page, "Stack of Player 3").fill("25");
	await page.getByRole("radio", { name: "Chips" }).check();
	await expect(stack).toHaveValue("60000");

	await field(page, "Big blind").fill("");
	await expect(stack).toHaveValue("");
	await expect(stack).toHaveAttribute("placeholder", "Needs BB");
	await expect(stack).toHaveAttribute("readonly", "");
	const reason =
		"Held as 100 big blinds. It shows here, and can be changed, once the big blind is set.";
	await expect(page.locator('li[data-seat="2"] [data-waits]')).toHaveText(
		reason,
	);
	await expect(stack).toHaveAccessibleDescription(reason);
	// The review's keys: 9, then Backspace.
	await stack.focus();
	await page.keyboard.press("9");
	await expect(stack).toHaveValue("");
	await page.keyboard.press("Backspace");
	// Switching the unit while the big blind is missing changes nothing.
	await page.getByRole("radio", { name: "Big blinds" }).check();
	await expect(stack).toHaveValue("100");
	await page.getByRole("radio", { name: "Chips" }).check();

	await field(page, "Big blind").fill("600");
	await expect(stack).toHaveValue("60000");
	await expect(field(page, "Stack of Player 3")).toHaveValue("15000");
	await expect(stack).not.toHaveAttribute("readonly");
	await page.getByRole("radio", { name: "Big blinds" }).check();
	await expect(stack).toHaveValue("100");
	await expect(field(page, "Stack of Player 3")).toHaveValue("25");
});

test("an open editor keeps its work when the hand is saved again or deleted somewhere else", async ({
	page,
	context,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	await openSaved(page, path);
	await seatName(page, 2).fill("Somebody");

	// Another tab saves the hand again.
	const second = await context.newPage();
	await openSaved(second, path);
	await seatName(second, 3).fill("Other");
	await second.getByRole("button", { name: "Save changes" }).click();
	await second.waitForURL(new RegExp(`${path}$`));
	const notice = page.getByRole("alert");
	await expect(notice).toContainText(
		"This hand was saved again somewhere else while you were editing it. Your work is still here.",
	);
	await expect(seatName(page, 2)).toHaveValue("Somebody");

	// Then deletes it: the editor stays, with the work in it.
	await second.getByRole("button", { name: "Delete" }).click();
	await second
		.getByRole("dialog", { name: "Delete this hand?" })
		.getByRole("button", { name: "Delete hand" })
		.click();
	await expect(
		second.getByRole("heading", { name: "Hand not found" }),
	).toBeVisible();
	await expect(notice).toContainText(
		"This hand was deleted while you were editing it. Your work is still here.",
	);
	await expect(seatName(page, 2)).toHaveValue("Somebody");
	await expect(tab(page, "Setup")).toBeVisible();

	// The work is saved as a new hand, under a new link.
	await notice.getByRole("button", { name: "Save as a new hand" }).click();
	await saveInDialog(page.getByRole("dialog"));
	await page.waitForURL(
		(url) =>
			/^\/h\/[0-9A-Za-z]{16}$/.test(url.pathname) && url.pathname !== path,
		{ timeout: CLOUDFLARE_WAIT },
	);
	const dialog = page.getByRole("dialog");
	await expect(dialog.getByRole("textbox", { name: "Link" })).toHaveValue(
		page.url(),
	);
	await openSaved(page, new URL(page.url()).pathname);
	await expect(seatName(page, 2)).toHaveValue("Somebody");
});

test("a save over a version saved somewhere else since is refused, and the work can still be saved over it or as a new hand", async ({
	page,
	browser,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const tokens = await page.evaluate(() =>
		localStorage.getItem("hand-replayer.editTokens"),
	);
	// A second browser that holds the same edit token: no storage event
	// between them, only the server.
	const other = await browser.newContext();
	try {
		await other.addInitScript((value) => {
			if (value) localStorage.setItem("hand-replayer.editTokens", value);
		}, tokens);
		const second = await other.newPage();
		const notice = second.getByRole("alert");
		const refused =
			"Your changes weren't saved: this hand was saved again somewhere else while you were editing it. Your work is still here.";
		/**
		 * Both open the hand and change it, the first saves, and the second's
		 * save is refused. (An editor with no changes would open the newer
		 * version instead.)
		 */
		const race = async (first: string, mine: string) => {
			await openSaved(page, path);
			await openSaved(second, path);
			await seatName(second, 3).fill(mine);
			await seatName(page, 2).fill(first);
			await page.getByRole("button", { name: "Save changes" }).click();
			await page.waitForURL(new RegExp(`${path}$`));
			await second.getByRole("button", { name: "Save changes" }).click();
			await expect(notice).toContainText(refused);
			// Nothing left the page, and the work is as it was.
			expect(new URL(second.url()).pathname).toBe(`${path}/edit`);
			await expect(second.getByRole("dialog")).toHaveCount(0);
			await expect(seatName(second, 3)).toHaveValue(mine);
			await expect(seatName(second, 2)).not.toHaveValue(first);
		};
		const names = (at: string) => storedNames(page, at);

		// Saved as a new hand: the other version stays where it was.
		await race("First", "Second");
		await notice.getByRole("button", { name: "Save as a new hand" }).click();
		await saveInDialog(second.getByRole("dialog"));
		await second.waitForURL(
			(url) =>
				/^\/h\/[0-9A-Za-z]{16}$/.test(url.pathname) && url.pathname !== path,
			{ timeout: CLOUDFLARE_WAIT },
		);
		const copy = new URL(second.url()).pathname.slice("/h/".length);
		expect(await names(publicId)).toContain("First");
		expect(await names(publicId)).not.toContain("Second");
		expect(await names(copy)).toContain("Second");
		expect(await names(copy)).not.toContain("First");

		// Saved anyway: this page's work replaces the other version.
		await race("Third", "Fourth");
		await notice.getByRole("button", { name: "Save anyway" }).click();
		await second.waitForURL(new RegExp(`${path}$`));
		expect(await names(publicId)).toContain("Fourth");
		expect(await names(publicId)).not.toContain("Third");
	} finally {
		await other.close();
	}
});

/** The hand as the backend has it now. */
async function storedHand(page: Page, publicId: string) {
	const response = await page.request.post(`${BACKEND}/api/query`, {
		data: { path: "hands:get", args: { publicId }, format: "json" },
	});
	const { value } = (await response.json()) as {
		value: { record: HandRecord; updatedAt: number };
	};
	return value;
}

/** The names of the players in the hand as the backend has it now. */
async function storedNames(page: Page, publicId: string) {
	return (await storedHand(page, publicId)).record.seats.map((s) => s.name);
}

/** The version of the hand the backend has now: it moves with every save. */
async function storedAt(page: Page, publicId: string) {
	return (await storedHand(page, publicId)).updatedAt;
}

/**
 * Builds and saves a hand, and opens a second browser that holds its edit
 * token: no storage event between the two, only the server.
 */
async function savedInTwoBrowsers(page: Page, browser: Browser, folds = 5) {
	await openEditor(page);
	await tab(page, "Actions").click();
	for (let i = 0; i < folds; i++) await act(page, "Fold");
	const path = await saveNewHand(page);
	const tokens = await page.evaluate(() =>
		localStorage.getItem("hand-replayer.editTokens"),
	);
	const other = await browser.newContext();
	await other.addInitScript((value) => {
		if (value) localStorage.setItem("hand-replayer.editTokens", value);
	}, tokens);
	return { path, publicId: path.slice("/h/".length), other };
}

/**
 * Puts a page's connection to the backend through the test. `hold()` keeps
 * the query updates back from then on, on this connection and the next ones,
 * until `release()`. `cutAnswer()` lets the next save reach the backend and
 * closes the connection in place of its answer; `cutSave()` closes it in
 * place of the save, which never arrives. Either way the page connects again
 * by itself. `cutAnswer(1)` lets one answer through first and cuts the next,
 * and `cutSave(1)` one save. `dropSave()` drops the next save and keeps the
 * connection: nothing answers. `failSave()` answers the next save itself with
 * an error that has no refusal code, as a server's uncaught error is, and
 * never sends it.
 * `pauseSave()` keeps the next save back on its way to the backend, and is
 * done once it has; `resumeSave()` sends it on. `reconnect()` closes the
 * connection now, and what it held with it: the page connects again by
 * itself and hears the hand as it is then, skipping any version between.
 * Set it up before the page opens.
 */
async function throughSocket(page: Page) {
	let holding = false;
	let cut: "answer" | "save" | "drop" | "fail" | null = null;
	let letThrough = 0;
	let flush = () => {};
	let pausing: (() => void) | null = null;
	let paused = () => {};
	let closeNow = () => {};
	await page.routeWebSocket(/\/sync$/, (ws) => {
		const server = ws.connectToServer();
		const held: string[] = [];
		let open = true;
		flush = () => {
			if (open) for (const message of held.splice(0)) ws.send(message);
		};
		const close = () => {
			// What was held belongs to this connection; the next one starts over.
			open = false;
			ws.close();
			server.close();
		};
		closeNow = close;
		ws.onMessage((message) => {
			const sent = JSON.parse(String(message)) as {
				type: string;
				requestId?: number;
			};
			const isSave = sent.type === "Action";
			if (cut === "save" && isSave) {
				if (letThrough > 0) letThrough -= 1;
				else {
					cut = null;
					return close();
				}
			}
			if (cut === "fail" && isSave) {
				cut = null;
				return ws.send(
					JSON.stringify({
						type: "ActionResponse",
						requestId: sent.requestId,
						success: false,
						result: "Server Error",
						logLines: [],
					}),
				);
			}
			// The save goes nowhere, and the connection stays up: no answer.
			if (cut === "drop" && isSave) {
				cut = null;
				return;
			}
			if (pausing && isSave) {
				const done = pausing;
				pausing = null;
				paused = () => server.send(message);
				return done();
			}
			server.send(message);
		});
		server.onMessage((message) => {
			const { type } = JSON.parse(String(message)) as { type: string };
			if (cut === "answer" && type === "ActionResponse") {
				if (letThrough > 0) letThrough -= 1;
				else {
					cut = null;
					return close();
				}
			}
			if (holding && type === "Transition") held.push(String(message));
			else ws.send(message);
		});
	});
	return {
		hold: () => {
			holding = true;
		},
		release: () => {
			holding = false;
			flush();
		},
		cutAnswer: (through = 0) => {
			cut = "answer";
			letThrough = through;
		},
		cutSave: (through = 0) => {
			cut = "save";
			letThrough = through;
		},
		failSave: () => {
			cut = "fail";
		},
		dropSave: () => {
			cut = "drop";
		},
		pauseSave: () =>
			new Promise<void>((done) => {
				pausing = done;
			}),
		resumeSave: () => paused(),
		reconnect: () => closeNow(),
	};
}

/**
 * Gives a function that resolves once the page has taken in a message from
 * the backend's live connection that holds `word` (a player's name in the
 * hand a query update carries), and the page has drawn twice since: what
 * the message changes is then on the page. Set it up before the page opens.
 */
async function hearing(page: Page, word: string) {
	await page.addInitScript((word) => {
		const Native = window.WebSocket;
		const seen = window as unknown as { heard?: boolean };
		window.WebSocket = class extends Native {
			constructor(...args: ConstructorParameters<typeof WebSocket>) {
				super(...args);
				// Added before the client's own handler, so it runs first, and
				// the client has taken the message in by the next frame.
				this.addEventListener("message", (event) => {
					if (typeof event.data === "string" && event.data.includes(word))
						seen.heard = true;
				});
			}
		};
	}, word);
	return async () => {
		await page.waitForFunction(
			() => (window as unknown as { heard?: boolean }).heard === true,
		);
		await page.evaluate(
			() =>
				new Promise((done) =>
					requestAnimationFrame(() => requestAnimationFrame(done)),
				),
		);
	};
}

/** What "Save changes" says when no answer came (a lost answer, or none in time). */
const NO_ANSWER =
	"No answer came from the server, so this page can't tell whether your changes were saved. Your work is still here. Save again to be sure. If the connection was down, the save is sent when it comes back, so it may still be saved then, even after you leave this page.";
const SAVED_ELSEWHERE =
	"This hand was saved again somewhere else while you were editing it. Your work is still here.";
const REFUSED =
	"Your changes weren't saved: this hand was saved again somewhere else while you were editing it. Your work is still here.";
const SAVED_EARLIER =
	"Your earlier save went through. All your changes to the hand are saved.";
const SAVED_EARLIER_CHANGED_SINCE =
	"Your earlier save went through. The hand is saved as it was when you saved it. What you changed after that is still here, not saved yet.";

/**
 * Records every alert ever put on the page, even one taken off again before
 * anything is drawn; the returned function gives their texts. Set it up
 * before the page opens.
 */
async function recordAlerts(page: Page) {
	await page.addInitScript(() => {
		const seen: string[] = [];
		(window as unknown as { alertsSeen: string[] }).alertsSeen = seen;
		new MutationObserver((records) => {
			for (const record of records)
				for (const node of record.addedNodes) {
					if (!(node instanceof Element)) continue;
					for (const alert of [node, ...node.querySelectorAll("[role=alert]")])
						if (alert.getAttribute("role") === "alert")
							seen.push(alert.textContent ?? "");
				}
		}).observe(document, { childList: true, subtree: true });
	});
	return () =>
		page.evaluate(
			() => (window as unknown as { alertsSeen: string[] }).alertsSeen,
		);
}

/** Opens a saved hand in the editor and touches nothing. */
async function openUntouched(page: Page, path: string) {
	await page.goto(`${path}/edit`);
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
}

/** The notice that a save whose answer was lost went through. */
const savedEarlier = (page: Page) =>
	page.locator('[aria-live="polite"][data-saved-earlier]');

/**
 * Whether the page would ask before a reload or a closed tab: it takes the
 * browser's `beforeunload` event, as it does when there is unsaved work.
 */
const asksBeforeUnload = (page: Page) =>
	page.evaluate(() => {
		const event = new Event("beforeunload", { cancelable: true });
		window.dispatchEvent(event);
		return event.defaultPrevented;
	});

/**
 * Records whether a reload would ask at the very moment the notice of a lost
 * save that went through changes on the page, before anything else the page
 * does after drawing it (its effects): what it says and what leaving does
 * must agree from then on (issue #136). The returned function gives, for the
 * document open now, each text the notice had and whether a reload asked
 * then. Set it up before the page opens.
 */
async function recordNoticeAsks(page: Page) {
	await page.addInitScript(() => {
		const seen: { text: string; asks: boolean }[] = [];
		(window as unknown as { noticeAsks: typeof seen }).noticeAsks = seen;
		let last = "";
		// A mutation's observers run as soon as the task that drew it ends,
		// before any other task: before the page's effects, and before a
		// test could press anything.
		new MutationObserver(() => {
			const notice = document.querySelector("[data-saved-earlier]");
			const text = (notice?.textContent ?? "").replace(/\s+/g, " ").trim();
			if (text === last) return;
			last = text;
			const event = new Event("beforeunload", { cancelable: true });
			window.dispatchEvent(event);
			seen.push({ text, asks: event.defaultPrevented });
		}).observe(document, {
			subtree: true,
			childList: true,
			characterData: true,
		});
	});
	return () =>
		page.evaluate(
			() =>
				(window as unknown as { noticeAsks: { text: string; asks: boolean }[] })
					.noticeAsks,
		);
}

/**
 * Presses "Save changes" over a socket that lets the save land and loses its
 * answer, with the page hearing nothing more from the server until
 * released, and closes the "may not have been saved" dialog: that is touching the page.
 */
async function loseSave(
	page: Page,
	socket: Awaited<ReturnType<typeof throughSocket>>,
	publicId: string,
	name: string,
) {
	socket.hold();
	socket.cutAnswer();
	await page.getByRole("button", { name: "Save changes" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText(NO_ANSWER);
	await dialog.getByRole("button", { name: "Close" }).first().click();
	await expect(dialog).toHaveCount(0);
	await expect.poll(() => storedNames(page, publicId)).toContain(name);
}

/** The rows of the hand so far: one fewer once an action is taken back. */
const actionRows = (page: Page) => log(page).locator("ol > li");

test("“Save changes” offline says nothing was saved, and with no answer gives up at its time limit; the work stays either way", async ({
	page,
	context,
}) => {
	// The time limit is 20 s (SAVE_TIME_LIMIT).
	test.setTimeout(90_000);
	const socket = await throughSocket(page);
	await openEditor(page);
	await tab(page, "Actions").click();
	for (let i = 0; i < 5; i++) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const at = await storedAt(page, publicId);
	await page.goto(`${path}/edit`);
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await tab(page, "Setup").click();
	await seatName(page, 2).fill("Changed");
	await tab(page, "Actions").click();
	const rows = await actionRows(page).allInnerTexts();
	const dialog = page.getByRole("dialog");

	// Offline: not sent.
	await context.setOffline(true);
	await page.getByRole("button", { name: "Save changes" }).click();
	await expect(dialog).toHaveAccessibleName("The hand wasn't saved", {
		timeout: 1000,
	});
	await expect(dialog.getByRole("alert")).toHaveText(
		"You're offline, so your changes weren't saved. Your work is still here. Save again once you're connected.",
	);
	await dialog.getByRole("button", { name: "Close" }).first().click();
	await expect(dialog).toHaveCount(0);
	await context.setOffline(false);
	expect(await actionRows(page).allInnerTexts()).toEqual(rows);

	// Online, and nothing answers.
	socket.dropSave();
	const sent = Date.now();
	await page.getByRole("button", { name: "Save changes" }).click();
	const saveButton = page.getByRole("button", { name: "Save changes" });
	await expect(saveButton).toHaveText("Saving…");
	await expect(saveButton).toBeDisabled();
	await expect(dialog).toHaveAccessibleName(
		"Your changes may not have been saved",
		{ timeout: 30_000 },
	);
	expect(Date.now() - sent).toBeGreaterThanOrEqual(19_000);
	await expect(dialog.getByRole("alert")).toHaveText(NO_ANSWER);
	await dialog.getByRole("button", { name: "Close" }).first().click();
	await expect(dialog).toHaveCount(0);
	// The work is still here, unsaved, and nothing was saved.
	await expect(page).toHaveURL(new RegExp(`${path}/edit$`));
	await expect(seatName(page, 2)).toHaveValue("Changed");
	expect(await actionRows(page).allInnerTexts()).toEqual(rows);
	expect(await asksBeforeUnload(page)).toBe(true);
	expect(await storedAt(page, publicId)).toBe(at);
});

test("a refused save that comes before the page has heard of the other save shows the refusal, and saves anyway over the version it names", async ({
	page,
	browser,
}) => {
	const { path, publicId, other } = await savedInTwoBrowsers(page, browser);
	try {
		const second = await other.newPage();
		const socket = await throughSocket(second);
		await openSaved(second, path);
		await seatName(second, 3).fill("Second");
		// The second page hears nothing more from the server until released.
		socket.hold();
		await openSaved(page, path);
		await seatName(page, 2).fill("First");
		await page.getByRole("button", { name: "Save changes" }).click();
		await page.waitForURL(new RegExp(`${path}$`));

		await expect(second.getByRole("alert")).toHaveCount(0);
		await second.getByRole("button", { name: "Save changes" }).click();
		const notice = second.getByRole("alert");
		await expect(notice).toContainText(REFUSED);
		expect(new URL(second.url()).pathname).toBe(`${path}/edit`);
		await expect(second.getByRole("dialog")).toHaveCount(0);
		await expect(seatName(second, 3)).toHaveValue("Second");

		// The refusal named the version stored now: "Save anyway" saves over it.
		await notice.getByRole("button", { name: "Save anyway" }).click();
		await second.waitForURL(new RegExp(`${path}$`));
		socket.release();
		expect(await storedNames(page, publicId)).toContain("Second");
		expect(await storedNames(page, publicId)).not.toContain("First");
	} finally {
		await other.close();
	}
});

test("a save whose answer is lost on the way back counts as saved once the page sees it stored, and no copy is needed", async ({
	page,
}) => {
	const alerts = await recordAlerts(page);
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const socket = await throughSocket(page);
	expect(await savedContent(page, publicId)).toMatch(/^[0-9a-f]{64}$/);

	// Saved, but the answer never comes. Nothing is touched since: once the
	// page sees its own record stored, it goes on as a save does.
	await openSaved(page, path);
	await seatName(page, 2).fill("Mine");
	socket.cutAnswer();
	await page.getByRole("button", { name: "Save changes" }).click();
	await page.waitForURL(new RegExp(`${path}$`));
	expect(await storedNames(page, publicId)).toContain("Mine");
	// The hand is another record now: it keeps no content key, so pasting
	// the first record again never offers this hand (#178's review, R1).
	expect(await savedContent(page, publicId)).toBeUndefined();

	// The same, with more work on the page before it sees the save: the page
	// stays with the work, says the save went through, and the next save goes
	// over the version this page saved.
	await openSaved(page, path);
	await seatName(page, 2).fill("Again");
	socket.hold();
	socket.cutAnswer();
	await page.getByRole("button", { name: "Save changes" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText(NO_ANSWER);
	await dialog.getByRole("button", { name: "Close" }).first().click();
	await expect(dialog).toHaveCount(0);
	await seatName(page, 3).fill("More");
	await expect.poll(() => storedNames(page, publicId)).toContain("Again");
	socket.release();
	await expect(savedEarlier(page)).toHaveText(SAVED_EARLIER_CHANGED_SINCE);
	expect(new URL(page.url()).pathname).toBe(`${path}/edit`);
	await expect(seatName(page, 3)).toHaveValue("More");
	// What changed after the save is unsaved, and only that: leaving asks.
	expect(await asksBeforeUnload(page)).toBe(true);
	await page.getByRole("link", { name: "Cancel" }).click();
	const leave = page.getByRole("dialog");
	await expect(leave).toContainText("Leave without saving?");
	await leave.getByRole("button", { name: "Stay" }).click();
	await expect(seatName(page, 3)).toHaveValue("More");
	await page.getByRole("button", { name: "Save changes" }).click();
	await page.waitForURL(new RegExp(`${path}$`));
	const names = await storedNames(page, publicId);
	expect(names).toContain("Again");
	expect(names).toContain("More");
	// The page never showed its own save as saved somewhere else, not even
	// for a moment.
	expect(
		(await alerts()).filter((text) => text.includes("somewhere else")),
	).toEqual([]);
});

test("a second “Save changes” after a save whose answer was lost, before the page has heard of that save, finds it stored and saves nothing again (#86's review, R13)", async ({
	page,
}) => {
	const alerts = await recordAlerts(page);
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const socket = await throughSocket(page);
	expect(await savedContent(page, publicId)).toMatch(/^[0-9a-f]{64}$/);

	await openSaved(page, path);
	await seatName(page, 2).fill("Mine");
	// The save lands, its answer is lost, and the page hears nothing of the
	// version stored until released.
	socket.hold();
	socket.cutAnswer();
	await page.getByRole("button", { name: "Save changes" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText(NO_ANSWER);
	await dialog.getByRole("button", { name: "Close" }).first().click();
	await expect.poll(() => storedNames(page, publicId)).toContain("Mine");
	const at = await storedAt(page, publicId);

	// Refused over the version the page opened, which names the version this
	// page saved: the page reads it from the server and finds its own record,
	// made from the draft on the page. That save is this one: the page goes
	// to the hand and saves nothing a second time.
	await page.getByRole("button", { name: "Save changes" }).click();
	await page.waitForURL(new RegExp(`${path}$`));
	socket.release();
	expect(await storedNames(page, publicId)).toContain("Mine");
	expect(await storedAt(page, publicId)).toBe(at);
	expect(await savedContent(page, publicId)).toBeUndefined();
	expect(
		(await alerts()).filter((text) => text.includes("somewhere else")),
	).toEqual([]);
});

/**
 * The content key this browser keeps for a saved hand (issue #164), if any:
 * a hand saved from a record has one, and loses it once it is edited.
 */
const savedContent = (page: Page, publicId: string) =>
	page.evaluate((id) => {
		const all = JSON.parse(
			localStorage.getItem("hand-replayer.savedHands") ?? "{}",
		) as Record<string, { content?: string }>;
		return all[id]?.content;
	}, publicId);

/**
 * Loses the answer to a save of "Mine", then presses "Save changes" again
 * with nothing changed: refused over the version the page opened, the page
 * reads the hand from the server and finds its own save. The read's answer
 * is held until the returned function is called.
 */
async function findOwnSaveLate(
	page: Page,
	socket: Awaited<ReturnType<typeof throughSocket>>,
	path: string,
	publicId: string,
) {
	await openSaved(page, path);
	await seatName(page, 2).fill("Mine");
	await loseSave(page, socket, publicId, "Mine");
	let read = () => {};
	const reading = new Promise<void>((done) => {
		read = done;
	});
	let answer = () => {};
	const answering = new Promise<void>((done) => {
		answer = done;
	});
	await page.route(/\/api\/query$/, async (route) => {
		const response = await route.fetch();
		const { value } = (await response.json()) as {
			value: { record: HandRecord };
		};
		expect(value.record.seats.map((s) => s.name)).toContain("Mine");
		read();
		await answering;
		await route.fulfill({ response });
	});
	await page.getByRole("button", { name: "Save changes" }).click();
	await reading;
	return answer;
}

test("a second “Save changes” that finds its lost save stored stays when the page has heard meanwhile that the hand was saved over (review of #130, P1)", async ({
	page,
	browser,
}) => {
	const { path, publicId, other } = await savedInTwoBrowsers(page, browser);
	try {
		const socket = await throughSocket(page);
		const heard = await hearing(page, "Theirs");
		const answer = await findOwnSaveLate(page, socket, path, publicId);

		// While the read's answer is on its way, another browser saves over
		// this page's version, and the page hears of it.
		const second = await other.newPage();
		await openSaved(second, path);
		await seatName(second, 2).fill("Theirs");
		await second.getByRole("button", { name: "Save changes" }).click();
		await second.waitForURL(new RegExp(`${path}$`));
		const theirs = await storedAt(page, publicId);
		// The page hears the hand as it is now, and never the version it saved
		// itself: what it knows of that is the read's answer, which comes last.
		socket.reconnect();
		socket.release();
		await heard();
		answer();

		// "Mine" is stored nowhere now: the page stays with it, says the hand
		// was saved somewhere else, and leaving asks.
		await expect(page.getByRole("alert")).toContainText(SAVED_ELSEWHERE);
		expect(new URL(page.url()).pathname).toBe(`${path}/edit`);
		await expect(seatName(page, 2)).toHaveValue("Mine");
		await expect(
			page.getByRole("button", { name: "Save changes" }),
		).toBeEnabled();
		expect(await asksBeforeUnload(page)).toBe(true);
		const names = await storedNames(page, publicId);
		expect(names).toContain("Theirs");
		expect(names).not.toContain("Mine");
		expect(await storedAt(page, publicId)).toBe(theirs);
	} finally {
		await other.close();
	}
});

test("a second “Save changes” that finds its lost save stored stays when the page has heard meanwhile that the hand was deleted (review of #130, P1)", async ({
	page,
	browser,
}) => {
	const { path, publicId, other } = await savedInTwoBrowsers(page, browser);
	try {
		const socket = await throughSocket(page);
		const answer = await findOwnSaveLate(page, socket, path, publicId);

		// While the read's answer is on its way, another browser deletes the
		// hand, and the page hears of it: its Save is now for a new hand.
		const second = await other.newPage();
		await second.goto(path);
		await second.getByRole("button", { name: "Delete" }).click();
		await second
			.getByRole("dialog", { name: "Delete this hand?" })
			.getByRole("button", { name: "Delete hand" })
			.click();
		await expect(
			second.getByRole("heading", { name: "Hand not found" }),
		).toBeVisible();
		// The page hears the hand is gone, and never the version it saved
		// itself: what it knows of that is the read's answer, which comes last.
		socket.reconnect();
		socket.release();
		await expect(
			page.getByRole("button", { name: "Save as a new hand" }).first(),
		).toBeVisible();
		answer();

		await expect(page.getByRole("alert")).toContainText(
			"This hand was deleted while you were editing it. Your work is still here.",
		);
		expect(new URL(page.url()).pathname).toBe(`${path}/edit`);
		await expect(seatName(page, 2)).toHaveValue("Mine");
		expect(await asksBeforeUnload(page)).toBe(true);
	} finally {
		await other.close();
	}
});

test("a page in use stays where it is when it hears that its lost save went through", async ({
	page,
}) => {
	const noticeAsks = await recordNoticeAsks(page);
	await openEditor(page);
	await tab(page, "Actions").click();
	// Not finished: the composer asks for the next action.
	for (const _ of [4, 5]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const socket = await throughSocket(page);

	await openSaved(page, path);
	await seatName(page, 2).fill("Mine");
	socket.hold();
	socket.cutAnswer();
	await page.getByRole("button", { name: "Save changes" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText(NO_ANSWER);
	await dialog.getByRole("button", { name: "Close" }).first().click();
	await expect.poll(() => storedNames(page, publicId)).toContain("Mine");

	// An amount typed and not yet played: nothing in the draft has changed.
	await tab(page, "Actions").click();
	const amount = field(page, "Raise to");
	await amount.fill("77");
	socket.release();
	await expect(savedEarlier(page)).toHaveText(SAVED_EARLIER);
	expect(new URL(page.url()).pathname).toBe(`${path}/edit`);
	await expect(amount).toBeFocused();
	await expect(amount).toHaveValue("77");
	await expect(page.getByRole("alert")).toHaveCount(0);

	// Everything is saved: a reload asks nothing, from the moment the notice
	// says so, and "Save changes" has nothing to save. It goes to the hand,
	// as with no changes at all.
	expect(await noticeAsks()).toEqual([{ text: SAVED_EARLIER, asks: false }]);
	expect(await asksBeforeUnload(page)).toBe(false);
	const at = await storedAt(page, publicId);
	await page.getByRole("button", { name: "Save changes" }).click();
	await page.waitForURL(new RegExp(`${path}$`));
	expect(await storedAt(page, publicId)).toBe(at);

	// The same, reloaded: the browser asks nothing either.
	await openSaved(page, path);
	await seatName(page, 2).fill("Twice");
	await loseSave(page, socket, publicId, "Twice");
	socket.release();
	await expect(savedEarlier(page)).toHaveText(SAVED_EARLIER);
	expect(await noticeAsks()).toEqual([{ text: SAVED_EARLIER, asks: false }]);
	// A question would be answered Leave, so that the reload goes on and the
	// test fails on `asked` below. Answered Stay, it would keep the page, and
	// the reload would wait for a document that never comes (issue #136).
	const asked: string[] = [];
	page.on("dialog", (dialog) => {
		asked.push(dialog.type());
		void dialog.accept();
	});
	await page.reload();
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	expect(asked).toEqual([]);
	expect(await storedAt(page, publicId)).toBeGreaterThan(at);
	// Typing after it opened again changes the hand: now it asks.
	await tab(page, "Setup").click();
	await seatName(page, 3).fill("Unsaved");
	expect(await asksBeforeUnload(page)).toBe(true);
});

test("after a save that was lost before it arrived, a save from somewhere else is still someone else's", async ({
	page,
	browser,
}) => {
	const { path, publicId, other } = await savedInTwoBrowsers(page, browser);
	try {
		const socket = await throughSocket(page);
		await openSaved(page, path);
		await seatName(page, 2).fill("Lost");
		socket.cutSave();
		await page.getByRole("button", { name: "Save changes" }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toContainText(NO_ANSWER);
		await dialog.getByRole("button", { name: "Close" }).first().click();

		const second = await other.newPage();
		await openSaved(second, path);
		await seatName(second, 3).fill("Theirs");
		await second.getByRole("button", { name: "Save changes" }).click();
		await second.waitForURL(new RegExp(`${path}$`));

		await expect(page.getByRole("alert")).toContainText(SAVED_ELSEWHERE);
		await page.getByRole("button", { name: "Save changes" }).click();
		await expect(page.getByRole("alert")).toContainText(REFUSED);
		await expect(seatName(page, 2)).toHaveValue("Lost");
		expect(await storedNames(page, publicId)).toContain("Theirs");
		expect(await storedNames(page, publicId)).not.toContain("Lost");
	} finally {
		await other.close();
	}
});

test("after the notice that a lost save went through, a save from somewhere else shows the block in its place", async ({
	page,
	browser,
}) => {
	const { path, publicId, other } = await savedInTwoBrowsers(page, browser);
	try {
		const noticeAsks = await recordNoticeAsks(page);
		const socket = await throughSocket(page);
		await openSaved(page, path);
		await seatName(page, 2).fill("Mine");
		await loseSave(page, socket, publicId, "Mine");
		socket.release();
		await expect(savedEarlier(page)).toHaveText(SAVED_EARLIER);

		const second = await other.newPage();
		await openSaved(second, path);
		await seatName(second, 3).fill("Theirs");
		await second.getByRole("button", { name: "Save changes" }).click();
		await second.waitForURL(new RegExp(`${path}$`));

		await expect(page.getByRole("alert")).toContainText(SAVED_ELSEWHERE);
		await expect(savedEarlier(page)).toHaveText("");
		await expect(seatName(page, 2)).toHaveValue("Mine");
		// "Mine" is stored nowhere now, and only this page has it: leaving
		// asks first (#86's review, R12), from the moment the block takes the
		// notice's place, as it stopped asking the moment the notice came
		// (#137's review, R2).
		expect(await noticeAsks()).toEqual([
			{ text: SAVED_EARLIER, asks: false },
			{ text: "", asks: true },
		]);
		expect(await asksBeforeUnload(page)).toBe(true);
		await page.getByRole("link", { name: "Cancel" }).click();
		const leave = page.getByRole("dialog");
		await expect(leave).toContainText("Leave without saving?");
		await leave.getByRole("button", { name: "Stay" }).click();
		await expect(seatName(page, 2)).toHaveValue("Mine");
	} finally {
		await other.close();
	}
});

test("a save on its way when the page hears that its lost save went through ends as itself, and says nothing of the earlier one until it has", async ({
	page,
}) => {
	const alerts = await recordAlerts(page);
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const socket = await throughSocket(page);

	await openSaved(page, path);
	await seatName(page, 2).fill("Mine");
	await loseSave(page, socket, publicId, "Mine");
	await seatName(page, 3).fill("More");

	// The second save is kept back on its way; meanwhile the page hears of
	// the first. Sent over the version the page opened, it is refused, goes
	// over the first one, lands, and its answer is lost too, with the page
	// hearing nothing of it.
	const pausedSave = socket.pauseSave();
	await page.getByRole("button", { name: "Save changes" }).click();
	await pausedSave;
	socket.release();
	socket.hold();
	socket.cutAnswer(1);
	socket.resumeSave();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText(NO_ANSWER);
	await expect(savedEarlier(page)).toHaveText("");
	await expect.poll(() => storedNames(page, publicId)).toContain("More");

	// Then the page hears of the second save: everything is saved, and the
	// page leaves without asking.
	await dialog.getByRole("button", { name: "Close" }).first().click();
	socket.release();
	await expect(savedEarlier(page)).toHaveText(SAVED_EARLIER);
	await expect(seatName(page, 3)).toHaveValue("More");
	await page.getByRole("link", { name: "Cancel" }).click();
	await page.waitForURL(new RegExp(`${path}$`));
	await expect(page.getByRole("dialog")).toHaveCount(0);
	expect(
		(await alerts()).filter((text) => text.includes("somewhere else")),
	).toEqual([]);
});

test("when the page hears that a lost save went through, the failure of a later save that never arrived stays", async ({
	page,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const socket = await throughSocket(page);

	await openSaved(page, path);
	await seatName(page, 2).fill("Mine");
	await loseSave(page, socket, publicId, "Mine");
	// The next save never reaches the backend: nobody knows whether it was
	// saved, and its dialog says so.
	await seatName(page, 3).fill("More");
	socket.cutSave();
	await page.getByRole("button", { name: "Save changes" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText(NO_ANSWER);

	// The page hears of the first save, not of that one: the dialog stays.
	socket.release();
	await expect(savedEarlier(page)).toHaveText(SAVED_EARLIER_CHANGED_SINCE);
	await expect(dialog).toContainText(NO_ANSWER);
	await dialog.getByRole("button", { name: "Close" }).first().click();
	await page.getByRole("button", { name: "Save changes" }).click();
	await page.waitForURL(new RegExp(`${path}$`));
	const names = await storedNames(page, publicId);
	expect(names).toContain("Mine");
	expect(names).toContain("More");
});

test("a save that goes over this page's own lost save, and loses its answer too, leaves nothing unsaved", async ({
	page,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const socket = await throughSocket(page);

	await openSaved(page, path);
	await seatName(page, 2).fill("Mine");
	await loseSave(page, socket, publicId, "Mine");
	const first = await storedAt(page, publicId);
	// Another change, and pressed again before the page heard: refused,
	// found to be this page's own, saved over it, and that answer is lost too.
	await seatName(page, 3).fill("More");
	socket.cutAnswer(1);
	await page.getByRole("button", { name: "Save changes" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText(NO_ANSWER);
	await expect.poll(() => storedAt(page, publicId)).toBeGreaterThan(first);
	const at = await storedAt(page, publicId);
	expect(await storedNames(page, publicId)).toContain("More");
	// The page can't know yet whether "More" is stored, so leaving asks.
	expect(await asksBeforeUnload(page)).toBe(true);

	// Once it hears, what is on the page is what is stored: nothing touched
	// since that save, so it goes on as a save does, and nothing more is saved.
	socket.release();
	await page.waitForURL(new RegExp(`${path}$`));
	expect(await storedAt(page, publicId)).toBe(at);
});

test("what is typed while a save is on its way stays on the page, unsaved, when the save lands (#86's review, R14)", async ({
	page,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const socket = await throughSocket(page);

	await openSaved(page, path);
	await seatName(page, 2).fill("Saved");
	// The save is kept back on its way, and a name is typed meanwhile.
	const pausedSave = socket.pauseSave();
	await page.getByRole("button", { name: "Save changes" }).click();
	await pausedSave;
	await expect(page.getByRole("button", { name: "Save changes" })).toHaveText(
		"Saving…",
	);
	await seatName(page, 3).fill("Typed meanwhile");
	socket.resumeSave();

	// The save lands: the page stays with what was typed, and says that only
	// that is unsaved.
	await expect(savedEarlier(page)).toHaveText(SAVED_EARLIER_CHANGED_SINCE);
	expect(new URL(page.url()).pathname).toBe(`${path}/edit`);
	await expect(seatName(page, 3)).toHaveValue("Typed meanwhile");
	await expect(page.getByRole("alert")).toHaveCount(0);
	const names = await storedNames(page, publicId);
	expect(names).toContain("Saved");
	expect(names).not.toContain("Typed meanwhile");
	expect(await asksBeforeUnload(page)).toBe(true);
	await page.getByRole("link", { name: "Cancel" }).click();
	const leave = page.getByRole("dialog");
	await expect(leave).toContainText("Leave without saving?");
	await leave.getByRole("button", { name: "Stay" }).click();

	// Saved again, both are stored, over this page's own version.
	await page.getByRole("button", { name: "Save changes" }).click();
	await page.waitForURL(new RegExp(`${path}$`));
	const both = await storedNames(page, publicId);
	expect(both).toContain("Saved");
	expect(both).toContain("Typed meanwhile");
});

test("an amount typed and not played while a save is on its way stays on the page when the save lands, and when the page hears it (review of #130, P2)", async ({
	page,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const socket = await throughSocket(page);
	const heard = await hearing(page, "Saved");

	await openSaved(page, path);
	await seatName(page, 2).fill("Saved");
	await tab(page, "Actions").click();
	// The page hears nothing of the version stored until released, and the
	// save is kept back on its way while an amount is typed in the composer,
	// which is no part of the draft.
	socket.hold();
	const pausedSave = socket.pauseSave();
	await page.getByRole("button", { name: "Save changes" }).click();
	await pausedSave;
	await expect(page.getByRole("button", { name: "Save changes" })).toHaveText(
		"Saving…",
	);
	await field(page, "Raise to").fill("77");
	socket.resumeSave();

	// The save lands: the page stays, with the amount, and the hand is saved.
	await expect(savedEarlier(page)).toHaveText(SAVED_EARLIER);
	expect(new URL(page.url()).pathname).toBe(`${path}/edit`);
	await expect(field(page, "Raise to")).toHaveValue("77");
	await expect(
		page.getByRole("button", { name: "Save changes" }),
	).toBeEnabled();
	expect(await storedNames(page, publicId)).toContain("Saved");

	// The page hears the version it saved: it still stays.
	socket.release();
	await heard();
	expect(new URL(page.url()).pathname).toBe(`${path}/edit`);
	await expect(field(page, "Raise to")).toHaveValue("77");
	await expect(savedEarlier(page)).toHaveText(SAVED_EARLIER);

	// Played and saved, the raise is stored.
	await composer(page)
		.getByRole("button", { name: /^Raise to / })
		.click();
	await page.getByRole("button", { name: "Save changes" }).click();
	await page.waitForURL(new RegExp(`${path}$`));
	const stored = await storedHand(page, publicId);
	expect(stored.record.actions.some((a) => a.type === "raise")).toBe(true);
});

test("a save over this page's own lost save whose retry never arrives leaves the work unsaved: leaving asks (#86's review, R15)", async ({
	page,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const socket = await throughSocket(page);

	await openSaved(page, path);
	await seatName(page, 2).fill("Mine");
	await loseSave(page, socket, publicId, "Mine");
	await seatName(page, 3).fill("More");
	// The first attempt arrives and is refused, naming this page's own
	// version; the retry over it is cut before it arrives.
	socket.cutSave(1);
	await page.getByRole("button", { name: "Save changes" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText(NO_ANSWER);
	expect(await storedNames(page, publicId)).not.toContain("More");
	// "More" is stored nowhere: the page still asks before it goes.
	expect(await asksBeforeUnload(page)).toBe(true);
	await dialog.getByRole("button", { name: "Close" }).first().click();
	await page.getByRole("link", { name: "Cancel" }).click();
	const leave = page.getByRole("dialog");
	await expect(leave).toContainText("Leave without saving?");
	await leave.getByRole("button", { name: "Stay" }).click();
	await expect(seatName(page, 3)).toHaveValue("More");
	socket.release();
});

test("the failure dialog of a lost save closes when the page hears that save went through, also on a page in use (#86's review, R15)", async ({
	page,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const socket = await throughSocket(page);

	await openSaved(page, path);
	await seatName(page, 2).fill("Mine");
	socket.hold();
	socket.cutAnswer();
	await page.getByRole("button", { name: "Save changes" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText(NO_ANSWER);
	await expect.poll(() => storedNames(page, publicId)).toContain("Mine");
	// A key with the dialog still open: the page is in use, so it stays.
	await page.keyboard.press("Shift");
	socket.release();
	await expect(savedEarlier(page)).toHaveText(SAVED_EARLIER);
	await expect(dialog).toHaveCount(0);
	expect(new URL(page.url()).pathname).toBe(`${path}/edit`);
	await expect(seatName(page, 2)).toHaveValue("Mine");
});

test("a save the server answers with an error that has no code says the changes weren't saved, not that no answer came (#98's review, N2)", async ({
	page,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const at = await storedAt(page, publicId);
	const socket = await throughSocket(page);

	await openSaved(page, path);
	await seatName(page, 2).fill("Refused");
	socket.failSave();
	await page.getByRole("button", { name: "Save changes" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toHaveAccessibleName("The hand wasn't saved");
	await expect(dialog.getByRole("alert")).toHaveText(
		"Couldn't save the hand. Try again.",
	);
	await dialog.getByRole("button", { name: "Close" }).first().click();
	await expect(seatName(page, 2)).toHaveValue("Refused");
	expect(await asksBeforeUnload(page)).toBe(true);
	expect(await storedAt(page, publicId)).toBe(at);
	// Pressed again it is a save like any other.
	await page.getByRole("button", { name: "Save changes" }).click();
	await page.waitForURL(new RegExp(`${path}$`));
	expect(await storedNames(page, publicId)).toContain("Refused");
});

test("the saver's own saved page starts again when someone else saves another record later (#98's review, N5)", async ({
	page,
	browser,
}) => {
	const { path, publicId, other } = await savedInTwoBrowsers(page, browser);
	try {
		await openSaved(page, path);
		await seatName(page, 2).fill("Mine");
		await page.getByRole("button", { name: "Save changes" }).click();
		await page.waitForURL(new RegExp(`${path}$`));
		// Its own record arrives from the server first, and the replay keeps
		// its place through that.
		const mine = await storedAt(page, publicId);
		await expect(page.locator(`[data-stored-at="${mine}"]`)).toBeAttached();
		await page.getByRole("button", { name: "Step forward" }).click();
		await page.getByRole("button", { name: "Step forward" }).click();
		await expect(table(page)).toHaveAttribute("data-step", "2");

		const second = await other.newPage();
		await openSaved(second, path);
		await seatName(second, 3).fill("Theirs");
		await second.getByRole("button", { name: "Save changes" }).click();
		await second.waitForURL(new RegExp(`${path}$`));
		const at = await storedAt(page, publicId);

		await expect(page.locator(`[data-stored-at="${at}"]`)).toBeAttached();
		// Another record: the replay starts again with it.
		await expect(table(page)).toHaveAttribute("data-step", "0");
	} finally {
		await other.close();
	}
});

test("a saved hand with the usual blinds opens in the editor with no notice about them, and stays so after another player (#95, N22)", async ({
	page,
}) => {
	const box = await openPaste(page);
	await box.fill(read("docs/research/samples/pokerstars_cash.txt"));
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await page.getByRole("button", { name: "Save & share" }).click();
	await saveInDialog(page.getByRole("dialog"));
	const link = await page
		.getByRole("dialog")
		.getByRole("textbox", { name: "Link" })
		.inputValue();
	const path = new URL(link).pathname;
	await openSaved(page, path);

	// Saved through the backend, which gives its keys back in another order.
	const setup = page.locator("#editor-panel-setup");
	await expect(field(page, "Hero's position")).toBeVisible();
	await expect(setup).not.toContainText("Blinds and antes");
	await setup.getByRole("button", { name: "Add player" }).click();
	await expect(setup).not.toContainText("Blinds and antes");
	await expect(
		setup.getByRole("button", { name: "Put them back as they were" }),
	).toHaveCount(0);
});

test("a read of the stored hand that never answers gives up: the refusal shows, and goes once the page hears the version is its own", async ({
	page,
}) => {
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const socket = await throughSocket(page);

	await openSaved(page, path);
	await seatName(page, 2).fill("Mine");
	await loseSave(page, socket, publicId, "Mine");
	await seatName(page, 3).fill("More");
	let read = () => {};
	const reading = new Promise<void>((done) => {
		read = done;
	});
	// The read after the refusal never answers.
	await page.route(/\/api\/query$/, () => read());
	await page.getByRole("button", { name: "Save changes" }).click();
	await reading;
	const save = page.getByRole("button", { name: "Save changes" });
	await expect(save).toBeDisabled();
	await expect(page.getByRole("alert")).toContainText(REFUSED, {
		timeout: 15_000,
	});
	await expect(save).toBeEnabled();
	await expect(seatName(page, 3)).toHaveValue("More");

	// The page hears the version is its own: the refusal goes, and what
	// changed after the first save is the one thing unsaved.
	socket.release();
	await expect(savedEarlier(page)).toHaveText(SAVED_EARLIER_CHANGED_SINCE);
	await expect(page.getByRole("alert")).toHaveCount(0);
	await page.unroute(/\/api\/query$/);
	await save.click();
	await page.waitForURL(new RegExp(`${path}$`));
	const names = await storedNames(page, publicId);
	expect(names).toContain("Mine");
	expect(names).toContain("More");
});

test("a read of the stored hand that fails after the page has heard of its own save made from the same draft saves nothing again", async ({
	page,
}) => {
	const alerts = await recordAlerts(page);
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	const path = await saveNewHand(page);
	const publicId = path.slice("/h/".length);
	const socket = await throughSocket(page);

	await openSaved(page, path);
	await seatName(page, 2).fill("Mine");
	await loseSave(page, socket, publicId, "Mine");
	const first = await storedAt(page, publicId);
	let fail = () => {};
	const failing = new Promise<void>((done) => {
		fail = done;
	});
	let read = () => {};
	const reading = new Promise<void>((done) => {
		read = done;
	});
	await page.route(/\/api\/query$/, async (route) => {
		read();
		await failing;
		await route.abort();
	});
	// Pressed again before the page heard: refused, and while the read is
	// on its way the page hears its save went through. Nothing changed since,
	// so the page then has no unsaved work.
	await page.getByRole("button", { name: "Save changes" }).click();
	await reading;
	socket.release();
	await expect.poll(() => asksBeforeUnload(page)).toBe(false);
	fail();
	await page.waitForURL(new RegExp(`${path}$`));
	expect(await storedNames(page, publicId)).toContain("Mine");
	// The version the page heard was made from the draft on the page: that
	// save is this one, and nothing is saved a second time (review of #130,
	// P3).
	expect(await storedAt(page, publicId)).toBe(first);
	expect(
		(await alerts()).filter((text) => text.includes("somewhere else")),
	).toEqual([]);
});

test("a press with no pointer or key before it, and a turn of the wheel, each put the editor in use", async ({
	page,
	browser,
}) => {
	const { path, other } = await savedInTwoBrowsers(page, browser);
	try {
		const second = await other.newPage();
		const saveElsewhere = async (name: string) => {
			await openSaved(second, path);
			await seatName(second, 3).fill(name);
			await second.getByRole("button", { name: "Save changes" }).click();
			await second.waitForURL(new RegExp(`${path}$`));
		};

		// Pressed the way assistive software or a script may press: a click
		// and nothing else.
		await openUntouched(page, path);
		await page.evaluate(() =>
			document.getElementById("editor-tab-setup")?.click(),
		);
		await expect(tab(page, "Setup")).toHaveAttribute("aria-selected", "true");
		await page.evaluate(() => (document.activeElement as HTMLElement).blur());
		await saveElsewhere("Clicked");
		await expect(page.getByRole("alert")).toContainText(SAVED_ELSEWHERE);
		await expect(seatName(page, 3)).not.toHaveValue("Clicked");

		// Scrolled with the wheel: nothing focused, nothing changed.
		await openUntouched(page, path);
		await page.mouse.move(200, 500);
		await page.mouse.wheel(0, 200);
		await saveElsewhere("Wheeled");
		await expect(page.getByRole("alert")).toContainText(SAVED_ELSEWHERE);
		await tab(page, "Setup").click();
		await expect(seatName(page, 3)).not.toHaveValue("Wheeled");
	} finally {
		await other.close();
	}
});

test("coming back with the Back button to an editor where nothing was changed opens the version stored now", async ({
	page,
	browser,
}) => {
	const alerts = await recordAlerts(page);
	const { path, publicId, other } = await savedInTwoBrowsers(page, browser);
	try {
		const socket = await throughSocket(page);
		await openSaved(page, path);
		await page.getByRole("link", { name: "Hand Replayer" }).click();
		await expect(startScreen(page)).toBeVisible();
		// The page has the hand in its cache, and hears of the next save only
		// later: a slow connection, or one that is down for a while.
		socket.hold();

		const second = await other.newPage();
		await openSaved(second, path);
		await seatName(second, 3).fill("Elsewhere");
		await second.getByRole("button", { name: "Save changes" }).click();
		await second.waitForURL(new RegExp(`${path}$`));

		await page.goBack();
		await expect(page).toHaveURL(new RegExp(`${path}/edit$`));
		await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
		// It opens on the version in the cache, the one it has heard of. (The
		// Setup tab isn't open: nothing on the page is touched.)
		await expect(seatName(page, 3)).not.toHaveValue("Elsewhere");
		socket.release();
		await expect(seatName(page, 3)).toHaveValue("Elsewhere");
		await expect(page.getByRole("alert")).toHaveCount(0);
		expect(
			(await alerts()).filter((text) => text.includes("somewhere else")),
		).toEqual([]);
		await tab(page, "Setup").click();

		// It is that version that a save goes over.
		await seatName(page, 2).fill("Back");
		await page.getByRole("button", { name: "Save changes" }).click();
		await page.waitForURL(new RegExp(`${path}$`));
		const names = await storedNames(page, publicId);
		expect(names).toContain("Back");
		expect(names).toContain("Elsewhere");
	} finally {
		await other.close();
	}
});

test("an editor nobody has touched opens a version saved somewhere else in place, and keys then do what they did", async ({
	page,
	browser,
}) => {
	const alerts = await recordAlerts(page);
	const { path, other } = await savedInTwoBrowsers(page, browser);
	try {
		await openUntouched(page, path);
		const rows = await actionRows(page).count();
		const second = await other.newPage();
		await openSaved(second, path);
		await seatName(second, 3).fill("Elsewhere");
		await second.getByRole("button", { name: "Save changes" }).click();
		await second.waitForURL(new RegExp(`${path}$`));

		await expect(seatName(page, 3)).toHaveValue("Elsewhere");
		await expect(page.getByRole("alert")).toHaveCount(0);
		expect(await page.evaluate(() => document.activeElement?.tagName)).toBe(
			"BODY",
		);
		// Typing goes where it is typed: into a name, with no shortcut.
		await tab(page, "Setup").click();
		await seatName(page, 2).click();
		await page.keyboard.type("Stu");
		await expect(seatName(page, 2)).toHaveValue(/Stu$/);
		await tab(page, "Actions").click();
		await expect(actionRows(page)).toHaveCount(rows);
		expect(
			(await alerts()).filter((text) => text.includes("somewhere else")),
		).toEqual([]);
	} finally {
		await other.close();
	}
});

test("an editor in use is never replaced by a version saved somewhere else: focus, typed text and keys stay as they were", async ({
	page,
	browser,
}) => {
	// Not finished: the composer asks for the next action.
	const { path, other } = await savedInTwoBrowsers(page, browser, 2);
	try {
		await openUntouched(page, path);
		const rows = await actionRows(page).count();
		// An amount typed and not yet played: the draft hasn't changed.
		const amount = field(page, "Raise to");
		await amount.fill("7");

		const second = await other.newPage();
		await openSaved(second, path);
		await seatName(second, 3).fill("Elsewhere");
		await second.getByRole("button", { name: "Save changes" }).click();
		await second.waitForURL(new RegExp(`${path}$`));

		await expect(page.getByRole("alert")).toContainText(SAVED_ELSEWHERE);
		await expect(amount).toBeFocused();
		await expect(amount).toHaveValue("7");
		// The next keys go on into the field; U is no undo there.
		await page.keyboard.type("7u");
		await expect(amount).toHaveValue(/^77/);
		await expect(actionRows(page)).toHaveCount(rows);
		await tab(page, "Setup").click();
		await expect(seatName(page, 3)).not.toHaveValue("Elsewhere");
	} finally {
		await other.close();
	}
});

test("the editor makes no request to Cloudflare until its save dialog opens", async ({
	page,
	request,
}) => {
	const response = await request.post(`${BACKEND}/api/action`, {
		data: {
			path: "hands:create",
			args: { record: mtt, turnstileToken: TEST_TOKEN },
			format: "json",
		},
	});
	const { value } = (await response.json()) as {
		value: { publicId: string; editToken: string };
	};
	await page.addInitScript(
		(tokens) =>
			localStorage.setItem("hand-replayer.editTokens", JSON.stringify(tokens)),
		{ [value.publicId]: value.editToken },
	);
	const requests: string[] = [];
	page.on("request", (r) => {
		if (/^https:\/\/challenges\.cloudflare\.com\//.test(r.url()))
			requests.push(r.url());
	});
	// A saved hand edited and saved over: `update` needs only the edit token.
	await openSaved(page, `/h/${value.publicId}`);
	await seatName(page, 2).fill("Somebody");
	await page.getByRole("button", { name: "Save changes" }).click();
	await page.waitForURL(new RegExp(`/h/${value.publicId}$`));
	// A new hand built and previewed, up to its save.
	await openEditor(page);
	await tab(page, "Actions").click();
	for (const _ of [4, 5, 6, 1, 2]) await act(page, "Fold");
	await page.waitForLoadState("networkidle");
	expect(requests).toEqual([]);
	expect(await page.evaluate(() => "turnstile" in window)).toBe(false);
	// The save dialog is what loads it.
	await page.getByRole("button", { name: "Save & share" }).click();
	await expect(
		page.getByRole("dialog", { name: "Save this hand" }),
	).toBeVisible();
	await expect
		.poll(() => requests.some((url) => url.includes("/turnstile/v0/api.js")))
		.toBe(true);
});

test.describe("at 360px", () => {
	test.use({ viewport: { width: 360, height: 740 } });

	test("the editor fits, with the preview on its own tab", async ({ page }) => {
		await openEditor(page);
		await setUpTournament(page);
		expect(await tooWide(page)).toEqual([]);

		// The picker: seven cards to a row, each wide enough for a finger.
		await page.getByRole("button", { name: /^Cards of Player 2/ }).click();
		const cardBox = await page
			.getByRole("dialog")
			.locator('[data-card="Ts"]')
			.boundingBox();
		expect(cardBox?.width).toBeGreaterThanOrEqual(40);
		expect(cardBox?.height).toBeGreaterThanOrEqual(44);
		expect(await tooWide(page)).toEqual([]);
		await page
			.getByRole("dialog")
			.getByRole("button", { name: "Cancel" })
			.click();

		await playTournamentHand(page);
		await shows(page, 3, ["Qs", "Qh"]);
		expect(await tooWide(page)).toEqual([]);

		// Below 1024px the table is a tab of its own.
		await expect(table(page)).toBeHidden();
		await tab(page, "Preview").click();
		await expect(table(page)).toBeVisible();
		await expect(page.getByRole("status")).toContainText("River");
		expect(await tooWide(page)).toEqual([]);
		// Every control in the composer is tall enough for a finger.
		await tab(page, "Actions").click();
		await composer(page).getByRole("button", { name: /^Undo/ }).click();
		await composer(page).getByRole("button", { name: /^Undo/ }).click();
		for (const button of await composer(page).getByRole("button").all()) {
			const box = await button.boundingBox();
			expect(box?.height, await button.textContent()).toBeGreaterThanOrEqual(
				44,
			);
		}
		expect(await tooWide(page)).toEqual([]);
	});
});

test("a saved hand run twice shows both runs in the editor, and only the first board's streets can be changed", async ({
	page,
}) => {
	const box = await openPaste(page);
	await box.fill(runTwice);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await page.getByRole("button", { name: "Save & share" }).click();
	await saveInDialog(page.getByRole("dialog"));
	const link = await page
		.getByRole("dialog")
		.getByRole("textbox", { name: "Link" })
		.inputValue();
	await openSaved(page, new URL(link).pathname);
	await tab(page, "Actions").click();
	await expect(problemCounts(page)).toHaveCount(0);
	await expect(composer(page)).toContainText(
		"Run twice. The second board is kept as it was.",
	);

	// Both runs are in the log, the second after the first run's award.
	const rows = log(page).getByRole("button");
	const streets = rows.filter({ hasText: /^(Flop|Turn|River)/ });
	await expect(streets).toHaveText([
		/^Flop.*Change$/,
		/^Turn · run 1.*Change$/,
		/^River · run 1.*Change$/,
		// The second board is kept or dropped whole, so its streets have no
		// "Change", which would open the first board's street.
		/^Turn · run 2K♣︎$/,
		/^River · run 2K♠︎$/,
	]);
	await expect(log(page)).toContainText("Run 1: 5e6f7a8b wins $8.07");
	await expect(log(page)).toContainText("Run 2: Hero wins $8.08");

	// A row of the second run goes to its step on the preview and opens no picker.
	await streets.nth(3).click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(table(page)).toHaveAccessibleName(
		/^Poker table, turn, step 17 of 19/,
	);
});
