import type { ThemeName } from "@hand-replayer/table";
import { useSyncExternalStore } from "react";

/**
 * The page's theme (issue #103; docs/design/replayer.md, "Theme"). The page
 * is dark unless `<html>` has the class `light`, and that class is the one
 * place the theme is kept while the page is open: the script below puts it
 * there before the first paint, `setTheme` changes it, and `usePageTheme`
 * reads it. The system's light or dark setting chooses nothing.
 */

/** Where the choice is kept in this browser: `light` or `dark`. */
export const THEME_KEY = "hand-replayer.theme";

/**
 * Runs in the document's `<head>`, before the body is parsed, so the first
 * paint is in the chosen theme. A saved choice of `light` makes the page
 * light; nothing stored, anything else, or storage the browser refuses,
 * leaves it dark, which needs no class. `/embed/<id>` reads no stored
 * choice: the site that embeds it asks for light with `?theme=light`.
 */
export const themeScript = `(function(){try{var l=location,t=l.pathname.indexOf("/embed/")===0?new URLSearchParams(l.search).get("theme"):localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="light")document.documentElement.classList.add("light")}catch(e){}})()`;

const listeners = new Set<() => void>();
const subscribe = (changed: () => void) => {
	listeners.add(changed);
	return () => listeners.delete(changed);
};
/** The theme the page is in right now. In the browser only. */
export const pageTheme = (): ThemeName =>
	document.documentElement.classList.contains("light") ? "light" : "dark";
// What the server renders with: it can't know the choice. Nothing it draws
// depends on the theme (the canvas is drawn in the browser), and the page
// reads the real one as soon as it hydrates.
const onServer = (): ThemeName => "dark";

/** The theme the page is in. What reads it is drawn again when it changes. */
export function usePageTheme(): ThemeName {
	return useSyncExternalStore(subscribe, pageTheme, onServer);
}

/**
 * Switches the page to the theme and keeps the choice for the next visit.
 * Where the browser refuses storage the page still switches, for this visit.
 */
export function setTheme(theme: ThemeName) {
	// The whole page changes in one frame: without this, what has a colour
	// transition (the kit's buttons) would fade after the rest had switched.
	const still = document.createElement("style");
	still.textContent = "*,*::before,*::after{transition:none!important}";
	document.head.append(still);
	document.documentElement.classList.toggle("light", theme === "light");
	// Reading a computed style makes the new colours land while transitions
	// are off, so that taking the rule away starts none.
	void getComputedStyle(document.documentElement).colorScheme;
	still.remove();
	try {
		localStorage.setItem(THEME_KEY, theme);
	} catch {
		// Storage is blocked or full: the choice lasts as long as the page.
	}
	for (const changed of listeners) changed();
}

/** Switches to the other theme. */
export function toggleTheme() {
	setTheme(pageTheme() === "light" ? "dark" : "light");
}
