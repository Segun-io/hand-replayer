import { drawFrame, FPS, type VideoPlan } from "./frames";

/**
 * How this browser makes a video:
 * - `fast`: frames drawn offline into an OffscreenCanvas and encoded with
 *   WebCodecs (H.264) into an MP4 by Mediabunny, faster than real time.
 * - `realtime`: the canvas is recorded with MediaRecorder while it plays,
 *   in real time, as MP4 where the browser can and WebM where it can't.
 * - `none`: neither is there.
 * - `unloaded`: the encoder's code couldn't be fetched, as when the site was
 *   updated after the page was opened. That is not the browser's fault.
 */
export type ExportMode =
	| { kind: "fast"; mimeType: "video/mp4"; extension: "mp4" }
	| { kind: "realtime"; mimeType: string; extension: "mp4" | "webm" }
	| { kind: "none" }
	| { kind: "unloaded" };

/** The encoder's code (Mediabunny, its own chunk) couldn't be fetched. */
export class EncoderNotLoaded extends Error {
	constructor(cause: unknown) {
		super("The video encoder couldn't be loaded.", { cause });
		this.name = "EncoderNotLoaded";
	}
}

/** Loads Mediabunny, saying so when its chunk can't be fetched. */
export const loadMediabunny = () =>
	import("mediabunny").catch((error: unknown) => {
		throw new EncoderNotLoaded(error);
	});

/** The browser features the export uses, so a test can take some away. */
export interface VideoEnv {
	VideoEncoder?: unknown;
	OffscreenCanvas?: unknown;
	MediaRecorder?: { isTypeSupported(type: string): boolean };
	/** Whether a canvas element can be recorded. */
	captureStream?: boolean;
	/** Whether WebCodecs encodes H.264 at this size. */
	canEncodeH264?: (width: number, height: number) => Promise<boolean>;
	createCanvas?: (width: number, height: number) => HTMLCanvasElement;
	now?: () => number;
	wait?: (ms: number) => Promise<void>;
	draw?: typeof drawFrame;
}

/** The types MediaRecorder is asked for, MP4 (H.264) first and WebM last. */
export const RECORDER_TYPES = [
	"video/mp4;codecs=avc1.640028",
	"video/mp4;codecs=avc1",
	"video/mp4",
	"video/webm;codecs=vp9",
	"video/webm;codecs=vp8",
	"video/webm",
] as const;

/**
 * Bits per second, as a Mediabunny `Quality({ bitrate })`: the same for the
 * probe and the encoder. The table is flat colour, which H.264 keeps sharp
 * at this rate.
 */
export const BITRATE = 6_000_000;

export function browserEnv(): VideoEnv {
	const g = globalThis as Record<string, unknown>;
	return {
		VideoEncoder: g.VideoEncoder,
		OffscreenCanvas: g.OffscreenCanvas,
		MediaRecorder: g.MediaRecorder as VideoEnv["MediaRecorder"],
		captureStream:
			typeof HTMLCanvasElement !== "undefined" &&
			"captureStream" in HTMLCanvasElement.prototype,
		canEncodeH264: async (width, height) => {
			const { canEncodeVideo, Quality } = await loadMediabunny();
			return canEncodeVideo("avc", {
				width,
				height,
				quality: new Quality({ bitrate: BITRATE }),
			});
		},
	};
}

/** Picks how this browser makes a video of `width` × `height`. */
export async function exportMode(
	env: VideoEnv,
	width: number,
	height: number,
): Promise<ExportMode> {
	if (env.VideoEncoder && env.OffscreenCanvas && env.canEncodeH264) {
		// A failed load is said as such; any other failure means no.
		const supported = await env
			.canEncodeH264(width, height)
			.catch((error: unknown) => {
				if (error instanceof EncoderNotLoaded) return "unloaded" as const;
				return false;
			});
		if (supported === "unloaded") return { kind: "unloaded" };
		if (supported)
			return { kind: "fast", mimeType: "video/mp4", extension: "mp4" };
	}
	if (env.MediaRecorder && env.captureStream) {
		const type = RECORDER_TYPES.find((t) =>
			env.MediaRecorder?.isTypeSupported(t),
		);
		if (type)
			return {
				kind: "realtime",
				mimeType: type,
				extension: type.startsWith("video/mp4") ? "mp4" : "webm",
			};
	}
	return { kind: "none" };
}

export interface EncodeTask {
	signal: AbortSignal;
	/** Frames done so far, out of `plan.frameCount`. */
	onProgress: (done: number) => void;
}

export const cancelled = () => new DOMException("Cancelled", "AbortError");

/** How long frames are drawn for before the browser gets a turn, in ms. */
const SLICE = 12;

/** Lets the browser draw and take input, without the throttling of timers. */
const aTurn = () =>
	new Promise<void>((resolve) => {
		const channel = new MessageChannel();
		channel.port1.onmessage = () => {
			channel.port1.close();
			resolve();
		};
		channel.port2.postMessage(null);
	});

/**
 * A file written at positions, kept as Blobs rather than in the page's
 * memory: each write is copied into a Blob, which the browser may hold on
 * disk, and a write over a part already written (the MP4's header, when it
 * is finished) is laid over it when the file is put together. So the memory
 * an export holds is about one write, however long the hand.
 */
export class BlobSink {
	private parts: Blob[] = [];
	private size = 0;
	private patches: { position: number; data: Blob }[] = [];

	write(data: Uint8Array<ArrayBuffer>, position: number) {
		if (position > this.size) {
			this.parts.push(new Blob([new Uint8Array(position - this.size)]));
			this.size = position;
		}
		const over = Math.min(data.length, this.size - position);
		if (over > 0)
			this.patches.push({ position, data: new Blob([data.slice(0, over)]) });
		if (over < data.length) {
			this.parts.push(new Blob([data.slice(over)]));
			this.size += data.length - over;
		}
	}

	get length() {
		return this.size;
	}

	blob(type: string): Blob {
		let file = new Blob(this.parts);
		for (const { position, data } of this.patches)
			file = new Blob([
				file.slice(0, position),
				data,
				file.slice(position + data.size),
			]);
		return new Blob([file], { type });
	}

	clear() {
		this.parts = [];
		this.patches = [];
		this.size = 0;
	}
}

/**
 * Draws every frame into an OffscreenCanvas and encodes it with WebCodecs
 * (H.264) into an MP4. The encoder's queue holds the drawing back, and the
 * browser gets a turn every few ms, so the page keeps responding. Cancelling
 * stops the encoder and drops what was written.
 */
export async function encodeFast(
	plan: VideoPlan,
	task: EncodeTask,
): Promise<Blob> {
	const { Output, Mp4OutputFormat, StreamTarget, CanvasSource, Quality } =
		await loadMediabunny();
	const { signal } = task;
	if (signal.aborted) throw cancelled();
	const canvas = new OffscreenCanvas(plan.width, plan.height);
	const ctx = canvas.getContext("2d", { alpha: false });
	if (!ctx) throw new Error("This browser can't draw offscreen.");
	const sink = new BlobSink();
	const writable = new WritableStream<{
		type: "write";
		data: Uint8Array<ArrayBuffer>;
		position: number;
	}>({ write: (chunk) => sink.write(chunk.data, chunk.position) });
	const output = new Output({
		// The header has room set aside at the start, so the file plays as it
		// downloads, and nothing is written out of order but the header.
		format: new Mp4OutputFormat({ fastStart: "reserve" }),
		target: new StreamTarget(writable, { chunked: true, chunkSize: 4 << 20 }),
	});
	const source = new CanvasSource(canvas, {
		codec: "avc",
		quality: new Quality({ bitrate: BITRATE }),
		keyFrameInterval: 2,
	});
	output.addVideoTrack(source, {
		frameRate: FPS,
		maximumPacketCount: plan.frameCount,
	});
	const stop = async () => {
		await output.cancel().catch(() => {});
		sink.clear();
	};
	try {
		await output.start();
		let until = performance.now() + SLICE;
		for (let i = 0; i < plan.frameCount; i++) {
			if (signal.aborted) throw cancelled();
			drawFrame(ctx, plan, i);
			await source.add(i / FPS, 1 / FPS);
			task.onProgress(i + 1);
			if (performance.now() >= until) {
				await aTurn();
				until = performance.now() + SLICE;
			}
		}
		if (signal.aborted) throw cancelled();
		source.close();
		await output.finalize();
		const blob = sink.blob("video/mp4");
		sink.clear();
		return blob;
	} catch (error) {
		await stop();
		throw signal.aborted ? cancelled() : error;
	}
}

/**
 * Plays the hand on a canvas in real time and records it with MediaRecorder,
 * for browsers that can't encode H.264 with WebCodecs. Frames are drawn on
 * the clock, so the video is as long as the hand plays at the chosen speed.
 */
export async function recordRealtime(
	plan: VideoPlan,
	mode: Extract<ExportMode, { kind: "realtime" }>,
	task: EncodeTask,
	env: VideoEnv = browserEnv(),
): Promise<Blob> {
	const { signal } = task;
	if (signal.aborted) throw cancelled();
	const now = env.now ?? (() => performance.now());
	const wait =
		env.wait ??
		((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
	const canvas = env.createCanvas
		? env.createCanvas(plan.width, plan.height)
		: Object.assign(document.createElement("canvas"), {
				width: plan.width,
				height: plan.height,
			});
	const ctx = canvas.getContext("2d", { alpha: false });
	if (!ctx) throw new Error("This browser can't draw the video.");
	const draw = env.draw ?? drawFrame;
	draw(ctx, plan, 0);
	const stream = canvas.captureStream(FPS);
	const Recorder = env.MediaRecorder as unknown as typeof MediaRecorder;
	const recorder = new Recorder(stream, {
		mimeType: mode.mimeType,
		videoBitsPerSecond: BITRATE,
	});
	let chunks: Blob[] = [];
	recorder.ondataavailable = (event) => {
		if (event.data.size > 0) chunks.push(event.data);
	};
	const stopped = new Promise<void>((done) => {
		recorder.onstop = () => done();
	});
	const release = () => {
		for (const track of stream.getTracks()) track.stop();
		canvas.width = canvas.height = 0;
	};
	recorder.start(1000);
	const start = now();
	try {
		let drawn = 0;
		while (drawn < plan.frameCount) {
			if (signal.aborted) throw cancelled();
			// The frame the clock is on; frames the page was too slow for are skipped.
			const due = Math.min(
				plan.frameCount - 1,
				Math.floor(((now() - start) * FPS) / 1000),
			);
			if (due >= drawn) {
				draw(ctx, plan, due);
				drawn = due + 1;
				task.onProgress(drawn);
			}
			await wait(Math.max(0, start + (drawn * 1000) / FPS - now()));
		}
		// Hold the last frame for its own length before stopping.
		await wait(1000 / FPS);
		if (signal.aborted) throw cancelled();
		recorder.stop();
		await stopped;
		const blob = new Blob(chunks, { type: mode.mimeType.split(";")[0] });
		chunks = [];
		return blob;
	} catch (error) {
		recorder.ondataavailable = null;
		if (recorder.state !== "inactive") recorder.stop();
		chunks = [];
		throw signal.aborted ? cancelled() : error;
	} finally {
		release();
	}
}
