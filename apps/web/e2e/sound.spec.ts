import { exportPokerStars } from "@hand-replayer/engine";
import { headsUpCash, sidePotShowdown } from "@hand-replayer/table/fixtures";
import { expect, type Page, test } from "@playwright/test";
import { VOICES } from "../src/replayer/sound/voices";
import { openPaste } from "./paste";
import { TEST_TOKEN } from "./person-check";
import { BACKEND } from "./servers";

/**
 * The replay's sounds (issue #109; docs/design/replayer.md and table.md,
 * "Sound"). These tests check what the page asked Web Audio to do, not that
 * a speaker made a noise: every page here counts the audio contexts it makes
 * and the sound nodes it starts.
 */

const KEY = "hand-replayer.sound";
const hand = exportPokerStars(sidePotShowdown);

/** Counts audio contexts made and source nodes started, from page load. */
async function countAudio(page: Page) {
	await page.addInitScript(() => {
		const log = { contexts: 0, starts: 0 };
		Object.assign(window, { __audio: log });
		const Context = window.AudioContext;
		window.AudioContext = class extends Context {
			constructor(options?: AudioContextOptions) {
				super(options);
				log.contexts++;
			}
		};
		// A buffer source has a `start` of its own; every other source (the
		// oscillators) has the shared one.
		for (const proto of [
			AudioScheduledSourceNode.prototype,
			AudioBufferSourceNode.prototype,
		]) {
			const start = proto.start as (...args: unknown[]) => void;
			proto.start = function (this: AudioNode, ...args: unknown[]) {
				log.starts++;
				return start.apply(this, args);
			};
		}
	});
}

const audio = (page: Page) =>
	page.evaluate(
		() =>
			(window as unknown as { __audio: { contexts: number; starts: number } })
				.__audio,
	);
const stored = (page: Page) =>
	page.evaluate((key) => localStorage.getItem(key), KEY);
const table = (page: Page) => page.locator('canvas[data-ready="true"]');
const soundSwitch = (page: Page) =>
	page.getByRole("switch", { name: "Sound", exact: true });

async function replay(page: Page) {
	const box = await openPaste(page);
	await box.fill(hand);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
}

/** Nothing more is started over the next while. */
async function expectNoneStarted(page: Page, before: number) {
	await page.waitForTimeout(800);
	expect((await audio(page)).starts).toBe(before);
}

test.describe("sounds", () => {
	test.beforeEach(async ({ page }) => {
		await countAudio(page);
	});

	test("nothing starts before a gesture, Play schedules sounds, and the scrubber, streets, log and step back schedule none", async ({
		page,
	}) => {
		await replay(page);
		// The page has loaded and the hand is on screen: no context, no node.
		await page.waitForTimeout(500);
		expect(await audio(page)).toEqual({ contexts: 0, starts: 0 });
		await expect(soundSwitch(page)).toHaveAttribute("aria-checked", "true");

		// Pressing around the replay without moving the clock forward: the
		// first press makes the context, but nothing is started.
		const scrubber = page.getByRole("slider", { name: "Step" });
		const box = await scrubber.boundingBox();
		if (!box) throw new Error("no scrubber");
		await page.mouse.click(box.x + box.width * 0.6, box.y + box.height / 2);
		await expect(table(page)).not.toHaveAttribute("data-step", "0");
		await page.getByRole("button", { name: "Flop", exact: true }).click();
		await page.getByRole("button", { name: "Step back" }).click();
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, {
			steps: 8,
		});
		await page.mouse.up();
		await page.getByRole("button", { name: /^SB 500/ }).click();
		await expect(table(page)).toHaveAttribute("data-step", "1");
		expect((await audio(page)).contexts).toBe(1);
		await expectNoneStarted(page, 0);

		// Play: the moves make their sounds.
		await page.getByRole("button", { name: "Play" }).click();
		await expect
			.poll(async () => (await audio(page)).starts)
			.toBeGreaterThan(0);
		await page.getByRole("button", { name: "Pause" }).click();
		const paused = (await audio(page)).starts;
		await expectNoneStarted(page, paused);

		// A step forward makes its own.
		await page.getByRole("button", { name: "Step forward" }).click();
		await expect
			.poll(async () => (await audio(page)).starts)
			.toBeGreaterThan(paused);
	});

	test("the switch silences them, and the choice survives a reload", async ({
		page,
	}) => {
		await replay(page);
		await soundSwitch(page).click();
		await expect(soundSwitch(page)).toHaveAttribute("aria-checked", "false");
		expect(await stored(page)).toBe("off");
		await page.getByRole("button", { name: "Step forward" }).click();
		await page.getByRole("button", { name: "Play" }).click();
		await expectNoneStarted(page, 0);

		await page.reload();
		await page.getByLabel("Hand history", { exact: true }).waitFor();
		await replay(page);
		await expect(soundSwitch(page)).toHaveAttribute("aria-checked", "false");
		await page.getByRole("button", { name: "Play" }).click();
		await expectNoneStarted(page, 0);
		// Off makes no context at all, whatever is pressed.
		expect((await audio(page)).contexts).toBe(0);

		await soundSwitch(page).click();
		expect(await stored(page)).toBe("on");
		const before = (await audio(page)).starts;
		await page.getByRole("button", { name: "Step forward" }).click();
		await expect
			.poll(async () => (await audio(page)).starts)
			.toBeGreaterThan(before);
	});

	test("plays under reduced motion too", async ({ browser }) => {
		const context = await browser.newContext({ reducedMotion: "reduce" });
		const page = await context.newPage();
		await countAudio(page);
		await replay(page);
		await page.getByRole("button", { name: "Step forward" }).click();
		await expect
			.poll(async () => (await audio(page)).starts)
			.toBeGreaterThan(0);
		await context.close();
	});

	test("the switch is reached by keyboard, says its state, and fits at 360px", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 360, height: 740 });
		await replay(page);
		const sound = soundSwitch(page);
		await page.getByRole("switch", { name: "Show all cards" }).focus();
		await page.keyboard.press("Tab");
		await expect(sound).toBeFocused();
		await expect(sound).toHaveAttribute("aria-checked", "true");
		await page.keyboard.press("Space");
		await expect(sound).toHaveAttribute("aria-checked", "false");
		await page.keyboard.press("Space");
		await expect(sound).toHaveAttribute("aria-checked", "true");

		const label = await sound.locator("xpath=..").boundingBox();
		expect(label?.height).toBe(44);
		expect((label?.x ?? -1) >= 0).toBe(true);
		expect((label?.x ?? 0) + (label?.width ?? 0)).toBeLessThanOrEqual(360);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBe(360);

		// The editor's preview has the same switch, on the same stored choice.
		await page.keyboard.press("Space");
		expect(await stored(page)).toBe("off");
		await page.goto("/new");
		await expect(page.locator('[data-editor-ready="true"]')).toBeVisible();
		await page.getByRole("tab", { name: "Preview" }).click();
		const editorSound = page
			.locator("#editor-preview")
			.getByRole("switch", { name: "Sound", exact: true });
		await expect(editorSound).toHaveAttribute("aria-checked", "false");
		const editorLabel = await editorSound.locator("xpath=..").boundingBox();
		expect(
			(editorLabel?.x ?? 0) + (editorLabel?.width ?? 0),
		).toBeLessThanOrEqual(360);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBe(360);
		await editorSound.click();
		expect(await stored(page)).toBe("on");
		// A new action plays its move, and its sound.
		await page.getByRole("tab", { name: "Actions" }).click();
		const before = (await audio(page)).starts;
		await page.keyboard.press("f");
		await expect
			.poll(async () => (await audio(page)).starts)
			.toBeGreaterThan(before);
	});

	test("the embed is silent until its viewer turns sound on, and keeps no choice", async ({
		page,
	}) => {
		const response = await fetch(`${BACKEND}/api/action`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				path: "hands:create",
				args: { record: headsUpCash, turnstileToken: TEST_TOKEN },
				format: "json",
			}),
		});
		const body = (await response.json()) as {
			status: string;
			value?: { publicId: string };
		};
		expect(body.status).toBe("success");
		// A visitor who chose sound on this site gets none in another's page.
		await page.goto("/replay");
		await page.evaluate((key) => localStorage.setItem(key, "on"), KEY);
		await page.goto(`/embed/${body.value?.publicId}`);
		await expect(table(page)).toHaveAttribute("data-step", "0");
		await expect(soundSwitch(page)).toHaveAttribute("aria-checked", "false");
		await page.getByRole("button", { name: "Play" }).click();
		await expectNoneStarted(page, 0);
		expect((await audio(page)).contexts).toBe(0);

		await soundSwitch(page).click();
		await expect(soundSwitch(page)).toHaveAttribute("aria-checked", "true");
		await page.getByRole("button", { name: "Pause" }).click();
		const before = (await audio(page)).starts;
		await page.getByRole("button", { name: "Step forward" }).click();
		await expect
			.poll(async () => (await audio(page)).starts)
			.toBeGreaterThan(before);
		// Turning it off there wrote nothing.
		await soundSwitch(page).click();
		expect(await stored(page)).toBe("on");
	});

	test("each sound is made the same every time, at its length and level", async ({
		page,
	}) => {
		await page.goto("/replay");
		const measured = await page.evaluate(async () => {
			// The recipes, as the page loads them.
			const { VOICES, playVoice } = await import(
				// @ts-expect-error: a path the dev server serves, not a module here.
				"/src/replayer/sound/voices.ts"
			);
			const render = async (sound: string) => {
				const ctx = new OfflineAudioContext(1, 48000, 48000);
				playVoice(ctx, ctx.destination, sound, 0.01);
				return (await ctx.startRendering()).getChannelData(0);
			};
			const out: Record<
				string,
				{ peak: number; length: number; diff: number }
			> = {};
			for (const sound of Object.keys(VOICES)) {
				const a = await render(sound);
				const b = await render(sound);
				let peak = 0;
				let last = 0;
				for (let i = 0; i < a.length; i++) {
					const v = Math.abs(a[i]);
					if (v > peak) peak = v;
					// Under -60 dBFS counts as silence.
					if (v > 0.001) last = i;
				}
				out[sound] = {
					peak: 20 * Math.log10(peak),
					length: (last / 48000 - 0.01) * 1000,
					diff: a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0),
				};
			}
			return out;
		});
		expect(Object.keys(measured).sort()).toEqual(Object.keys(VOICES).sort());
		for (const [sound, want] of Object.entries(VOICES)) {
			const got = measured[sound];
			// The same recipe from the same seed: the same sound, to within the
			// last bits of the browser's own arithmetic (under -120 dBFS).
			expect([sound, got.diff <= 1e-6]).toEqual([sound, true]);
			expect(Math.abs(got.peak - want.peak), sound).toBeLessThanOrEqual(1.5);
			expect(got.length, sound).toBeLessThanOrEqual(want.length);
			expect(got.length, sound).toBeGreaterThan(0);
		}
	});
});
