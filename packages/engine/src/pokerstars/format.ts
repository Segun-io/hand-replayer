import type { Card } from "../hand";

/** Currency symbols PokerStars writes before cash amounts. */
const SYMBOLS: Record<string, string> = { USD: "$", EUR: "€", GBP: "£" };

export const symbolFor = (currency: string) => SYMBOLS[currency] ?? "";

/** The currency a sign stands for: "$" is USD. Undefined for any other text. */
export const currencyFor = (sign: string) =>
	Object.keys(SYMBOLS).find((code) => SYMBOLS[code] === sign);

/**
 * Whether a tournament's name is buy-in text a PokerStars header can carry:
 * amounts joined by "+", with or without a currency code (2009 headers have
 * none), a play-money buy-in such as "1FPP" or "250 SC", or "Freeroll". These
 * are the forms in real headers (#36, R10, which found "1FPP", "250 SC" and
 * "₹136.50+₹13.50 INR"). The exporter writes such a name as it is, and the
 * buy-in otherwise. The fingerprint doesn't follow a change here:
 * `contentKey` keeps its own copy of this rule as it was when fingerprints
 * were stored (`NAME_FOR_BUY_IN` in hand.ts, #54).
 */
export const namesBuyIn = (name: string) =>
	/^(?:[$€£₹]?\d+(?:\.\d{2})?(?:\+[$€£₹]?\d+(?:\.\d{2})?)*(?: [A-Z]{3})?|\d+FPP|\d+ SC|Freeroll)$/.test(
		name,
	);

/**
 * Reads a PokerStars amount into integer minor units: cents for cash ("$1.26"
 * is 126, "$100" is 10000), chips as written for tournaments ("18010").
 */
export function parseAmount(text: string, cash: boolean): number | null {
	const m = /^[$€£]?(\d+)(?:\.(\d{1,2}))?$/.exec(text);
	if (!m) return null;
	const whole = Number(m[1]);
	if (!cash) return m[2] === undefined ? whole : null;
	return whole * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

/** Writes an amount the way PokerStars does: "$0.50", "$8.50", "$100", "1200". */
export function formatAmount(n: number, currency: string, cash: boolean) {
	if (!cash) return String(n);
	const cents = n % 100;
	const whole = Math.floor(n / 100);
	return `${symbolFor(currency)}${whole}${cents ? `.${String(cents).padStart(2, "0")}` : ""}`;
}

/**
 * Writes header stakes as PokerStars does: with no cents when both blinds are
 * whole units ("$1/$2", "€1/€2", as real headers have them, #36 R9), and with
 * two decimals on both otherwise ("$0.50/$1.00").
 */
export function formatStakes(sb: number, bb: number, currency: string) {
	const whole = sb % 100 === 0 && bb % 100 === 0;
	const one = (n: number) =>
		whole ? `${symbolFor(currency)}${n / 100}` : formatStake(n, currency);
	return `${one(sb)}/${one(bb)}`;
}

/** Writes an amount with two decimals: "$11.00", as a buy-in is written. */
export function formatStake(n: number, currency: string) {
	return `${symbolFor(currency)}${Math.floor(n / 100)}.${String(n % 100).padStart(2, "0")}`;
}

const ROMAN: [number, string][] = [
	[1000, "M"],
	[900, "CM"],
	[500, "D"],
	[400, "CD"],
	[100, "C"],
	[90, "XC"],
	[50, "L"],
	[40, "XL"],
	[10, "X"],
	[9, "IX"],
	[5, "V"],
	[4, "IV"],
	[1, "I"],
];

export function toRoman(n: number): string {
	let out = "";
	for (const [value, letters] of ROMAN)
		while (n >= value) {
			out += letters;
			n -= value;
		}
	return out;
}

export function fromRoman(text: string): number | null {
	let n = 0;
	let rest = text;
	for (const [value, letters] of ROMAN)
		while (rest.startsWith(letters)) {
			n += value;
			rest = rest.slice(letters.length);
		}
	return rest === "" && n > 0 && toRoman(n) === text ? n : null;
}

// Time zones that appear in PokerStars headers. "ET" is the one every modern
// header carries, either alone or in brackets after the player's own zone.
const ZONES: Record<string, string> = {
	ET: "America/New_York",
	UTC: "UTC",
	GMT: "UTC",
	WET: "Europe/Lisbon",
	CET: "Europe/Paris",
	EET: "Europe/Athens",
	MSK: "Europe/Moscow",
	PT: "America/Los_Angeles",
	CT: "America/Chicago",
	MT: "America/Denver",
	AET: "Australia/Sydney",
};

const pad = (n: number) => String(n).padStart(2, "0");

function zoneParts(utc: number, zone: string) {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: zone,
		hourCycle: "h23",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	}).formatToParts(new Date(utc));
	const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
	return [
		get("year"),
		get("month"),
		get("day"),
		get("hour"),
		get("minute"),
		get("second"),
	] as const;
}

/** "2026/11/27 14:05:12" in `zone` as a UTC timestamp. */
function zonedToUtc(local: string, zone: string): number | null {
	const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{2}):(\d{2})$/.exec(
		local,
	);
	if (!m) return null;
	const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
	const wall = Date.UTC(y, mo - 1, d, h, mi, s);
	let utc = wall;
	// Two passes settle the offset, including across a daylight-saving change.
	for (let i = 0; i < 2; i++) {
		const [py, pmo, pd, ph, pmi, ps] = zoneParts(utc, zone);
		utc += wall - Date.UTC(py, pmo - 1, pd, ph, pmi, ps);
	}
	return utc;
}

/**
 * Reads the time part of a header, for example
 * "2026/11/27 19:42:07 UTC [2026/11/27 14:42:07 ET]", "2026/11/27 14:05:12 ET"
 * or "2007/10/15 - 05:34:03 (ET)", into an ISO 8601 UTC string.
 */
export function parseTime(text: string): string | null {
	// Headers up to 2009 write "2007/10/15 - 05:34:03 (ET)" (#36, R11).
	const old = /^(\d{4}\/\d{1,2}\/\d{1,2}) - (\d{1,2}:\d{2}:\d{2}) \(ET\)$/.exec(
		text,
	);
	if (old) {
		const utc = zonedToUtc(`${old[1]} ${old[2]}`, ZONES.ET);
		return utc === null ? null : new Date(utc).toISOString();
	}
	const m =
		/^(\d{4}\/\d{1,2}\/\d{1,2} \d{1,2}:\d{2}:\d{2}) ([A-Z]+)(?: \[(\d{4}\/\d{1,2}\/\d{1,2} \d{1,2}:\d{2}:\d{2}) ET\])?$/.exec(
			text,
		);
	if (!m) return null;
	// UTC has no repeated hour when the clocks go back, so it wins over the
	// bracketed ET time; any other zone (PokerStars' "CET" may mean either
	// offset) gives way to ET.
	const [local, zone] =
		m[3] && m[2] !== "UTC" && m[2] !== "GMT" ? [m[3], "ET"] : [m[1], m[2]];
	if (!ZONES[zone]) return null;
	const utc = zonedToUtc(local, ZONES[zone]);
	return utc === null ? null : new Date(utc).toISOString();
}

function wallClock(utc: number, zone: string) {
	const [y, mo, d, h, mi, s] = zoneParts(utc, zone);
	return `${y}/${pad(mo)}/${pad(d)} ${pad(h)}:${pad(mi)}:${pad(s)}`;
}

/** Writes "2026/11/27 19:42:07 UTC [2026/11/27 14:42:07 ET]". */
export function formatTime(iso: string): string {
	const utc = Date.parse(iso);
	return `${wallClock(utc, "UTC")} UTC [${wallClock(utc, "America/New_York")} ET]`;
}

const NAMES = [
	"Deuce",
	"Three",
	"Four",
	"Five",
	"Six",
	"Seven",
	"Eight",
	"Nine",
	"Ten",
	"Jack",
	"Queen",
	"King",
	"Ace",
];
const PLURALS = [
	"Deuces",
	"Threes",
	"Fours",
	"Fives",
	"Sixes",
	"Sevens",
	"Eights",
	"Nines",
	"Tens",
	"Jacks",
	"Queens",
	"Kings",
	"Aces",
];
const RANKS = "23456789TJQKA";

/**
 * PokerStars' words for an evaluated hand value (see evaluator/evaluate.ts for
 * the layout: category in bits 20+, then ranks as nibbles from bit 16 down).
 */
export function describeHand(value: number): string {
	const first = (value >> 16) & 15;
	const second = (value >> 12) & 15;
	const straight = (top: number) =>
		`${top === 3 ? "Ace" : NAMES[top - 4]} to ${NAMES[top]}`;
	switch (value >> 20) {
		case 0:
			return `high card ${NAMES[first]}`;
		case 1:
			return `a pair of ${PLURALS[first]}`;
		case 2:
			return `two pair, ${PLURALS[first]} and ${PLURALS[second]}`;
		case 3:
			return `three of a kind, ${PLURALS[first]}`;
		case 4:
			return `a straight, ${straight(first)}`;
		case 5:
			return `a flush, ${NAMES[first]} high`;
		case 6:
			return `a full house, ${PLURALS[first]} full of ${PLURALS[second]}`;
		case 7:
			return `four of a kind, ${PLURALS[first]}`;
		default:
			return first === 12
				? "a Royal Flush"
				: `a straight flush, ${straight(first)}`;
	}
}

/**
 * How many ranks PokerStars' words for a hand name, by category (high card
 * to straight flush): the words of a straight, a full house or a straight
 * flush name the whole hand.
 */
const NAMED = [1, 1, 2, 1, 5, 1, 5, 1, 5];

/**
 * What a `shows` line adds after the words of a hand worth `value`, against
 * `best`, the best hand shown before it (#97, item 3). Nothing when the best
 * hand so far has other words, or is the same hand. A better hand with the
 * same words names its kickers, from the first after the ranks its words
 * name up to and including the first that differs from the best so far
 * (`a pair of Tens - Ace+King kicker`); a flush names its first card that
 * differs (`a flush, King high - Nine higher`). A worse one adds
 * `- lower kicker`, or `- lower cards` for a flush.
 *
 * The rule is the one the review of #94 found: it gives the words of every
 * one of the 36,158 `shows` lines on a full board in the real PokerStars
 * hands it checked, but for 7 lines of 4 made-up hands in other projects'
 * test files.
 */
export function describeKicker(value: number, best: number): string {
	if (describeHand(value) !== describeHand(best) || value === best) return "";
	const category = value >> 20;
	const flush = category === 5;
	if (value < best) return flush ? " - lower cards" : " - lower kicker";
	const rank = (v: number, i: number) => (v >> (16 - 4 * i)) & 15;
	let i = NAMED[category];
	while (i < 5 && rank(value, i) === rank(best, i)) i++;
	if (flush) return ` - ${NAMES[rank(value, i)]} higher`;
	const kickers: string[] = [];
	for (let k = NAMED[category]; k <= i; k++)
		kickers.push(NAMES[rank(value, k)]);
	return ` - ${kickers.join("+")} kicker`;
}

/** Words for two hole cards shown without a board. */
export function describeHole(cards: readonly Card[]): string {
	const [a, b] = cards.map((c) => RANKS.indexOf(c[0]));
	return a === b
		? `a pair of ${PLURALS[a]}`
		: `high card ${NAMES[Math.max(a, b)]}`;
}
