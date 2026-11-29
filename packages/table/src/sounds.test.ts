import { describe, expect, it } from "vitest";
import { fixtures, headsUpCash, runTwice } from "./fixtures";
import { type Cue, SOUNDS, soundCues } from "./sounds";
import {
	buildTimeline,
	realTimeAt,
	type Timeline,
	withoutNotes,
} from "./timeline";

const brief = (cues: Cue[]) => cues.map((c) => [c.step, c.sound, c.at]);

describe("soundCues", () => {
	it("gives a heads-up hand one sound a move, at the moment its move starts", () => {
		const timeline = buildTimeline(headsUpCash);
		const { frames } = timeline;
		const deal = frames[0];
		expect(brief(soundCues(timeline))).toEqual([
			// One card a seat, as each seat's cards leave the centre.
			[0, "card", deal.start],
			[0, "card", deal.start + 150],
			// The blinds together.
			[1, "chip", frames[1].start],
			// Raise, re-raise, call.
			[2, "raise", frames[2].start],
			[3, "raise", frames[3].start],
			[4, "chip", frames[4].start],
			// The flop: three cards from 240ms, 90ms apart.
			[5, "card", frames[5].start + 240],
			[5, "card", frames[5].start + 330],
			[5, "card", frames[5].start + 420],
			// Bet, raise, call.
			[6, "chip", frames[6].start],
			[7, "raise", frames[7].start],
			[8, "chip", frames[8].start],
			// The turn card.
			[9, "card", frames[9].start + 240],
			// Check, bet, fold.
			[10, "check", frames[10].start],
			[11, "chip", frames[11].start],
			[12, "fold", frames[12].start],
			// The pot to its winner.
			[13, "award", frames[13].start],
		]);
	});

	it("sounds an all-in in place of the action's own, a showdown once, and each run's award", () => {
		const timeline = buildTimeline(runTwice);
		const cues = soundCues(timeline);
		const { frames, record } = timeline;
		const allIn = cues.filter((c) => c.sound === "allIn");
		expect(allIn.length).toBeGreaterThan(0);
		for (const c of allIn) {
			const action = record.actions[frames[c.step].actions[0]];
			expect(timeline.stills[c.step].seats[action.seat].allIn).toBe(true);
			// No other sound for that action.
			expect(cues.filter((d) => d.step === c.step)).toEqual([c]);
		}
		const showdown = frames.find((f) => f.kind === "showdown");
		expect(cues.filter((c) => c.step === showdown?.step)).toEqual([
			{ at: showdown?.start, step: showdown?.step, sound: "turn" },
		]);
		const awards = frames.filter((f) => f.kind === "award");
		expect(awards.map((f) => f.run)).toEqual([1, 2]);
		expect(cues.filter((c) => c.sound === "award").map((c) => c.step)).toEqual(
			awards.map((f) => f.step),
		);
		// The second run's own cards: a card each.
		const second = frames.filter((f) => f.kind === "street" && f.run === 2);
		expect(second.length).toBe(2);
		for (const f of second)
			expect(cues.filter((c) => c.step === f.step).map((c) => c.sound)).toEqual(
				["card"],
			);
	});

	for (const { id, record } of fixtures)
		describe(id, () => {
			const timeline = buildTimeline(record);
			const cues = soundCues(timeline);
			const { frames } = timeline;

			it("hangs every sound on a moment of its own step's move, in order", () => {
				for (const c of cues) {
					const f = frames[c.step];
					expect(c.at).toBeGreaterThanOrEqual(f.start);
					expect(c.at).toBeLessThanOrEqual(f.settled);
					expect(SOUNDS).toContain(c.sound);
				}
				expect(cues.map((c) => c.at)).toEqual(
					[...cues.map((c) => c.at)].sort((a, b) => a - b),
				);
			});

			it("gives every action one sound, at its start, by what the action was", () => {
				for (const f of frames.filter((f) => f.kind === "action")) {
					const action = record.actions[f.actions[0]];
					const own = cues.filter((c) => c.step === f.step);
					const expected =
						action.type === "fold"
							? "fold"
							: action.type === "check"
								? "check"
								: timeline.stills[f.step].seats[action.seat].allIn
									? "allIn"
									: action.type === "raise"
										? "raise"
										: "chip";
					expect(own).toEqual([{ at: f.start, step: f.step, sound: expected }]);
				}
			});

			it("gives the deal a card a seat and every board card one", () => {
				const dealt = cues.filter((c) => c.step === 0);
				expect(dealt.map((c) => c.sound)).toEqual(
					record.seats.map(() => "card"),
				);
				const boardCards = cues.filter(
					(c) => frames[c.step].kind === "street",
				).length;
				const dropped = frames
					.flatMap((f) => f.tweens)
					.filter((tw) => tw.type === "dealBoard").length;
				expect(boardCards).toBe(dropped);
			});

			it("is the same whichever cards are face up", () => {
				expect(
					soundCues(buildTimeline(record, { showCards: "known" })),
				).toEqual(cues);
			});

			it("starts each sound at 4× at a quarter of its time at 1×, and keeps the order with notes", () => {
				const real = (tl: Timeline, speed: number) =>
					soundCues(tl).map((c) => realTimeAt(tl, c.at, speed));
				// Without notes the whole hand is sped up alike.
				const plain = withoutNotes(timeline);
				const at1 = real(plain, 1);
				const at4 = real(plain, 4);
				expect(at4.length).toBe(at1.length);
				at1.forEach((ms, i) => {
					expect(at4[i]).toBeCloseTo(ms / 4, 6);
				});
				// A note's reading time doesn't scale with the speed, so with notes
				// the sounds after it wait with the picture, in the same order.
				const noted = real(timeline, 4);
				expect(noted).toEqual([...noted].sort((a, b) => a - b));
				noted.forEach((ms, i) => {
					expect(ms).toBeGreaterThanOrEqual(at4[i] - 1e-9);
				});
			});
		});
});
