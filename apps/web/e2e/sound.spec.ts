import { exportPokerStars } from "@hand-replayer/engine";
import { buildTimeline } from "@hand-replayer/table";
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

/**
 * Counts audio contexts made and source nodes started, from page load, and
 * keeps each source's start time and whether it was stopped before it began
 * (`stop` at or before its start, or a `disconnect`). Also counts this
 * page's reads and writes of the stored sound choice.
 */
async function countAudio(page: Page) {
	await page.addInitScript((key) => {
		const log = {
			contexts: 0,
			starts: 0,
			made: [] as AudioContext[],
			sources: [] as { when: number; cancelled: boolean }[],
			storage: 0,
		};
		Object.assign(window, { __audio: log });
		const Context = window.AudioContext;
		window.AudioContext = class extends Context {
			constructor(options?: AudioContextOptions) {
				super(options);
				log.contexts++;
				log.made.push(this);
			}
		};
		const entries = new WeakMap<
			AudioNode,
			{ when: number; cancelled: boolean }
		>();
		// A buffer source has a `start` of its own; every other source (the
		// oscillators) has the shared one.
		for (const proto of [
			AudioScheduledSourceNode.prototype,
			AudioBufferSourceNode.prototype,
		]) {
			const start = proto.start as (...args: unknown[]) => void;
			proto.start = function (this: AudioNode, ...args: unknown[]) {
				log.starts++;
				const entry = { when: Number(args[0] ?? 0), cancelled: false };
				entries.set(this, entry);
				log.sources.push(entry);
				return start.apply(this, args);
			};
		}
		const stop = AudioScheduledSourceNode.prototype.stop;
		AudioScheduledSourceNode.prototype.stop = function (when?: number) {
			const entry = entries.get(this);
			if (entry && (when ?? 0) <= entry.when) entry.cancelled = true;
			return stop.call(this, when);
		};
		const disconnect = AudioNode.prototype.disconnect as (
			...args: unknown[]
		) => void;
		AudioNode.prototype.disconnect = function (
			this: AudioNode,
			...args: unknown[]
		) {
			const entry = entries.get(this);
			if (entry && !args.length) entry.cancelled = true;
			return disconnect.apply(this, args);
		} as typeof AudioNode.prototype.disconnect;
		for (const name of ["getItem", "setItem", "removeItem"] as const) {
			const real = Storage.prototype[name] as (...args: unknown[]) => unknown;
			Storage.prototype[name] = function (this: Storage, ...args: unknown[]) {
				if (args[0] === key) log.storage++;
				return real.apply(this, args);
			} as never;
		}
	}, KEY);
}

interface AudioLog {
	contexts: number;
	starts: number;
	storage: number;
}
const audio = (page: Page) =>
	page.evaluate(() => {
		const { contexts, starts, storage } = (
			window as unknown as { __audio: AudioLog }
		).__audio;
		return { contexts, starts, storage };
	});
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
		expect(await audio(page)).toMatchObject({ contexts: 0, starts: 0 });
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
		// It never even reads the choice: not on load, nor when switched.
		expect((await audio(page)).storage).toBe(0);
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
		// Turning it off there wrote nothing, and nothing was read.
		await soundSwitch(page).click();
		await expect(soundSwitch(page)).toHaveAttribute("aria-checked", "false");
		expect((await audio(page)).storage).toBe(0);
		expect(await stored(page)).toBe("on");
	});

	test("a seek stops what a sound had still to play, and leaving the replay closes the audio", async ({
		page,
	}) => {
		await replay(page);
		// On the step before the award, whose raked chips run 255ms.
		const timeline = buildTimeline(sidePotShowdown);
		const award = timeline.frames.findLast((f) => f.kind === "award");
		if (!award) throw new Error("no award");
		const scrubber = page.getByRole("slider", { name: "Step" });
		await scrubber.focus();
		await page.keyboard.press("End");
		for (let s = timeline.frames.length - 1; s > award.step - 1; s--)
			await page.keyboard.press("ArrowLeft");
		await expect(table(page)).toHaveAttribute(
			"data-step",
			String(award.step - 1),
		);
		await expectNoneStarted(page, 0);

		// Into the award, and the moment its first chips start, to the flop.
		const late = await page.evaluate(async () => {
			const log = (
				window as unknown as {
					__audio: {
						starts: number;
						made: AudioContext[];
						sources: { when: number; cancelled: boolean }[];
					};
				}
			).__audio;
			const button = (name: string) => {
				const found = [...document.querySelectorAll("button")].find(
					(b) =>
						(b.getAttribute("aria-label") ?? b.textContent?.trim()) === name,
				);
				if (!found) throw new Error(`no ${name}`);
				return found;
			};
			button("Step forward").click();
			while (log.starts === 0)
				await new Promise((done) => requestAnimationFrame(done));
			button("Flop").click();
			// React commits the seek, and its effects, after the event.
			await new Promise((done) => requestAnimationFrame(done));
			const ctx = log.made[0];
			const at = ctx.currentTime;
			const ahead = log.sources.filter((s) => s.when > at);
			return {
				ahead: ahead.length,
				left: ahead.filter((s) => !s.cancelled).length,
			};
		});
		expect(late.ahead).toBeGreaterThan(0);
		expect(late.left).toBe(0);

		// The wordmark goes home: the replay leaves, and its context closes.
		await page
			.getByRole("banner")
			.getByRole("link", { name: "Hand Replayer" })
			.click();
		await expect(page).toHaveURL(/\/$/);
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(window as unknown as { __audio: { made: AudioContext[] } }).__audio
							.made[0].state,
				),
			)
			.toBe("closed");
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
