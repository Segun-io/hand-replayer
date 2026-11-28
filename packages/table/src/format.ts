export type Units = "chips" | "bb";

export interface AmountContext {
	/** The big blind, in the record's minor units. */
	bb: number;
	/** `"chips"` for tournament chips, otherwise a currency code such as `"USD"`. */
	currency: string;
}

const symbols: Record<string, string> = {
	USD: "$",
	EUR: "€",
	GBP: "£",
	CAD: "C$",
	AUD: "A$",
};

/** Groups the digits of a whole number in threes: 1250000 gives "1,250,000". */
function group(whole: number): string {
	return String(whole).replace(/\B(?=(\d{3})+$)/g, ",");
}

/**
 * Formats an amount held in minor units, without `Intl`, so the text is the
 * same in every browser. In big blinds it gives `12.5 BB` (at most two
 * decimals). Otherwise chips give `1,250` and a currency gives major units
 * with two decimals: `$3.40`, or `3.40 INR` when there is no symbol.
 */
export function formatAmount(
	amount: number,
	context: AmountContext,
	units: Units = "chips",
): string {
	const sign = amount < 0 ? "-" : "";
	const abs = Math.abs(amount);
	if (units === "bb") {
		const hundredths = Math.round((abs * 100) / context.bb);
		const fraction = String(hundredths % 100)
			.padStart(2, "0")
			.replace(/0+$/, "");
		return `${sign}${group(Math.floor(hundredths / 100))}${fraction ? `.${fraction}` : ""} BB`;
	}
	if (context.currency.toLowerCase() === "chips")
		return `${sign}${group(Math.round(abs))}`;
	const cents = Math.round(abs);
	const value = `${group(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`;
	const symbol = symbols[context.currency.toUpperCase()];
	return symbol
		? `${sign}${symbol}${value}`
		: `${sign}${value} ${context.currency}`;
}
