/**
 * A new tournament's id (issue #168): `9` and nine random digits, made in the
 * browser. It is the form the exporters give a number they make up, beside
 * the 8 to 10 digits the sites' own ids have. Being all digits, it is written
 * into an export as it is, and importing that text gives it back, so the
 * hands of one tournament export under one number. It is never shown or
 * asked for.
 */
export function newTournamentId(): string {
	// 4,000,000,000 is the largest multiple of 10^9 a 32-bit number holds:
	// a draw above it is drawn again, so every nine digits are as likely.
	const draw = new Uint32Array(1);
	do crypto.getRandomValues(draw);
	while (draw[0] >= 4_000_000_000);
	return `9${String(draw[0] % 1_000_000_000).padStart(9, "0")}`;
}
