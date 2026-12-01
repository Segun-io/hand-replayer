import { readFileSync } from "node:fs";
import { type HandRecord, parsePokerStars } from "@hand-replayer/engine";
import { type ThemeName, themes } from "@hand-replayer/table";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { openPaste, openStart, startScreen } from "./paste";
import { TEST_TOKEN } from "./person-check";
import { BACKEND } from "./servers";

// The start screen at `/` (issue #101; docs/design/replayer.md, "Start
// screen"): two ways in, the paste view as a step of its own at `/replay`,
// and a wordmark that goes home from every page.

const mttText = readFileSync(
	new URL("../../../docs/research/samples/pokerstars_mtt.txt", import.meta.url),
	"utf8",
);
const mtt: HandRecord = parsePokerStars(mttText).hands[0];

const REPLAY = "Replay a hand history";
const BUILD = "Build a hand";
const css = (hex: string) =>
	`rgb(${[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

const table = (page: Page) => page.locator('canvas[data-ready="true"]');
// By its whole label: "Replay a hand history" names a link on the start screen.
const box = (page: Page) => page.getByLabel("Hand history", { exact: true });
const way = (page: Page, name: string) =>
	page.getByRole("main").getByRole("link", { name, exact: true });
const wordmark = (page: Page) =>
	page.getByRole("banner").getByRole("link", { name: "Hand Replayer" });
const editor = (page: Page) => page.locator('[data-editor-ready="true"]');
const entries = (page: Page) => page.evaluate(() => history.length);
const path = (page: Page) => new URL(page.url()).pathname;

/** Saves the hand through the local backend, as the page's save does. */
async function saveDirectly() {
	const response = await fetch(`${BACKEND}/api/action`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			path: "hands:create",
			args: { record: mtt, turnstileToken: TEST_TOKEN },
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

/** Makes this context the browser that saved the hand, so it may edit it. */
const holdEditToken = (
	context: BrowserContext,
	hand: { publicId: string; editToken: string },
) =>
	context.addInitScript(
		([publicId, editToken]) =>
			localStorage.setItem(
				"hand-replayer.editTokens",
				JSON.stringify({ [publicId]: editToken }),
			),
		[hand.publicId, hand.editToken],
	);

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

/**
 * The focus outline of the element that has the focus, as it is drawn once
 * it has settled: the kit's buttons have a transition on every property.
 */
const focusOutline = (page: Page) =>
	page.evaluate(async () => {
		const element = document.activeElement as HTMLElement;
		await Promise.all(element.getAnimations().map((moving) => moving.finished));
		const style = getComputedStyle(element);
		const rect = element.getBoundingClientRect();
		// How far the outline's outer edge is from the element's box.
		const reach =
			Number.parseFloat(style.outlineOffset) +
			Number.parseFloat(style.outlineWidth);
		return {
			name: element.hasAttribute("data-theme-control")
				? "the theme control"
				: (
						element.getAttribute("aria-label") ??
						element.textContent ??
						""
					).trim(),
			visible: element.matches(":focus-visible"),
			style: style.outlineStyle,
			width: style.outlineWidth,
			offset: style.outlineOffset,
			colour: style.outlineColor,
			text: style.color,
			accentFill: element.classList.contains("bg-primary"),
			top: rect.top - reach,
			left: rect.left - reach,
			right: rect.right + reach,
			height: rect.height,
			inBar: element.closest("header") !== null,
		};
	});

test("/ shows the two ways with the same weight; replay opens the paste view and replays a sample, build opens the editor", async ({
	page,
}) => {
	await openStart(page);
	await expect(startScreen(page)).toBeVisible();
	// The paste box is not on the first screen any more.
	await expect(box(page)).toHaveCount(0);
	// The two choices and nothing above them but a heading only screen
	// readers are given (issue #162); under them, in a browser that has saved
	// no hand, the list's heading and one sentence, and nothing else (issue
	// #102; saved-list.spec.ts has the list's own tests).
	const words = [
		"Start a hand",
		REPLAY,
		"Paste a PokerStars or GGPoker hand history and watch it back.",
		BUILD,
		"Enter the players, the cards and each action yourself, with no hand history.",
		"Saved hands",
		"A hand you save is listed here, to open, edit or delete later. The list is kept in this browser only: clearing its site data, or using another browser or device, loses the list, not the hands.",
	];
	const main = page.getByRole("main");
	// The empty state is the heading and its sentence alone: the list, with
	// its status line, isn't loaded for a browser that holds no hand.
	expect(await main.locator("h1, h2, p").allTextContents()).toEqual(words);
	expect(await main.textContent()).toBe(words.join(""));
	const links = page.getByRole("main").getByRole("link");
	await expect(links).toHaveCount(2);
	await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
	// Each is named by its title and described by its one line.
	await expect(way(page, REPLAY)).toHaveAccessibleDescription(
		"Paste a PokerStars or GGPoker hand history and watch it back.",
	);
	await expect(way(page, BUILD)).toHaveAccessibleDescription(
		"Enter the players, the cards and each action yourself, with no hand history.",
	);
	await expect(
		page.getByRole("heading", { level: 2 }).filter({ visible: true }),
	).toHaveText([REPLAY, BUILD, "Saved hands"]);
	// Just the two choices (issue #162): the old heading and its sentence are
	// gone, and the page's heading is for screen readers only, drawn in no
	// more than a pixel.
	for (const gone of ["Two ways to start", "Either way the hand opens"])
		await expect(page.getByText(gone)).toHaveCount(0);
	const heading = await startScreen(page).boundingBox();
	expect(heading?.width).toBeLessThanOrEqual(1);
	expect(heading?.height).toBeLessThanOrEqual(1);
	// Each choice leads with an icon, hidden from screen readers, and is still
	// named by its title alone.
	for (const name of [REPLAY, BUILD]) {
		const icon = way(page, name).locator("svg[data-way-icon]");
		await expect(icon).toBeVisible();
		await expect(icon).toHaveAttribute("aria-hidden", "true");
		const [iconBox, titleBox] = [
			await icon.boundingBox(),
			await way(page, name).locator("h2").boundingBox(),
		];
		expect(iconBox?.width).toBe(24);
		// It leads: before the title, on the title's line.
		expect((iconBox?.x ?? 0) + 24).toBeLessThan(titleBox?.x ?? 0);
		expect(Math.abs((iconBox?.y ?? 0) - (titleBox?.y ?? 0))).toBeLessThan(4);
	}
	await expect(page.getByRole("main").getByRole("link")).toHaveText([
		/^Replay a hand history/,
		/^Build a hand/,
	]);

	// The same weight: the same box, side by side, drawn the same way.
	const drawn = (name: string) =>
		way(page, name).evaluate((link) => {
			const rect = link.getBoundingClientRect();
			const style = getComputedStyle(link);
			return {
				top: rect.top,
				width: rect.width,
				height: rect.height,
				fill: style.backgroundColor,
				edge: style.borderColor,
				title: getComputedStyle(link.querySelector("h2") as Element).font,
				icon: link.querySelector("svg[data-way-icon]")?.getBoundingClientRect()
					.width,
			};
		});
	const [replay, build] = [await drawn(REPLAY), await drawn(BUILD)];
	expect(build).toEqual(replay);
	expect(replay.width).toBe(330);
	expect(replay.fill).toBe(css(themes.dark.plate));

	// Replay: the paste view at its own address, and a sample replays.
	await way(page, REPLAY).click();
	await expect(box(page)).toHaveAttribute("data-ready", "true");
	expect(path(page)).toBe("/replay");
	await expect(page).toHaveTitle("Replay a hand history · Hand Replayer");
	await box(page).fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");

	// Build: the editor.
	await openStart(page);
	await way(page, BUILD).click();
	await expect(editor(page)).toBeVisible();
	expect(path(page)).toBe("/new");
	await expect(page.getByRole("tab", { name: "Setup" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
});

test("a hand on the clipboard is two actions from its replay: the choice, then the paste", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await openStart(page);
	await page.evaluate((text) => navigator.clipboard.writeText(text), mttText);
	// One: the choice. The paste box takes the focus by itself.
	await way(page, REPLAY).click();
	await expect(box(page)).toBeFocused();
	// Two: the paste, which opens the replay with no press of a button.
	await page.keyboard.press("ControlOrMeta+V");
	await expect(table(page)).toHaveAttribute("data-step", "0");
});

test("on a touch screen the paste box waits for a press: it takes no focus by itself", async ({
	browser,
	baseURL,
}) => {
	// A phone: its pointer is a coarse one. A focus nobody asked for can raise
	// the on-screen keyboard there, and saves no action.
	const context = await browser.newContext({
		baseURL,
		viewport: { width: 360, height: 740 },
		hasTouch: true,
		isMobile: true,
	});
	const page = await context.newPage();
	expect(await page.evaluate(() => matchMedia("(pointer: fine)").matches)).toBe(
		false,
	);
	const paste = await openPaste(page);
	await expect(paste).not.toBeFocused();
	// The box still works when pressed.
	await paste.tap();
	await expect(paste).toBeFocused();
	await context.close();
});

test("the wordmark returns to the start screen from a replay, a saved hand and its not-found page, and from the editor when nothing was changed; the embed has none", async ({
	page,
	context,
}) => {
	const hand = await saveDirectly();
	await holdEditToken(context, hand);

	// A replay of a pasted hand: it leaves at once.
	const paste = await openPaste(page);
	await paste.fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await wordmark(page).click();
	await expect(startScreen(page)).toBeVisible();
	expect(path(page)).toBe("/");
	await expect(table(page)).toHaveCount(0);
	await expect(page.getByRole("dialog")).toHaveCount(0);
	// The hand went with its page: back is the paste view, with an empty box.
	await page.goBack();
	await expect(box(page)).toHaveAttribute("data-ready", "true");
	await expect(box(page)).toHaveValue("");
	expect(path(page)).toBe("/replay");
	// The paste view's wordmark goes there too.
	await wordmark(page).click();
	await expect(startScreen(page)).toBeVisible();

	// A saved hand.
	await page.goto(`/h/${hand.publicId}`);
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await wordmark(page).click();
	await expect(startScreen(page)).toBeVisible();
	expect(path(page)).toBe("/");

	// A link that was never saved.
	await page.goto("/h/0123456789abcdef");
	await expect(
		page.getByRole("heading", { name: "Hand not found" }),
	).toBeVisible();
	await wordmark(page).click();
	await expect(startScreen(page)).toBeVisible();

	// The editor on a new hand and on the saved one, untouched: straight out.
	for (const address of ["/new", `/h/${hand.publicId}/edit`]) {
		await page.goto(address);
		await expect(editor(page)).toBeVisible();
		await wordmark(page).click();
		await expect(startScreen(page)).toBeVisible();
		expect(path(page)).toBe("/");
		await expect(page.getByRole("dialog")).toHaveCount(0);
	}

	// The embed has no top bar, so no wordmark, and no link at all: nothing
	// in it can load this site's pages inside another site's frame.
	await page.goto(`/embed/${hand.publicId}`);
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(page.getByRole("banner")).toHaveCount(0);
	await expect(page.locator("a[href]")).toHaveCount(0);
	await page.goto("/embed/0123456789abcdef");
	await expect(
		page.getByRole("heading", { name: "Hand not found" }),
	).toBeVisible();
	await expect(page.locator("a[href]")).toHaveCount(0);
});

test("from the editor with unsaved work the wordmark asks first, with the dialog Cancel opens", async ({
	page,
	context,
}) => {
	const hand = await saveDirectly();
	await holdEditToken(context, hand);
	const dialog = page.getByRole("dialog");
	// The hero's row: both hands have one, and the editor names no seat.
	const name = page.getByLabel("Name of the hero", { exact: true });

	for (const address of ["/new", `/h/${hand.publicId}/edit`]) {
		await page.goto(address);
		await expect(editor(page)).toBeVisible();
		await page.getByRole("tab", { name: "Setup" }).click();
		await name.fill("Somebody");

		await wordmark(page).click();
		await expect(dialog).toContainText("Leave without saving?");
		await expect(startScreen(page)).toHaveCount(0);
		// Stay: the page and the work are as they were.
		await dialog.getByRole("button", { name: "Stay" }).click();
		await expect(dialog).toHaveCount(0);
		expect(path(page)).toBe(address);
		await expect(name).toHaveValue("Somebody");

		// On the saved hand, "Cancel" opens the same dialog.
		if (address !== "/new") {
			await page
				.getByRole("banner")
				.getByRole("link", { name: "Cancel" })
				.click();
			await expect(dialog).toContainText("Leave without saving?");
			await dialog.getByRole("button", { name: "Stay" }).click();
			await expect(name).toHaveValue("Somebody");
		}

		// Leave: the start screen.
		await wordmark(page).click();
		await dialog.getByRole("button", { name: "Leave" }).click();
		await expect(startScreen(page)).toBeVisible();
		expect(path(page)).toBe("/");
	}
});

test("back and forward go through the steps, a reload shows the step it is on, and / is always the start screen", async ({
	page,
}) => {
	await openStart(page);
	await way(page, REPLAY).click();
	await expect(box(page)).toHaveAttribute("data-ready", "true");
	await box(page).fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	// The replay has no address of its own: it is an entry over the paste's.
	expect(path(page)).toBe("/replay");

	// Back from the replay: the paste, with the text still in the box.
	await page.goBack();
	await expect(box(page)).toHaveValue(mttText);
	await expect(table(page)).toHaveCount(0);
	expect(path(page)).toBe("/replay");
	// And forward is the replay again.
	await page.goForward();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await page.goBack();
	await expect(box(page)).toHaveValue(mttText);

	// Back from the paste step: the start screen.
	await page.goBack();
	await expect(startScreen(page)).toBeVisible();
	await expect(box(page)).toHaveCount(0);
	expect(path(page)).toBe("/");
	// A reload there shows the start screen.
	await page.reload();
	await expect(page.getByRole("main")).toHaveAttribute("data-ready", "true");
	await expect(startScreen(page)).toBeVisible();

	// Forward is the paste step: the page that held the text is gone, so the
	// box is empty. A reload there shows the paste step.
	await page.goForward();
	await expect(box(page)).toHaveAttribute("data-ready", "true");
	await expect(box(page)).toHaveValue("");
	expect(path(page)).toBe("/replay");
	await page.reload();
	await expect(box(page)).toHaveAttribute("data-ready", "true");
	await expect(startScreen(page)).toHaveCount(0);
	expect(path(page)).toBe("/replay");
	// Forward once more was the replay, whose hand is gone: the paste step.
	await page.goForward();
	await expect(box(page)).toHaveAttribute("data-ready", "true");
	await expect(table(page)).toHaveCount(0);

	// A link to `/` is the start screen, also from a replay.
	await box(page).fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await page.goto("/");
	await expect(startScreen(page)).toBeVisible();
	await expect(table(page)).toHaveCount(0);
	await expect(box(page)).toHaveCount(0);
});

test("on the start screen the wordmark is a link marked as the current page, and pressing it adds no entry to the history", async ({
	page,
}) => {
	await openStart(page);
	await expect(wordmark(page)).toHaveAttribute("aria-current", "page");
	await expect(wordmark(page)).toHaveAttribute("href", "/");
	const before = await entries(page);
	await wordmark(page).click();
	await expect(startScreen(page)).toBeVisible();
	expect(path(page)).toBe("/");
	expect(await entries(page)).toBe(before);
	// It leads nowhere new, so it doesn't underline under the pointer.
	await wordmark(page).hover();
	await expect(wordmark(page)).toHaveCSS("text-decoration-line", "none");

	// Anywhere else it is a link home and not the current page.
	await openPaste(page);
	await expect(wordmark(page)).not.toHaveAttribute("aria-current");
	await wordmark(page).hover();
	await expect(wordmark(page)).toHaveCSS("text-decoration-line", "underline");
	// A 44px target, 8px wider than its text on each side, so that an
	// outline inside the box stands clear of the letters.
	expect((await wordmark(page).boundingBox())?.height).toBe(44);
	const [left, right] = await wordmark(page).evaluate((link) => {
		const range = document.createRange();
		range.selectNodeContents(link);
		const text = range.getBoundingClientRect();
		const target = link.getBoundingClientRect();
		return [text.left - target.left, target.right - text.right];
	});
	expect(left).toBeCloseTo(8, 1);
	expect(right).toBeCloseTo(8, 1);
});

test.describe("with scripts off", () => {
	test.use({ javaScriptEnabled: false });

	test("the start screen is whole as the server sends it, and its choices are links that work", async ({
		page,
	}) => {
		await page.goto("/");
		await expect(startScreen(page)).toBeVisible();
		await expect(way(page, REPLAY)).toHaveAttribute("href", "/replay");
		await expect(way(page, BUILD)).toHaveAttribute("href", "/new");
		await way(page, REPLAY).click();
		await expect(box(page)).toBeVisible();
		expect(path(page)).toBe("/replay");
		await wordmark(page).click();
		await expect(startScreen(page)).toBeVisible();
		expect(path(page)).toBe("/");
	});
});

test.describe("at 360px", () => {
	test.use({ viewport: { width: 360, height: 740 } });

	test("the start screen has no horizontal scroll in either theme, and both ways are taken by keyboard alone", async ({
		page,
	}) => {
		const accent = (theme: ThemeName) => css(themes[theme].accent);
		const fitsThePage = async () => {
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth),
			).toBeLessThanOrEqual(360);
			expect(await tooWide(page)).toEqual([]);
		};

		await openStart(page);
		await fitsThePage();
		// One over the other, each the column's width, 12px apart.
		const first = await way(page, REPLAY).boundingBox();
		const second = await way(page, BUILD).boundingBox();
		if (!first || !second) throw new Error("a choice is not drawn");
		expect([first.x, first.width]).toEqual([16, 328]);
		expect([second.x, second.width]).toEqual([16, 328]);
		expect(second.y - (first.y + first.height)).toBe(12);
		// Both on the first screen.
		expect(second.y + second.height).toBeLessThanOrEqual(740);

		// Tab: the wordmark, the theme control, then the two choices, each
		// with its focus drawn: the 2px accent outline, 2px off.
		await page.keyboard.press("Tab");
		await expect(wordmark(page)).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(
			page.getByRole("button", { name: "Switch to light theme" }),
		).toBeFocused();
		const choiceFocus = async (theme: ThemeName) => {
			const outline = await focusOutline(page);
			expect(outline.visible).toBe(true);
			expect([
				outline.style,
				outline.width,
				outline.offset,
				outline.colour,
			]).toEqual(["solid", "2px", "2px", accent(theme)]);
			// Whole: inside the page on both sides.
			expect(outline.left).toBeGreaterThanOrEqual(0);
			expect(outline.right).toBeLessThanOrEqual(360);
		};
		await page.keyboard.press("Tab");
		await expect(way(page, REPLAY)).toBeFocused();
		await choiceFocus("dark");
		await page.keyboard.press("Tab");
		await expect(way(page, BUILD)).toBeFocused();
		await choiceFocus("dark");

		// The light theme, from the keyboard: the same, in its colours.
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Enter");
		await expect(page.locator("html")).toHaveClass("light");
		await expect(page.locator("body")).toHaveCSS(
			"background-color",
			css(themes.light.bg),
		);
		await fitsThePage();
		await expect(way(page, REPLAY)).toHaveCSS(
			"background-color",
			css(themes.light.plate),
		);
		await page.keyboard.press("Tab");
		await expect(way(page, REPLAY)).toBeFocused();
		await choiceFocus("light");

		// Enter takes the first way. The box has the focus, so the text goes
		// in with no pointer, and Tab and Enter replay it.
		await page.keyboard.press("Enter");
		await expect(box(page)).toHaveAttribute("data-ready", "true");
		await expect(box(page)).toBeFocused();
		await fitsThePage();
		await page.keyboard.insertText(mttText);
		await page.keyboard.press("Tab");
		await expect(
			page.getByRole("button", { name: "Replay hand" }),
		).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(table(page)).toHaveAttribute("data-step", "0");

		// The wordmark, by keyboard, is the way back; then the second way.
		await wordmark(page).focus();
		await page.keyboard.press("Enter");
		await expect(startScreen(page)).toBeVisible();
		await way(page, BUILD).focus();
		await page.keyboard.press("Enter");
		await expect(editor(page)).toBeVisible();
		expect(path(page)).toBe("/new");
	});
});

// The top bar's focus outline (docs/design/replayer.md, "Top bar"): whole at
// every width, and drawn the same way for every control in the bar.
test("every control in the top bar shows its whole focus outline on every page at 360px, 768px, 1024px and 1440px in dark and light themes", async ({
	page,
	context,
}) => {
	// Every page at four widths, once in each theme: twice the walk it was in
	// the dark theme alone, which ran past the 30 s default on CI (4e33382).
	test.slow();
	const hand = await saveDirectly();
	await holdEditToken(context, hand);

	for (const themeName of ["dark", "light"] as const) {
		for (const [width, height] of [
			[360, 740],
			[768, 1024],
			[1024, 768],
			[1440, 900],
		]) {
			await page.setViewportSize({ width, height });
			const inside = width < 1024;
			// Below 768px the exports, New hand and Delete are in "More actions".
			const narrow = width < 768;
			const at = (name: string) => `${name}, at ${width}px`;

			/** Tabs through the bar from the wordmark; gives what was drawn. */
			const throughTheBar = async () => {
				// The focus comes to the wordmark from the keyboard, as it shows.
				await wordmark(page).focus();
				await page.keyboard.press("Tab");
				await page.keyboard.press("Shift+Tab");
				const seen: string[] = [];
				for (;;) {
					const outline = await focusOutline(page);
					if (!outline.inBar) break;
					seen.push(outline.name);
					const control = at(outline.name);
					expect(outline.visible, control).toBe(true);
					expect([outline.style, outline.width], control).toEqual([
						"solid",
						"2px",
					]);
					// Inside the box where the bar is 48px tall, 2px off from 1024px.
					// Inside an accent fill it is 3px further in, so that a rim of
					// the fill stands around it.
					expect(outline.offset, control).toBe(
						!inside ? "2px" : outline.accentFill ? "-5px" : "-2px",
					);
					// Never past the top or the sides of the page.
					expect(outline.top, control).toBeGreaterThanOrEqual(0);
					expect(outline.left, control).toBeGreaterThanOrEqual(0);
					expect(outline.right, control).toBeLessThanOrEqual(width);
					// A 44px target.
					expect(outline.height, control).toBeGreaterThanOrEqual(44);
					// The accent; inside an accent fill, that fill's text colour.
					expect(outline.colour, control).toBe(
						inside && outline.accentFill
							? outline.text
							: css(themes[themeName].accent),
					);
					await page.keyboard.press("Tab");
				}
				return seen;
			};
			const theme = "the theme control";

			await openStart(page);
			const switchTheme = page.getByRole("button", {
				name: `Switch to ${themeName} theme`,
			});
			if (await switchTheme.count()) await switchTheme.click();
			expect(await throughTheBar()).toEqual(["Hand Replayer", theme]);

			const paste = await openPaste(page);
			expect(await throughTheBar()).toEqual(["Hand Replayer", theme]);
			await paste.fill(mttText);
			await page.getByRole("button", { name: "Replay hand" }).click();
			await expect(table(page)).toHaveAttribute("data-step", "0");
			expect(await throughTheBar()).toEqual(
				narrow
					? ["Hand Replayer", "Save & share", "More actions", theme]
					: [
							"Hand Replayer",
							"Export text",
							"Export video",
							"New hand",
							"Save & share",
							theme,
						],
			);

			// The editor's Save is the bar's one accent fill.
			await page.goto("/new");
			await expect(editor(page)).toBeVisible();
			expect(await throughTheBar()).toEqual([
				"Hand Replayer",
				"Save & share",
				theme,
			]);

			// The fullest bar: the browser that saved the hand has its own
			// three buttons beside the exports.
			await page.goto(`/h/${hand.publicId}`);
			await expect(table(page)).toHaveAttribute("data-step", "0");
			expect(await throughTheBar()).toEqual(
				narrow
					? ["Hand Replayer", "Edit", "Share", "More actions", theme]
					: [
							"Hand Replayer",
							"Export text",
							"Export video",
							"Edit",
							"Delete",
							"Share",
							theme,
						],
			);

			await page.goto(`/h/${hand.publicId}/edit`);
			await expect(editor(page)).toBeVisible();
			expect(await throughTheBar()).toEqual([
				"Hand Replayer",
				"Cancel",
				"Save changes",
				theme,
			]);
		}
	}
});
