import { readFileSync } from "node:fs";
import { type HandRecord, parsePokerStars } from "@hand-replayer/engine";
import { type ThemeName, themes } from "@hand-replayer/table";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { chooseExport } from "./export-menu";
import { openPaste, openStart } from "./paste";
import { CLOUDFLARE_WAIT, TEST_TOKEN } from "./person-check";
import { BACKEND } from "./servers";

// The page's theme (issue #103; docs/design/replayer.md, "Theme"): dark
// unless the visitor chose light, whatever the system says. In every test
// here the system says light, so a page that followed it would be light.
test.use({ colorScheme: "light" });

const mttText = readFileSync(
	new URL("../../../docs/research/samples/pokerstars_mtt.txt", import.meta.url),
	"utf8",
);
const mtt: HandRecord = parsePokerStars(mttText).hands[0];

const KEY = "hand-replayer.theme";
const css = (hex: string) =>
	`rgb(${[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
/** The page's background in each theme, which is the table's. */
const BG = { dark: css(themes.dark.bg), light: css(themes.light.bg) };
const other = (theme: ThemeName): ThemeName =>
	theme === "dark" ? "light" : "dark";

const table = (page: Page) => page.locator('canvas[data-ready="true"]');
const control = (page: Page) => page.locator("[data-theme-control]");
const switchTo = (page: Page, theme: ThemeName) =>
	page.getByRole("button", { name: `Switch to ${theme} theme`, exact: true });
const stored = (page: Page) =>
	page.evaluate((key) => localStorage.getItem(key), KEY);

/** The page is in the theme: the class, the colours and the browser's own parts. */
async function expectTheme(page: Page, theme: ThemeName) {
	const html = page.locator("html");
	if (theme === "light") await expect(html).toHaveClass("light");
	else await expect(html).not.toHaveClass(/\S/);
	await expect(page.locator("body")).toHaveCSS("background-color", BG[theme]);
	// Form controls and scrollbars follow.
	await expect(html).toHaveCSS("color-scheme", theme);
}

/** The canvas is drawn in the theme: its corner pixel is that background. */
const expectTable = (page: Page, theme: ThemeName) =>
	expect
		.poll(() =>
			table(page)
				.first()
				.evaluate((canvas: HTMLCanvasElement) => {
					const [r, g, b] =
						canvas.getContext("2d")?.getImageData(1, 1, 1, 1).data ?? [];
					return `rgb(${r}, ${g}, ${b})`;
				}),
		)
		.toBe(BG[theme]);

/**
 * From now on every document in the context writes down the body's
 * background at each frame, from before its first paint: a frame callback
 * runs just before the frame is drawn. `frames` reads what was seen.
 */
async function watchFrames(context: BrowserContext) {
	await context.addInitScript(() => {
		const seen: string[] = [];
		Object.assign(window, { __backgrounds: seen });
		const look = () => {
			if (document.body) {
				const colour = getComputedStyle(document.body).backgroundColor;
				if (seen.at(-1) !== colour) seen.push(colour);
			}
			requestAnimationFrame(look);
		};
		look();
	});
}
const frames = (page: Page) =>
	page.evaluate(
		() => (window as unknown as { __backgrounds: string[] }).__backgrounds,
	);

/**
 * Lets no script file through, so the page stays as the server sent it plus
 * what the scripts written into the document did: what is on screen before
 * the app's own script has loaded.
 */
const blockScriptFiles = (page: Page) =>
	page.route("**/*", (route) =>
		route.request().resourceType() === "script"
			? route.abort()
			: route.continue(),
	);

async function replayHand(page: Page) {
	const box = await openPaste(page);
	await box.fill(mttText);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
}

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

test.describe("with scripts off", () => {
	test.use({ javaScriptEnabled: false });

	test("the page the server sends is dark with no script at all, though the system says light", async ({
		page,
	}) => {
		const response = await page.goto("/");
		// The same HTML for every visitor: no class the server would have to know.
		expect(await response?.text()).toContain('<html lang="en">');
		await expectTheme(page, "dark");
		await expect(switchTo(page, "light")).toBeVisible();
	});
});

test("with nothing stored the page is dark in every frame, though the system says light", async ({
	context,
	page,
}) => {
	await watchFrames(context);
	await replayHand(page);
	await expectTheme(page, "dark");
	await expectTable(page, "dark");
	expect(await stored(page)).toBeNull();
	expect(await frames(page)).toEqual([BG.dark]);
});

test("the control switches to light at once, and after a reload the page is light with no dark frame first", async ({
	context,
	page,
}) => {
	const hydration: string[] = [];
	page.on("console", (message) => {
		if (/hydrat|didn't match/i.test(message.text()))
			hydration.push(message.text());
	});
	await watchFrames(context);
	await replayHand(page);
	await page.getByRole("button", { name: "Step forward" }).click();
	await expect(table(page)).toHaveAttribute("data-settled", "true");
	await expectTheme(page, "dark");

	// One press: the page, the canvas where it stands, and the control.
	await switchTo(page, "light").click();
	await expectTheme(page, "light");
	await expectTable(page, "light");
	await expect(table(page)).toHaveAttribute("data-step", "1");
	await expect(switchTo(page, "dark")).toBeFocused();
	await expect(switchTo(page, "light")).toHaveCount(0);
	expect(await stored(page)).toBe("light");
	// Nothing fades: the kit's buttons have a colour transition, and it is
	// off for the switch, so they are the light surface in this same frame.
	await switchTo(page, "dark").click();
	await switchTo(page, "light").click();
	expect(
		await page
			.getByRole("button", { name: "New hand" })
			.evaluate((button) => getComputedStyle(button).backgroundColor),
	).toBe(css(themes.light.plate));

	// The next visit: every frame from the first is light.
	await page.reload();
	await expect(page.getByLabel("Hand history")).toHaveAttribute(
		"data-ready",
		"true",
	);
	await expectTheme(page, "light");
	expect(await frames(page)).toEqual([BG.light]);
	// React took the class the script had set, without a word.
	expect(hydration).toEqual([]);

	// And before the app's script has loaded at all: the page as sent, with
	// only the script in its head run. The control is right there too.
	await blockScriptFiles(page);
	await page.reload();
	await expectTheme(page, "light");
	await expect(page.getByLabel("Hand history")).toHaveAttribute(
		"data-ready",
		"false",
	);
	await expect(switchTo(page, "dark")).toBeVisible();
	await expect(switchTo(page, "light")).toHaveCount(0);
	expect(await frames(page)).toEqual([BG.light]);
	await page.unroute("**/*");

	// Back to dark is kept the same way.
	await openPaste(page);
	await switchTo(page, "dark").click();
	await expectTheme(page, "dark");
	expect(await stored(page)).toBe("dark");
	await page.reload();
	await expectTheme(page, "dark");
	expect(await frames(page)).toEqual([BG.dark]);
});

test("with storage blocked the control still works for the visit", async ({
	context,
	page,
}) => {
	// As a browser that blocks site data does: reading `localStorage` throws.
	await context.addInitScript(() =>
		Object.defineProperty(window, "localStorage", {
			get() {
				throw new DOMException("Access is denied.", "SecurityError");
			},
		}),
	);
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await replayHand(page);
	await expect(
		page.evaluate(() => localStorage.getItem("x")),
		"this test's storage is blocked",
	).rejects.toThrow(/denied/);
	await expectTheme(page, "dark");

	await switchTo(page, "light").click();
	await expectTheme(page, "light");
	await expectTable(page, "light");
	// It lasts across the pages of the visit: the start screen, then the
	// editor from it (the paste view has no link to the editor; #163).
	await page.getByRole("link", { name: "Hand Replayer" }).click();
	await expectTheme(page, "light");
	await page.getByRole("link", { name: "Build a hand" }).click();
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await expectTheme(page, "light");
	await switchTo(page, "dark").click();
	await expectTheme(page, "dark");
	await switchTo(page, "light").click();
	await expectTheme(page, "light");
	// Nothing could be kept, so a page loaded again is dark.
	await page.reload();
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await expectTheme(page, "dark");
	expect(errors).toEqual([]);
});

test("the choice applies on /, /replay, /new, a saved hand, its editor and their dialogs", async ({
	context,
	page,
}) => {
	const hand = await saveDirectly();
	await holdEditToken(context, hand);
	const saved = `/h/${hand.publicId}`;

	const everyPage = async (theme: ThemeName) => {
		await openStart(page);
		await expectTheme(page, theme);
		await expect(switchTo(page, other(theme))).toBeVisible();

		await openPaste(page);
		await expectTheme(page, theme);
		await expect(switchTo(page, other(theme))).toBeVisible();

		await page.goto("/new");
		await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
		await expectTheme(page, theme);
		await expect(switchTo(page, other(theme))).toBeVisible();

		await page.goto(saved);
		await expectTable(page, theme);
		await expectTheme(page, theme);
		await expect(switchTo(page, other(theme))).toBeVisible();
		// A dialog is the theme's surface, and says how the embed gets light.
		await page.getByRole("button", { name: "Share" }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toHaveCSS(
			"background-color",
			css(themes[theme].plate),
		);
		await expect(dialog).toContainText(
			"The embed is dark. For the light theme, add ?theme=light to the address in the code.",
		);
		await dialog.getByRole("button", { name: "Close" }).click();

		// The editor, with the saved hand on its preview table.
		await page.goto(`${saved}/edit`);
		await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
		await expectTable(page, theme);
		await expectTheme(page, theme);
		await expect(switchTo(page, other(theme))).toBeVisible();
	};

	await everyPage("dark");
	// Chosen in the editor, with no reload: its preview is drawn again.
	await switchTo(page, "light").click();
	await expectTable(page, "light");
	await everyPage("light");
	await switchTo(page, "dark").click();
	await expectTable(page, "dark");
	await everyPage("dark");
});

test("the embed is dark by default and light with ?theme=light, whatever this browser chose", async ({
	context,
	page,
}) => {
	const { publicId } = await saveDirectly();
	await watchFrames(context);
	// This browser chose light on the site itself.
	await openPaste(page);
	await switchTo(page, "light").click();
	expect(await stored(page)).toBe("light");

	await page.goto(`/embed/${publicId}`);
	await expectTable(page, "dark");
	await expectTheme(page, "dark");
	expect(await frames(page)).toEqual([BG.dark]);
	// No top bar, so no control.
	await expect(control(page)).toHaveCount(0);

	// Only `light` asks for light.
	for (const query of ["?theme=dark", "?theme=LIGHT", "?theme="]) {
		await page.goto(`/embed/${publicId}${query}`);
		await expectTable(page, "dark");
		await expectTheme(page, "dark");
	}

	// The site that embeds it asks for light, in a browser that chose dark.
	await openPaste(page);
	await switchTo(page, "dark").click();
	expect(await stored(page)).toBe("dark");
	await page.goto(`/embed/${publicId}?theme=light`);
	await expectTable(page, "light");
	await expectTheme(page, "light");
	expect(await frames(page)).toEqual([BG.light]);
	await expect(control(page)).toHaveCount(0);
	// The parameter is still in the address once the page is alive.
	expect(new URL(page.url()).search).toBe("?theme=light");

	// Before the app's script: light from the page as sent.
	await blockScriptFiles(page);
	await page.reload();
	await expectTheme(page, "light");
	expect(await frames(page)).toEqual([BG.light]);
});

test("the video export's theme starts at the page's, and the person check is drawn in it", async ({
	context,
	page,
}) => {
	// Writes down the theme each Turnstile widget is asked for. Cloudflare's
	// script is wrapped when it has loaded, before the page hears of it: a
	// listener on the way down to the script runs before the script's own.
	await context.addInitScript(() => {
		const asked: unknown[] = [];
		Object.assign(window, { __widgetThemes: asked });
		let wrapped = false;
		document.addEventListener(
			"load",
			() => {
				const turnstile = (
					window as unknown as {
						turnstile?: { render: (...args: unknown[]) => unknown };
					}
				).turnstile;
				if (!turnstile || wrapped) return;
				wrapped = true;
				const render = turnstile.render.bind(turnstile);
				turnstile.render = (...args) => {
					asked.push((args[1] as { theme?: unknown }).theme);
					return render(...args);
				};
			},
			true,
		);
	});
	const widgetThemes = () =>
		page.evaluate(
			() => (window as unknown as { __widgetThemes: unknown[] }).__widgetThemes,
		);
	const check = async (theme: ThemeName) => {
		await chooseExport(page, "Video");
		const video = page.getByRole("dialog");
		await expect(video.getByLabel("Theme")).toHaveValue(theme);
		await video.getByRole("button", { name: "Close" }).click();

		await page.getByRole("button", { name: "Save & share" }).click();
		const save = page.getByRole("dialog");
		await expect(save.locator("[data-person-check]")).not.toHaveAttribute(
			"data-person-check",
			"loading",
			{ timeout: CLOUDFLARE_WAIT },
		);
		expect((await widgetThemes()).at(-1)).toBe(theme);
		await save.getByRole("button", { name: "Cancel" }).click();
	};

	await replayHand(page);
	await check("dark");
	await switchTo(page, "light").click();
	await check("light");
	expect(await widgetThemes()).toEqual(["dark", "light"]);
});

test("the control is reached with Tab, shows its focus, and works from the keyboard", async ({
	page,
}) => {
	await openStart(page);
	// The second stop on every page: the wordmark's link comes first.
	await page.keyboard.press("Tab");
	await expect(page.getByRole("link", { name: "Hand Replayer" })).toBeFocused();
	await page.keyboard.press("Tab");
	await expect(switchTo(page, "light")).toBeFocused();
	const outline = () =>
		control(page).evaluate((button) => {
			const style = getComputedStyle(button);
			return [
				style.outlineStyle,
				style.outlineWidth,
				style.outlineOffset,
				style.outlineColor,
			];
		});
	expect(await outline()).toEqual([
		"solid",
		"2px",
		"2px",
		css(themes.dark.accent),
	]);
	// The icon is the theme that is on: the moon, then the sun.
	const icons = control(page).locator("svg");
	await expect(icons.nth(0)).toBeVisible();
	await expect(icons.nth(1)).toBeHidden();

	await page.keyboard.press("Enter");
	await expectTheme(page, "light");
	await expect(switchTo(page, "dark")).toBeFocused();
	expect(await outline()).toEqual([
		"solid",
		"2px",
		"2px",
		css(themes.light.accent),
	]);
	await expect(icons.nth(0)).toBeHidden();
	await expect(icons.nth(1)).toBeVisible();

	await page.keyboard.press("Space");
	await expectTheme(page, "dark");
	await expect(switchTo(page, "light")).toBeFocused();

	// In the replay, Space on the focused control presses it and doesn't play.
	await replayHand(page);
	await control(page).focus();
	await page.keyboard.press("Space");
	await expectTheme(page, "light");
	await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
	await expect(table(page)).toHaveAttribute("data-step", "0");
});

test.describe("at 360px", () => {
	test.use({ viewport: { width: 360, height: 740 } });

	test("the control is a 44px target and every page's top bar has room for it", async ({
		context,
		page,
	}) => {
		const hand = await saveDirectly();
		await holdEditToken(context, hand);
		const saved = `/h/${hand.publicId}`;

		/** What is in the bar, left to right: the wordmark, the buttons, the control. */
		const bar = () =>
			page.evaluate(() => {
				const parts = [
					...document.querySelectorAll("header a, header button, header span"),
				]
					.filter(
						(part) => !part.parentElement?.closest("a, button, span, h1, p"),
					)
					.map((part) => {
						// The wordmark is measured by its text: its link's box is
						// 8px wider on each side, for the focus outline.
						const range = document.createRange();
						range.selectNodeContents(part);
						const box = (
							part.matches("a[href='/']") ? range : part
						).getBoundingClientRect();
						return {
							text: part.hasAttribute("data-theme-control")
								? "the theme control"
								: // An icon button by its name.
									(part.textContent ?? "").trim() ||
									(part.getAttribute("aria-label") ?? ""),
							left: box.left,
							right: box.right,
							width: box.width,
							height: box.height,
						};
					})
					.filter((part) => part.width > 1);
				return {
					parts,
					page: document.documentElement.scrollWidth,
				};
			});
		const fits = async (texts: string[]) => {
			await expect(control(page)).toBeVisible();
			const { parts, page: width } = await bar();
			expect(width).toBeLessThanOrEqual(360);
			// Nothing in the page reaches past its sides, the control's hidden
			// name included.
			expect(
				await page.evaluate(() =>
					[...document.querySelectorAll("body *")]
						.filter((element) => {
							const box = element.getBoundingClientRect();
							return box.width > 0 && (box.left < -0.5 || box.right > 360.5);
						})
						.map((element) => `${element.tagName}.${element.className}`),
				),
			).toEqual([]);
			expect(parts.map((part) => part.text)).toEqual([
				"Hand Replayer",
				...texts,
				"the theme control",
			]);
			const [wordmark, ...rest] = parts;
			const theme = rest.at(-1);
			if (!theme) throw new Error("no theme control in the bar");
			// A 44px target, inside the page.
			expect(theme.width).toBeGreaterThanOrEqual(44);
			expect(theme.height).toBeGreaterThanOrEqual(44);
			expect(theme.right).toBeLessThanOrEqual(360);
			// The wordmark starts on the gutter and keeps the bar's 16px clear.
			expect(wordmark.left).toBe(16);
			expect(rest[0].left - wordmark.right).toBeGreaterThanOrEqual(16);
			// Buttons keep their 8px, and the control touches the last at most.
			const buttons = rest.slice(0, -1);
			for (const [i, button] of buttons.entries()) {
				expect(button.height).toBeGreaterThanOrEqual(44);
				if (i > 0)
					expect(button.left - buttons[i - 1].right).toBeGreaterThanOrEqual(
						7.5,
					);
			}
			const last = buttons.at(-1);
			if (last) expect(theme.left - last.right).toBeGreaterThanOrEqual(-0.5);
		};

		await openStart(page);
		await fits([]);

		const box = await openPaste(page);
		await fits([]);

		await box.fill(mttText);
		await page.getByRole("button", { name: "Replay hand" }).click();
		await expect(table(page)).toHaveAttribute("data-step", "0");
		// New hand and the exports are in "More actions" at this width.
		await fits(["Save & shareShare", "More actions"]);

		await page.goto("/new");
		await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
		await fits(["Save & shareSave"]);

		// The fullest bar: the browser that saved the hand has Edit and Share,
		// with Delete and the exports in "More actions".
		await page.goto(saved);
		await expect(table(page)).toHaveAttribute("data-step", "0");
		await fits(["Edit", "Share", "More actions"]);

		await page.goto(`${saved}/edit`);
		await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
		await fits(["Cancel", "Save changes"]);

		// The press lands on it there, too.
		await control(page).click();
		await expectTheme(page, "light");
		// Its focus outline is inside the box here: the bar is 48px tall, and
		// an outline around a 44px button would be cut by the top of the page.
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Tab");
		await expect(control(page)).toBeFocused();
		await expect(control(page)).toHaveCSS("outline-style", "solid");
		await expect(control(page)).toHaveCSS("outline-width", "2px");
		await expect(control(page)).toHaveCSS("outline-offset", "-2px");
	});
});
