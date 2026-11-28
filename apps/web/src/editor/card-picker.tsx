import type { Card } from "@hand-replayer/engine";
import { Button } from "@hand-replayer/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@hand-replayer/ui/components/dialog";
import { useState } from "react";
import { SUIT_NAMES, SUIT_SIGNS, type Suit } from "@/replayer/hand-text";
import { cardName, label } from "@/replayer/ui";

const RANKS = [..."AKQJT98765432"];
const SUITS: Suit[] = ["s", "h", "d", "c"];
const SUIT_COLOURS: Record<Suit, string> = {
	s: "text-suit-s",
	h: "text-suit-h",
	d: "text-suit-d",
	c: "text-suit-c",
};

/** What the picker is asked for. */
export interface PickerRequest {
	title: string;
	description: string;
	/** 2 for a hand, 3 for a flop, 1 for a turn or river. */
	slots: number;
	/** What the slots hold when the picker opens. */
	value: readonly (Card | null)[];
	/** Cards somewhere else in the hand, which can't be picked again. */
	used: ReadonlySet<Card>;
	/** A hand's cards may be cleared: all slots empty is an answer too. */
	mayBeEmpty?: boolean;
	confirm: string;
	onConfirm: (cards: Card[]) => void;
}

/**
 * The card picker, in a dialog: a row of slots over the 52 cards. A card
 * that is already in the hand is disabled, which is how duplicates are
 * blocked.
 */
export function CardPicker(props: {
	request: PickerRequest | null;
	onClose: () => void;
}) {
	const { request } = props;
	return (
		<Dialog
			open={request !== null}
			onOpenChange={(open) => !open && props.onClose()}
		>
			<DialogContent className="gap-3">
				{request && <Picker request={request} onClose={props.onClose} />}
			</DialogContent>
		</Dialog>
	);
}

function Picker(props: { request: PickerRequest; onClose: () => void }) {
	const { request } = props;
	const [picks, setPicks] = useState<(Card | null)[]>(() =>
		Array.from({ length: request.slots }, (_, i) => request.value[i] ?? null),
	);
	const firstEmpty = (cards: (Card | null)[]) => {
		const at = cards.indexOf(null);
		return at === -1 ? cards.length - 1 : at;
	};
	const [current, setCurrent] = useState(() => firstEmpty(picks));
	const filled = picks.filter(Boolean).length;
	const complete =
		filled === picks.length || (filled === 0 && !!request.mayBeEmpty);

	const pick = (card: Card) => {
		const held = picks.indexOf(card);
		// A card in a slot is put back; any other fills the current slot.
		const next = picks.map((p, i) =>
			held === -1 ? (i === current ? card : p) : i === held ? null : p,
		);
		setPicks(next);
		setCurrent(held === -1 ? firstEmpty(next) : held);
	};

	return (
		<form
			className="contents"
			onSubmit={(event) => {
				event.preventDefault();
				if (!complete) return;
				request.onConfirm(picks.filter((p): p is Card => p !== null));
				props.onClose();
			}}
		>
			<DialogHeader>
				<DialogTitle>{request.title}</DialogTitle>
				<DialogDescription>{request.description}</DialogDescription>
			</DialogHeader>

			<div className="flex items-center gap-2">
				{picks.map((card, i) => (
					<button
						// The slots never change places.
						// biome-ignore lint/suspicious/noArrayIndexKey: see above.
						key={i}
						type="button"
						aria-label={`Card ${i + 1}: ${card ? cardName(card) : "empty"}`}
						aria-current={i === current ? "true" : undefined}
						className={`flex h-14 w-11 items-center justify-center border text-[17px] leading-none font-bold outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
							card
								? `border-card-edge bg-card-face ${SUIT_COLOURS[card[1] as Suit]}`
								: "border-dashed border-input bg-background text-muted-foreground"
						} ${i === current ? "outline-solid outline-2 outline-offset-2 outline-ring" : ""}`}
						onClick={() => setCurrent(i)}
					>
						{card ? (
							<>
								{card[0] === "T" ? "10" : card[0]}
								{SUIT_SIGNS[card[1] as Suit]}
							</>
						) : (
							"?"
						)}
					</button>
				))}
				<Button
					type="button"
					variant="ghost"
					size="touch"
					className="ml-auto"
					disabled={filled === 0}
					onClick={() => {
						setPicks(picks.map(() => null));
						setCurrent(0);
					}}
				>
					Clear
				</Button>
			</div>

			<div className="flex flex-col gap-1.5">
				{SUITS.map((suit) => (
					// biome-ignore lint/a11y/useSemanticElements: a fieldset can't be a grid row here.
					<div
						key={suit}
						role="group"
						aria-label={SUIT_NAMES[suit]}
						className="grid grid-cols-7 gap-0.5 sm:grid-cols-13"
					>
						{RANKS.map((rank) => {
							const card = `${rank}${suit}` as Card;
							const held = picks.includes(card);
							const taken = request.used.has(card) && !held;
							return (
								<button
									key={card}
									type="button"
									data-card={card}
									disabled={taken}
									aria-pressed={held}
									aria-label={
										taken
											? `${cardName(card)}, already in the hand`
											: cardName(card)
									}
									className={`flex h-11 min-w-0 items-center justify-center border border-card-edge bg-card-face text-[15px] leading-none font-bold outline-none focus-visible:z-10 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-pressed:z-10 aria-pressed:outline-solid aria-pressed:outline-2 aria-pressed:outline-offset-1 aria-pressed:outline-ring ${SUIT_COLOURS[suit]}`}
									onClick={() => pick(card)}
								>
									{rank === "T" ? "10" : rank}
									{SUIT_SIGNS[suit]}
								</button>
							);
						})}
					</div>
				))}
			</div>
			<p className={label}>
				{request.used.size > 0
					? "Faded cards are already in the hand."
					: "No other card is in the hand yet."}
			</p>

			<DialogFooter>
				<Button
					type="button"
					variant="ghost"
					size="touch"
					onClick={props.onClose}
				>
					Cancel
				</Button>
				<Button type="submit" size="touch" disabled={!complete}>
					{request.confirm}
				</Button>
			</DialogFooter>
		</form>
	);
}
