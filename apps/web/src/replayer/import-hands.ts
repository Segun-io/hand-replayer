import {
	type HandRecord,
	type ParseError,
	type ParseResult,
	parseGGPoker,
	parsePokerStars,
} from "@hand-replayer/engine";

/** A poker site whose hand histories the paste box knows by their header. */
export interface Importer {
	site: string;
	/** Matches the first line of one of the site's hands. */
	header: RegExp;
	parse: (text: string) => ParseResult;
}

/**
 * The one place a hand-history format is plugged in: add the site's header
 * and its parser here. A header is what the site's own parser starts a hand
 * on, so the text is cut into hands where the parser would cut it.
 */
export const importers: readonly Importer[] = [
	{
		site: "PokerStars",
		header: /^PokerStars [^#\n]*(?:Hand|Game) #\d/,
		parse: parsePokerStars,
	},
	{ site: "GGPoker", header: /^Poker Hand #/, parse: parseGGPoker },
];

/**
 * The most hands one paste gives. Reading takes about a millisecond a hand
 * on a laptop and several on a phone, so this many is a couple of seconds or
 * about ten, with the progress on screen; and the list of hands is a native
 * select, which is still usable at this length. Nothing is saved, so a
 * bigger archive has nowhere to live yet.
 */
export const MAX_HANDS = 2000;
/** The most problems that are listed for one paste. */
export const MAX_PROBLEMS = 100;

export interface ImportResult {
	hands: HandRecord[];
	errors: ParseError[];
}
export interface ImportProgress {
	/** Hands read so far, and how many there are to read. */
	done: number;
	total: number;
}

/**
 * Reads a pasted text one hand at a time, each with the importer of the site
 * its header is from, so one paste can hold hands from several sites. It
 * yields after every hand, which lets the page read a long paste in slices
 * and stay responsive; run it to the end for the hands and the problems,
 * whose lines are lines of the whole text.
 */
export function* importSteps(
	text: string,
): Generator<ImportProgress, ImportResult> {
	const lines = text.split("\n");
	const starts: { line: number; importer: Importer }[] = [];
	for (const [i, raw] of lines.entries()) {
		const line = i === 0 ? raw.replace(/^﻿/, "") : raw;
		const importer = importers.find((known) => known.header.test(line));
		if (importer) starts.push({ line: i, importer });
	}

	const hands: HandRecord[] = [];
	const errors: ParseError[] = [];
	let dropped = false;
	const report = (error: ParseError) => {
		if (errors.length < MAX_PROBLEMS) errors.push(error);
		else dropped = true;
	};

	if (!starts.length) {
		const first = lines.findIndex((line) => line.trim() !== "");
		if (first >= 0)
			report({
				line: first + 1,
				message: `Expected a ${importers.map((known) => known.site).join(" or ")} hand header`,
			});
		return { hands, errors };
	}

	const total = Math.min(starts.length, MAX_HANDS);
	for (let n = 0; n < total; n++) {
		// Text before the first hand goes with it, so its importer reports it.
		const from = n === 0 ? 0 : starts[n].line;
		const to = starts[n + 1]?.line ?? lines.length;
		const result = starts[n].importer.parse(lines.slice(from, to).join("\n"));
		for (const hand of result.hands) hands.push(hand);
		for (const error of result.errors)
			report({ ...error, line: error.line + from });
		yield { done: n + 1, total };
	}

	if (dropped)
		errors.push({
			line: errors[errors.length - 1].line,
			message: `Too many problems: only the first ${MAX_PROBLEMS} are listed`,
		});
	// Said last and never dropped, because hands are missing because of it.
	if (starts.length > MAX_HANDS) {
		const left = starts.length - MAX_HANDS;
		errors.push({
			line: starts[MAX_HANDS].line + 1,
			message: `Only the first ${MAX_HANDS.toLocaleString("en-US")} hands of a paste are imported: the ${left.toLocaleString("en-US")} from this line on were left out`,
		});
	}
	return { hands, errors };
}
