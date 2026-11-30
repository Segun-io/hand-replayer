import { equity as exactEquity, type HandRecord } from "@hand-replayer/engine";
import {
	buildTimeline,
	equityInSight,
	plateForm,
	playLength,
	readingTime,
	render,
	sceneAt,
	stepAt,
	type TurnStats,
	turnAt,
	turnStats,
} from "@hand-replayer/table";
import {
	fixtures,
	foldShows,
	foldShowsLate,
	francs,
	headsUpCash,
	runTwice,
	sidePotShowdown,
} from "@hand-replayer/table/fixtures";
import { describe, expect, it } from "vitest";
import { leavesOutHands, spotAt } from "../equity";
import { namesOf } from "../hand-text";
import {
	drawAt,
	drawFrame,
	equityRunCaption,
	FPS,
	frameTime,
	KNOWN_HANDS_CAPTION,
	type VideoOptions,
	videoLength,
	videoPlan,
} from "./frames";

const SPEEDS = [0.5, 1, 2, 4];
const options = (speed: number): VideoOptions => ({
	ratio: "9:16",
	speed,
	units: "chips",
	theme: "dark",
	notes: true,
	stats: true,
});
const planOf = (
	record: (typeof fixtures)[number]["record"],
	speed: number,
	equity: Parameters<typeof videoPlan>[3] = [],
) => {
	const timeline = buildTimeline(record, { showCards: "known" });
	return videoPlan(timeline, options(speed), namesOf(timeline, true), equity);
};

describe("frames of a video", () => {
	it("start at 0, rise, and end on the last step settled, at every speed", () => {
		for (const { record } of fixtures)
			for (const speed of SPEEDS) {
				const plan = planOf(record, speed);
				const { timeline, frameCount } = plan;
				expect(frameCount).toBe(Math.ceil((plan.duration * FPS) / 1000));
				expect(frameTime(plan, 0)).toBe(0);
				for (let i = 1; i < frameCount; i++)
					expect(frameTime(plan, i)).toBeGreaterThan(frameTime(plan, i - 1));
				const last = sceneAt(timeline, frameTime(plan, frameCount - 1));
				expect(last.step).toBe(timeline.frames.length - 1);
				expect(last.progress).toBe(1);
			}
	});

	it("give every step at least one settled frame", () => {
		for (const { record } of fixtures)
			for (const speed of SPEEDS) {
				const plan = planOf(record, speed);
				const settled = new Set<number>();
				for (let i = 0; i < plan.frameCount; i++) {
					const scene = sceneAt(plan.timeline, frameTime(plan, i));
					if (scene.progress === 1) settled.add(scene.step);
				}
				expect(settled.size).toBe(plan.timeline.frames.length);
			}
	});

	it("play at the chosen speed, so a 4× video is not the first quarter of the hand", () => {
		// Without notes the video is the timeline divided by the speed.
		for (const speed of SPEEDS) {
			const plan = planOf(headsUpCash, speed);
			expect(plan.duration).toBeCloseTo(plan.timeline.duration / speed, 6);
			const i = Math.floor(plan.frameCount / 2);
			expect(frameTime(plan, i)).toBeCloseTo((i * 1000 * speed) / FPS, 6);
		}
	});

	it("hold each note for its reading time, at every speed", () => {
		for (const speed of SPEEDS) {
			const plan = planOf(sidePotShowdown, speed);
			expect(plan.duration).toBe(playLength(plan.timeline, speed));
			for (const f of plan.timeline.frames.filter((f) => f.note)) {
				// Frames that show the step standing still, with its note up.
				let still = 0;
				for (let i = 0; i < plan.frameCount; i++) {
					const t = frameTime(plan, i);
					if (stepAt(plan.timeline, t) === f.step && t >= f.settled) still++;
				}
				expect(still).toBeGreaterThanOrEqual(
					Math.floor((readingTime(f.note) * FPS) / 1000),
				);
			}
		}
	});
});

describe("a video with Notes off", () => {
	it("is as long as the same hand without notes, at every speed", () => {
		const { notes: _, ...bare } = sidePotShowdown;
		const long = { ...sidePotShowdown, notes: { 4: "x".repeat(280) } };
		for (const record of [sidePotShowdown, long])
			for (const speed of SPEEDS) {
				const timeline = buildTimeline(record, { showCards: "known" });
				const plain = buildTimeline(bare, { showCards: "known" });
				const off = { ...options(speed), notes: false };
				const plan = videoPlan(timeline, off, namesOf(timeline, true));
				const without = videoPlan(plain, options(speed), namesOf(plain, true));
				expect(plan.duration).toBe(without.duration);
				expect(plan.duration).toBeCloseTo(timeline.duration / speed, 6);
				expect(plan.frameCount).toBe(without.frameCount);
				for (let i = 0; i < plan.frameCount; i++)
					expect(frameTime(plan, i)).toBe(frameTime(without, i));
				// The length the dialog shows is the video's.
				expect(videoLength(timeline, off)).toBe(plan.duration);
				expect(videoLength(timeline, options(speed))).toBe(
					playLength(timeline, speed),
				);
				// No frame has a note, and no step stands still for one.
				expect(plan.timeline.frames.every((f) => !f.note && !f.read)).toBe(
					true,
				);
			}
	});
});

describe("the caption band", () => {
	it("says equity counts the known hands at the steps the page says it", () => {
		const timeline = buildTimeline(sidePotShowdown, { showCards: "known" });
		// Equity at every step, as if the worker had answered them all.
		const equity = timeline.frames.map(() => ({ 1: 0.5, 2: 0.5 }));
		const plan = planOf(sidePotShowdown, 1, equity);
		const caption = plan.captions.find((c) => c.includes(KNOWN_HANDS_CAPTION));
		const expected = timeline.frames.map((f) =>
			leavesOutHands(timeline, f.step) ? KNOWN_HANDS_CAPTION : null,
		);
		if (!expected.some(Boolean)) expect(caption).toBeUndefined();
		else expect(caption).toEqual(expected);
		expect(KNOWN_HANDS_CAPTION).toBe(
			"EQUITY COUNTS ONLY THE HANDS THAT ARE KNOWN",
		);
	});

	it("says which run equity is for in a hand run twice, in one row", () => {
		const timeline = buildTimeline(runTwice, { showCards: "known" });
		const equity = timeline.frames.map(() => ({ 4: 0.5, 6: 0.5 }));
		const plan = planOf(runTwice, 1, equity);
		// The row is the first of two: the other is for the steps before the
		// flop, while players whose cards aren't known are still in.
		expect(plan.captions).toHaveLength(2);
		// The step that pays the second run has no equity on its plates (both
		// runs' win tags are on them), so it has no line either.
		const last = timeline.frames.length - 1;
		expect(timeline.frames[last]).toMatchObject({ kind: "award", run: 2 });
		expect(plan.captions[0]).toEqual(
			timeline.frames.map((f) =>
				f.run && f.step !== last ? equityRunCaption(f.run) : null,
			),
		);
		expect(plan.captions[0].filter(Boolean)).toEqual([
			...Array(3).fill("EQUITY IS FOR RUN 1"),
			...Array(2).fill("EQUITY IS FOR RUN 2"),
		]);
		expect(plan.equity[last]).toBeUndefined();
		expect(plan.equity[last - 1]).toEqual({ 4: 0.5, 6: 0.5 });
		// Nothing says a board is missing: the video draws both.
		expect(plan.captions.flat().join(" ")).not.toMatch(/BOARD/);
		expect(planOf(runTwice, 1).captions).toEqual([]);
	});

	it("is as long as the timeline of both runs", () => {
		// The second run's steps are steps like any other: the video's length
		// and its frames come from the timeline, at every speed.
		const timeline = buildTimeline(runTwice, { showCards: "known" });
		const second = timeline.frames.filter((f) => f.run === 2);
		expect(second.map((f) => f.kind)).toEqual(["street", "street", "award"]);
		for (const speed of SPEEDS) {
			const plan = planOf(runTwice, speed);
			expect(plan.duration).toBe(playLength(timeline, speed));
			expect(plan.frameCount).toBe(Math.ceil((plan.duration * FPS) / 1000));
			// Every step of the second run is on screen, settled, in some frame.
			const shown = new Set<number>();
			for (let i = 0; i < plan.frameCount; i++) {
				const scene = sceneAt(plan.timeline, frameTime(plan, i));
				if (scene.progress === 1) shown.add(scene.step);
			}
			for (const frame of second) expect(shown).toContain(frame.step);
		}
	});

	it("goes with the equity, not with Stats, as the page's line does (#160)", () => {
		const timeline = buildTimeline(sidePotShowdown, { showCards: "known" });
		const equity = timeline.frames.map(() => ({ 1: 0.5 }));
		const on = videoPlan(timeline, options(1), namesOf(timeline, true), equity);
		const off = videoPlan(
			timeline,
			{ ...options(1), stats: false },
			namesOf(timeline, true),
			equity,
		);
		expect(on.captions.length).toBeGreaterThan(0);
		expect(off.captions).toEqual(on.captions);
		expect(off.equity).toEqual(on.equity);
		expect(planOf(sidePotShowdown, 1).captions).toEqual([]);
	});
});

/** The text drawn at time `t`, read off a context that only records. */
const textsAt = (plan: ReturnType<typeof videoPlan>, t: number) => {
	const texts: string[] = [];
	let font = "";
	const ctx = new Proxy(
		{},
		{
			get(_, name: string) {
				if (name === "letterSpacing") return "0px";
				if (name === "measureText")
					return (text: string) => {
						const size = Number(/(\d+(\.\d+)?)px/.exec(font)?.[1] ?? 10);
						return { width: text.length * size * 0.45 };
					};
				if (name === "fillText")
					return (text: string) => {
						texts.push(text);
					};
				return () => {};
			},
			set(_, name: string, value: unknown) {
				if (name === "font") font = String(value);
				return true;
			},
			has: () => true,
		},
	);
	drawAt(ctx as Parameters<typeof drawAt>[0], plan, t);
	return texts;
};
/**
 * Every call a drawing makes on a context that only records, with its
 * arguments, and the texts it writes.
 */
const callsOf = (draw: (ctx: CanvasRenderingContext2D) => void) => {
	const calls: unknown[][] = [];
	const ctx = new Proxy(
		{},
		{
			get(_, name: string) {
				if (name === "letterSpacing") return "0px";
				if (name === "measureText")
					return (text: string) => ({ width: text.length * 5 });
				return (...args: unknown[]) => {
					calls.push([name, ...args]);
				};
			},
			set(_, name: string, value: unknown) {
				calls.push(["set", name, value]);
				return true;
			},
			has: () => true,
		},
	) as CanvasRenderingContext2D;
	draw(ctx);
	const texts = calls.flatMap((c) =>
		c[0] === "fillText" ? [String(c[1])] : [],
	);
	return { calls, texts };
};
/** The text frame `i` draws. */
const textsOf = (plan: ReturnType<typeof videoPlan>, i: number) =>
	textsAt(plan, frameTime(plan, i));
describe("equity on a video's plates", () => {
	// Heads-up at $1/$2: in dollars every stack of the hand has room for the
	// decimal, in big blinds `146.25 BB` doesn't. The villain's cards are
	// known here, so both hands are face up with "Show all cards" and both
	// plates may carry an equity (`equityInSight`).
	const record: HandRecord = {
		...headsUpCash,
		seats: headsUpCash.seats.map((s) =>
			s.seat === 2 ? { ...s, cards: ["Jc", "Jd"] as const } : s,
		),
	};
	const timeline = buildTimeline(record, { showCards: "known" });
	const equity = timeline.frames.map(() => ({ 1: 0.7912, 2: 0.2088 }));
	const forms = { decimal: ["79.1%", "20.9%"], whole: ["79%", "21%"] };
	const planIn = (units: "chips" | "bb") =>
		videoPlan(
			timeline,
			{ ...options(4), units },
			namesOf(timeline, true),
			equity,
		);

	it("is in the form the table gives the hand, as on the page", () => {
		expect(plateForm(timeline, "chips").equity).toBe("decimal");
		expect(plateForm(timeline, "bb").equity).toBe("whole");
		expect(planIn("chips").plates).toEqual(plateForm(timeline, "chips"));
		expect(planIn("bb").plates).toEqual(plateForm(timeline, "bb"));
	});

	it("is in that one form on every frame", () => {
		for (const [units, form, other] of [
			["chips", forms.decimal, forms.whole],
			["bb", forms.whole, forms.decimal],
		] as const) {
			const plan = planIn(units);
			let seen = 0;
			for (let i = 0; i < plan.frameCount; i++) {
				const texts = textsOf(plan, i);
				for (const text of other) expect(texts).not.toContain(text);
				if (form.some((text) => texts.includes(text))) seen++;
			}
			// Most of the video has equity on its plates.
			expect(seen).toBeGreaterThan(plan.frameCount / 2);
		}
	});
});

describe("equity on a video's plates with Stats off (#160, review R2)", () => {
	// The same hand as above: both hands face up, an equity on every step.
	const record: HandRecord = {
		...headsUpCash,
		seats: headsUpCash.seats.map((s) =>
			s.seat === 2 ? { ...s, cards: ["Jc", "Jd"] as const } : s,
		),
	};
	const timeline = buildTimeline(record, { showCards: "known" });
	const equity = timeline.frames.map(() => ({ 1: 0.7912, 2: 0.2088 }));
	const planWith = (stats: boolean) =>
		videoPlan(
			timeline,
			{ ...options(1), stats },
			namesOf(timeline, true),
			equity,
		);

	it("is drawn on the plates as it is with Stats on", () => {
		const off = planWith(false);
		const on = planWith(true);
		// The equity's own texts: the callout's pot odds is a percent too.
		const shares = (texts: string[]) =>
			texts.filter((text) => text === "79.1%" || text === "20.9%");
		let drawn = 0;
		for (const f of timeline.frames) {
			const t = (f.settled + f.end) / 2;
			const texts = shares(textsAt(off, t));
			expect(texts, `step ${f.step}`).toEqual(shares(textsAt(on, t)));
			if (texts.length === 2) drawn++;
		}
		// Most steps have both hands' equity on their plates.
		expect(drawn).toBeGreaterThan(timeline.frames.length / 2);
	});
});

describe("equity on a video's plates while a hand turns over (#117, review R1)", () => {
	// Nine-handed in Swiss francs, all in on the turn, with cards hidden until
	// they were shown: the showdown step turns seat 4's hand up against the
	// hero's. The equity is the step's, worked out as the export does it, and
	// it is there from the step's start, while seat 4's cards are still face
	// down and then turning.
	const timeline = buildTimeline(francs);
	const equity = timeline.frames.map((_, step) => {
		const spot = spotAt(timeline, step);
		if (!spot) return undefined;
		const result = exactEquity(spot);
		return Object.fromEntries(
			spot.seats.map((seat, i) => [seat, result.hands[i].equity]),
		);
	});
	const plan = videoPlan(timeline, options(1), namesOf(timeline, true), equity);
	const showdown = plan.timeline.frames.find(
		(f) => f.kind === "showdown" && equity[f.step],
	);
	if (!showdown) throw new Error("No showdown with equity");
	const shares = equity[showdown.step] ?? {};
	const percents = Object.values(shares).map((e) => `${Math.round(e * 100)}%`);
	const at = (q: number) =>
		showdown.start + q * (showdown.settled - showdown.start);

	it("has two hands, one of them face down as the showdown starts", () => {
		expect(plan.plates.equity).toBe("tab");
		expect(Object.keys(shares)).toEqual(["4", "5"]);
		expect(percents).toEqual(["5%", "95%"]);
		const faces = (q: number) =>
			sceneAt(plan.timeline, at(q))
				.seats.filter((s) => s.seat === 4 || s.seat === 5)
				.map((s) => s.cards.map((c) => c.face));
		expect(faces(0)).toEqual([
			[0, 0],
			[1, 1],
		]);
		const middle = faces(0.7)[0][0];
		expect(middle).toBeGreaterThan(0);
		expect(middle).toBeLessThan(1);
	});

	it("draws no equity until both hands are face up, then both", () => {
		for (const q of [0, 0.25, 0.5, 0.7, 0.9, 0.99]) {
			const texts = textsAt(plan, at(q));
			for (const text of percents)
				expect(texts, `${text} at ${q} of the turn`).not.toContain(text);
		}
		for (const t of [showdown.settled, (showdown.settled + showdown.end) / 2]) {
			const texts = textsAt(plan, t);
			for (const text of percents) expect(texts).toContain(text);
		}
	});
});

describe("equity on a video's plates after a hand seen face up is mucked (#117, review R2)", () => {
	/**
	 * The equity of the showdown and the award, worked out as the page and the
	 * export do it. Only those steps: they are on the river, where it is
	 * quick, and the engine takes seconds over the steps before the flop.
	 */
	const equityOf = (timeline: ReturnType<typeof buildTimeline>) =>
		timeline.frames.map((frame, step) => {
			const spot = spotAt(timeline, step);
			if (!spot || (frame.kind !== "showdown" && frame.kind !== "award"))
				return undefined;
			const result = exactEquity(spot);
			return Object.fromEntries(
				spot.seats.map((seat, i) => [seat, result.hands[i].equity]),
			);
		});

	it("keeps the hero's number on the showdown and the award, with every known hand shown", () => {
		// The hero (seat 1) against seat 3, whose hand is face up from the deal
		// with "Show all cards" and is mucked at the showdown, leaving its seat
		// with no cards while it is still in.
		for (const record of [foldShows, foldShowsLate]) {
			const timeline = buildTimeline(record, { showCards: "known" });
			const equity = equityOf(timeline);
			const plan = videoPlan(
				timeline,
				options(1),
				namesOf(timeline, true),
				equity,
			);
			for (const kind of ["showdown", "award"] as const) {
				const frame = timeline.frames.find((f) => f.kind === kind);
				if (!frame) throw new Error(`No ${kind}`);
				expect(equity[frame.step]).toEqual({ 1: 1, 3: 0 });
				for (const t of [frame.settled, (frame.settled + frame.end) / 2]) {
					const scene = sceneAt(timeline, t);
					expect(scene.seats.find((s) => s.seat === 3)?.cards).toEqual([]);
					expect(
						equityInSight(timeline, scene, equity[frame.step]),
						`${kind} at ${t}`,
					).toBe(equity[frame.step]);
					expect(
						textsAt(plan, t).filter((text) => /^100(\.0)?%$/.test(text)),
						`${kind} at ${t}`,
					).toHaveLength(1);
				}
			}
		}
	});

	it("leaves every step's equity on its settled scenes, in every fixture and both views", () => {
		// The seats are `spotAt`'s; the shares stand in for the engine's, which
		// would take seconds over every fixture and decide nothing here.
		for (const { id, record } of fixtures)
			for (const showCards of ["shown", "known"] as const) {
				const timeline = buildTimeline(record, { showCards });
				for (const frame of timeline.frames) {
					const spot = spotAt(timeline, frame.step);
					if (!spot) continue;
					const equity = Object.fromEntries(spot.seats.map((s) => [s, 0.5]));
					for (const t of [frame.settled, (frame.settled + frame.end) / 2])
						expect(
							equityInSight(timeline, sceneAt(timeline, t), equity),
							`${id}, ${showCards}, step ${frame.step}`,
						).toBe(equity);
				}
			}
	});
});

describe("a note of several pages in a video", () => {
	const bet = headsUpCash.actions.findIndex((a) => a.type === "bet");
	const planFor = (note: string) => {
		const record = { ...headsUpCash, notes: { [bet]: note } };
		const timeline = buildTimeline(record, { showCards: "known" });
		return videoPlan(
			timeline,
			{ ...options(1), stats: false },
			namesOf(timeline, true),
			[],
		);
	};
	/** The frames of the note's step that draw `text`. */
	const framesWith = (plan: ReturnType<typeof videoPlan>, text: string) => {
		let n = 0;
		for (let i = 0; i < plan.frameCount; i++)
			if (textsOf(plan, i).includes(text)) n++;
		return n;
	};

	it("shows a last page of one word for a second, in 30 frames (review R17)", () => {
		// A note that turns pages, then a word at a time until the last of them
		// is a page of its own.
		const base =
			"Betting small here keeps the weaker hands in and the draws paying, and the river card gives the caller a hard choice with a missed draw and a pair.";
		let note = base;
		const lastFrameOfStep = (plan: ReturnType<typeof videoPlan>) => {
			const frame = plan.timeline.frames.find((f) => f.note);
			let last = 0;
			for (let i = 0; i < plan.frameCount; i++)
				if (stepAt(plan.timeline, frameTime(plan, i)) === frame?.step) last = i;
			return textsOf(plan, last);
		};
		while (!lastFrameOfStep(planFor(note)).includes("…too.")) {
			note += " too.";
			expect(note.length).toBeLessThan(base.length + 300);
		}
		const plan = planFor(note);
		// The note's step holds for its reading time, as with no pages at all:
		// the rule moves where the pages turn, not how long the step is.
		const timeline = plan.timeline;
		const frame = timeline.frames.find((f) => f.note);
		expect(frame?.read).toBe(readingTime(note));
		// Its last page is 1 s of it: 30 frames, give or take the one the
		// page turns in.
		const frames = framesWith(plan, "…too.");
		expect(frames).toBeGreaterThanOrEqual(FPS * 1 - 1);
		expect(frames).toBeLessThanOrEqual(FPS * 1 + 1);
		// It draws every frame of several videos, which is work, not a speed
		// check: it took 5.2 s on CI's runner, past vitest's default 5 s.
	}, 60_000);
});

describe("a video of a cash hand in each currency (#106)", () => {
	/** A stand-in 2D context that keeps the texts drawn. */
	const texts = () => {
		const drawn: string[] = [];
		const ctx = new Proxy(
			{},
			{
				get(_, name: string) {
					if (name === "letterSpacing") return "0px";
					if (name === "measureText")
						return (text: string) => ({ width: text.length * 5 });
					if (name === "fillText") return (text: string) => drawn.push(text);
					return () => {};
				},
				set: () => true,
				has: () => true,
			},
		) as unknown as Parameters<typeof drawFrame>[0];
		return { ctx, drawn };
	};
	it.each([
		["MXN", /(^| )MX\$\d/],
		["BRL", /(^| )R\$\d/],
		["AUD", /(^| )A\$\d/],
		["CAD", /(^| )C\$\d/],
		["CHF", /(^| )\d[\d,]*\.\d\d CHF$/],
		["INR", /(^| )\d[\d,]*\.\d\d INR$/],
	])("writes %s on the table", (currency, mark) => {
		const record = { ...headsUpCash, currency };
		const timeline = buildTimeline(record, { showCards: "known" });
		const plan = videoPlan(timeline, options(1), namesOf(timeline, true), []);
		const { ctx, drawn } = texts();
		drawFrame(ctx, plan, plan.frameCount - 1);
		const amounts = drawn.filter((t) => /\d\.\d\d/.test(t));
		expect(amounts.length).toBeGreaterThan(2);
		for (const text of amounts) expect(text).toMatch(mark);
	});
});

describe("Stats in a video (#160)", () => {
	// The labels of the to-act callout, and of the strip above the table that
	// the video drew before: a frame with either has some of them.
	const CALLOUT = ["EFFECTIVE", "SPR", "TO CALL", "POT ODDS", "BET SIZE"];
	const timeline = buildTimeline(headsUpCash, { showCards: "known" });
	const names = namesOf(timeline, true);
	const planWith = (stats: boolean) =>
		videoPlan(timeline, { ...options(1), stats }, names);
	/**
	 * What the page's canvas draws for time `t` while Play runs at the
	 * video's speed, with or without `turn`: the to-act bar waits for the
	 * hand-off in a betting action's hold (issue #166).
	 */
	const pageDraws = (
		plan: ReturnType<typeof videoPlan>,
		t: number,
		turn: TurnStats | undefined,
	) =>
		callsOf((ctx) => {
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			const scene = sceneAt(plan.timeline, t, {
				speed: plan.options.speed,
			});
			render(
				ctx,
				{
					...scene,
					seats: scene.seats.map((s) => ({ ...s, name: names.short[s.seat] })),
				},
				{
					width: plan.width,
					height: plan.height,
					theme: "dark",
					units: "chips",
					plates: plan.plates,
					overlay: { note: undefined, equity: undefined },
					turn,
				},
			);
		});
	/**
	 * The settled middle of every step where somebody has the to-act bar as
	 * the video plays: before a betting action's hand-off, the player who
	 * acted (issue #166).
	 */
	const acting = timeline.frames.flatMap((f) => {
		const t = (f.settled + f.end) / 2;
		const figures = turnAt(
			turnStats(timeline),
			sceneAt(timeline, t, { speed: 1 }),
		);
		return figures ? [{ t, figures }] : [];
	});

	it("passes the hand's to-act figures with Stats on, and none with it off", () => {
		expect(acting.length).toBeGreaterThan(3);
		expect(planWith(true).turn).toEqual(turnStats(timeline));
		expect(planWith(false).turn).toBeUndefined();
	});

	it("draws every frame with Stats on as the page draws it with Stats on", () => {
		const plan = planWith(true);
		for (let i = 0; i < plan.frameCount; i += 7) {
			const t = frameTime(plan, i);
			expect(callsOf((ctx) => drawAt(ctx, plan, t)).calls).toEqual(
				pageDraws(plan, t, turnStats(timeline)).calls,
			);
		}
	});

	it("has the callout beside the seat to act, and no strip", () => {
		const plan = planWith(true);
		for (const { t, figures } of acting) {
			const { texts } = callsOf((ctx) => drawAt(ctx, plan, t));
			// The callout's first row: the effective stack, then the SPR.
			expect(texts).toContain("EFFECTIVE");
			if (figures.facing) expect(texts).toContain("TO CALL");
			else expect(texts).not.toContain("TO CALL");
			// The strip had all six at every step, the pot's label among them.
			expect(texts.filter((text) => text === "EFFECTIVE")).toHaveLength(1);
		}
	});

	it("draws no callout and no strip with Stats off", () => {
		// Four moments of every step, not every frame: drawing a whole video
		// twice took more than vitest's 5 s on CI's runner (review R1). Each
		// step's start, the middle of its tween, its settled scene and the
		// middle of its hold cover what any frame of it can show.
		const plan = planWith(false);
		const moments = plan.timeline.frames.flatMap((f) => [
			f.start,
			(f.start + f.settled) / 2,
			f.settled,
			(f.settled + f.end) / 2,
		]);
		expect(moments.length).toBe(plan.timeline.frames.length * 4);
		for (const t of moments) {
			const { texts, calls } = callsOf((ctx) => drawAt(ctx, plan, t));
			for (const label of CALLOUT) expect(texts).not.toContain(label);
			expect(calls).toEqual(pageDraws(plan, t, undefined).calls);
		}
		// The steps where somebody is to act are among them, and a plan with
		// Stats on draws the callout at those same moments.
		const on = planWith(true);
		for (const { t } of acting) {
			expect(callsOf((ctx) => drawAt(ctx, plan, t)).texts).not.toContain(
				"EFFECTIVE",
			);
			expect(callsOf((ctx) => drawAt(ctx, on, t)).texts).toContain("EFFECTIVE");
		}
	});
});
