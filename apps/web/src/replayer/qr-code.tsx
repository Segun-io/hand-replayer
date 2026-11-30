import { encode } from "uqr";

/** The quiet zone round the code, in modules: the 4 the QR standard asks for. */
export const QUIET_ZONE = 4;

/**
 * A QR code of `text` as one SVG path: a square of `size` modules, the quiet
 * zone included, with a 1×1 square for each dark module. Made in the browser
 * by `uqr`, which has no dependencies and makes no request (issue #158).
 */
export function qrPath(text: string) {
	const { size, data } = encode(text, { ecc: "M", border: QUIET_ZONE });
	let path = "";
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) if (data[y][x]) path += `M${x} ${y}h1v1h-1z`;
	return { size, path };
}

/**
 * The QR code of a link, for a phone's camera. Dark modules on a light
 * square in both themes, since not every reader scans a code drawn light on
 * dark: the page's foreground on its background in the light theme, and the
 * other way round in the dark one, so both are the theme's own colours.
 */
export function QrCode(props: { text: string; label: string }) {
	const { size, path } = qrPath(props.text);
	return (
		<svg
			role="img"
			aria-label={props.label}
			viewBox={`0 0 ${size} ${size}`}
			shapeRendering="crispEdges"
			className="size-40 shrink-0 bg-foreground text-background light:bg-background light:text-foreground"
		>
			<path d={path} fill="currentColor" />
		</svg>
	);
}
