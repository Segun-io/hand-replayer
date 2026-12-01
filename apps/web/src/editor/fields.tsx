import type { ComponentProps, ReactNode } from "react";
import { field, label } from "@/replayer/ui";

/** The id of the element a problem belongs to (see `Place` in the model). */
export const placeId = (id: string) => `editor-${id}`;

/** A problem under its field: the words, beside a danger bar. */
export function ProblemText(props: { id?: string; children: ReactNode }) {
	return (
		<p
			id={props.id}
			className="border-l-4 border-destructive pl-2 text-[15px] leading-[1.4]"
		>
			{props.children}
		</p>
	);
}

const invalid = "aria-invalid:border-2 aria-invalid:border-destructive";

/** A label over a text input, with a hint or the field's problem under it. */
export function TextField(
	props: {
		/** The place id problems point to. */
		place: string;
		label: string;
		value: string;
		onValue: (value: string) => void;
		problem?: string;
		hint?: string;
		/** Amounts: a numeric keyboard and tabular figures. */
		amount?: boolean;
		/**
		 * The value was filled in, not typed: a dashed edge, and the hint, which
		 * says how, is a status a screen reader hears when it appears.
		 */
		filled?: boolean;
		className?: string;
	} & Omit<ComponentProps<"input">, "value" | "id" | "className">,
) {
	const { place, problem, hint, amount, filled, onValue, className, ...input } =
		props;
	const id = placeId(place);
	const note = problem ?? hint;
	const hintText = !problem && hint && (
		<p
			id={`${id}-note`}
			className="text-[15px] leading-[1.4] text-muted-foreground"
		>
			{hint}
		</p>
	);
	return (
		<div className={`flex min-w-0 flex-col gap-1 ${className ?? ""}`}>
			<label htmlFor={id} className={label}>
				{props.label}
			</label>
			<input
				type="text"
				autoComplete="off"
				spellCheck={false}
				inputMode={amount ? "decimal" : undefined}
				{...input}
				id={id}
				data-filled={filled ? "" : undefined}
				aria-invalid={problem ? true : undefined}
				aria-describedby={note ? `${id}-note` : undefined}
				className={`${field} ${invalid} h-11 w-full min-w-0 px-3 text-sm font-semibold disabled:opacity-50 data-filled:border-dashed ${amount ? "tabular-nums" : ""}`}
				onChange={(event) => onValue(event.target.value)}
			/>
			{problem && <ProblemText id={`${id}-note`}>{problem}</ProblemText>}
			{filled === undefined ? (
				hintText
			) : (
				// Always there, so that what appears in it is heard. It has no box
				// of its own, so empty it takes no room.
				<div aria-live="polite" className="contents">
					{hintText}
				</div>
			)}
		</div>
	);
}

/**
 * "More settings": a disclosure over fields most hands don't need. Closed,
 * its row says what it holds (`line`), so that nothing set is hidden without
 * a sign. `held` keeps it open while a problem is inside it. Whether it is
 * open is the page's to know: it is no part of the hand.
 */
export function MoreSettings(props: {
	/** The id of the fields' box. */
	id: string;
	/** Which one, after "More settings" in its name: "for the blinds". */
	of: string;
	open: boolean;
	onOpen: (open: boolean) => void;
	/** A problem is inside: it is open, and can't be closed. */
	held: boolean;
	/** The names of the settings inside, for when none of them is set. */
	names: string;
	/** What is set inside, in words. */
	set: readonly string[];
	children: ReactNode;
}) {
	const { id, held } = props;
	const open = props.open || held;
	const line = held
		? "Stays open while a setting here has a problem."
		: open
			? null
			: props.set.length
				? `Set: ${props.set.join(", ")}`
				: props.names;
	const dim = held ? "opacity-50" : "";
	return (
		<div className="flex flex-col gap-3" data-more={id}>
			<button
				type="button"
				aria-expanded={open}
				aria-controls={id}
				aria-labelledby={`${id}-name`}
				aria-describedby={line ? `${id}-line` : undefined}
				aria-disabled={held ? true : undefined}
				className={`-mx-2 flex min-h-11 items-start gap-2 px-2 py-3 text-left outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${held ? "cursor-default" : "cursor-pointer hover:bg-muted active:translate-y-px"}`}
				onClick={() => {
					if (!held) props.onOpen(!open);
				}}
			>
				<svg
					aria-hidden="true"
					width="16"
					height="16"
					viewBox="0 0 16 16"
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
					className={`mt-0.5 shrink-0 ${open ? "rotate-90" : ""} ${dim}`}
				>
					<path d="M6 3.5l4.5 4.5L6 12.5" />
				</svg>
				<span className="flex min-w-0 flex-col gap-0.5">
					<span id={`${id}-name`} className={`text-sm font-semibold ${dim}`}>
						More settings<span className="sr-only"> {props.of}</span>
					</span>
					{line && (
						<span
							id={`${id}-line`}
							data-more-line
							className={`text-[15px] leading-[1.4] ${props.set.length && !held ? "text-foreground" : "text-muted-foreground"}`}
						>
							{line}
						</span>
					)}
				</span>
			</button>
			<div
				id={id}
				className={open ? "grid grid-cols-2 gap-x-2 gap-y-3" : "hidden"}
			>
				{open && props.children}
			</div>
		</div>
	);
}

/** A label over a native select. */
export function SelectField(props: {
	place: string;
	label: string;
	value: string;
	onValue: (value: string) => void;
	options: readonly { value: string; label: string }[];
	problem?: string;
	className?: string;
}) {
	const id = placeId(props.place);
	return (
		<div className={`flex min-w-0 flex-col gap-1 ${props.className ?? ""}`}>
			<label htmlFor={id} className={label}>
				{props.label}
			</label>
			<select
				id={id}
				aria-invalid={props.problem ? true : undefined}
				aria-describedby={props.problem ? `${id}-note` : undefined}
				className={`${field} ${invalid} h-11 w-full min-w-0 px-3 text-sm font-semibold`}
				value={props.value}
				onChange={(event) => props.onValue(event.target.value)}
			>
				{props.options.map((option) => (
					<option key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</select>
			{props.problem && (
				<ProblemText id={`${id}-note`}>{props.problem}</ProblemText>
			)}
		</div>
	);
}

/**
 * One choice of a few: radio buttons drawn joined in a row, so the arrow keys
 * move the choice. The chosen one has the raised fill and an inner edge in
 * the text colour; the accent bar is the tabs' alone (editor brief, "Three
 * levels of choice"). In forced colours, where a shadow is not drawn, the
 * chosen one takes the system's Highlight fill and HighlightText.
 *
 * - `field` (the default): a field of the form, 44px tall, its options at
 *   control level. `fit` sizes it to its options instead of the width.
 * - `small`: a lighter, secondary choice, 32px tall with its label beside it
 *   on the same line, its options at label level. Each option still takes a
 *   44px tall press.
 */
export function Segmented<T extends string>(props: {
	/** Names the group for a screen reader. */
	legend: string;
	/** Shows the legend as the group's label. */
	labelled?: boolean;
	name: string;
	value: T | null;
	onValue: (value: T) => void;
	options: readonly { value: T; label: string; title?: string }[];
	size?: "field" | "small";
	/** As wide as its options, not the whole width (a `field`; `small` always is). */
	fit?: boolean;
	className?: string;
}) {
	const small = props.size === "small";
	return (
		<fieldset
			className={`min-w-0 ${small ? "flow-root" : "flex flex-col gap-1"} ${props.className ?? ""}`}
		>
			<legend
				className={
					!props.labelled
						? "sr-only"
						: small
							? `${label} float-left mr-3 flex h-8 items-center`
							: `${label} mb-1`
				}
			>
				{props.legend}
			</legend>
			<div
				className={`grid border border-input ${small ? "w-fit" : `bg-card ${props.fit ? "w-fit" : ""}`}`}
				style={{
					gridTemplateColumns: `repeat(${props.options.length}, minmax(0, 1fr))`,
				}}
			>
				{props.options.map((option) => (
					<label
						key={option.value}
						title={option.title}
						className={`relative flex cursor-pointer items-center justify-center border-l border-input whitespace-nowrap text-muted-foreground first:border-l-0 hover:bg-muted hover:text-foreground has-checked:bg-muted has-checked:text-foreground has-focus-visible:z-10 has-focus-visible:outline-solid has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring forced-colors:has-checked:border-[color:CanvasText] forced-colors:has-checked:bg-[color:Highlight] forced-colors:has-checked:text-[color:HighlightText] forced-colors:has-checked:shadow-none forced-colors:has-checked:forced-color-adjust-none forced-colors:has-focus-visible:outline-[color:CanvasText] ${
							small
								? "h-[30px] px-3 text-xs font-semibold tracking-[0.06em] uppercase has-checked:shadow-[inset_0_0_0_1px_var(--foreground)]"
								: "h-[42px] px-4 text-sm font-semibold has-checked:shadow-[inset_0_0_0_2px_var(--foreground)]"
						}`}
					>
						{/*
						 * Over the whole label, so a click and the keys reach it, and
						 * past it above and below to a 44px press: 1px over the
						 * group's edge for a field, 7px for a small one.
						 */}
						<input
							type="radio"
							name={props.name}
							className={`absolute inset-x-0 cursor-pointer opacity-0 ${small ? "-inset-y-[7px]" : "-inset-y-px"}`}
							checked={props.value === option.value}
							onChange={() => props.onValue(option.value)}
						/>
						{option.label}
					</label>
				))}
			</div>
		</fieldset>
	);
}

/** A section of a form, under a title at the label level. */
export function Section(props: {
	title: string;
	/** The place id problems of the whole section point to. */
	place?: string;
	children: ReactNode;
}) {
	return (
		<section className="flex flex-col gap-3">
			<h2
				id={props.place ? placeId(props.place) : undefined}
				tabIndex={props.place ? -1 : undefined}
				className={`${label} border-b border-border pb-1 outline-none`}
			>
				{props.title}
			</h2>
			{props.children}
		</section>
	);
}
