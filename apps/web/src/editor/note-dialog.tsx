import { Button } from "@hand-replayer/ui/components/button";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@hand-replayer/ui/components/dialog";
import { useId } from "react";
import { NoteField } from "./actions";
import type { Draft } from "./model";

/** "Add note" and "Edit note": a speech bubble with lines in it. */
export const NoteIcon = () => (
	<svg
		aria-hidden="true"
		width="16"
		height="16"
		viewBox="0 0 16 16"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.5"
	>
		<path d="M2 2.5h12v8.5H8l-3.5 3v-3H2z" strokeLinejoin="round" />
		<path d="M4.75 5.75h6.5M4.75 8.25h4" />
	</svg>
);

/** What the preview's note button stands for on the step on screen. */
export type NoteTarget =
	/**
	 * A player's action: its index in `draft.actions`, the preview's step
	 * that shows it, and its row's words.
	 */
	| { index: number; step: number; text: string }
	/** Any other step (the deal, a street, the showdown, the award). */
	| null;

/**
 * The preview's "Add note" or "Edit note", beside the step controls: it
 * opens the note of the action on the step on screen. On a step that is no
 * player's action it is disabled, keeps its place in the tab order and says
 * why in its description and on hover.
 */
export function NoteButton(props: {
	target: NoteTarget;
	/** The action on screen has a note. */
	noted: boolean;
	onOpen: () => void;
}) {
	const why = useId();
	const off = props.target === null;
	return (
		<>
			<Button
				variant="outline"
				size="touch"
				disabled={off}
				focusableWhenDisabled
				aria-describedby={off ? why : undefined}
				title={off ? NOT_AN_ACTION : undefined}
				className="data-disabled:opacity-50"
				onClick={props.onOpen}
			>
				<NoteIcon />
				{props.noted && !off ? "Edit note" : "Add note"}
			</Button>
			<span id={why} hidden>
				{NOT_AN_ACTION}
			</span>
		</>
	);
}

const NOT_AN_ACTION =
	"Notes go on a player's action. Step to one to add a note.";

/**
 * The note of one action, opened from the preview: the action editor's note
 * field, which writes the note into the hand as it is typed, and "Done".
 * Emptied, the action has no note.
 */
export function NoteDialog(props: {
	/** The action whose note is open, or `null` when the dialog is closed. */
	target: NoteTarget;
	/** The action had a note when the dialog opened. */
	editing: boolean;
	draft: Draft;
	change: (change: (draft: Draft) => Draft) => void;
	onClose: () => void;
}) {
	const { target } = props;
	const fieldId = useId();
	return (
		<Dialog
			open={target !== null}
			onOpenChange={(open) => !open && props.onClose()}
		>
			<DialogContent
				initialFocus={() => document.getElementById(fieldId)}
				data-note-dialog
			>
				{target && (
					<>
						<DialogHeader>
							<DialogTitle>
								{props.editing ? "Edit note" : "Add note"}
							</DialogTitle>
							<DialogDescription>On “{target.text}”.</DialogDescription>
						</DialogHeader>
						<NoteField
							key={target.index}
							id={fieldId}
							draft={props.draft}
							change={props.change}
							index={target.index}
						/>
						<DialogFooter>
							<DialogClose render={<Button size="touch" />}>Done</DialogClose>
						</DialogFooter>
					</>
				)}
			</DialogContent>
		</Dialog>
	);
}
