import type { HandRecord } from "@hand-replayer/engine";
import { expect, type Page, test } from "@playwright/test";
import { sixNamedPlayers } from "./editor-hand";
import { CLOUDFLARE_WAIT, saveInDialog } from "./person-check";
import { BACKEND } from "./servers";

// The currencies a cash hand can be built in (issue #106), each built in the
// editor, saved and replayed at 360px: its amounts carry its sign or code on
// the table, in the stats, in the log and in the export dialog, and no stack
// reaches past its seat plate. How each is written is in
// docs/design/editor.md ("Amounts"). Each test saves one hand.

interface Case {
	/** The option in the editor's currency select. */
	option: string;
	/** The record's currency. */
	code: string;
	/** An amount in major units as the page writes it. */
	money: (text: string) => string;
	/** The amounts as typed: whole chips, or major units with two decimals. */
	typed: { big: string; small: string; sb: string; bb: string; raise: string };
	/** What each exporter gives: a piece of its text, or its refusal. */
	pokerstars: string | null;
	ggpoker: string | null;
}

const cash = {
	big: "9876.54",
	small: "1234.50",
	sb: "25",
	bb: "50",
	raise: "150",
};
const before = (sign: string) => (text: string) => `${sign}${text}`;
const after = (code: string) => (text: string) => `${text} ${code}`;
const CASES: Case[] = [
	{
		option: "$ US dollars",
		code: "USD",
		money: before("$"),
		typed: cash,
		pokerstars: "Seat 1: Hero ($9876.54 in chips)",
		ggpoker: "Seat 1: Hero ($9,876.54 in chips)",
	},
	{
		option: "€ Euros",
		code: "EUR",
		money: before("€"),
		typed: cash,
		pokerstars: "Seat 1: Hero (€9876.54 in chips)",
		ggpoker: null,
	},
	{
		option: "£ Pounds",
		code: "GBP",
		money: before("£"),
		typed: cash,
		pokerstars: "Seat 1: Hero (£9876.54 in chips)",
		ggpoker: null,
	},
	...(
		[
			["A$ Australian dollars", "AUD", before("A$")],
			["R$ Brazilian reais", "BRL", before("R$")],
			["C$ Canadian dollars", "CAD", before("C$")],
			["INR Indian rupees", "INR", after("INR")],
			["MX$ Mexican pesos", "MXN", before("MX$")],
			["CHF Swiss francs", "CHF", after("CHF")],
		] as const
	).map(([option, code, money]) => ({
		option,
		code,
		money,
		typed: cash,
		pokerstars: null,
		ggpoker: null,
	})),
	{
		option: "Chips",
		code: "chips",
		money: (text: string) => text.replace(/\.00$/, ""),
		typed: { big: "9876", small: "1234", sb: "25", bb: "50", raise: "150" },
		pokerstars: "Seat 1: Hero (9876 in chips)",
		ggpoker: null,
	},
];

const field = (page: Page, name: string) =>
	page.getByLabel(name, { exact: true });
const composer = (page: Page) => page.getByRole("region", { name: "Next" });
const act = (page: Page, name: string) =>
	composer(page).getByRole("button", { name, exact: true }).click();
const table = (page: Page) => page.locator('canvas[data-ready="true"]');

/**
 * Writes down every text the page draws on a canvas, with where it starts,
 * how it is aligned and how wide it is drawn, for the plate check below.
 */
async function recordCanvasText(page: Page) {
	await page.addInitScript(() => {
		const drawn: { text: string; x: number; w: number; align: string }[] = [];
		(window as unknown as { drawn: typeof drawn }).drawn = drawn;
		const fillText = CanvasRenderingContext2D.prototype.fillText;
		CanvasRenderingContext2D.prototype.fillText = function (
			this: CanvasRenderingContext2D,
			text: string,
			x: number,
			y: number,
			maxWidth?: number,
		) {
			drawn.push({
				text: String(text),
				x,
				w: this.measureText(String(text)).width,
				align: this.textAlign,
			});
			return maxWidth === undefined
				? fillText.call(this, text, x, y)
				: fillText.call(this, text, x, y, maxWidth);
		};
	});
}

/**
 * The stacks drawn on seat plates, each with how far its right end is from
 * the plate's inner right edge. A plate draws its position right-aligned at
 * that edge, then the name, then the stack from the left
 * (`packages/table/src/render.ts`, `drawSeat`).
 */
const plateStacks = (page: Page) =>
	page.evaluate(() => {
		const drawn = (
			window as unknown as {
				drawn: { text: string; x: number; w: number; align: string }[];
			}
		).drawn;
		return drawn.flatMap((d, i) => {
			const position = drawn[i - 2];
			if (i < 2 || position.align !== "right" || drawn[i - 1].align === "right")
				return [];
			if (!/^[A-Z]{1,3}$/.test(position.text)) return [];
			return [{ text: d.text, room: position.x - (d.x + d.w) }];
		});
	});

for (const c of CASES)
	test(`a cash hand in ${c.code} shows its amounts as ${c.money("1.00")} on the table, in the stats, the log and the export dialog`, async ({
		page,
	}) => {
		await recordCanvasText(page);
		const money = (amount: string) =>
			c.money(
				Number(amount).toLocaleString("en-US", {
					minimumFractionDigits: 2,
					maximumFractionDigits: 2,
				}),
			);

		// Built in the editor: Player 1 deep, Player 2 short, the others at
		// 100 big blinds. Under the gun raises and everyone folds.
		await page.goto("/new");
		await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
		await sixNamedPlayers(page);
		const select = field(page, "Currency");
		await expect(select.locator("option")).toHaveText(
			CASES.map((other) => other.option),
		);
		await select.selectOption({ label: c.option });
		await field(page, "Small blind").fill(c.typed.sb);
		await field(page, "Big blind").fill(c.typed.bb);
		await page
			.getByRole("radio", { name: c.code === "chips" ? "Chips" : c.code })
			.check();
		await field(page, "Stack of Player 1").fill(c.typed.big);
		await field(page, "Stack of Player 2").fill(c.typed.small);
		await page.getByRole("tab", { name: "Actions" }).click();
		await field(page, "Raise to").fill(c.typed.raise);
		await composer(page)
			.getByRole("button", { name: /^Raise to / })
			.click();
		for (let i = 0; i < 5; i++) await act(page, "Fold");

		await page.getByRole("button", { name: "Save & share" }).click();
		await saveInDialog(page.getByRole("dialog"));
		await page.waitForURL(/\/h\/[0-9A-Za-z]{16}$/, {
			timeout: CLOUDFLARE_WAIT,
		});
		const publicId = new URL(page.url()).pathname.slice("/h/".length);

		// Read back, the record is in the currency, with the amounts typed.
		const response = await page.request.post(`${BACKEND}/api/query`, {
			data: { path: "hands:get", args: { publicId }, format: "json" },
		});
		const { record } = (
			(await response.json()) as { value: { record: HandRecord } }
		).value;
		const minor = (typed: string) =>
			c.code === "chips" ? Number(typed) : Math.round(Number(typed) * 100);
		expect(record.currency).toBe(c.code);
		expect([record.sb, record.bb]).toEqual([
			minor(c.typed.sb),
			minor(c.typed.bb),
		]);
		expect(record.seats.slice(0, 2).map((s) => s.stack)).toEqual([
			minor(c.typed.big),
			minor(c.typed.small),
		]);

		// Replayed on a phone.
		await page.setViewportSize({ width: 360, height: 780 });
		await page.goto(`/h/${publicId}`);
		await expect(table(page)).toHaveAttribute("data-step", "0");
		const slider = page.getByRole("slider", { name: "Step" });
		const last = Number(await slider.getAttribute("max"));

		// The canvas's description, at every step, with Stats on the board:
		// the pot with the raise in, and the raise to call.
		const board = page.getByRole("group", { name: "Cards and stats" });
		await board.getByRole("button", { name: "Show all cards" }).click();
		await board.getByRole("button", { name: "Stats" }).click();
		await expect(board.getByRole("button", { name: "Stats" })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		const said: string[] = [];
		for (let step = 0; step <= last; step++) {
			await slider.fill(String(step));
			await expect(table(page)).toHaveAttribute("data-step", String(step));
			said.push((await table(page).getAttribute("aria-label")) ?? "");
		}
		const pot = String(
			Number(c.typed.sb) + Number(c.typed.bb) + Number(c.typed.raise),
		);
		expect(said.some((s) => s.includes(` Pot ${money(pot)}.`))).toBe(true);
		expect(
			said.some((s) => s.includes(`, to call ${money(c.typed.raise)}, `)),
			said.join("\n"),
		).toBe(true);
		// Stats off again, so the table below is drawn at its usual size.
		await board.getByRole("button", { name: "Stats" }).click();
		await expect(board.getByRole("button", { name: "Stats" })).toHaveAttribute(
			"aria-pressed",
			"false",
		);
		await expect(table(page)).not.toHaveAttribute("data-turn-seat");

		// The table: every seat's stack, none of them past its plate's edge.
		const stacks = [
			money(c.typed.big),
			money(String(Number(c.typed.small) - Number(c.typed.sb))),
		];
		await expect
			.poll(async () => (await plateStacks(page)).map((s) => s.text))
			.toEqual(expect.arrayContaining(stacks));
		const plates = await plateStacks(page);
		expect(plates.length).toBeGreaterThanOrEqual(6);
		for (const plate of plates) {
			expect(plate.text).toBe(c.money(plate.text.replace(/[^\d,.]/g, "")));
			expect(plate.room, `${plate.text} on its plate`).toBeGreaterThanOrEqual(
				0,
			);
		}

		// The log.
		const log = page.locator('section[aria-label="Action log"]');
		await expect(log).toContainText(money(c.typed.raise));
		await expect(log).toContainText(money(c.typed.sb));

		// Nothing on the page reaches past its sides.
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth,
			),
		).toBe(true);

		// The export dialog: the text, or the exporter's refusal. At 360px
		// Export text is in the top bar's "More actions".
		await page.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: "Export text" }).click();
		const dialog = page.getByRole("dialog", { name: "Export hand history" });
		for (const format of ["PokerStars", "GGPoker"] as const) {
			await dialog.getByText(format, { exact: true }).click();
			await expect(dialog.getByRole("radio", { name: format })).toBeChecked();
			const piece = format === "PokerStars" ? c.pokerstars : c.ggpoker;
			if (piece === null) {
				await expect(dialog.getByRole("alert")).toHaveText(
					`This hand can't be written as ${format} text. ${format} export does not support the currency ${c.code}`,
				);
				await expect(dialog.getByTestId("gtow-tested")).toHaveCount(0);
			} else {
				await expect(dialog.getByRole("alert")).toHaveCount(0);
				await expect(dialog.getByLabel(`${format} text`)).toHaveValue(
					new RegExp(piece.replace(/[$()]/g, "\\$&")),
				);
				const tested = dialog.getByTestId("gtow-tested");
				if (c.code === "EUR" || c.code === "GBP")
					await expect(tested).toContainText(
						`The one cash hand uploaded was in USD: none in ${c.code} has been`,
					);
				else await expect(tested).not.toContainText("none in");
			}
		}
	});
