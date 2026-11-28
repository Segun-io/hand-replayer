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
		className?: string;
	} & Omit<ComponentProps<"input">, "value" | "id" | "className">,
) {
	const { place, problem, hint, amount, onValue, className, ...input } = props;
	const id = placeId(place);
	const note = problem ?? hint;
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
				aria-invalid={problem ? true : undefined}
				aria-describedby={note ? `${id}-note` : undefined}
				className={`${field} ${invalid} h-11 w-full min-w-0 px-3 text-sm font-semibold disabled:opacity-50 ${amount ? "tabular-nums" : ""}`}
				onChange={(event) => onValue(event.target.value)}
			/>
			{problem ? (
				<ProblemText id={`${id}-note`}>{problem}</ProblemText>
			) : hint ? (
				<p
					id={`${id}-note`}
					className="text-[15px] leading-[1.4] text-muted-foreground"
				>
					{hint}
				</p>
			) : null}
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
 * One choice of a few, drawn as the replayer's street tabs: equal widths,
 * joined by hairlines, the chosen one raised with an accent bar. They are
 * radio buttons, so the arrow keys move the choice.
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
	className?: string;
}) {
	return (
		<fieldset
			className={`flex min-w-0 flex-col gap-1 ${props.className ?? ""}`}
		>
			<legend className={props.labelled ? `${label} mb-1` : "sr-only"}>
				{props.legend}
			</legend>
			<div
				className="grid border border-input bg-card"
				style={{
					gridTemplateColumns: `repeat(${props.options.length}, minmax(0, 1fr))`,
				}}
			>
				{props.options.map((option) => (
					<label
						key={option.value}
						title={option.title}
						className="relative flex h-[42px] cursor-pointer items-center justify-center border-l border-border px-2 text-sm font-semibold whitespace-nowrap text-muted-foreground first:border-l-0 hover:bg-muted has-checked:bg-muted has-checked:text-foreground has-checked:after:absolute has-checked:after:inset-x-0 has-checked:after:bottom-0 has-checked:after:h-[3px] has-checked:after:bg-primary has-focus-visible:z-10 has-focus-visible:outline-solid has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
					>
						{/* Over the whole label, so a click and the keys reach it. */}
						<input
							type="radio"
							name={props.name}
							className="absolute inset-0 cursor-pointer opacity-0"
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
