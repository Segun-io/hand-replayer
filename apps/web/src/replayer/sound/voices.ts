import type { Sound } from "@hand-replayer/table";

/**
 * The recipes of the table's sounds (issue #109; `docs/design/table.md`,
 * "The sounds"). Every sound is made here, from seeded noise and sine waves
 * with the Web Audio API: the repo holds no audio file. A recipe takes any
 * audio context, so the same code plays on the page and renders offline in
 * the browser test that measures each sound's length and peak.
 */

/** Each sound's length in ms and its peak in dBFS, as the brief gives them. */
export const VOICES: Record<Sound, { length: number; peak: number }> = {
	card: { length: 45, peak: -24 },
	turn: { length: 65, peak: -24 },
	fold: { length: 120, peak: -27 },
	check: { length: 140, peak: -20 },
	chip: { length: 45, peak: -20 },
	raise: { length: 100, peak: -19 },
	allIn: { length: 220, peak: -16 },
	award: { length: 320, peak: -18 },
};

/** The quietest level an envelope falls to; it is then stopped. */
const SILENT = 0.0001;

/**
 * Half a second of white noise from a fixed seed (mulberry32), made once a
 * context, so a sound is the same sample for sample every time.
 */
const noises = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext): AudioBuffer {
	let buffer = noises.get(ctx);
	if (buffer) return buffer;
	buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate / 2), ctx.sampleRate);
	const data = buffer.getChannelData(0);
	let seed = 0x9e3779b9;
	for (let i = 0; i < data.length; i++) {
		seed = (seed + 0x6d2b79f5) | 0;
		let x = Math.imul(seed ^ (seed >>> 15), seed | 1);
		x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
		data[i] = (((x ^ (x >>> 14)) >>> 0) / 4294967296) * 2 - 1;
	}
	noises.set(ctx, buffer);
	return buffer;
}

/** A gain that rises over `attack` s to `level` and falls away by `length` s. */
function envelope(
	ctx: BaseAudioContext,
	out: AudioNode,
	when: number,
	level: number,
	attack: number,
	length: number,
): GainNode {
	const gain = ctx.createGain();
	// Silent before `when` too: a gain is 1 until its first event, and a
	// source can start on the sample before an event a hair later than it.
	gain.gain.value = 0;
	gain.gain.setValueAtTime(0, when);
	gain.gain.linearRampToValueAtTime(level, when + attack);
	gain.gain.exponentialRampToValueAtTime(SILENT, when + length);
	gain.connect(out);
	return gain;
}

interface Burst {
	filter: BiquadFilterType;
	/** Hz; with `to`, the filter moves from `freq` to `to` over the burst. */
	freq: number;
	to?: number;
	q?: number;
	level: number;
	attack: number;
	length: number;
	/** Where in the noise to start, in s, so two bursts differ. */
	offset?: number;
}

/**
 * Every source a recipe starts, with its start time, while `playVoice` runs
 * it; the player stops those that haven't started when a replay is put
 * somewhere else (`hush` in `player.ts`).
 */
export interface Started {
	node: AudioScheduledSourceNode;
	/** When it starts, in the context's time (s). */
	at: number;
}
let started: Started[] = [];

/** Filtered noise under an envelope. */
function burst(ctx: BaseAudioContext, out: AudioNode, when: number, b: Burst) {
	const source = ctx.createBufferSource();
	source.buffer = noise(ctx);
	const filter = ctx.createBiquadFilter();
	filter.type = b.filter;
	filter.frequency.setValueAtTime(b.freq, when);
	if (b.to)
		filter.frequency.exponentialRampToValueAtTime(b.to, when + b.length);
	filter.Q.value = b.q ?? 0.7;
	source.connect(filter);
	filter.connect(envelope(ctx, out, when, b.level, b.attack, b.length));
	source.start(when, b.offset ?? 0);
	source.stop(when + b.length + 0.005);
	started.push({ node: source, at: when });
}

interface Tone {
	freq: number;
	/** Hz; the pitch falls (or rises) to it over the tone. */
	to?: number;
	level: number;
	attack: number;
	length: number;
}

/** A sine under an envelope. */
function tone(ctx: BaseAudioContext, out: AudioNode, when: number, t: Tone) {
	const osc = ctx.createOscillator();
	osc.type = "sine";
	osc.frequency.setValueAtTime(t.freq, when);
	if (t.to) osc.frequency.exponentialRampToValueAtTime(t.to, when + t.length);
	osc.connect(envelope(ctx, out, when, t.level, t.attack, t.length));
	osc.start(when);
	osc.stop(when + t.length + 0.005);
	started.push({ node: osc, at: when });
}

/** One clay chip set on another: two partials over a short click. */
function chip(
	ctx: BaseAudioContext,
	out: AudioNode,
	when: number,
	level: number,
	pitch = 1,
	offset = 0,
) {
	tone(ctx, out, when, {
		freq: 3100 * pitch,
		level,
		attack: 0.001,
		length: 0.035,
	});
	tone(ctx, out, when, {
		freq: 5300 * pitch,
		level: level * 0.5,
		attack: 0.001,
		length: 0.02,
	});
	burst(ctx, out, when, {
		filter: "highpass",
		freq: 2000,
		level: level * 0.8,
		attack: 0.0005,
		length: 0.006,
		offset,
	});
}

/** A knock on the table: a falling low sine with a soft touch of noise. */
function knock(
	ctx: BaseAudioContext,
	out: AudioNode,
	when: number,
	level: number,
) {
	tone(ctx, out, when, {
		freq: 150,
		to: 90,
		level,
		attack: 0.002,
		length: 0.05,
	});
	burst(ctx, out, when, {
		filter: "lowpass",
		freq: 800,
		level: level * 0.6,
		attack: 0.002,
		length: 0.03,
	});
}

/** Fixed pitches for the clicks of a pushed stack and a raked pot. */
const PUSH = [1, 0.93, 1.06, 0.97, 1.02];
const RAKE = [1.04, 0.95, 1, 0.92, 1.07, 0.98];

const RECIPES: Record<
	Sound,
	(ctx: BaseAudioContext, out: AudioNode, when: number) => void
> = {
	card: (ctx, out, when) =>
		burst(ctx, out, when, {
			filter: "bandpass",
			freq: 2400,
			q: 0.9,
			level: 0.145,
			attack: 0.002,
			length: 0.045,
		}),
	turn: (ctx, out, when) => {
		for (const [i, level] of [0.052, 0.033].entries())
			burst(ctx, out, when + i * 0.04, {
				filter: "highpass",
				freq: 3000,
				level,
				attack: 0.001,
				length: 0.02,
				offset: 0.1 * (i + 1),
			});
	},
	fold: (ctx, out, when) =>
		burst(ctx, out, when, {
			filter: "lowpass",
			freq: 1800,
			to: 400,
			level: 0.085,
			attack: 0.015,
			length: 0.12,
			offset: 0.2,
		}),
	check: (ctx, out, when) => {
		knock(ctx, out, when, 0.13);
		knock(ctx, out, when + 0.09, 0.1);
	},
	chip: (ctx, out, when) => chip(ctx, out, when, 0.059),
	raise: (ctx, out, when) => {
		chip(ctx, out, when, 0.061);
		chip(ctx, out, when + 0.055, 0.061, 1.06, 0.05);
	},
	allIn: (ctx, out, when) => {
		tone(ctx, out, when, {
			freq: 110,
			level: 0.09,
			attack: 0.003,
			length: 0.12,
		});
		[0, 0.03, 0.065, 0.1, 0.14].forEach((at, i) => {
			chip(ctx, out, when + at, 0.098 * 0.85 ** i, PUSH[i], 0.03 * i);
		});
	},
	award: (ctx, out, when) => {
		burst(ctx, out, when, {
			filter: "lowpass",
			freq: 600,
			level: 0.035,
			attack: 0.02,
			length: 0.3,
			offset: 0.15,
		});
		[0, 0.045, 0.1, 0.15, 0.2, 0.255].forEach((at, i) => {
			chip(ctx, out, when + at, 0.076 * 0.85 ** i, RAKE[i], 0.04 * i);
		});
	},
};

/**
 * Plays `sound` into `out` at `when`, in the context's time (s), and gives
 * back the sources it starts, each with its own start time (a check's second
 * knock starts 90ms after its first).
 */
export function playVoice(
	ctx: BaseAudioContext,
	out: AudioNode,
	sound: Sound,
	when: number,
): Started[] {
	started = [];
	try {
		RECIPES[sound](ctx, out, when);
		return started;
	} finally {
		started = [];
	}
}
