import { describe, expect, it } from "vitest";
import { THEME_KEY, themeScript } from "./theme";

/**
 * Runs the script that the document's head carries, in a page at `url` with
 * `storage` as its localStorage (or storage the browser refuses), and gives
 * the classes it put on `<html>`.
 */
function classesAfter(
	url: string,
	storage: Record<string, string> | "blocked",
) {
	const { pathname, search } = new URL(url, "https://example.test");
	const classes: string[] = [];
	const document = {
		documentElement: {
			classList: { add: (name: string) => classes.push(name) },
		},
	};
	const localStorage =
		storage === "blocked"
			? {
					getItem() {
						throw new DOMException("Access is denied.", "SecurityError");
					},
				}
			: { getItem: (key: string) => storage[key] ?? null };
	new Function("location", "document", "localStorage", themeScript)(
		{ pathname, search },
		document,
		localStorage,
	);
	return classes;
}

describe("the script in the document's head", () => {
	it("leaves the page dark when nothing is stored", () => {
		expect(classesAfter("/", {})).toEqual([]);
		expect(classesAfter("/h/abc/edit", {})).toEqual([]);
	});

	it("makes the page light when light was chosen, on every page", () => {
		for (const path of ["/", "/new", "/h/abc", "/h/abc/edit"])
			expect(classesAfter(path, { [THEME_KEY]: "light" })).toEqual(["light"]);
	});

	it("takes only `light` for light", () => {
		for (const value of ["dark", "LIGHT", "", "system", "true"])
			expect(classesAfter("/", { [THEME_KEY]: value })).toEqual([]);
	});

	it("leaves the page dark, and throws nothing, where storage is refused", () => {
		expect(classesAfter("/", "blocked")).toEqual([]);
	});

	it("gives the embed the theme its address asks for, never the stored one", () => {
		const light = { [THEME_KEY]: "light" };
		expect(classesAfter("/embed/abc", light)).toEqual([]);
		expect(classesAfter("/embed/abc?theme=dark", light)).toEqual([]);
		expect(classesAfter("/embed/abc?theme=light", {})).toEqual(["light"]);
		expect(classesAfter("/embed/abc?names=1&theme=light", {})).toEqual([
			"light",
		]);
		expect(classesAfter("/embed/abc?theme=light", "blocked")).toEqual([
			"light",
		]);
		// A page's own address never chooses.
		expect(classesAfter("/h/abc?theme=light", {})).toEqual([]);
	});
});
