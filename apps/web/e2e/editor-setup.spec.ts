import { readFileSync } from "node:fs";
import { type HandRecord, parsePokerStars } from "@hand-replayer/engine";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { startScreen } from "./paste";
import { CLOUDFLARE_WAIT, saveInDialog, TEST_TOKEN } from "./person-check";
import { BACKEND } from "./servers";

// The editor's setup tab (issues #104 and #152): what is asked first, "More
// settings", blinds that fill each other in, and players with no name. Its
// look is in docs/design/editor.md under "Setup: what is asked first". Two
// tests save a hand: the one with nameless villains and the last one.

/** A tournament hand with antes, a buy-in and a level, as another program saves it. */
const mtt: HandRecord = parsePokerStars(
	readFileSync(
		new URL(
			"../../../docs/research/samples/pokerstars_mtt.txt",
			import.meta.url,
		),
		"utf8",
	),
).hands[0];

const field = (page: Page, name: string) =>
	page.getByLabel(name, { exact: true });
const tab = (page: Page, name: string) => page.getByRole("tab", { name });
const setup = (page: Page) => page.locator("#editor-panel-setup");
const more = (page: Page, of: "blinds" | "tournament" | "players") =>
	page.getByRole("button", { name: `More settings for the ${of}` });
const problemCounts = (page: Page) =>
	page.getByRole("tablist").getByText(/problem/);

async function openEditor(page: Page) {
	await page.goto("/new");
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await expect(tab(page, "Setup")).toHaveAttribute("aria-selected", "true");
}

/** Types into a field key by key, as a person does, after emptying it. */
async function type(input: Locator, text: string) {
	await input.fill("");
	await input.pressSequentially(text);
}

/** The setup's section titles and the names of its fields, in the order of the page. */
const asked = (page: Page) =>
	setup(page).evaluate((panel) =>
		[...panel.querySelectorAll("h2, legend, label[for], button[aria-expanded]")]
			.filter((element) => !element.closest("ul"))
			.map((element) =>
				element.tagName === "H2"
					? `# ${element.textContent}`
					: element.tagName === "BUTTON"
						? `> ${element.getAttribute("aria-expanded")}`
						: (element.textContent ?? ""),
			),
	);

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

/** How a blind's field is marked as filled in: its dashed edge and its line. */
async function expectFilled(input: Locator, line: string) {
	await expect(input).toHaveAttribute("data-filled", "");
	await expect(input).toHaveCSS("border-top-style", "dashed");
	await expect(input).toHaveAccessibleDescription(line);
}
async function expectTyped(input: Locator) {
	await expect(input).not.toHaveAttribute("data-filled");
	await expect(input).toHaveCSS("border-top-style", "solid");
	await expect(input).toHaveAccessibleDescription("");
}

test("a new cash hand asks for the game, the blinds, then the players, with the ante, the straddle and the rake behind More settings", async ({
	page,
}) => {
	await openEditor(page);
	expect(await asked(page)).toEqual([
		"# Game",
		"Kind of game",
		"# Blinds",
		"Currency",
		"Small blind",
		"Big blind",
		"> false",
		"# Players",
		"Number of players",
		"Hero's position",
		"Stacks in",
		"> false",
	]);
	for (const hidden of ["Ante", "Ante amount", "Straddle", "Rake"])
		await expect(field(page, hidden)).toHaveCount(0);
	// Closed, it says what it holds.
	const button = more(page, "blinds");
	await expect(button).toHaveText(/^More settings/);
	await expect(button).toHaveAccessibleDescription("Ante, straddle and rake");
	await expect(more(page, "tournament")).toHaveCount(0);

	// By keyboard: it is the next stop after the big blind, and Enter opens it.
	await field(page, "Big blind").focus();
	await page.keyboard.press("Tab");
	await expect(button).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(button).toHaveAttribute("aria-expanded", "true");
	await expect(button).toBeFocused();
	await expect(button).toHaveAccessibleDescription("");
	// Its fields are in the box it controls, and next in the tab order.
	const box = page.locator(`#${await button.getAttribute("aria-controls")}`);
	await expect(box.locator("label")).toHaveText([
		"Ante",
		"Ante amount",
		"Straddle",
		"Rake",
	]);
	await page.keyboard.press("Tab");
	await expect(field(page, "Ante")).toBeFocused();
	await page.keyboard.press("Shift+Tab");
	// Space closes it again; the focus stays on it.
	await page.keyboard.press("Space");
	await expect(button).toHaveAttribute("aria-expanded", "false");
	await expect(button).toBeFocused();
	await expect(field(page, "Ante")).toHaveCount(0);
	// Opening and closing it is no change to the hand: leaving asks nothing.
	await page.getByRole("link", { name: "Hand Replayer" }).click();
	await expect(startScreen(page)).toBeVisible();
});

// Issue #153: the tabs are the page's navigation, the kind of game a field
// of the form, and "Stacks in" a lighter choice. docs/design/editor.md,
// "Three levels of choice".
for (const width of [375, 768, 1280])
	test(`at ${width}px the tabs, the kind of game and Stacks in each have the look of their level`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 1000 });
		await openEditor(page);
		const look = (locator: Locator) =>
			locator.evaluate((element) => {
				const style = getComputedStyle(element);
				const box = element.getBoundingClientRect();
				return {
					height: Math.round(box.height),
					font: `${style.fontSize} ${style.fontWeight}`,
					fill: style.backgroundColor,
					bar: getComputedStyle(element, "::after").content !== "none",
					// The width of an inner edge in a colour that shows, or 0.
					edge: Number(
						style.boxShadow.match(
							/rgb\([^)]*\) 0px 0px 0px (\d+)px inset/,
						)?.[1] ?? 0,
					),
				};
			});
		const option = (group: string, name: string) =>
			page
				.getByRole("group", { name: group })
				.locator("label")
				.filter({ has: page.getByRole("radio", { name, exact: true }) });
		const press = (group: string, name: string) =>
			page
				.getByRole("group", { name: group })
				.getByRole("radio", { name, exact: true })
				.evaluate((input) => Math.round(input.getBoundingClientRect().height));
		const clear = "rgba(0, 0, 0, 0)";

		// 1. Navigation: tall, strong, no fill, the chosen one on the accent bar.
		expect(await look(tab(page, "Setup"))).toEqual({
			height: 48,
			font: "15px 700",
			fill: clear,
			bar: true,
			edge: 0,
		});
		expect((await look(tab(page, "Actions"))).bar).toBe(false);
		// 2. A field: 44px at control level, chosen by an inner edge, no bar.
		const cash = await look(option("Kind of game", "Cash game"));
		expect(cash).toMatchObject({
			height: 42,
			font: "14px 600",
			bar: false,
			edge: 2,
		});
		expect(cash.fill).not.toBe(clear);
		expect((await look(option("Kind of game", "Tournament"))).edge).toBe(0);
		expect(await press("Kind of game", "Cash game")).toBe(44);
		// It is as wide as its options, not the panel.
		const game = await page
			.getByRole("group", { name: "Kind of game" })
			.locator(":scope > div")
			.boundingBox();
		const currency = await field(page, "Currency").boundingBox();
		expect(game?.width).toBeLessThan((currency?.width ?? 0) - 40);
		// 3. Secondary: smaller still, at label level, its press still 44px.
		const big = await look(option("Stacks in", "Big blinds"));
		expect(big).toMatchObject({
			height: 30,
			font: "12px 600",
			bar: false,
			edge: 1,
		});
		expect(await press("Stacks in", "Big blinds")).toBe(44);
		expect(await tooWide(page)).toEqual([]);
	});

// In forced colours a shadow isn't drawn, so the chosen option of a field
// and of a small choice takes the system's Highlight fill instead: it must
// still differ from the others, and not by the accent bar or an outline.
test.describe("in forced colours", () => {
	test.use({ forcedColors: "active" });

	test("the chosen option of the kind of game and of Stacks in is shown by the system's Highlight", async ({
		page,
	}) => {
		await openEditor(page);
		const look = (group: string, name: string) =>
			page
				.getByRole("group", { name: group })
				.locator("label")
				.filter({ has: page.getByRole("radio", { name, exact: true }) })
				.evaluate((element) => {
					const style = getComputedStyle(element);
					// The system colour as the browser computes it here.
					const probe = document.createElement("div");
					probe.style.backgroundColor = "Highlight";
					probe.style.color = "HighlightText";
					probe.style.setProperty("forced-color-adjust", "none");
					document.body.append(probe);
					const system = getComputedStyle(probe);
					const highlight = [system.backgroundColor, system.color];
					probe.remove();
					return {
						fill: style.backgroundColor,
						text: style.color,
						highlight,
						bar: getComputedStyle(element, "::after").content !== "none",
						outline: style.outlineStyle,
					};
				});
		for (const [group, chosen, other] of [
			["Kind of game", "Cash game", "Tournament"],
			["Stacks in", "Big blinds", "USD"],
		]) {
			const on = await look(group, chosen);
			const off = await look(group, other);
			expect(on.fill).toBe(on.highlight[0]);
			expect(on.text).toBe(on.highlight[1]);
			expect(off.fill).not.toBe(on.fill);
			expect(off.text).not.toBe(on.text);
			expect(on).toMatchObject({ bar: false, outline: "none" });
		}
		// The choice moves with the keys, and the Highlight with it.
		await page.getByRole("radio", { name: "Cash game" }).focus();
		await page.keyboard.press("ArrowRight");
		const tournament = await look("Kind of game", "Tournament");
		expect(tournament.fill).toBe(tournament.highlight[0]);
		expect((await look("Kind of game", "Cash game")).fill).not.toBe(
			tournament.fill,
		);
	});
});

test("a new tournament asks for its name first, with the buy-in, the level, the players left and the payouts behind More settings", async ({
	page,
}) => {
	await openEditor(page);
	await page.getByRole("radio", { name: "Tournament" }).check();
	expect(await asked(page)).toEqual([
		"# Game",
		"Kind of game",
		"# Tournament",
		"Name",
		"> false",
		"# Blinds",
		"Small blind",
		"Big blind",
		"> false",
		"# Players",
		"Number of players",
		"Hero's position",
		"Stacks in",
		"> false",
	]);
	await expect(field(page, "Name")).toHaveAttribute("placeholder", "Optional");
	for (const hidden of ["Buy-in", "Level", "Players left", "Payouts", "Ante"])
		await expect(field(page, hidden)).toHaveCount(0);
	const button = more(page, "tournament");
	await expect(button).toHaveAccessibleDescription(
		"Buy-in, level, players left and payouts",
	);
	// A tournament has no rake.
	await expect(more(page, "blinds")).toHaveAccessibleDescription(
		"Ante and straddle",
	);
	// The name can stay empty: the hand has no problem.
	await expect(problemCounts(page)).toHaveCount(0);

	await button.click();
	await expect(button).toHaveAttribute("aria-expanded", "true");
	const box = page.locator(`#${await button.getAttribute("aria-controls")}`);
	await expect(box.locator("label")).toHaveText([
		"Buy-in",
		"Level",
		"Players left",
		"Payouts",
	]);
	// The other one stays closed.
	await expect(more(page, "blinds")).toHaveAttribute("aria-expanded", "false");
	await more(page, "blinds").click();
	await expect(field(page, "Straddle")).toBeVisible();
	await expect(field(page, "Rake")).toHaveCount(0);
});

test("a closed More settings says what is set in it, and a problem inside opens it", async ({
	page,
}) => {
	await openEditor(page);
	const button = more(page, "blinds");
	await button.click();
	await field(page, "Ante").selectOption({ label: "Big blind ante" });
	await field(page, "Ante amount").fill("0.25");
	await field(page, "Straddle").fill("2");
	await expect(problemCounts(page)).toHaveCount(0);
	await button.click();
	await expect(button).toHaveAttribute("aria-expanded", "false");
	await expect(button).toHaveAccessibleDescription(
		"Set: big blind ante 0.25, straddle 2",
	);
	await expect(button.locator("[data-more-line]")).toBeVisible();
	await expect(field(page, "Straddle")).toHaveCount(0);

	// The big blind becomes 1.50: the engine wants a straddle of twice it, and
	// says so at the straddle. Its section opens by itself.
	await field(page, "Small blind").fill("0.5");
	await field(page, "Big blind").fill("1.50");
	await expect(button).toHaveAttribute("aria-expanded", "true");
	await expect(field(page, "Straddle")).toHaveAttribute("aria-invalid", "true");
	await expect(field(page, "Straddle")).toHaveAccessibleDescription(
		"A straddle is at least twice the big blind.",
	);
	// While the problem stands it can't be closed, and says why.
	await expect(button).toHaveAttribute("aria-disabled", "true");
	await expect(button).toHaveAccessibleDescription(
		"Stays open while a setting here has a problem.",
	);
	await button.focus();
	await page.keyboard.press("Enter");
	await button.click({ force: true });
	await expect(button).toHaveAttribute("aria-expanded", "true");
	await expect(field(page, "Straddle")).toBeVisible();
	// Save goes to the problem, from another tab too.
	await tab(page, "Actions").click();
	await page.getByRole("button", { name: "Save & share" }).click();
	await page.getByRole("alert").getByRole("button").click();
	await expect(field(page, "Straddle")).toBeFocused();

	// Fixed where it is, key by key: the section doesn't close under the field.
	await type(field(page, "Straddle"), "3");
	await expect(problemCounts(page)).toHaveCount(0);
	await expect(field(page, "Straddle")).toBeFocused();
	await expect(button).toHaveAttribute("aria-expanded", "true");
	await expect(button).not.toHaveAttribute("aria-disabled");
	// And it can be closed again.
	await button.click();
	await expect(button).toHaveAccessibleDescription(
		"Set: big blind ante 0.25, straddle 3",
	);

	// A tournament's details: closed, they are said; a level that is no
	// number opens them.
	await page.getByRole("radio", { name: "Tournament" }).check();
	const details = more(page, "tournament");
	await details.click();
	await field(page, "Buy-in").fill("11");
	await field(page, "Level").fill("12");
	await field(page, "Players left").fill("45");
	await field(page, "Payouts").fill("1000, 600, 400");
	await details.click();
	await expect(details).toHaveAccessibleDescription(
		"Set: buy-in 11, level 12, players left 45, 3 payouts",
	);
	await expect(field(page, "Level")).toHaveCount(0);
});

test("the blinds fill each other in, marked as filled, and a typed blind is never overwritten", async ({
	page,
}) => {
	await openEditor(page);
	// A tournament: whole chips.
	await page.getByRole("radio", { name: "Tournament" }).check();
	const sb = field(page, "Small blind");
	const bb = field(page, "Big blind");
	await expect(sb).toHaveValue("50");
	await expect(bb).toHaveValue("100");
	await expectTyped(sb);
	await expectTyped(bb);

	// Emptied, the small blind takes the big blind nobody typed with it.
	await sb.fill("");
	await expect(bb).toHaveValue("");
	// 50 in the empty small blind: 100 in the big blind, marked as filled.
	await sb.pressSequentially("50");
	await expect(bb).toHaveValue("100");
	await expectFilled(bb, "Filled in: twice the small blind.");
	await expectTyped(sb);
	await expect(problemCounts(page)).toHaveCount(0);
	// The line is in a live region that was there before it, so it is heard.
	await expect(
		setup(page).locator("[aria-live=polite]", { hasText: "Filled in" }),
	).toHaveCount(1);

	// 300 typed in the big blind: the mark goes, and the small blind stays 50.
	await type(bb, "300");
	await expect(sb).toHaveValue("50");
	await expectTyped(bb);
	await expectTyped(sb);
	// Both are the user's now: neither follows the other.
	await type(sb, "75");
	await expect(bb).toHaveValue("300");
	await type(bb, "1000");
	await expect(sb).toHaveValue("75");

	// A big blind typed first fills the small blind with half of it.
	await openEditor(page);
	await page.getByRole("radio", { name: "Tournament" }).check();
	await type(bb, "400");
	await expect(sb).toHaveValue("200");
	await expectFilled(sb, "Filled in: half the big blind.");
	// It follows key by key, and the browser's undo in the typed field takes
	// it back with it.
	await bb.press("End");
	await bb.pressSequentially("0");
	await expect(sb).toHaveValue("2000");
	// One undo takes back one key in Chromium, the browser the suite runs in
	// (review of #113, R2), and the filled blind follows it.
	await bb.press("ControlOrMeta+z");
	await expect(bb).toHaveValue("400");
	await expect(sb).toHaveValue("200");

	// An odd big blind: half of 25 is not a whole chip. The small blind is
	// the half rounded down, which the engine accepts, and says it is rounded.
	await type(bb, "25");
	await expect(sb).toHaveValue("12");
	await expectFilled(sb, "Filled in: half the big blind, rounded down.");
	await expect(problemCounts(page)).toHaveCount(0);
	await expect(page.locator("h1 + p")).toContainText("Blinds 12/25");
	// Half of one chip is nothing: the small blind is empty, and says why.
	await type(bb, "1");
	await expect(sb).toHaveValue("");
	await expect(sb).toHaveAttribute("aria-invalid", "true");
	await expect(sb).toHaveAccessibleDescription(
		"The big blind is too small to halve, so the small blind wasn't filled in. Enter the small blind.",
	);
	// Typed over, the filled blind is the user's.
	await type(bb, "25");
	await type(sb, "10");
	await expectTyped(sb);
	await type(bb, "75");
	await expect(sb).toHaveValue("10");

	// In a currency the amounts are cents: half of $0.05 is $0.02.
	await openEditor(page);
	await type(bb, "0.05");
	await expect(sb).toHaveValue("0.02");
	await expectFilled(sb, "Filled in: half the big blind, rounded down.");
	await expect(problemCounts(page)).toHaveCount(0);
	// And twice $0.25 is $0.50.
	await openEditor(page);
	await type(sb, "0.25");
	await expect(bb).toHaveValue("0.50");
	await expectFilled(bb, "Filled in: twice the small blind.");
	// The filled blind is in the hand like a typed one: the first to act can
	// call it.
	await tab(page, "Actions").click();
	await expect(
		page
			.getByRole("region", { name: "Next" })
			.getByRole("button", { name: "Call $0.50", exact: true }),
	).toBeVisible();
});

test("a new hand has eight players, the hero first as Hero, and who the hero is is behind the Players' More settings", async ({
	page,
}) => {
	await openEditor(page);
	const players = field(page, "Number of players");
	await expect(players).toHaveValue("8");
	await expect(players.locator("option")).toHaveText([
		"2 (heads-up)",
		"3",
		"4",
		"5",
		"6",
		"7",
		"8",
		"9",
	]);
	const rows = setup(page).locator("li[data-seat]");
	await expect(rows).toHaveCount(8);
	// The hero first; nobody has a name, and the placeholders say what the
	// record will call them: "Hero" for the hero, "Villain" for the others.
	const names = rows.locator('input[aria-label^="Name of"]');
	await expect(names.first()).toHaveValue("");
	await expect(names.first()).toHaveAttribute("placeholder", "Hero");
	for (let i = 1; i < 8; i++) {
		await expect(names.nth(i)).toHaveValue("");
		await expect(names.nth(i)).toHaveAttribute("placeholder", "Villain");
	}
	await expect(problemCounts(page)).toHaveCount(0);

	// Only the hero's position is asked up front.
	await expect(field(page, "Hero's position")).toBeVisible();
	await expect(field(page, "Hero")).toHaveCount(0);
	const button = more(page, "players");
	await expect(button).toHaveAttribute("aria-expanded", "false");
	await expect(button).toHaveAccessibleDescription("Who the hero is");
	await button.click();
	const hero = field(page, "Hero");
	await expect(hero).toBeVisible();
	// The players with no name are listed as the record will name them.
	await expect(hero.locator("option")).toHaveText([
		"No hero",
		"Hero (BTN)",
		"Villain 1 (SB)",
		"Villain 2 (BB)",
		"Villain 3 (UTG)",
		"Villain 4 (UTG+1)",
		"Villain 5 (LJ)",
		"Villain 6 (HJ)",
		"Villain 7 (CO)",
	]);
	// It still works: the UTG is the hero, and the first row.
	await hero.selectOption({ label: "Villain 3 (UTG)" });
	await expect(rows.first()).toHaveAttribute("data-seat", "4");
	await expect(rows.first()).toHaveAttribute("data-position", "UTG");
	await expect(rows.first().getByText("Hero", { exact: true })).toBeVisible();
	await expect(field(page, "Hero's position")).toHaveValue("UTG");
	// Hero is the hero's: the new hero's placeholder says it, and the old
	// hero's says "Villain". Nobody has a name yet, and the picker lists them
	// from the hero, as the rows are.
	const oldHero = setup(page).locator(
		'li[data-seat="1"] input[aria-label^="Name of"]',
	);
	await expect(names.first()).toHaveValue("");
	await expect(names.first()).toHaveAttribute("placeholder", "Hero");
	await expect(oldHero).toHaveValue("");
	await expect(oldHero).toHaveAttribute("placeholder", "Villain");
	await expect(hero.locator("option")).toHaveText([
		"No hero",
		"Hero (UTG)",
		"Villain 4 (UTG+1)",
		"Villain 5 (LJ)",
		"Villain 6 (HJ)",
		"Villain 7 (CO)",
		"Villain 1 (BTN)",
		"Villain 2 (SB)",
		"Villain 3 (BB)",
	]);
	// No hero: the closed row says so, and the first select asks for the button.
	await hero.selectOption({ label: "No hero" });
	await button.click();
	await expect(button).toHaveAccessibleDescription("Set: no hero");
	await expect(field(page, "Button")).toBeVisible();
	await expect(problemCounts(page)).toHaveCount(0);
});

test("villains with no name are saved as Villain 1, Villain 2, …, and two players with the same name are refused", async ({
	page,
}) => {
	await openEditor(page);
	const name = (seat: number) =>
		setup(page).locator(`li[data-seat="${seat}"] input[aria-label^="Name of"]`);
	// Two players typed with the same name: refused at the second.
	await name(1).fill("Ben");
	await name(5).fill("Ben");
	await expect(name(5)).toHaveAttribute("aria-invalid", "true");
	await expect(setup(page).locator('li[data-seat="5"]')).toContainText(
		"Two players can't have the same name.",
	);
	await expect(tab(page, "Setup")).toContainText("1 problem");
	await name(5).fill("Alice");
	// The hero's name emptied again: the record calls them Hero.
	await name(1).fill("");
	await expect(problemCounts(page)).toHaveCount(0);

	// The actions and the preview name the players with no name as the
	// record does.
	await tab(page, "Actions").click();
	const composer = page.getByRole("region", { name: "Next" });
	const preview = page.locator('#editor-preview canvas[data-ready="true"]');
	await expect(composer.locator("[data-next]")).toHaveText(
		"To actUTGVillain 3",
	);
	await composer.getByRole("button", { name: "Fold", exact: true }).click();
	await expect(composer.locator("[data-next]")).toHaveText("To actUTG+1Alice");
	// The preview follows the last action and names it.
	await expect(preview).toHaveAccessibleName(
		/^Poker table, preflop, step \d+ of \d+\. Villain 3 folds\.$/,
	);

	await page.getByRole("button", { name: "Save & share" }).click();
	await saveInDialog(page.getByRole("dialog"));
	await page.waitForURL(/\/h\/[0-9A-Za-z]{16}$/, { timeout: CLOUDFLARE_WAIT });
	await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
	const publicId = new URL(page.url()).pathname.split("/").pop();
	const response = await page.request.post(`${BACKEND}/api/query`, {
		data: { path: "hands:get", args: { publicId }, format: "json" },
	});
	const { value } = (await response.json()) as {
		value: { record: HandRecord };
	};
	expect(value.record.seats.map((s) => s.name)).toEqual([
		"Hero",
		"Villain 1",
		"Villain 2",
		"Villain 3",
		"Alice",
		"Villain 4",
		"Villain 5",
		"Villain 6",
	]);
	// The replay names them so, once names are shown (a saved hand opens
	// with them hidden): Villain 3 folded, and Alice is to act.
	const hide = page.getByRole("switch", { name: "Hide names" });
	await expect(hide).toBeChecked();
	await hide.click();
	await expect(hide).not.toBeChecked();
	const table = page.locator('canvas[data-ready="true"]');
	const slider = page.getByRole("slider", { name: "Step" });
	await slider.fill((await slider.getAttribute("max")) ?? "");
	await expect(table).toHaveAccessibleName(
		/ Villain 3 folds\. Pot \$1\.50\. To act: Alice, UTG\+1\.$/,
	);
	await expect(page.getByRole("complementary")).toContainText("Villain 3");
	await expect(page.getByRole("complementary")).toContainText("Villain 6");
});

test.describe("at 360px", () => {
	test.use({ viewport: { width: 360, height: 740 } });

	test("the setup fits with More settings closed, open and held open, and its row is tall enough for a finger", async ({
		page,
	}) => {
		await openEditor(page);
		await page.getByRole("radio", { name: "Tournament" }).check();
		expect(await tooWide(page)).toEqual([]);
		for (const of of ["tournament", "blinds", "players"] as const) {
			const box = await more(page, of).boundingBox();
			expect(box?.height).toBeGreaterThanOrEqual(44);
			await more(page, of).click();
		}
		expect(await tooWide(page)).toEqual([]);
		// A long line of what is set wraps, and is never cut.
		await field(page, "Buy-in").fill("1,050.50");
		await field(page, "Level").fill("12");
		await field(page, "Players left").fill("1,234");
		await field(page, "Payouts").fill("100000, 60000, 40000");
		await field(page, "Ante").selectOption({ label: "Everyone antes" });
		await field(page, "Ante amount").fill("125");
		await field(page, "Straddle").fill("2000");
		await more(page, "tournament").click();
		const line = more(page, "tournament").locator("[data-more-line]");
		await expect(line).toHaveText(
			"Set: buy-in 1,050.50, level 12, players left 1,234, 3 payouts",
		);
		expect(await line.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
			true,
		);
		expect(await tooWide(page)).toEqual([]);
		// A filled blind's line, and a section held open by a problem.
		// The straddle of 2,000 is less than twice this big blind.
		await type(field(page, "Big blind"), "2501");
		await expect(field(page, "Small blind")).toHaveValue("1250");
		await expect(more(page, "blinds")).toHaveAttribute("aria-disabled", "true");
		await expect(field(page, "Straddle")).toBeVisible();
		expect(await tooWide(page)).toEqual([]);
	});
});

test("a saved tournament with antes opens with More settings closed and summarised, and its blinds are its own", async ({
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
	await page.goto(`/h/${value.publicId}/edit`);
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await tab(page, "Setup").click();

	// Closed, and nothing set is hidden without a sign.
	const blinds = more(page, "blinds");
	const details = more(page, "tournament");
	await expect(blinds).toHaveAttribute("aria-expanded", "false");
	await expect(details).toHaveAttribute("aria-expanded", "false");
	await expect(blinds).toHaveAccessibleDescription("Set: everyone antes 60");
	await expect(details).toHaveAccessibleDescription(
		"Set: buy-in 6.60, level 16",
	);
	// The name is not behind it.
	await expect(field(page, "Name")).toHaveValue("$3.00+$3.00+$0.60 USD");
	// The hand's own blinds, not marked as filled in.
	await expectTyped(field(page, "Small blind"));
	await expectTyped(field(page, "Big blind"));
	await expect(field(page, "Small blind")).toHaveValue("250");
	await expect(field(page, "Big blind")).toHaveValue("500");

	// Open, the fields hold what the hand has.
	await blinds.click();
	await details.click();
	await expect(field(page, "Ante")).toHaveValue("each");
	await expect(field(page, "Ante amount")).toHaveValue("60");
	await expect(field(page, "Straddle")).toHaveValue("");
	await expect(field(page, "Buy-in")).toHaveValue("6.60");
	await expect(field(page, "Level")).toHaveValue("16");
	await blinds.click();
	await details.click();
	await expect(problemCounts(page)).toHaveCount(0);
	// Opening and closing them changed nothing, so leaving asks nothing: a
	// hand marked unsaved would stop here on "Leave without saving?" (review
	// of #113, R3).
	await page.getByRole("link", { name: "Cancel" }).click();
	await page.waitForURL(new RegExp(`/h/${value.publicId}$`));
	await expect(page.getByRole("dialog")).toHaveCount(0);

	// Typing one blind of a loaded hand leaves the other as it was.
	await page.goto(`/h/${value.publicId}/edit`);
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await tab(page, "Setup").click();
	await type(field(page, "Small blind"), "300");
	await expect(field(page, "Big blind")).toHaveValue("500");
	await expectTyped(field(page, "Big blind"));
	await type(field(page, "Big blind"), "800");
	await expect(field(page, "Small blind")).toHaveValue("300");
	await expectTyped(field(page, "Small blind"));
});
