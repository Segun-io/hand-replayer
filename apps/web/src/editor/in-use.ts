import { useEffect, useRef } from "react";

/**
 * What a person does on the page: a key, a pointer, typing, scrolling, and a
 * press that comes as a click alone (assistive software may press that way).
 */
const INPUT = ["keydown", "pointerdown", "click", "input", "wheel"] as const;

/**
 * Counts the input that has reached the page since the component mounted:
 * every key, pointer press, click, change to a field and turn of the wheel, in the
 * page or in a dialog over it. The editor is "in use" from the first one
 * (`docs/design/editor.md`, "In use"), so nothing it does by itself may then
 * replace what is on screen.
 */
export function useInputCount() {
	const count = useRef(0);
	useEffect(() => {
		const bump = () => {
			count.current += 1;
		};
		const options = { capture: true, passive: true };
		for (const type of INPUT) document.addEventListener(type, bump, options);
		return () => {
			for (const type of INPUT)
				document.removeEventListener(type, bump, options);
		};
	}, []);
	return count;
}

/** Whether anything on the page has focus: a field, a button, a dialog. */
export function focusTaken() {
	const active = document.activeElement;
	return (
		active !== null &&
		active !== document.body &&
		active !== document.documentElement
	);
}
