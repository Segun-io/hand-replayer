import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import { qrPath } from "./qr-code";

/** The four modules of blank border the QR standard asks for. */
const QUIET = 4;

/** Draws the path's squares, `scale` pixels each, as RGBA, and reads it back. */
function decode(text: string, scale = 4) {
	const { size, path } = qrPath(text);
	const width = size * scale;
	const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
	for (const [, x, y] of path.matchAll(/M(\d+) (\d+)h1v1h-1z/g))
		for (let dy = 0; dy < scale; dy++)
			for (let dx = 0; dx < scale; dx++) {
				const i =
					((Number(y) * scale + dy) * width + Number(x) * scale + dx) * 4;
				pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
			}
	return { size, path, read: jsQR(pixels, width, width)?.data };
}

describe("qrPath", () => {
	it("encodes a hand's link so that a reader gets the link back", () => {
		const link =
			"https://hand-replayer-web.segun.workers.dev/h/AbCdEfGh12345678";
		expect(decode(link).read).toBe(link);
	});

	it("leaves the quiet zone empty on every side", () => {
		const { size, path } = decode("http://127.0.0.1:5173/h/0123456789abcdef");
		for (const [, x, y] of path.matchAll(/M(\d+) (\d+)h1v1h-1z/g))
			for (const at of [Number(x), Number(y)]) {
				expect(at).toBeGreaterThanOrEqual(QUIET);
				expect(at).toBeLessThan(size - QUIET);
			}
	});
});
