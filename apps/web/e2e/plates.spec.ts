import { formatAmount } from "@hand-replayer/engine";
import { buildTimeline, plateForm } from "@hand-replayer/table";
import { francs } from "@hand-replayer/table/fixtures";
import { expect, type Page, test } from "@playwright/test";
import { TEST_TOKEN } from "./person-check";
import { BACKEND } from "./servers";

// A stack too long to share its line with the equity (issue #117): a hand in
// Swiss francs, whose every stack is one (`236.50 CHF`), replayed at 360px
// with two hands face up. What the table drew is read off the canvas's own
// text calls, with the boxes the browser gives its glyphs, so the test sees
// the stack and the equity where a visitor does. The test saves one hand.

/** A line of text as the browser drew it, in pixels of its canvas. */
interface Drawn {
	text: string;
	align: string;
	/** The font size. */
	size: number;
	left: number;
	right: number;
	top: number;
	bottom: number;
}
/** The last picture a canvas drew: its step and every line of text in it. */
interface Pass {
	step: string | undefined;
	texts: Drawn[];
}

/**
 * Keeps every text of the table's last picture, with the box of its glyphs.
 * A picture starts when the whole canvas is painted over, which is the first
 * thing the table's `render` does.
 */
async function recordTableText(page: Page) {
	await page.addInitScript(() => {
		const store = window as unknown as { tablePass: Pass };
		store.tablePass = { step: undefined, texts: [] };
		const proto = CanvasRenderingContext2D.prototype;
		const { fillRect, fillText } = proto;
		proto.fillRect = function (this: CanvasRenderingContext2D, x, y, w, h) {
			if (x === 0 && y === 0 && w >= this.canvas.clientWidth - 1)
				store.tablePass = { step: this.canvas.dataset.step, texts: [] };
			return fillRect.call(this, x, y, w, h);
		};
		proto.fillText = function (
			this: CanvasRenderingContext2D,
			text: string,
			x: number,
			y: number,
			maxWidth?: number,
		) {
			const box = this.measureText(String(text));
			// Where the glyphs land on the canvas: a card's rank is drawn in a
			// moved and scaled context. The table turns nothing.
			const at = this.getTransform();
			const xs = [
				x - box.actualBoundingBoxLeft,
				x + box.actualBoundingBoxRight,
			];
			const ys = [
				y - box.actualBoundingBoxAscent,
				y + box.actualBoundingBoxDescent,
			];
			const [left, right] = xs
				.map((n) => at.a * n + at.e)
				.sort((a, b) => a - b);
			const [top, bottom] = ys.map((n) => at.d * n + at.f);
			store.tablePass.texts.push({
				text: String(text),
				align: this.textAlign,
				size: Number(/([\d.]+)px/.exec(this.font)?.[1]) * at.d,
				left,
				right,
				top,
				bottom,
			});
			return maxWidth === undefined
				? fillText.call(this, text, x, y)
				: fillText.call(this, text, x, y, maxWidth);
		};
	});
}

const lastPass = (page: Page) =>
	page.evaluate(() => (window as unknown as { tablePass: Pass }).tablePass);

/** How far apart two boxes are: under 0 when they overlap. */
const gap = (a: Drawn, b: Drawn) =>
	Math.max(
		a.left - b.right,
		b.left - a.right,
		a.top - b.bottom,
		b.top - a.bottom,
	);

const POSITION = /^(BTN|SB|BB|CO|HJ|LJ|UTG(\+\d)?)$/;

/**
 * The plates of a picture: a plate draws its position right-aligned, then
 * its name and its stack from the left (`drawSeat` in the table's
 * `render.ts`). Each comes with the equity drawn at its seat, if any: the
 * percentage within the plate's sides and near its lines.
 */
function platesOf(pass: Pass) {
	return pass.texts.flatMap((stack, i) => {
		const [position, name] = [pass.texts[i - 2], pass.texts[i - 1]];
		if (position?.align !== "right" || name.align === "right") return [];
		if (!POSITION.test(position.text)) return [];
		const equities = pass.texts.filter(
			(t) =>
				/^\d+(\.\d)?%$/.test(t.text) &&
				t.left >= stack.left - stack.size &&
				t.right <= position.right + stack.size &&
				Math.abs(t.bottom - stack.bottom) < 3 * stack.size,
		);
		return [{ position, name, stack, equities }];
	});
}

const table = (page: Page) => page.locator('canvas[data-ready="true"]');

test("a hand in Swiss francs at 360px draws every stack whole and the equity on its tab, clear of the stack, on every step and on every page that draws the hand", async ({
	page,
	request,
}) => {
	// It reads all 23 steps and then two more pages: about 9 s alone, and it
	// took 34.5 s in a full `pnpm verify` beside the other tests.
	test.slow();
	const timeline = buildTimeline(francs, { showCards: "known" });
	// In francs every stack is too long for an equity beside it, in chips
	// and in big blinds alike.
	expect(plateForm(timeline, "chips")).toEqual({ equity: "tab", stack: 2.6 });
	const amount = (n: number) => formatAmount(n, francs);
	expect(amount(francs.seats[4].stack)).toBe("236.50 CHF");

	const response = await request.post(`${BACKEND}/api/action`, {
		data: {
			path: "hands:create",
			args: { record: francs, turnstileToken: TEST_TOKEN },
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
	await recordTableText(page);
	await page.setViewportSize({ width: 360, height: 780 });
	await page.goto(`/h/${value.publicId}`);
	await expect(table(page)).toHaveAttribute("data-step", "0");
	await expect(table(page)).toHaveAttribute("data-equity-form", "tab");

	// Every hand the record knows face up from the deal: the hero's kings and
	// the hijack's aces, so two plates have an equity on every step.
	// Stats comes on with it; off, so the table is drawn at its usual size.
	const board = page.getByRole("group", { name: "Cards and stats" });
	await board.getByRole("button", { name: "Show all cards" }).click();
	await board.getByRole("button", { name: "Stats" }).click();
	await expect(board.getByRole("button", { name: "Stats" })).toHaveAttribute(
		"aria-pressed",
		"false",
	);
	await expect(table(page)).not.toHaveAttribute("data-turn-seat");
	const slider = page.getByRole("slider", { name: "Step" });
	const last = timeline.frames.length - 1;
	expect(Number(await slider.getAttribute("max"))).toBe(last);

	const seen = new Set<string>();
	for (let step = 0; step <= last; step++) {
		await slider.fill(String(step));
		await expect(table(page)).toHaveAttribute("data-step", String(step));
		// The two players' stacks at this step, as the table writes them.
		const stacks = [4, 5].map((seat) =>
			amount(timeline.stills[step].seats[seat].stack),
		);
		// The picture of this step, once the equity is worked out and drawn.
		const read = async () => {
			const pass = await lastPass(page);
			const plates = platesOf(pass).filter((p) => p.equities.length);
			return { pass, plates, stacks: plates.map((p) => p.stack.text).sort() };
		};
		await expect
			.poll(async () => {
				const now = await read();
				return now.pass.step === String(step) ? now.stacks : null;
			})
			.toEqual([...stacks].sort());
		const { pass, plates } = await read();
		// Nine plates, and none of their stacks cut or narrowed: each is the
		// whole text, at the Amount level, the largest text on a plate.
		const all = platesOf(pass);
		expect(all).toHaveLength(9);
		for (const plate of all) {
			expect(plate.stack.text).toMatch(/^[\d,]+\.\d\d CHF$/);
			expect(plate.stack.size).toBeGreaterThan(plate.name.size);
			// The position ends at the plate's padding, as the stack may.
			expect(plate.stack.right).toBeLessThanOrEqual(plate.position.right + 0.5);
		}
		for (const plate of plates) {
			expect(plate.equities).toHaveLength(1);
			const [equity] = plate.equities;
			// A whole percent, clear of the stack by more than a text's stroke,
			// and above the plate's lines: on its tab.
			expect(equity.text).toMatch(/^\d+%$/);
			expect(gap(plate.stack, equity)).toBeGreaterThan(2);
			expect(equity.bottom).toBeLessThan(plate.name.top);
			seen.add(equity.text);
		}
		// No text of the picture touches another.
		const texts = pass.texts.filter(
			(t, i) =>
				pass.texts.findIndex(
					(o) => o.text === t.text && o.left === t.left && o.top === t.top,
				) === i,
		);
		for (const [i, a] of texts.entries())
			for (const b of texts.slice(i + 1))
				expect(gap(a, b), `"${a.text}" and "${b.text}"`).toBeGreaterThan(0);
		await expect(table(page)).toHaveAttribute("data-equity-form", "tab");
	}
	// Two-digit equities before the river, and `100%` beside `0%` after it.
	expect(seen).toContain("100%");
	expect(seen).toContain("0%");
	expect([...seen].some((text) => /^\d\d%$/.test(text))).toBe(true);

	// The embed and the editor's preview are given the same form.
	await page.goto(`/embed/${value.publicId}`);
	await expect(table(page)).toHaveAttribute("data-equity-form", "tab");
	// (On a desktop, where the editor has its preview beside the form.)
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto(`/h/${value.publicId}/edit`);
	await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
	await expect(table(page)).toHaveAttribute("data-equity-form", "tab");
});
