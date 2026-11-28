import { buildTimeline } from "@hand-replayer/table";
import { headsUpCash } from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import { namesOf } from "../hand-text";
import {
	BlobSink,
	EncoderNotLoaded,
	type ExportMode,
	exportMode,
	recordRealtime,
	type VideoEnv,
} from "./encode";
import { FPS, videoPlan } from "./frames";

const timeline = buildTimeline(headsUpCash, { showCards: "known" });
const plan = videoPlan(
	timeline,
	{
		ratio: "9:16",
		speed: 4,
		units: "chips",
		theme: "dark",
		notes: true,
		stats: false,
	},
	namesOf(timeline, false),
);

/** A MediaRecorder that records nothing but what is asked of it. */
function fakeRecorder(supported: (type: string) => boolean) {
	const made: FakeRecorder[] = [];
	class FakeRecorder {
		static isTypeSupported = supported;
		state: "inactive" | "recording" = "inactive";
		ondataavailable: ((event: { data: Blob }) => void) | null = null;
		onstop: (() => void) | null = null;
		constructor(
			readonly stream: unknown,
			readonly options: { mimeType: string },
		) {
			made.push(this);
		}
		start() {
			this.state = "recording";
		}
		stop() {
			this.state = "inactive";
			this.ondataavailable?.({ data: new Blob(["video"]) });
			queueMicrotask(() => this.onstop?.());
		}
	}
	return { Recorder: FakeRecorder, made };
}

/** The browser without WebCodecs: a canvas, a recorder and a clock to step. */
function withoutWebCodecs(supported: (type: string) => boolean) {
	const { Recorder, made } = fakeRecorder(supported);
	let clock = 0;
	const drawn: number[] = [];
	const tracks = { stopped: 0 };
	const env: VideoEnv = {
		VideoEncoder: undefined,
		OffscreenCanvas: undefined,
		MediaRecorder: Recorder,
		captureStream: true,
		canEncodeH264: () => {
			throw new Error("WebCodecs is not there to ask");
		},
		createCanvas: (width, height) =>
			({
				width,
				height,
				getContext: () => ({}),
				captureStream: () => ({
					getTracks: () => [{ stop: () => tracks.stopped++ }],
				}),
			}) as unknown as HTMLCanvasElement,
		now: () => clock,
		wait: async (ms) => {
			clock += Math.max(ms, 1);
		},
		draw: (_ctx, _plan, i) => {
			drawn.push(i);
		},
	};
	return { env, made, drawn, tracks, elapsed: () => clock };
}

describe("without WebCodecs", () => {
	it("records in real time, as MP4 where MediaRecorder can", async () => {
		const browser = withoutWebCodecs((t) => t.startsWith("video/mp4"));
		const mode = await exportMode(browser.env, 1080, 1920);
		expect(mode).toEqual({
			kind: "realtime",
			mimeType: "video/mp4;codecs=avc1.640028",
			extension: "mp4",
		});
		const progress: number[] = [];
		const blob = await recordRealtime(
			plan,
			mode as Extract<ExportMode, { kind: "realtime" }>,
			{
				signal: new AbortController().signal,
				onProgress: (n) => progress.push(n),
			},
			browser.env,
		);
		expect(blob.type).toBe("video/mp4");
		expect(blob.size).toBeGreaterThan(0);
		expect(browser.made[0].options.mimeType).toBe(
			"video/mp4;codecs=avc1.640028",
		);
		// Every frame is drawn once, in order, on the clock: the first before
		// the recording starts, then one each 1/30 s.
		expect(browser.drawn).toEqual([
			0,
			...Array.from({ length: plan.frameCount }, (_, i) => i),
		]);
		expect(progress.at(-1)).toBe(plan.frameCount);
		expect(browser.elapsed()).toBeGreaterThanOrEqual(
			((plan.frameCount - 1) * 1000) / FPS,
		);
		expect(browser.made[0].state).toBe("inactive");
		expect(browser.tracks.stopped).toBe(1);
	});

	it("falls back to WebM as the last resort", async () => {
		const browser = withoutWebCodecs((t) => t.startsWith("video/webm"));
		expect(await exportMode(browser.env, 1920, 1080)).toEqual({
			kind: "realtime",
			mimeType: "video/webm;codecs=vp9",
			extension: "webm",
		});
	});

	it("says it can't make video when nothing can record", async () => {
		const browser = withoutWebCodecs(() => false);
		expect(await exportMode(browser.env, 1080, 1080)).toEqual({
			kind: "none",
		});
		expect(
			await exportMode(
				{ ...browser.env, MediaRecorder: undefined },
				1080,
				1080,
			),
		).toEqual({ kind: "none" });
	});

	it("records in real time when WebCodecs can't encode H.264", async () => {
		const browser = withoutWebCodecs((t) => t === "video/webm");
		const env = {
			...browser.env,
			VideoEncoder: class {},
			OffscreenCanvas: class {},
			canEncodeH264: async () => false,
		};
		expect((await exportMode(env, 1080, 1920)).kind).toBe("realtime");
		expect(
			(await exportMode({ ...env, canEncodeH264: async () => true }, 1, 1))
				.kind,
		).toBe("fast");
	});

	it("says the encoder couldn't be loaded, not that the browser can't encode", async () => {
		const browser = withoutWebCodecs((t) => t === "video/webm");
		const env = {
			...browser.env,
			VideoEncoder: class {},
			OffscreenCanvas: class {},
			canEncodeH264: async () => {
				throw new EncoderNotLoaded(new TypeError("Failed to fetch"));
			},
		};
		expect(await exportMode(env, 1080, 1920)).toEqual({ kind: "unloaded" });
	});

	it("stops recording on cancel and gives no file", async () => {
		const browser = withoutWebCodecs((t) => t.startsWith("video/mp4"));
		const controller = new AbortController();
		const mode = (await exportMode(browser.env, 1080, 1920)) as Extract<
			ExportMode,
			{ kind: "realtime" }
		>;
		const recording = recordRealtime(
			plan,
			mode,
			{
				signal: controller.signal,
				onProgress: (n) => n === 10 && controller.abort(),
			},
			browser.env,
		);
		await expect(recording).rejects.toMatchObject({ name: "AbortError" });
		expect(browser.drawn.at(-1)).toBe(9);
		expect(browser.made[0].state).toBe("inactive");
		expect(browser.tracks.stopped).toBe(1);
	});
});

describe("BlobSink", () => {
	it("puts a file written at positions together, with later writes over earlier ones", async () => {
		const sink = new BlobSink();
		const bytes = (...ns: number[]) => new Uint8Array(ns);
		sink.write(bytes(0, 0, 0, 0), 0);
		sink.write(bytes(5, 6), 4);
		sink.write(bytes(9), 8); // past the end: the gap is zeros
		sink.write(bytes(1, 2), 1); // over the header
		sink.write(bytes(7, 8), 8); // partly over the end, partly new
		const file = new Uint8Array(await sink.blob("video/mp4").arrayBuffer());
		expect([...file]).toEqual([0, 1, 2, 0, 5, 6, 0, 0, 7, 8]);
		expect(sink.length).toBe(10);
	});
});
