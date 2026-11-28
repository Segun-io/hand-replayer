/**
 * Colours of the table, named by role. Every text pairing these produce is
 * listed with its contrast ratio in `theme.test.ts`.
 */
export interface TableTheme {
	name: string;
	/** Canvas background, behind the table and under the overlay bands. */
	bg: string;
	felt: string;
	/** The line drawn just inside the felt edge and around empty board slots. */
	feltLine: string;
	rail: string;
	/** Surface of seat plates, the pot tag and the note bubble. */
	plate: string;
	plateBorder: string;
	text: string;
	muted: string;
	accent: string;
	onAccent: string;
	danger: string;
	onDanger: string;
	/** Surface of action tags and bet amounts. */
	tag: string;
	cardFace: string;
	cardBorder: string;
	cardBack: string;
	cardBackLine: string;
	suits: { s: string; h: string; d: string; c: string };
	chip: string;
	chipMark: string;
	/** Hard offset shadow under cards, chips and plates. */
	shadow: string;
}

const suits = { s: "#15191A", h: "#C92A37", d: "#1F5FC4", c: "#177A3E" };

export const darkTheme: TableTheme = {
	name: "dark",
	bg: "#0E1311",
	felt: "#1D4D3D",
	feltLine: "#2E6351",
	rail: "#27332D",
	plate: "#141A17",
	plateBorder: "#3A4840",
	text: "#F4F0E7",
	muted: "#A7B2A9",
	accent: "#F2B33D",
	onAccent: "#1A1408",
	danger: "#C8372F",
	onDanger: "#FFFFFF",
	tag: "#2B3731",
	cardFace: "#FAF8F2",
	cardBorder: "#0E1311",
	cardBack: "#36507F",
	cardBackLine: "#7E97C6",
	suits,
	chip: "#F4F0E7",
	chipMark: "#C8372F",
	shadow: "#0A0E0C",
};

export const lightTheme: TableTheme = {
	name: "light",
	bg: "#F3F0E8",
	felt: "#CFE4D6",
	feltLine: "#A9CBB7",
	rail: "#8FB7A0",
	plate: "#FFFFFF",
	plateBorder: "#18201C",
	text: "#18201C",
	muted: "#56615A",
	accent: "#B4530A",
	onAccent: "#FFFFFF",
	danger: "#C8372F",
	onDanger: "#FFFFFF",
	tag: "#E6E2D6",
	cardFace: "#FFFFFF",
	cardBorder: "#18201C",
	cardBack: "#36507F",
	cardBackLine: "#9DB2D9",
	suits,
	chip: "#FFFFFF",
	chipMark: "#C8372F",
	shadow: "#18201C",
};

export const themes = { dark: darkTheme, light: lightTheme } as const;
export type ThemeName = keyof typeof themes;

/** WCAG relative luminance of a `#RRGGBB` colour. */
function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two `#RRGGBB` colours, from 1 to 21. */
export function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}
