import { readFileSync } from "node:fs";
import { type HandRecord, parsePokerStars } from "@hand-replayer/engine";
import { positionNames } from "@hand-replayer/table";
import {
	type APIRequestContext,
	expect,
	type Locator,
	type Page,
	test,
} from "@playwright/test";
import { namePlayers, sixNamedPlayers } from "./editor-hand";
import { CLOUDFLARE_WAIT, saveInDialog, TEST_TOKEN } from "./person-check";
import { BACKEND } from "./servers";

// The editor's Players section (issue #105): it asks for the hero's position
// and for no seat number, names every player by position, and works the seats
// and the button out. A loaded hand keeps the seats it has. The rule itself
// is unit-tested in `src/editor/players.test.ts`; these tests are of the page.

const read = (path: string) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
/**
 * A nine-seat table with seven players in seats 1, 2, 3, 4, 6, 7 and 9: the
 * hero is in seat 7, on the button, and seats 5 and 8 are empty.
 */
const gaps: HandRecord = parsePokerStars(
	read(
		"packages/engine/src/pokerstars/fixtures/short_bb_allin_raise_over_call.txt",
	),
).hands[0];

/**
 * A six-seat table with five players in seats 2 to 6, so with one empty
 * seat: the button is in seat 2 and the hero in seat 6, in the cutoff.
 */
const oneGap: HandRecord = parsePokerStars(
	read("docs/research/samples/pokerstars_cash.txt"),
).hands[0];

const field = (page: Page, name: string) =>
	page.getByLabel(name, { exact: true });
const setup = (page: Page) => page.locator("#editor-panel-setup");
const rows = (page: Page) => setup(page).locator("li[data-seat]");
const composer = (page: Page) => page.getByRole("region", { name: "Next" });
const next = (page: Page) => composer(page).locator("[data-next]");
const tab = (page: Page, name: string) => page.getByRole("tab", { name });
/** Opens the Players section's More settings, where the Hero select is. */
const openHeroPicker = (page: Page) =>
	setup(page)
		.getByRole("button", { name: "More settings for the players" })
		.click();
/** A row's remove button, by the record's seat. */
const removeSeat = (page: Page, seat: number) =>
	setup(page)
		.locator(`li[data-seat="${seat}"]`)
		.getByRole("button", { name: /^Remove / });

/** The rows of the Players section, as the form shows them. */
const shown = (page: Page) =>
	rows(page).evaluateAll((items) =>
		items.map((li) => ({
			seat: Number((li as HTMLElement).dataset.seat),
			position: li.querySelector("span span")?.textContent ?? "",
			hero: /hero/i.test(li.querySelector("span")?.textContent ?? ""),
			name: (li.querySelector("input") as HTMLInputElement).value,
		})),
	);

/**
 * Everything the Setup tab says or names a control with: the text of each
 * element that holds text of its own (a row's label is "CO", or "1 CO" as it
 * was), the name, title and placeholder of every control, and every option
 * of every select.
 */
const said = (page: Page) =>
	setup(page).evaluate((panel) => [
		...[...panel.querySelectorAll("*")].flatMap((element) => [
			...([...element.childNodes].some(
				(node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
			)
				? [element.textContent ?? ""]
				: []),
			...["aria-label", "title", "placeholder"].flatMap(
				(name) => element.getAttribute(name) ?? [],
			),
		]),
	]);
/** A seat number, however it is written: "Seat 3", "seat #3", "3 BTN". */
const SEAT_NUMBER = /\bseats?\s*#?\d|^\d\s+(BTN|SB|BB|UTG|LJ|HJ|CO)\b/i;

/** Elements that reach past the sides of the page. */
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

/** Presses Tab until `target` has the focus: the keyboard's way to it. */
async function tabTo(page: Page, target: Locator) {
	const focused = () =>
		target.evaluate((element) => element === document.activeElement);
	for (let presses = 0; presses < 300; presses++) {
		if (await focused()) return;
		await page.keyboard.press("Tab");
	}
	throw new Error(`Tab never reached ${target}`);
}

/** Presses a button with the keyboard alone. */
async function press(page: Page, target: Locator) {
	await tabTo(page, target);
	await page.keyboard.press("Enter");
}

/** Picks cards in the open picker with the keyboard alone, and confirms. */
async function pick(page: Page, cards: string[], confirm: string) {
	const dialog = page.getByRole("dialog");
	for (const card of cards)
		await press(page, dialog.locator(`[data-card="${card}"]`));
	await press(page, dialog.getByRole("button", { name: confirm }));
	await expect(dialog).toBeHidden();
}

const act = (page: Page, name: string) =>
	press(page, composer(page).getByRole("button", { name, exact: true }));

/** The hand as the backend has it now. */
async function storedHand(page: Page, publicId: string) {
	const response = await page.request.post(`${BACKEND}/api/query`, {
		data: { path: "hands:get", args: { publicId }, format: "json" },
	});
	const { value } = (await response.json()) as {
		value: { record: HandRecord };
	};
	return value.record;
}

/**
 * Saves `record` as a hand this browser may edit, and gives its id and a way
 * to open it in the editor, on the Setup tab.
 */
async function savedHand(
	page: Page,
	request: APIRequestContext,
	record: HandRecord,
) {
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
	const open = async () => {
		await page.goto(`/h/${value.publicId}/edit`);
		await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
		await tab(page, "Setup").click();
	};
	return { publicId: value.publicId, open };
}

test("a six-player cash hand is built from the hero's position at 360px by keyboard, with no seat number asked, and plays to a showdown", async ({
	page,
}) => {
	test.slow();
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto("/new");
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	// Six players, chosen by keyboard.
	await tabTo(page, field(page, "Number of players"));
	await page.keyboard.press("6");
	await expect(field(page, "Number of players")).toHaveValue("6");

	// A new hand starts from the hero, who is on the button.
	const position = field(page, "Hero's position");
	await expect(position).toHaveValue("BTN");
	await expect(position.locator("option")).toHaveText([
		"UTG",
		"HJ",
		"CO",
		"BTN",
		"SB",
		"BB",
	]);
	// Who the hero is is behind More settings (issue #152).
	await expect(field(page, "Hero")).toHaveCount(0);
	await expect(setup(page).locator("[data-button-on]")).toHaveText(
		"The hero is on the button.",
	);
	// There is no button to choose and no seat to number.
	await expect(field(page, "Button")).toHaveCount(0);
	expect((await said(page)).filter((text) => SEAT_NUMBER.test(text))).toEqual(
		[],
	);

	// The hero is the cutoff: one key in the select.
	await tabTo(page, position);
	await page.keyboard.press("c");
	await expect(position).toHaveValue("CO");
	// A player with no name is named by position.
	await expect(setup(page).locator("[data-button-on]")).toHaveText(
		"The button is on the BTN.",
	);
	// The hero's row is first, and the others follow as they sit.
	expect(await shown(page)).toEqual(
		["CO", "BTN", "SB", "BB", "UTG", "HJ"].map((name, i) => ({
			seat: i + 1,
			position: name,
			hero: i === 0,
			name: i === 0 ? "Hero" : "",
		})),
	);

	// The six players, each named by position.
	const names = ["Hero", "Ben", "Cy", "Dee", "Eli", "Fay"];
	const labels = [
		"the hero",
		"the BTN",
		"the SB",
		"the BB",
		"the UTG",
		"the HJ",
	];
	for (const [i, name] of names.entries()) {
		await tabTo(page, field(page, `Name of ${labels[i]}`));
		await page.keyboard.type(name);
	}
	expect((await shown(page)).map((row) => row.name)).toEqual(names);
	await expect(setup(page).locator("[data-button-on]")).toHaveText(
		"The button is on Ben.",
	);
	await press(page, page.getByRole("button", { name: /^Cards of Hero/ }));
	await pick(page, ["As", "Kd"], "Done");
	expect((await said(page)).filter((text) => SEAT_NUMBER.test(text))).toEqual(
		[],
	);
	expect(await tooWide(page)).toEqual([]);

	// Under the gun is the fifth player, two after the big blind.
	await press(
		page,
		page.getByRole("button", { name: "Continue to the actions" }),
	);
	await expect(tab(page, "Actions")).toHaveAttribute("aria-selected", "true");
	await expect(next(page)).toHaveText("To actUTGEli");
	await act(page, "Fold");
	await expect(next(page)).toHaveText("To actHJFay");
	await act(page, "Fold");
	await expect(next(page)).toHaveText("To actCOHero");
	await tabTo(page, field(page, "Raise to"));
	await page.keyboard.type("3");
	await page.keyboard.press("Enter");
	await expect(next(page)).toHaveText("To actBTNBen");
	await act(page, "Call $3.00");
	await expect(next(page)).toHaveText("To actSBCy");
	await act(page, "Fold");
	await expect(next(page)).toHaveText("To actBBDee");
	await act(page, "Fold");

	await act(page, "Deal the flop");
	await pick(page, ["Ah", "Kc", "5d"], "Deal the flop");
	// After the flop the cutoff acts before the button.
	await expect(next(page)).toHaveText("To actCOHero");
	await tabTo(page, field(page, "Bet"));
	await page.keyboard.type("4");
	await page.keyboard.press("Enter");
	await expect(next(page)).toHaveText("To actBTNBen");
	await act(page, "Call $4.00");
	await act(page, "Deal the turn");
	await pick(page, ["5h"], "Deal the turn");
	await act(page, "Check");
	await act(page, "Check");
	await act(page, "Deal the river");
	await pick(page, ["9c"], "Deal the river");
	await act(page, "Check");
	await act(page, "Check");
	await expect(next(page)).toHaveText("Showdown");

	// Both show: the hero's cards are known, the button's are picked now.
	const shows = (seat: number) =>
		composer(page)
			.locator(`li[data-seat="${seat}"]`)
			.getByRole("radio", { name: "Shows" });
	await tabTo(page, shows(1));
	await page.keyboard.press("Space");
	await expect(shows(1)).toBeChecked();
	await tabTo(page, shows(2));
	await page.keyboard.press("Space");
	await pick(page, ["Qs", "Qh"], "Done");
	await expect(shows(2)).toBeChecked();
	await expect(composer(page).locator("[data-result] li")).toHaveText([
		"WinsHero$15.50",
	]);
	expect(await tooWide(page)).toEqual([]);

	// Saved, the record has the seats the form worked out: the hero in seat 1,
	// the others clockwise, and the button where the cutoff's position puts it.
	await press(page, page.getByRole("button", { name: "Save & share" }));
	await saveInDialog(page.getByRole("dialog"));
	await page.waitForURL(/\/h\/[0-9A-Za-z]{16}$/, { timeout: CLOUDFLARE_WAIT });
	const record = await storedHand(page, page.url().split("/h/")[1]);
	expect(record.tableSize).toBe(6);
	expect(record.seats.map((s) => [s.seat, s.name])).toEqual(
		names.map((name, i) => [i + 1, name]),
	);
	expect(record.heroSeat).toBe(1);
	expect(record.buttonSeat).toBe(2);
	expect(positionNames(record)).toEqual({
		1: "CO",
		2: "BTN",
		3: "SB",
		4: "BB",
		5: "UTG",
		6: "HJ",
	});
	expect(record.actions.slice(0, 2)).toEqual([
		{ seat: 3, street: "preflop", type: "post", kind: "sb", amount: 50 },
		{ seat: 4, street: "preflop", type: "post", kind: "bb", amount: 100 },
	]);
	expect(record.showdown).toEqual([
		{ seat: 1, type: "show", cards: ["As", "Kd"] },
		{ seat: 2, type: "show", cards: ["Qs", "Qh"] },
	]);
	// The replay names the same positions.
	await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
	const seat = (n: number) => page.locator(`tr[data-seat="${n}"]`);
	await expect(seat(1)).toContainText("CO");
	await expect(seat(1)).toContainText("Hero");
	// (The replay opens with the other players' names hidden.)
	await expect(seat(2)).toContainText("BTN");
	await expect(seat(3)).toContainText("SB");
	await expect(seat(6)).toContainText("HJ");
});

test("a saved hand with gaps between its seats is shown by position from the hero, and keeps its seats", async ({
	page,
	request,
}) => {
	const { publicId, open } = await savedHand(page, request, gaps);
	const value = { publicId };
	await open();

	// The hero's row first, then the others clockwise: seats 7, 9, 1, 2, 3, 4
	// and 6 of the record, none of which the form shows.
	const order = [7, 9, 1, 2, 3, 4, 6];
	const positions = ["BTN", "SB", "BB", "UTG", "LJ", "HJ", "CO"];
	const name = (seat: number) =>
		gaps.seats.find((s) => s.seat === seat)?.name ?? "";
	const asLoaded = order.map((seat, i) => ({
		seat,
		position: positions[i],
		hero: i === 0,
		name: name(seat),
	}));
	expect(await shown(page)).toEqual(asLoaded);
	await expect(field(page, "Hero's position")).toHaveValue("BTN");
	await openHeroPicker(page);
	await expect(field(page, "Hero")).toHaveValue("7");
	await expect(field(page, "Number of players")).toHaveValue("9");
	await expect(setup(page).locator("[data-empty-seats]")).toContainText(
		"2 empty seats",
	);
	expect((await said(page)).filter((text) => SEAT_NUMBER.test(text))).toEqual(
		[],
	);

	// A name is changed and the hand saved: nothing else in the record moved.
	await field(page, "Name of the UTG").fill("Somebody");
	await page.getByRole("button", { name: "Save changes" }).click();
	await page.waitForURL(new RegExp(`/h/${value.publicId}$`));
	const { source: _was, ...before } = gaps;
	const { source: _now, ...after } = await storedHand(page, value.publicId);
	expect(after).toEqual({
		...before,
		seats: before.seats.map((s) =>
			s.seat === 2 ? { ...s, name: "Somebody" } : s,
		),
	});

	// Another position for the hero moves the button, and no row.
	await open();
	await field(page, "Hero's position").selectOption("CO");
	await expect(setup(page).locator("[data-button-on]")).toHaveText(
		`The button is on ${name(9)}.`,
	);
	expect(await shown(page)).toEqual(
		["CO", "BTN", "SB", "BB", "UTG", "LJ", "HJ"].map((position, i) => ({
			...asLoaded[i],
			position,
			name: order[i] === 2 ? "Somebody" : asLoaded[i].name,
		})),
	);
	// A new player takes the nearest empty seat to the hero's right, which is
	// between the last two rows; everyone else stays in their row.
	await setup(page).getByRole("button", { name: "Add player" }).click();
	expect((await shown(page)).map((row) => row.seat)).toEqual([
		7, 9, 1, 2, 3, 4, 5, 6,
	]);
	await expect(field(page, "Hero's position")).toHaveValue("CO");
	await expect(setup(page).locator("[data-empty-seats]")).toContainText(
		"1 empty seat",
	);
	// Removing them leaves the others where they are.
	await removeSeat(page, 5).click();
	expect((await shown(page)).map((row) => row.seat)).toEqual(order);

	// A player who acted leaves: their first action stays listed, by name,
	// with the reason, and nothing is deleted.
	await setup(page).getByRole("button", { name: "Remove Somebody" }).click();
	expect((await shown(page)).map((row) => row.seat)).toEqual([
		7, 9, 1, 3, 4, 6,
	]);
	await tab(page, "Actions").click();
	await expect(page.getByRole("region", { name: "Hand so far" })).toContainText(
		/Somebody calls\. This player is no longer at the table\. The \d+ actions after it wait on it\./,
	);
});

test("a saved hand with one empty seat: a player added and removed, and a seat more and back, save the identical record", async ({
	page,
	request,
}) => {
	const { publicId, open } = await savedHand(page, request, oneGap);
	const before = await storedHand(page, publicId);
	expect(before.seats.map((s) => s.seat)).toEqual([2, 3, 4, 5, 6]);
	expect(before.source?.rawText).toBeTruthy();
	await open();
	const name = (seat: number) =>
		oneGap.seats.find((s) => s.seat === seat)?.name ?? "";
	const buttonOn = setup(page).locator("[data-button-on]");
	// The hero's row first: seats 6, 2, 3, 4 and 5 of the record.
	const asLoaded = [
		[6, "CO"],
		[2, "BTN"],
		[3, "SB"],
		[4, "BB"],
		[5, "UTG"],
	].map(([seat, position], i) => ({
		seat,
		position,
		hero: i === 0,
		name: name(seat as number),
	}));
	expect(await shown(page)).toEqual(asLoaded);
	await expect(field(page, "Hero's position")).toHaveValue("CO");
	await expect(buttonOn).toHaveText(`The button is on ${name(2)}.`);

	// A new player fills the one empty seat, between the hero and the button.
	// The button stays where the hand has it, so everyone the hand had keeps
	// their position but the hero, who is one further from the button.
	await setup(page).getByRole("button", { name: "Add player" }).click();
	expect(await shown(page)).toEqual([
		{ ...asLoaded[0], position: "HJ" },
		{ seat: 1, position: "CO", hero: false, name: "" },
		...asLoaded.slice(1),
	]);
	await expect(field(page, "Hero's position")).toHaveValue("HJ");
	await expect(buttonOn).toHaveText(`The button is on ${name(2)}.`);
	await expect(setup(page).locator("[data-empty-seats]")).toHaveCount(0);
	// And removed again: the hand is as it was loaded.
	await removeSeat(page, 1).click();
	expect(await shown(page)).toEqual(asLoaded);
	await expect(field(page, "Hero's position")).toHaveValue("CO");

	// One seat more brings a player, who sits in the seat added; one seat
	// fewer takes that seat and its player, whatever was typed for them.
	await field(page, "Number of players").selectOption("7");
	expect((await shown(page)).map((row) => row.seat)).toEqual([
		6, 7, 2, 3, 4, 5,
	]);
	await field(page, "Name of the CO").fill("Somebody new");
	await field(page, "Number of players").selectOption("6");
	expect(await shown(page)).toEqual(asLoaded);
	await expect(setup(page).locator("[data-empty-seats]")).toContainText(
		"1 empty seat",
	);

	// Saved: the stored record is the one that was loaded, with the same
	// fingerprint and its original text.
	await page.getByRole("button", { name: "Save changes" }).click();
	await page.waitForURL(new RegExp(`/h/${publicId}$`));
	expect(await storedHand(page, publicId)).toEqual(before);
});

test("a saved hand whose player on the button is removed: the button stays on the empty seat, and the line says why the hero is the BTN", async ({
	page,
	request,
}) => {
	const { open } = await savedHand(page, request, gaps);
	await open();
	const name = (seat: number) =>
		gaps.seats.find((s) => s.seat === seat)?.name ?? "";
	const buttonOn = setup(page).locator("[data-button-on]");
	// The hero, in seat 7, is made the cutoff: the button is on the next
	// player, in seat 9, and the blinds are the two after them.
	await field(page, "Hero's position").selectOption("CO");
	await expect(buttonOn).toHaveText(`The button is on ${name(9)}.`);
	const blinds = async () =>
		(await shown(page))
			.filter((row) => row.position === "SB" || row.position === "BB")
			.map((row) => [row.position, row.name]);
	expect(await blinds()).toEqual([
		["SB", name(1)],
		["BB", name(2)],
	]);
	// That player leaves. The button is still on their seat, so the same two
	// players post the blinds, and the hero, the last before it, is the BTN.
	await setup(page)
		.getByRole("button", { name: `Remove ${name(9)}` })
		.click();
	await expect(field(page, "Hero's position")).toHaveValue("BTN");
	await expect(buttonOn).toHaveText(
		"The button is on the empty seat after the hero, so the hero acts last after the flop, as the BTN.",
	);
	expect(await blinds()).toEqual([
		["SB", name(1)],
		["BB", name(2)],
	]);
	expect((await shown(page)).map((row) => row.seat)).toEqual([
		7, 1, 2, 3, 4, 6,
	]);
	expect((await said(page)).filter((text) => SEAT_NUMBER.test(text))).toEqual(
		[],
	);
	// With another hero the line only says where the button is.
	await openHeroPicker(page);
	await field(page, "Hero").selectOption({ label: name(1) });
	await expect(field(page, "Hero's position")).toHaveValue("SB");
	await expect(buttonOn).toHaveText("The button is on an empty seat.");
});

test("a player removed by mistake can be put back at 360px by keyboard, with what they did, until something else changes", async ({
	page,
}) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto("/new");
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await sixNamedPlayers(page);
	const left = setup(page).locator("[data-left]");
	const problems = page.getByRole("region", { name: "Hand so far" });
	// A name as long as a name can be, for the player after under the gun.
	const long = "Maximiliana Featherstonehaugh-Cholmondeley";
	expect(long.length).toBeGreaterThanOrEqual(40);
	await field(page, "Hero's position").selectOption("CO");
	await field(page, "Name of the HJ").fill(long);
	const hj = long.slice(0, 40);
	await expect(field(page, "Name of the HJ")).toHaveValue(hj);
	const before = await shown(page);
	expect(before.map((row) => row.position)).toEqual([
		"CO",
		"BTN",
		"SB",
		"BB",
		"UTG",
		"HJ",
	]);

	// Under the gun folds and the hijack calls.
	await tab(page, "Actions").click();
	await act(page, "Fold");
	await expect(next(page)).toHaveText(`To actHJ${hj}`);
	await act(page, "Call $1.00");
	await expect(next(page)).toHaveText("To actCOPlayer 1");

	// The hijack is removed: their call is a problem, and the Setup tab
	// offers to put them back, with the focus on the offer.
	await tab(page, "Setup").click();
	await expect(left).toHaveCount(0);
	const remove = setup(page).getByRole("button", { name: `Remove ${hj}` });
	await press(page, remove);
	expect((await shown(page)).map((row) => row.name)).toEqual(
		before.slice(0, 5).map((row) => row.name),
	);
	await expect(left).toContainText(`${hj} left the table.`);
	const putBack = left.getByRole("button", { name: `Put ${hj} back` });
	await expect(putBack).toBeFocused();
	expect(await tooWide(page)).toEqual([]);
	await tab(page, "Actions").click();
	await expect(problems).toContainText(
		`${hj} calls. This player is no longer at the table.`,
	);

	// Put back: the hand is the one before, the call with it, and the focus
	// is on the player's name.
	await tab(page, "Setup").click();
	await press(page, putBack);
	expect(await shown(page)).toEqual(before);
	await expect(left).toHaveCount(0);
	await expect(field(page, "Name of the HJ")).toBeFocused();
	await expect(field(page, "Hero's position")).toHaveValue("CO");
	await tab(page, "Actions").click();
	await expect(problems).not.toContainText("no longer at the table");
	await expect(next(page)).toHaveText("To actCOPlayer 1");

	// Removed again, and then something else is changed: the offer goes,
	// since the hand is no longer the one the player left.
	await tab(page, "Setup").click();
	await press(page, remove);
	await expect(putBack).toBeVisible();
	await field(page, "Name of the hero").fill("Hero");
	await expect(left).toHaveCount(0);
	expect((await shown(page)).map((row) => row.name)).toEqual([
		"Hero",
		...before.slice(1, 5).map((row) => row.name),
	]);
});

test("a smaller table says who left it and offers them back, until something else changes (issue #95, N24)", async ({
	page,
}) => {
	await page.goto("/new");
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	const left = setup(page).locator("[data-left]");
	const seats = field(page, "Number of players");
	await seats.selectOption("9");
	// Players with no name are counted (issue #152).
	await expect(rows(page)).toHaveCount(9);
	await seats.selectOption("6");
	await expect(left).toHaveText(
		"3 players with no name left the table.Put them back",
	);
	await seats.selectOption("5");
	await expect(left).toHaveText(
		"4 players with no name left the table.Put them back",
	);
	await left.getByRole("button", { name: "Put them back" }).click();
	await expect(rows(page)).toHaveCount(9);
	await expect(seats).toHaveValue("9");
	await seats.selectOption("8");
	await expect(left).toHaveText(
		"A player with no name left the table.Put a player with no name back",
	);
	await left
		.getByRole("button", { name: "Put a player with no name back" })
		.click();
	// Named, they are named.
	await namePlayers(page);
	const nine = await shown(page);
	expect(nine.map((row) => row.name)).toEqual(
		[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `Player ${n}`),
	);
	await expect(left).toHaveCount(0);

	// Three seats fewer: the three players in them leave, and the page says so.
	await seats.selectOption("6");
	expect((await shown(page)).map((row) => row.name)).toEqual(
		nine.slice(0, 6).map((row) => row.name),
	);
	await expect(left).toHaveText(
		"Player 7, Player 8 and Player 9 left the table.Put them back",
	);
	const putBack = left.getByRole("button", { name: "Put them back" });
	await press(page, putBack);
	expect(await shown(page)).toEqual(nine);
	await expect(seats).toHaveValue("9");
	await expect(seats).toBeFocused();
	await expect(left).toHaveCount(0);

	// One seat at a time, as the arrow keys change a select: still one way
	// back, to the table before the first.
	await seats.selectOption("8");
	await expect(left).toHaveText("Player 9 left the table.Put Player 9 back");
	await seats.selectOption("7");
	await expect(left).toHaveText(
		"Player 8 and Player 9 left the table.Put them back",
	);
	await press(page, left.getByRole("button", { name: "Put them back" }));
	expect(await shown(page)).toEqual(nine);

	// Any other change takes the offer away.
	await seats.selectOption("8");
	await expect(left).toBeVisible();
	await field(page, "Name of the hero").fill("Hero");
	await expect(left).toHaveCount(0);
	expect(await tooWide(page)).toEqual([]);
});
