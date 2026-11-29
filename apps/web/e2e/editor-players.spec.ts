import { readFileSync } from "node:fs";
import { type HandRecord, parsePokerStars } from "@hand-replayer/engine";
import { positionNames } from "@hand-replayer/table";
import { expect, type Locator, type Page, test } from "@playwright/test";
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

const field = (page: Page, name: string) =>
	page.getByLabel(name, { exact: true });
const setup = (page: Page) => page.locator("#editor-panel-setup");
const rows = (page: Page) => setup(page).locator("li[data-seat]");
const composer = (page: Page) => page.getByRole("region", { name: "Next" });
const next = (page: Page) => composer(page).locator("[data-next]");
const tab = (page: Page, name: string) => page.getByRole("tab", { name });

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

test("a six-player cash hand is built from the hero's position at 360px by keyboard, with no seat number asked, and plays to a showdown", async ({
	page,
}) => {
	test.slow();
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto("/new");
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();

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
	await expect(field(page, "Hero")).toHaveValue("1");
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
	await expect(setup(page).locator("[data-button-on]")).toHaveText(
		"The button is on Player 2.",
	);
	// The hero's row is first, and the others follow as they sit.
	expect(await shown(page)).toEqual(
		["CO", "BTN", "SB", "BB", "UTG", "HJ"].map((name, i) => ({
			seat: i + 1,
			position: name,
			hero: i === 0,
			name: `Player ${i + 1}`,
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
	const response = await request.post(`${BACKEND}/api/action`, {
		data: {
			path: "hands:create",
			args: { record: gaps, turnstileToken: TEST_TOKEN },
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
	await expect(field(page, "Hero")).toHaveValue("7");
	await expect(field(page, "Seats at the table")).toHaveValue("9");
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
	await setup(page).getByRole("button", { name: "Remove Player 8" }).click();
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
