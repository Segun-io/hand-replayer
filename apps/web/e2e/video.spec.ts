import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { type HandRecord, parsePokerStars } from "@hand-replayer/engine";
import { buildTimeline } from "@hand-replayer/table";
import { expect, type Page, test } from "@playwright/test";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";

// The video export in Chromium, which encodes H.264 with WebCodecs (on CI's
// Linux runner too, with its software encoder). The files are read back
// with Mediabunny.

// Encoding 1080p takes every core it can get, so these run one at a time,
// in one worker, rather than four encoders beside the other tests at once.
test.describe.configure({ mode: "default" });

const read = (path: string) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
/** A nine-handed tournament hand: all in before the flop, two hands shown. */
const mttText = read("docs/research/samples/pokerstars_mtt.txt");
const mtt: HandRecord = parsePokerStars(mttText).hands[0];
const NOTE = "Shove or fold at ten big blinds.";

const table = (page: Page) => page.locator('canvas[data-ready="true"]');

/** The timeline's length at a speed, in seconds. */
const lengthAt = (record: HandRecord, speed: number) =>
	buildTimeline(record, { showCards: "known" }).duration / speed / 1000;

async function pasteHand(page: Page, text: string) {
	await page.goto("/");
	const box = page.getByLabel("Hand history");
	await expect(box).toHaveAttribute("data-ready", "true");
	await box.fill(text);
	await page.getByRole("button", { name: "Replay hand" }).click();
	await expect(table(page)).toHaveAttribute("data-step", "0");
}

/** Opens the export dialog and sets it up. */
async function setUp(page: Page, ratio: string, speed: number) {
	await page.getByRole("button", { name: "Export video" }).click();
	const dialog = page.getByRole("dialog", { name: "Export video" });
	await dialog.getByRole("radio", { name: ratio }).check();
	await dialog.getByLabel("Speed").selectOption(String(speed));
	// Chromium encodes quickly, so the dialog says it isn't recording in real time.
	await expect(dialog.locator('[data-mode="fast"]')).toBeVisible();
	return dialog;
}

/** Exports, downloads and reads back the video. */
async function exportVideo(page: Page) {
	const dialog = page.getByRole("dialog");
	const started = Date.now();
	await dialog.getByRole("button", { name: "Export MP4" }).click();
	const link = dialog.getByRole("link", { name: "Download" });
	await expect(link).toBeVisible({ timeout: 120_000 });
	const seconds = (Date.now() - started) / 1000;
	const [download] = await Promise.all([
		page.waitForEvent("download"),
		link.click(),
	]);
	const path = await download.path();
	const bytes = await readFile(path);
	const input = new Input({
		source: new BufferSource(bytes),
		formats: ALL_FORMATS,
	});
	const track = await input.getPrimaryVideoTrack();
	if (!track) throw new Error("The file has no video track");
	return {
		name: download.suggestedFilename(),
		seconds,
		format: (await input.getFormat()).name,
		codec: track.codec,
		width: track.displayWidth,
		height: track.displayHeight,
		duration: await input.computeDuration(),
		frames: (await track.computePacketStats()).packetCount,
		size: bytes.length,
	};
}

test("a saved hand with a note exports as a 9:16 H.264 MP4 of the replay's length", async ({
	page,
	request,
}) => {
	test.setTimeout(180_000);
	const bet = mtt.actions.findIndex((a) => a.type !== "post");
	const record = { ...mtt, notes: { [bet]: NOTE } };
	const response = await request.post("http://127.0.0.1:3210/api/action", {
		data: { path: "hands:create", args: { record }, format: "json" },
	});
	const { value } = (await response.json()) as { value: { publicId: string } };
	await page.goto(`/h/${value.publicId}`);
	await expect(table(page)).toHaveAttribute("data-step", "0");

	const dialog = await setUp(page, "Portrait 9:16", 1);
	await expect(dialog.getByRole("switch", { name: "Notes" })).toBeChecked();
	await expect(
		dialog.getByRole("switch", { name: "Stats and equity" }),
	).toBeChecked();
	const video = await exportVideo(page);
	const expected = lengthAt(record, 1);
	console.log(
		`Exported ${expected.toFixed(1)} s of 9:16 video (${video.frames} frames, ${(video.size / 1e6).toFixed(1)} MB) in ${video.seconds.toFixed(1)} s`,
	);
	test.info().annotations.push({
		type: "export time",
		description: `${video.seconds.toFixed(1)} s for ${expected.toFixed(1)} s of 9:16 video`,
	});

	// Names are hidden on a saved hand, so the file name has no hand number.
	expect(video.name).toBe("hand-9x16.mp4");
	expect(video.format).toBe("MP4");
	expect(video.codec).toBe("avc");
	expect([video.width, video.height]).toEqual([1080, 1920]);
	expect(Math.abs(video.duration - expected)).toBeLessThanOrEqual(
		expected * 0.1,
	);
	expect(Math.abs(video.frames - video.duration * 30)).toBeLessThanOrEqual(1);
	expect(video.frames).toBe(Math.ceil(expected * 30));
});

for (const [ratio, size] of [
	["Landscape 16:9", [1920, 1080]],
	["Square 1:1", [1080, 1080]],
] as const) {
	test(`a pasted hand exports as ${ratio} at ${size.join(" × ")}`, async ({
		page,
	}) => {
		test.setTimeout(120_000);
		await pasteHand(page, mttText);
		await setUp(page, ratio, 4);
		const video = await exportVideo(page);
		expect(video.codec).toBe("avc");
		expect([video.width, video.height]).toEqual(size);
		expect(video.frames).toBe(Math.ceil(lengthAt(mtt, 4) * 30));
		expect(video.name).toBe(
			`hand-${mtt.source?.originalHandId}-${ratio.split(" ")[1].replace(":", "x")}.mp4`,
		);
	});
}

test("cancel stops the export, and no file is downloaded", async ({ page }) => {
	// Counts the frames handed to the encoder, to see that none follow the cancel.
	await page.addInitScript(() => {
		const w = window as unknown as { framesEncoded: number };
		w.framesEncoded = 0;
		const encode = VideoEncoder.prototype.encode;
		VideoEncoder.prototype.encode = function (...args) {
			w.framesEncoded++;
			return encode.apply(this, args);
		};
	});
	const downloads: string[] = [];
	page.on("download", (d) => downloads.push(d.suggestedFilename()));
	await pasteHand(page, mttText);
	const dialog = await setUp(page, "Portrait 9:16", 0.5);
	await dialog.getByRole("button", { name: "Export MP4" }).click();
	const progress = dialog.getByRole("progressbar", {
		name: "Exporting the video",
	});
	await expect(progress).toBeVisible();
	const encoded = () =>
		page.evaluate(
			() => (window as unknown as { framesEncoded: number }).framesEncoded,
		);
	await expect.poll(encoded).toBeGreaterThan(10);
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog.getByRole("status")).toHaveText(
		"Export cancelled. No file was made.",
	);
	await expect(progress).toBeHidden();
	const atCancel = await encoded();
	await page.waitForTimeout(1500);
	expect(await encoded()).toBe(atCancel);
	await expect(dialog.getByRole("link", { name: "Download" })).toHaveCount(0);
	// The dialog is ready to export again.
	await expect(
		dialog.getByRole("button", { name: "Export MP4" }),
	).toBeEnabled();
	expect(downloads).toEqual([]);
});
