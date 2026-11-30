import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
	type HandRecord,
	parseGGPoker,
	parsePokerStars,
} from "@hand-replayer/engine";
import { buildTimeline } from "@hand-replayer/table";
import { expect, type Page, test } from "@playwright/test";
import {
	ALL_FORMATS,
	BufferSource,
	EncodedPacketSink,
	Input,
	type InputVideoTrack,
} from "mediabunny";
import { openPaste } from "./paste";
import { TEST_TOKEN } from "./person-check";
import { BACKEND } from "./servers";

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
/** A GGPoker hand run twice from the turn, with a different winner on each board. */
const runTwiceText = read(
	"packages/engine/src/ggpoker/fixtures/run_it_twice.txt",
);
const runTwice: HandRecord = parseGGPoker(runTwiceText).hands[0];
const NOTE = "Shove or fold at ten big blinds.";
/**
 * The note's step stands still for its reading time, 1 s and 50 ms for each
 * of its 32 characters, 2.6 s at any speed, in place of the step's own hold
 * (well under a second at normal speed), which the tests read off the
 * timeline.
 */
const NOTE_READ = 1000 + 50 * NOTE.length;

const table = (page: Page) => page.locator('canvas[data-ready="true"]');

/** The timeline's length at a speed, in seconds, for a hand with no notes. */
const lengthAt = (record: HandRecord, speed: number) =>
	buildTimeline(record, { showCards: "known" }).duration / speed / 1000;
/** A length under a minute as the dialog writes it, to the nearest second. */
const clock = (seconds: number) =>
	`0:${String(Math.round(seconds)).padStart(2, "0")}`;

async function pasteHand(page: Page, text: string) {
	const box = await openPaste(page);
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
		track,
	};
}

/** Encoded frames and the decoder's setup, as the page can take them. */
async function packetsOf(track: InputVideoTrack) {
	const config = await track.getDecoderConfig();
	if (!config) throw new Error("The track has no decoder setup");
	const base64 = (data: AllowSharedBufferSource | Uint8Array) =>
		Buffer.from(
			data instanceof ArrayBuffer
				? new Uint8Array(data)
				: new Uint8Array(
						(data as ArrayBufferView).buffer,
						(data as ArrayBufferView).byteOffset,
						(data as ArrayBufferView).byteLength,
					),
		).toString("base64");
	const packets = [];
	for await (const packet of new EncodedPacketSink(track).packets())
		packets.push({
			type: packet.type,
			timestamp: packet.timestamp,
			duration: packet.duration,
			data: base64(packet.data),
		});
	return {
		codec: config.codec,
		width: config.codedWidth ?? track.codedWidth,
		height: config.codedHeight ?? track.codedHeight,
		description: config.description ? base64(config.description) : null,
		packets,
	};
}

const source = (path: string) =>
	`/@fs${fileURLToPath(new URL(`../../../${path}`, import.meta.url))}`;

test("a saved hand with a note exports as a 9:16 H.264 MP4 of the replay's length", async ({
	page,
	request,
}) => {
	test.setTimeout(180_000);
	const bet = mtt.actions.findIndex((a) => a.type !== "post");
	const record = { ...mtt, notes: { [bet]: NOTE } };
	// Saved through the local backend with the token Cloudflare's test keys
	// give, as editor.spec.ts does.
	const response = await request.post(`${BACKEND}/api/action`, {
		data: {
			path: "hands:create",
			args: { record, turnstileToken: TEST_TOKEN },
			format: "json",
		},
	});
	const { value } = (await response.json()) as { value: { publicId: string } };
	await page.goto(`/h/${value.publicId}`);
	await expect(table(page)).toHaveAttribute("data-step", "0");
	// The dialog's "Show all cards" and "Stats" start as the page's are: off
	// when the page opens, on once the viewer switched them on.
	await page.getByRole("button", { name: "Export video" }).click();
	for (const name of ["Show all cards", "Stats"])
		await expect(
			page.getByRole("dialog").getByRole("switch", { name }),
		).not.toBeChecked();
	await page.keyboard.press("Escape");
	await page
		.getByRole("group", { name: "Cards and stats" })
		.getByRole("button", { name: "Show all cards" })
		.click();

	const dialog = await setUp(page, "Portrait 9:16", 1);
	await expect(
		dialog.getByRole("switch", { name: "Show all cards" }),
	).toBeChecked();
	await expect(dialog.getByRole("switch", { name: "Notes" })).toBeChecked();
	await expect(dialog.getByRole("switch", { name: "Stats" })).not.toBeChecked();
	// The replay's length at normal speed, with the note's step held for its
	// reading time instead of the step's own hold. Both come from the
	// timeline, whatever the table's motion makes them.
	const timeline = buildTimeline(mtt, { showCards: "known" });
	const noted = timeline.frames.find((f) => f.actions.includes(bet));
	if (!noted) throw new Error("No step for the noted action");
	const ownHold = noted.end - noted.settled;
	expect(ownHold).toBeGreaterThan(0);
	expect(NOTE_READ - ownHold).toBeGreaterThan(1000);
	const expected = (timeline.duration + NOTE_READ - ownHold) / 1000;
	// The length the dialog gives follows the Notes switch: with the note
	// held, and without it, which is more than a second less.
	const [held, bare] = [clock(expected), clock(lengthAt(mtt, 1))];
	expect(held).not.toBe(bare);
	const plan = dialog.locator("[data-video-plan]");
	await expect(plan).toContainText(`1080 × 1920 · 30 fps · ${held}`);
	await dialog.getByRole("switch", { name: "Notes" }).click();
	await expect(plan).toContainText(`1080 × 1920 · 30 fps · ${bare}`);
	await dialog.getByRole("switch", { name: "Notes" }).click();
	await expect(plan).toContainText(`1080 × 1920 · 30 fps · ${held}`);
	// Which cards are face up changes no step, so the length stays.
	await dialog.getByRole("switch", { name: "Show all cards" }).click();
	await expect(plan).toContainText(`1080 × 1920 · 30 fps · ${held}`);
	await dialog.getByRole("switch", { name: "Show all cards" }).click();
	const video = await exportVideo(page);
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
	// 2.6 s is between the rule's floor of 2 s and its cap of 15 s, and a
	// whole tenth of a second, so the rule keeps it as it is: the video is
	// the hand's length and 2.6 s less the step's own hold more for the note.
	expect(NOTE_READ).toBe(2600);
	expect(
		buildTimeline(record, { showCards: "known" }).frames[noted.step].read,
	).toBe(NOTE_READ);

	// The same hand with Notes off: no bubble, so no step waits for the
	// note, and the video is the hand without its note, here at 4×.
	// The dialog is named for its state ("The video is ready"), so it is
	// found by its role here.
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Make another" })
		.click();
	const again = page.getByRole("dialog", { name: "Export video" });
	await again.getByRole("switch", { name: "Notes" }).click();
	await expect(again.getByRole("switch", { name: "Notes" })).not.toBeChecked();
	await again.getByLabel("Speed").selectOption("4");
	await expect(again.locator("[data-video-plan]")).toContainText(
		`1080 × 1920 · 30 fps · ${clock(lengthAt(mtt, 4))}`,
	);
	const off = await exportVideo(page);
	// The hand's length over 4, with nothing added for the note.
	expect(lengthAt(mtt, 4)).toBe(timeline.duration / 4000);
	expect(off.frames).toBe(Math.ceil(lengthAt(mtt, 4) * 30));
	expect(off.frames).toBeLessThan(video.frames / 4);
});

// The square is exported in the test after this one, which reads its frames.
for (const [ratio, size] of [["Landscape 16:9", [1920, 1080]]] as const) {
	test(`a pasted hand exports as ${ratio} at ${size.join(" × ")}`, async ({
		page,
	}) => {
		test.setTimeout(120_000);
		await pasteHand(page, mttText);
		await setUp(page, ratio, 4);
		const video = await exportVideo(page);
		expect(video.codec).toBe("avc");
		expect([video.width, video.height]).toEqual(size);
		// No notes, so the replay at 4× is the timeline over 4.
		expect(video.frames).toBe(Math.ceil(lengthAt(mtt, 4) * 30));
		expect(video.name).toBe(
			`hand-${mtt.source?.originalHandId}-${ratio.split(" ")[1].replace(":", "x")}.mp4`,
		);
	});
}

test("a hand run twice exports both runs: the video is as long as the timeline with the second run", async ({
	page,
}) => {
	test.setTimeout(120_000);
	await pasteHand(page, runTwiceText);
	const dialog = await setUp(page, "Landscape 16:9", 4);
	// The dialog says the video has both boards, and nothing about a missing one.
	await expect(dialog).toContainText("Run twice. The video shows both boards.");
	await expect(dialog).not.toContainText("first board only");
	// The length is the timeline's, and the timeline has the second run's
	// steps: three more than the same hand with one board, longer by the
	// time those three take.
	const timeline = buildTimeline(runTwice, { showCards: "known" });
	const { secondBoard: _, ...oneBoard } = runTwice;
	const once = buildTimeline(oneBoard, { showCards: "known" });
	const second = timeline.frames.filter((f) => f.run === 2);
	expect(second.map((f) => f.kind)).toEqual(["street", "street", "award"]);
	expect(timeline.frames.length - once.frames.length).toBe(3);
	expect(timeline.duration - once.duration).toBe(
		second.reduce((ms, f) => ms + f.end - f.start, 0),
	);
	expect(timeline.duration - once.duration).toBeGreaterThan(3000);
	const seconds = lengthAt(runTwice, 4);
	await expect(dialog.locator("[data-video-plan]")).toContainText(
		`1920 × 1080 · 30 fps · 0:${String(Math.round(seconds)).padStart(2, "0")}`,
	);
	const video = await exportVideo(page);
	expect(video.codec).toBe("avc");
	expect([video.width, video.height]).toEqual([1920, 1080]);
	expect(video.frames).toBe(Math.ceil(seconds * 30));
	expect(video.frames).toBeGreaterThan(Math.ceil(lengthAt(oneBoard, 4) * 30));
});

test("a pasted hand exports as Square 1:1, and each frame shows the moment it stands for", async ({
	page,
}) => {
	// A short video: the 1:1 shape at 4×, with Stats on as the page has it
	// (#160), in the dark theme though the page is light.
	test.setTimeout(120_000);
	await pasteHand(page, mttText);
	await page.getByRole("button", { name: "Switch to light theme" }).click();
	await page
		.getByRole("group", { name: "Cards and stats" })
		.getByRole("button", { name: "Stats" })
		.click();
	const dialog = await setUp(page, "Square 1:1", 4);
	// The dialog's Stats starts as the page's: on.
	await expect(dialog.getByRole("switch", { name: "Stats" })).toBeChecked();
	// The dialog starts at the page's theme, and the video has its own.
	await expect(dialog.getByLabel("Theme")).toHaveValue("light");
	await dialog.getByLabel("Theme").selectOption("dark");
	// The video starts as the replay is: cards hidden until they were shown.
	await expect(
		dialog.getByRole("switch", { name: "Show all cards" }),
	).not.toBeChecked();
	const video = await exportVideo(page);
	expect(video.codec).toBe("avc");
	expect([video.width, video.height]).toEqual([1080, 1080]);
	expect(video.frames).toBe(Math.ceil(lengthAt(mtt, 4) * 30));
	expect(video.name).toBe(`hand-${mtt.source?.originalHandId}-1x1.mp4`);
	const encoded = await packetsOf(video.track);

	// In the page: decode the file with WebCodecs, draw the same frames
	// straight from the replay's timeline, and compare them, small.
	const result = await page.evaluate(
		async ({ encoded, text, modules }) => {
			const [engine, table, frames, handText, equity] = await Promise.all(
				modules.map((m) => import(/* @vite-ignore */ m)),
			);
			const record = engine.parsePokerStars(text).hands[0];
			// The replay's default, which the dialog was left at: cards face
			// down until they were shown. The equity is the export's, worked out
			// here with the engine as its worker does, at the steps it asks.
			const planOf = (showCards: "shown" | "known", stats = true) => {
				const timeline = table.buildTimeline(record, { showCards });
				const bySeat = timeline.frames.map((f: { step: number }) => {
					const spot = equity.spotAt(timeline, f.step);
					if (!spot) return undefined;
					const result = engine.equity(spot);
					return Object.fromEntries(
						spot.seats.map((seat: number, i: number) => [
							seat,
							result.hands[i].equity,
						]),
					);
				});
				return frames.videoPlan(
					timeline,
					{
						ratio: "1:1",
						speed: 4,
						units: "chips",
						theme: "dark",
						notes: false,
						stats,
					},
					handText.namesOf(timeline, false),
					bySeat,
				);
			};
			const plan = planOf("shown");
			const { timeline } = plan;
			// The middle of the hold of three steps far apart, and the frame
			// that falls there when the hand plays at 4×: the frame's number
			// comes from the replay's clock, not from the export's own mapping.
			const last = timeline.frames.length - 1;
			const times = [1, Math.round(last / 2), last].map((step: number) => {
				const f = timeline.frames[step];
				return (f.settled + f.end) / 2;
			});
			const wanted = times.map((t: number) =>
				Math.round((table.realTimeAt(timeline, t, 4) * 30) / 1000),
			);
			const S = 360;
			const small = new OffscreenCanvas(S, S);
			const sctx = small.getContext("2d", { willReadFrequently: true });
			if (!sctx) throw new Error("No 2D context");
			sctx.imageSmoothingQuality = "high";
			const pixels = (image: CanvasImageSource) => {
				sctx.drawImage(image, 0, 0, S, S);
				return sctx.getImageData(0, 0, S, S).data;
			};
			const bytes = (b64: string) =>
				Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			const decoded = new Map<number, Uint8ClampedArray>();
			let failure: unknown = null;
			const decoder = new VideoDecoder({
				output: (frame) => {
					const i = Math.round((frame.timestamp * 30) / 1e6);
					if (wanted.includes(i)) decoded.set(i, pixels(frame));
					frame.close();
				},
				error: (error) => {
					failure = error;
				},
			});
			decoder.configure({
				codec: encoded.codec,
				codedWidth: encoded.width,
				codedHeight: encoded.height,
				...(encoded.description && {
					description: bytes(encoded.description),
				}),
			});
			for (const p of encoded.packets)
				decoder.decode(
					new EncodedVideoChunk({
						type: p.type,
						timestamp: Math.round(p.timestamp * 1e6),
						duration: Math.round(p.duration * 1e6),
						data: bytes(p.data),
					}),
				);
			await decoder.flush();
			decoder.close();
			if (failure) throw failure;

			const big = new OffscreenCanvas(plan.width, plan.height);
			const ctx = big.getContext("2d", { alpha: false });
			if (!ctx) throw new Error("No 2D context");
			// Drawn for the time itself, not for the frame's number.
			const drawn = times.map((t: number) => {
				frames.drawAt(ctx, plan, t);
				return pixels(big);
			});
			// The first of the three moments with every known hand face up: the
			// villain's two cards show their faces there, before the showdown.
			frames.drawAt(ctx, planOf("known"), times[0]);
			const allCards = pixels(big);
			// The same moment with Stats off: no callout beside the seat to act,
			// and the table drawn larger without the callout's room.
			frames.drawAt(ctx, planOf("shown", false), times[0]);
			const noStats = pixels(big);
			// The share of pixels, in percent, that are off by more than a
			// quarter of the range in some channel: the encoding's softening
			// stays under it, a card, a chip or a figure that differs doesn't.
			const far = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
				let n = 0;
				for (let k = 0; k < a.length; k += 4)
					if (
						Math.max(
							Math.abs(a[k] - b[k]),
							Math.abs(a[k + 1] - b[k + 1]),
							Math.abs(a[k + 2] - b[k + 2]),
						) > 64
					)
						n++;
				return (100 * n) / (a.length / 4);
			};
			const first = decoded.get(wanted[0]);
			return {
				wanted,
				// The first frame against the same moment with every hand shown.
				allCards: first ? far(first, allCards) : null,
				// The first frame against the same moment with Stats off.
				noStats: first ? far(first, noStats) : null,
				// Each decoded frame against the frame drawn for its own time, and
				// against the one drawn for the next of the three.
				same: wanted.map((i: number, k: number) => {
					const got = decoded.get(i);
					return got ? far(got, drawn[k]) : null;
				}),
				other: wanted.map((i: number, k: number) => {
					const got = decoded.get(i);
					return got ? far(got, drawn[(k + 1) % wanted.length]) : null;
				}),
			};
		},
		{
			encoded,
			text: mttText,
			modules: [
				source("packages/engine/src/index.ts"),
				source("packages/table/src/index.ts"),
				source("apps/web/src/replayer/video/frames.ts"),
				source("apps/web/src/replayer/hand-text.ts"),
				source("apps/web/src/replayer/equity.ts"),
			],
		},
	);
	console.log(
		`Frames ${result.wanted.join(", ")}: ${result.same.map((d) => d?.toFixed(2)).join(", ")}% of pixels off, against ${result.other.map((d) => d?.toFixed(2)).join(", ")}% for another moment`,
	);
	expect(new Set(result.wanted).size).toBe(3);
	for (const [k, same] of result.same.entries()) {
		const other = result.other[k];
		if (same === null || other === null)
			throw new Error(`Frame ${result.wanted[k]} wasn't decoded`);
		// The encoding loses a little; a different moment is far off.
		expect(same).toBeLessThan(1.5);
		expect(other).toBeGreaterThan(3);
	}
	// The video kept the villain's cards face down before the showdown: its
	// frame there is the one drawn with cards hidden, and the same moment
	// with every hand shown is further off by the two card faces.
	console.log(
		`Frame ${result.wanted[0]} against the same moment with every hand shown: ${result.allCards?.toFixed(2)}% of pixels off`,
	);
	expect(result.allCards ?? 0).toBeGreaterThan((result.same[0] ?? 0) + 0.1);
	// The video has the to-act callout (#160): its frame is the one drawn
	// with Stats on, and the same moment drawn with Stats off, without the
	// callout beside the seat to act and with the table a little larger, is
	// further off. Small at the size it is read at, as the cards above are.
	console.log(
		`Frame ${result.wanted[0]} against the same moment with Stats off: ${result.noStats?.toFixed(2)}% of pixels off`,
	);
	expect(result.noStats ?? 0).toBeGreaterThan((result.same[0] ?? 0) + 0.1);
});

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
