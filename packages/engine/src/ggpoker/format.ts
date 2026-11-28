/**
 * Reads a GGPoker amount into integer minor units: cents for cash ("$0.1" is
 * 10, "$2,000" is 200000), chips for tournaments ("21,680" is 21680).
 * Thousands are grouped with commas, and cash amounts drop trailing zeros.
 */
export function parseAmount(text: string, cash: boolean): number | null {
	const m = cash
		? /^\$(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?$/.exec(text)
		: /^(\d{1,3}(?:,\d{3})*|\d+)()$/.exec(text);
	if (!m) return null;
	const whole = Number(m[1].replaceAll(",", ""));
	if (!Number.isSafeInteger(whole)) return null;
	return cash ? whole * 100 + Number((m[2] ?? "").padEnd(2, "0")) : whole;
}

const group = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");

/** Writes an amount the way GGPoker does: "$0.1", "$2.19", "$10", "$2,000", "21,680". */
export function formatAmount(n: number, cash: boolean): string {
	if (!cash) return group(n);
	const cents = n % 100;
	const decimals =
		cents === 0 ? "" : `.${String(cents).padStart(2, "0").replace(/0$/, "")}`;
	return `$${group(Math.floor(n / 100))}${decimals}`;
}

/**
 * Whether a tournament's name can be a GGPoker header's title: one line with
 * no space at either end. The exporter writes the buy-in otherwise. The
 * fingerprint doesn't follow a change here: `contentKey` keeps its own copy of
 * this rule as it was when fingerprints were stored (`NAME_FOR_BUY_IN` in
 * hand.ts, #54).
 */
export const namesTitle = (name: string) =>
	name.trim() === name && /^[^\r\n]+$/.test(name);

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * GGPoker headers carry a time with no zone, as in "2026/11/27 20:14:36". It
 * is read and written as UTC. Which zone GGPoker means is not confirmed.
 */
export function parseTime(text: string): string | null {
	const m = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(text);
	if (!m) return null;
	const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
	const utc = Date.UTC(y, mo - 1, d, h, mi, s);
	const date = new Date(utc);
	// Reject dates that roll over, such as 2026/02/30.
	if (date.getUTCDate() !== d || date.getUTCHours() !== h) return null;
	return date.toISOString();
}

export function formatTime(iso: string): string {
	const d = new Date(Date.parse(iso));
	return `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

// GGPoker's rank words, from 47,676 real GGPoker cash hands (2023 and 2024):
// "Twos" and "Treys", "Ace-High", "Kings-High Straight", "King High Flush",
// "Sevens Full over Jacks", "Jack-High Straight Flush", "Royal Flush".
const NAMES = [
	"Two",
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
	"Twos",
	"Treys",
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

/**
 * GGPoker's words for an evaluated hand value (see evaluator/evaluate.ts for
 * the layout: category in bits 20+, then ranks as nibbles from bit 16 down).
 * These are the words of GGPoker files up to 2024, which is also what the
 * GGPoker file GTO Wizard accepted uses; newer files write "a pair of Kings".
 */
export function describeHand(value: number): string {
	const first = (value >> 16) & 15;
	const second = (value >> 12) & 15;
	switch (value >> 20) {
		case 0:
			return `${NAMES[first]}-High`;
		case 1:
			return `Pair of ${PLURALS[first]}`;
		case 2:
			return `Pair of ${PLURALS[first]} and Pair of ${PLURALS[second]}`;
		case 3:
			return `Three ${PLURALS[first]}`;
		case 4:
			return `${PLURALS[first]}-High Straight`;
		case 5:
			return `${NAMES[first]} High Flush`;
		case 6:
			return `${PLURALS[first]} Full over ${PLURALS[second]}`;
		case 7:
			return `Four ${PLURALS[first]}`;
		default:
			return first === 12
				? "Royal Flush"
				: `${NAMES[first]}-High Straight Flush`;
	}
}
