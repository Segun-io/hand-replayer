import { useConvex } from "convex/react";
import {
	type ComponentType,
	type ReactNode,
	type Ref,
	useEffect,
	useId,
	useState,
} from "react";
import { useHoldsHands } from "./saved-storage";
import { label } from "./ui";

/**
 * The hands this browser has saved, under the start screen's two choices
 * (issue #102; docs/design/replayer.md, "The hands this browser has saved").
 *
 * Nothing is drawn on the server, which can't know the browser's storage, nor
 * in an app with no backend, where nothing can be saved: the section appears
 * when the page comes alive, as the list or as the empty state, never one
 * after the other.
 *
 * A browser that holds no hand gets the empty state from here and loads
 * nothing more. The list (`saved-list.tsx`: its rows, the reads of the
 * server, the delete dialog) is loaded only for a browser that holds a hand,
 * and the section is drawn when it has come, in the same one step. Once the
 * list is on the page it stays, also when its last hand goes: it then draws
 * the empty state itself, and holds the focus a delete left on its heading.
 */
export function SavedHands() {
	// `useConvex` is the one Convex hook that doesn't throw without a client.
	const convex = useConvex();
	const holds = useHoldsHands();
	const [wanted, setWanted] = useState(false);
	if (holds && !wanted) setWanted(true);
	const [List, setList] = useState<ComponentType<{ url: string }> | null>(null);
	useEffect(() => {
		if (!wanted) return;
		let live = true;
		import("./saved-list").then(
			(loaded) => {
				// A component is kept as it is, not called as an updater.
				if (live) setList(() => loaded.SavedList);
			},
			() => {
				// The list's script didn't come: the two choices stand without it,
				// as before the page's script ran.
			},
		);
		return () => {
			live = false;
		};
	}, [wanted]);
	if (!convex || holds === null) return null;
	if (!wanted) return <SavedSection hands={0} />;
	return List && <List url={convex.url} />;
}

/** The section's frame: its heading, the sentence that says whose list it is. */
export function SavedSection(props: {
	/** How many hands the list has. */
	hands: number;
	headingRef?: Ref<HTMLHeadingElement>;
	children?: ReactNode;
}) {
	const heading = useId();
	return (
		<section
			aria-labelledby={heading}
			data-saved={props.hands ? "list" : "empty"}
			className="flex flex-col"
		>
			<h2
				id={heading}
				ref={props.headingRef}
				tabIndex={-1}
				className={`${label} outline-none`}
			>
				Saved hands
			</h2>
			<p className="mt-2 text-[15px] leading-[1.4] text-muted-foreground">
				{props.hands
					? "Kept in this browser only. Clearing its site data, or using another browser or device, loses this list and the way to edit or delete these hands. The hands stay, and their links still work."
					: "A hand you save is listed here, to open, edit or delete later. The list is kept in this browser only: clearing its site data, or using another browser or device, loses the list, not the hands."}
			</p>
			{props.children}
		</section>
	);
}
