import {
	CASH_CURRENCIES,
	type Card,
	currencyMark,
	formatAmount,
} from "@hand-replayer/engine";
import { Button } from "@hand-replayer/ui/components/button";
import { useEffect, useRef, useState } from "react";
import { cardText } from "@/replayer/hand-text";
import { CardFace, field, label } from "@/replayer/ui";
import type { PickerRequest } from "./card-picker";
import {
	MoreSettings,
	ProblemText,
	placeId,
	Section,
	Segmented,
	SelectField,
	TextField,
} from "./fields";
import {
	addPlayer,
	anchorSeat,
	blindMark,
	buttonPlace,
	type Compiled,
	cardsInUse,
	type Draft,
	isMoney,
	positionChoices,
	recordNames,
	removePlayer,
	repost,
	restorePosts,
	setBlind,
	setButton,
	setCards,
	setField,
	setGame,
	setHero,
	setPosition,
	setSeat,
	setStackUnit,
	setTableSize,
	setTournament,
	stackRounded,
	stackText,
	stackWaits,
	tableOrder,
} from "./model";
import { type More, moreHolds, moreNames, moreSet } from "./more-settings";

/**
 * The currency select's options: each currency the engine offers, named with
 * the sign or code its amounts are written with (`MX$ Mexican pesos`), then
 * chips.
 */
export const CURRENCIES = [
	...CASH_CURRENCIES.map(({ code, name }) => ({
		value: code,
		label: `${currencyMark(code).text} ${name}`,
	})),
	{ value: "chips", label: "Chips" },
];

/** The cards somewhere in the hand, apart from one seat's own. */
export function usedBesides(draft: Draft, seat?: number): Set<Card> {
	const own: readonly Card[] =
		draft.seats.find((s) => s.seat === seat)?.cards ?? [];
	return new Set(cardsInUse(draft).filter((card) => !own.includes(card)));
}

/** The request for the picker to set a seat's two cards. */
export function handRequest(
	draft: Draft,
	seat: number,
	onConfirm: (cards: readonly [Card, Card] | null) => void,
): PickerRequest {
	const player = draft.seats.find((s) => s.seat === seat);
	return {
		title: `${player?.name.trim() || "This player"}'s cards`,
		description:
			"Pick the two cards this player holds, or clear them when they aren't known.",
		slots: 2,
		value: player?.cards ?? [],
		used: usedBesides(draft, seat),
		mayBeEmpty: true,
		confirm: "Done",
		onConfirm: (cards) =>
			onConfirm(cards.length === 2 ? [cards[0], cards[1]] : null),
	};
}

/**
 * The setup form, in the order a hand is asked for: the kind of game, a
 * tournament's name, the blinds, then the players, whose stacks in big
 * blinds read the blinds (issue #152). What most hands don't
 * need is behind "More settings" (`docs/design/editor.md`, "Setup: what is
 * asked first").
 */
export function Setup(props: {
	draft: Draft;
	compiled: Compiled;
	change: (change: (draft: Draft) => Draft) => void;
	pick: (request: PickerRequest) => void;
	onContinue: () => void;
}) {
	const { draft, compiled, change } = props;
	const problem = (id: string) =>
		compiled.problems.find((p) => p.at.tab === "setup" && p.at.id === id)
			?.message;
	const cash = draft.game === "cash";
	const money = cash && isMoney(draft.currency);
	const headsUp = draft.seats.length === 2;
	// The rows: the hero first, then the others as they sit, clockwise. With
	// no hero they start from the player the table draws at the bottom centre.
	const rows = tableOrder(draft);
	const anchor = anchorSeat(draft);
	const hero = draft.heroSeat !== null && draft.heroSeat === anchor;
	/**
	 * A player by name, for a select: no seat number is shown anywhere. One
	 * with no name is called what the record will call them, with their
	 * position, as the row shows it.
	 */
	const given = recordNames(draft);
	const players = rows.map((s) => {
		const position = compiled.positions[s.seat];
		return {
			value: String(s.seat),
			label:
				s.name.trim() ||
				(position ? `${given[s.seat]} (${position})` : given[s.seat]),
		};
	});
	/** A player in words, for the name of a control. */
	const called = (seat: number) => {
		const name = draft.seats.find((s) => s.seat === seat)?.name.trim();
		if (name) return name;
		const position = compiled.positions[seat];
		return seat === draft.heroSeat
			? "the hero"
			: position
				? `the ${position}`
				: "this player";
	};
	// The hero's position as the hand is played. In a hand whose blinds were
	// posted another way it can be one the list hasn't got.
	const position = compiled.positions[anchor] ?? "";
	const choices = positionChoices(draft.seats.length);
	const positions = choices.some((c) => c.value === position)
		? choices
		: [
				{
					value: position,
					label: position ? `${position} (as posted)` : "Not named",
				},
				...choices,
			];
	const buttonOn = draft.seats.find((s) => s.seat === draft.buttonSeat);
	const button = buttonPlace(draft, compiled.positions);
	const empty = draft.tableSize - draft.seats.length;
	// The players a row's remove button, or a smaller table, just took from
	// the table, with the hand as it was before. They can be put back while
	// nothing has changed since: the hand is then exactly the one before,
	// whatever the removal moved. `back` is where the focus goes then.
	const [removed, setRemoved] = useState<{
		before: Draft;
		after: Draft;
		/** Who left, by name, or "" for a player with no name. */
		who: readonly string[];
		back: string;
		/** Made by a smaller table: another one goes on from the same hand. */
		smaller?: boolean;
	} | null>(null);
	const left = removed?.after === draft ? removed : null;
	/**
	 * "Number of players": a smaller table names who left it, with the way
	 * back (issue #95, N24). Made smaller again straight after, it is one
	 * change from the hand before the first, so every one of them comes back.
	 */
	const tableSize = (size: number) => {
		const after = setTableSize(draft, size);
		if (after === draft) return;
		change(() => after);
		if (size > draft.tableSize) return setRemoved(null);
		const had = new Set(Object.keys(draft.kept.unseated ?? {}));
		const who = Object.entries(after.kept.unseated ?? {})
			.filter(([ghost]) => !had.has(ghost))
			// A player with no name is "" here, and counted (`leftWords`).
			.map(([, player]) => player.name.trim())
			// The highest seats leave first: named the other way round, in the
			// order they sat in.
			.reverse();
		const going = left?.smaller ? left : null;
		const all = [...who, ...(going?.who ?? [])];
		setRemoved(
			all.length
				? {
						before: going?.before ?? draft,
						after,
						who: all,
						back: placeId("tableSize"),
						smaller: true,
					}
				: null,
		);
	};
	// Where the focus goes once the page has what was asked for: the row's
	// remove button and "Put … back" are each gone when they are pressed.
	const [focus, setFocus] = useState<string | null>(null);
	const putBack = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (!focus) return;
		(focus === "put-back"
			? putBack.current
			: document.getElementById(focus)
		)?.focus();
		setFocus(null);
	}, [focus]);
	const { posts } = compiled;
	// Which "More settings" are open: the page's to know, and no part of the
	// hand, so opening one changes no draft.
	const [more, setMore] = useState<Record<More, boolean>>({
		blinds: false,
		tournament: false,
		players: false,
	});
	// A problem is shown at the place it points to, so its section is open.
	const held = (which: More) =>
		compiled.problems.some(
			(p) => p.at.tab === "setup" && moreHolds(which, p.at.id),
		);
	const heldBlinds = held("blinds");
	const heldTournament = held("tournament");
	const heldPlayers = held("players");
	// Opened by a problem, a section stays open once the problem is fixed, so
	// that it doesn't close under the field the fix is typed into.
	useEffect(() => {
		if (heldBlinds || heldTournament || heldPlayers)
			setMore((was) => ({
				blinds: was.blinds || heldBlinds,
				tournament: was.tournament || heldTournament,
				players: was.players || heldPlayers,
			}));
	}, [heldBlinds, heldTournament, heldPlayers]);
	const heldOf: Record<More, boolean> = {
		blinds: heldBlinds,
		tournament: heldTournament,
		players: heldPlayers,
	};
	const moreProps = (which: More) => ({
		open: more[which],
		onOpen: (open: boolean) => setMore((was) => ({ ...was, [which]: open })),
		held: heldOf[which],
		names: moreNames(draft, which),
		set: moreSet(draft, which),
	});
	// A blind that was filled in from the other one says so.
	const filled = { sb: blindMark(draft, "sb"), bb: blindMark(draft, "bb") };
	const exactly = (amount: number) =>
		`${formatAmount(amount, { currency: cash ? draft.currency : "chips", bb: 1 })}${money ? "" : " chips"}`;

	return (
		<form
			className="flex flex-col gap-6"
			onSubmit={(event) => {
				event.preventDefault();
				props.onContinue();
			}}
		>
			<Section title="Game">
				<Segmented
					legend="Kind of game"
					name="game"
					fit
					value={draft.game}
					onValue={(game) => change((d) => setGame(d, game))}
					options={[
						{ value: "cash", label: "Cash game" },
						{ value: "tournament", label: "Tournament" },
					]}
				/>
			</Section>

			{!cash && (
				<Section title="Tournament">
					<TextField
						place="tournament-name"
						label="Name"
						placeholder="Optional"
						value={draft.tournament.name}
						onValue={(value) => change((d) => setTournament(d, "name", value))}
						onBlur={(event) => {
							const name = event.target.value.trim();
							if (name !== event.target.value)
								change((d) => setTournament(d, "name", name));
						}}
						problem={problem("tournament-name")}
					/>
					<MoreSettings
						id="editor-more-tournament"
						of="for the tournament"
						{...moreProps("tournament")}
					>
						<TextField
							place="tournament-buyIn"
							label="Buy-in"
							amount
							placeholder="Optional"
							value={draft.tournament.buyIn}
							onValue={(value) =>
								change((d) => setTournament(d, "buyIn", value))
							}
							problem={problem("tournament-buyIn")}
						/>
						<TextField
							place="tournament-level"
							label="Level"
							amount
							value={draft.tournament.level}
							onValue={(value) =>
								change((d) => setTournament(d, "level", value))
							}
							problem={problem("tournament-level")}
						/>
						<TextField
							place="tournament-playersLeft"
							label="Players left"
							amount
							placeholder="Optional"
							value={draft.tournament.playersLeft}
							onValue={(value) =>
								change((d) => setTournament(d, "playersLeft", value))
							}
							problem={problem("tournament-playersLeft")}
						/>
						<TextField
							place="tournament-payouts"
							label="Payouts"
							placeholder="1000, 600, 400"
							value={draft.tournament.payouts}
							onValue={(value) =>
								change((d) => setTournament(d, "payouts", value))
							}
							problem={problem("tournament-payouts")}
						/>
					</MoreSettings>
				</Section>
			)}

			<Section title="Blinds">
				<div className="grid grid-cols-2 gap-x-2 gap-y-3">
					{cash && (
						<SelectField
							place="currency"
							label="Currency"
							value={draft.currency}
							onValue={(value) => change((d) => setField(d, "currency", value))}
							options={
								CURRENCIES.some((c) => c.value === draft.currency)
									? CURRENCIES
									: [
											...CURRENCIES,
											{ value: draft.currency, label: draft.currency },
										]
							}
							problem={problem("currency")}
							className="col-span-2"
						/>
					)}
					<TextField
						place="sb"
						label="Small blind"
						amount
						value={draft.sb}
						onValue={(value) => change((d) => setBlind(d, "sb", value))}
						problem={
							filled.sb === "none" && problem("sb")
								? `The big blind is too small to halve, so the small blind wasn't filled in. ${problem("sb")}`
								: problem("sb")
						}
						filled={filled.sb === "half" || filled.sb === "rounded"}
						hint={
							filled.sb === "half"
								? "Filled in: half the big blind."
								: filled.sb === "rounded"
									? "Filled in: half the big blind, rounded down."
									: undefined
						}
					/>
					<TextField
						place="bb"
						label="Big blind"
						amount
						value={draft.bb}
						onValue={(value) => change((d) => setBlind(d, "bb", value))}
						problem={problem("bb")}
						filled={filled.bb === "twice"}
						hint={
							filled.bb === "twice"
								? "Filled in: twice the small blind."
								: undefined
						}
					/>
				</div>
				{money && (
					<p className="text-[15px] leading-[1.4] text-muted-foreground">
						Amounts are in {draft.currency}, with cents after a point: 0.50. A
						comma only separates thousands: 1,500.
					</p>
				)}
				<MoreSettings
					id="editor-more-blinds"
					of="for the blinds"
					{...moreProps("blinds")}
				>
					<SelectField
						place="anteType"
						label="Ante"
						value={draft.anteType}
						onValue={(value) => change((d) => setField(d, "anteType", value))}
						options={[
							{ value: "none", label: "No ante" },
							{ value: "bb", label: "Big blind ante" },
							{ value: "each", label: "Everyone antes" },
						]}
						problem={problem("anteType")}
					/>
					<TextField
						place="ante"
						label="Ante amount"
						amount
						disabled={draft.anteType === "none"}
						value={draft.anteType === "none" ? "" : draft.ante}
						onValue={(value) => change((d) => setField(d, "ante", value))}
						problem={problem("ante")}
					/>
					<TextField
						place="straddle"
						label="Straddle"
						amount
						placeholder="None"
						disabled={headsUp && !draft.straddle}
						value={draft.straddle}
						onValue={(value) => change((d) => setField(d, "straddle", value))}
						problem={problem("straddle")}
						hint={
							headsUp ? "Not heads-up." : "From the seat after the big blind."
						}
					/>
					{cash && (
						<TextField
							place="rake"
							label="Rake"
							amount
							placeholder="None"
							value={draft.rake}
							onValue={(value) => change((d) => setField(d, "rake", value))}
							problem={problem("rake")}
							hint="Taken from the pot at the end."
						/>
					)}
				</MoreSettings>
				{(posts.kind !== "usual" || problem("posts")) && (
					<div
						id={placeId("posts")}
						tabIndex={-1}
						className="flex flex-col gap-2 outline-none"
					>
						{problem("posts") && (
							<ProblemText>
								<span className="font-bold">Blinds and antes.</span>{" "}
								{problem("posts")}
							</ProblemText>
						)}
						{posts.kind === "kept" && (
							<>
								<p className="text-[15px] leading-[1.4] text-muted-foreground">
									<span className="font-bold text-foreground">
										Blinds and antes are kept as they were posted,
									</span>{" "}
									which is not the usual way (a dead blind, say, or a straddle
									from another seat). A changed stack leaves them as they are.
									Changing the blinds, the ante, the straddle, the button (the
									hero's position moves it) or the players at the table posts
									them the usual way, and they can be put back.
								</p>
								{problem("posts") && (
									<Button
										type="button"
										variant="outline"
										size="touch"
										className="self-start"
										onClick={() => change(repost)}
									>
										Post them the usual way
									</Button>
								)}
							</>
						)}
						{posts.kind === "replaced" && (
							<>
								<p
									role="status"
									className="text-[15px] leading-[1.4] text-muted-foreground"
								>
									<span className="font-bold text-foreground">
										Blinds and antes are now posted the usual way,
									</span>{" "}
									{posts.by.length
										? `because ${list(posts.by)} changed.`
										: "as you asked."}{" "}
									This hand had them posted another way (a dead blind, say, or a
									straddle from another seat).
									{posts.by.length > 0 &&
										` Putting them back also puts ${list(posts.by)} back.`}
								</p>
								<Button
									type="button"
									variant="outline"
									size="touch"
									className="self-start"
									onClick={() => change(restorePosts)}
								>
									Put them back as they were
								</Button>
							</>
						)}
					</div>
				)}
			</Section>

			<Section title="Players" place="players">
				{problem("players") && <ProblemText>{problem("players")}</ProblemText>}
				<div className="grid grid-cols-2 gap-x-2 gap-y-3">
					<SelectField
						place="tableSize"
						label="Number of players"
						value={String(draft.tableSize)}
						onValue={(value) => tableSize(Number(value))}
						options={[2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
							value: String(n),
							label: n === 2 ? "2 (heads-up)" : `${n}`,
						}))}
						problem={problem("tableSize")}
						className="col-span-2"
					/>
					{hero ? (
						<SelectField
							place="button"
							label="Hero's position"
							value={position}
							onValue={(value) => change((d) => setPosition(d, value))}
							options={positions}
							problem={problem("button")}
						/>
					) : (
						<SelectField
							place="button"
							label="Button"
							value={buttonOn ? String(draft.buttonSeat) : ""}
							onValue={(value) =>
								value && change((d) => setButton(d, Number(value)))
							}
							options={
								buttonOn
									? players
									: [{ value: "", label: "On an empty seat" }, ...players]
							}
							problem={problem("button")}
						/>
					)}
				</div>
				{hero && (
					// Said again when it changes, as a field's hint is; not a
					// `status`, which the preview's and the notice's messages are.
					<p
						data-button-on
						aria-live="polite"
						className="text-[15px] leading-[1.4] text-muted-foreground"
					>
						{button.on === "hero"
							? "The hero is on the button."
							: button.on === "player"
								? `The button is on ${called(button.seat)}.`
								: button.heroLast
									? "The button is on the empty seat after the hero, so the hero acts last after the flop, as the BTN."
									: "The button is on an empty seat."}
					</p>
				)}
				<Segmented
					legend="Stacks in"
					labelled
					size="small"
					name="stack-unit"
					value={draft.stackUnit}
					onValue={(unit) => change((d) => setStackUnit(d, unit))}
					options={[
						{ value: "chips", label: money ? draft.currency : "Chips" },
						{ value: "bb", label: "Big blinds" },
					]}
				/>
				<p className="text-[15px] leading-[1.4] text-muted-foreground">
					Switching changes no stack. One typed in big blinds follows the big
					blind.
				</p>

				<div>
					<div
						aria-hidden="true"
						className={`${label} hidden grid-cols-[3.5rem_minmax(0,1fr)_6rem_4.75rem_2.75rem] gap-2 pb-1 sm:grid`}
					>
						<span>Position</span>
						<span>Name</span>
						<span>Stack</span>
						<span>Cards</span>
					</div>
					<ul>
						{rows.map((seat) => {
							// The seat's number is the row's key and the place of its
							// problems; it is never shown.
							const number = seat.seat;
							const who = called(number);
							const where =
								number === draft.heroSeat
									? "the hero"
									: compiled.positions[number]
										? `the ${compiled.positions[number]}`
										: "this player";
							const problems = ["name", "stack", "cards"]
								.map((part) => problem(`seat-${number}-${part}`))
								.filter(Boolean);
							// The stack itself, when the field's big blinds are rounded.
							const exact = stackRounded(draft, seat);
							const exactId = `${placeId(`seat-${number}-stack`)}-exact`;
							// A stack held in the other unit, while the big blind isn't one.
							const waits = stackWaits(draft, seat);
							const waitsId = `${placeId(`seat-${number}-stack`)}-waits`;
							return (
								<li
									key={number}
									data-seat={number}
									data-position={compiled.positions[number]}
									className="grid grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,1fr)_2.75rem] items-center gap-2 border-t border-border py-2 sm:grid-cols-[3.5rem_minmax(0,1fr)_6rem_4.75rem_2.75rem]"
								>
									<span className="flex flex-col items-start gap-0.5">
										<span className={label}>
											<span className="text-foreground">
												{compiled.positions[number]}
											</span>
										</span>
										{draft.heroSeat === number && (
											<span className="bg-primary px-1 text-xs font-bold uppercase tracking-[0.06em] text-primary-foreground">
												Hero
											</span>
										)}
									</span>
									<input
										id={placeId(`seat-${number}-name`)}
										type="text"
										autoComplete="off"
										spellCheck={false}
										aria-label={`Name of ${where}`}
										aria-invalid={
											problem(`seat-${number}-name`) ? true : undefined
										}
										placeholder={number === draft.heroSeat ? "Hero" : "Villain"}
										maxLength={40}
										className={`${field} col-span-2 h-11 min-w-0 px-3 text-sm font-semibold aria-invalid:border-2 aria-invalid:border-destructive sm:col-span-1`}
										value={seat.name}
										onChange={(event) =>
											change((d) =>
												setSeat(d, number, { name: event.target.value }),
											)
										}
										onBlur={(event) => {
											// Spaces around a typed name are not part of it.
											const name = event.target.value.trim();
											if (name !== event.target.value)
												change((d) => setSeat(d, number, { name }));
										}}
									/>
									<input
										id={placeId(`seat-${number}-stack`)}
										type="text"
										inputMode="decimal"
										autoComplete="off"
										aria-label={`Stack of ${who}`}
										aria-invalid={
											problem(`seat-${number}-stack`) ? true : undefined
										}
										aria-describedby={
											waits ? waitsId : exact === null ? undefined : exactId
										}
										readOnly={waits}
										placeholder={waits ? "Needs BB" : "Stack"}
										className={`${field} col-start-2 row-start-2 h-11 min-w-0 px-3 text-sm font-semibold tabular-nums aria-invalid:border-2 aria-invalid:border-destructive sm:col-start-auto sm:row-start-auto`}
										value={stackText(draft, seat)}
										onChange={(event) =>
											change((d) =>
												setSeat(d, number, { stack: event.target.value }),
											)
										}
									/>
									<button
										id={placeId(`seat-${number}-cards`)}
										type="button"
										aria-label={`Cards of ${who}: ${seat.cards ? seat.cards.map(cardText).join(" ") : "not set"}`}
										className={`${field} col-start-3 row-start-2 flex h-11 items-center justify-center gap-1 hover:bg-muted active:translate-y-px sm:col-start-auto sm:row-start-auto`}
										onClick={() =>
											props.pick(
												handRequest(draft, number, (cards) =>
													change((d) => setCards(d, number, cards)),
												),
											)
										}
									>
										{seat.cards ? (
											seat.cards.map((card) => (
												<CardFace key={card} card={card} />
											))
										) : (
											<>
												<EmptyCard />
												<EmptyCard />
											</>
										)}
									</button>
									<Button
										type="button"
										variant="ghost"
										size="icon-touch"
										className="col-start-4 row-start-1 sm:col-start-auto sm:row-start-auto"
										aria-label={`Remove ${who}`}
										title={
											headsUp ? "A hand needs two players" : `Remove ${who}`
										}
										disabled={headsUp}
										onClick={() => {
											const after = removePlayer(draft, number);
											if (after === draft) return;
											setRemoved({
												before: draft,
												after,
												who: [who],
												back: placeId(`seat-${number}-name`),
											});
											change(() => after);
											setFocus("put-back");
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
										>
											<path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
										</svg>
									</Button>
									{waits && (
										<p
											id={waitsId}
											data-waits
											className="col-span-full text-[15px] leading-[1.4] text-muted-foreground tabular-nums"
										>
											Held as {seat.stack.trim()}{" "}
											{seat.stackIn === "bb"
												? "big blinds"
												: money
													? draft.currency
													: "chips"}
											. It shows here, and can be changed, once the big blind is
											set.
										</p>
									)}
									{exact !== null && (
										<p
											id={exactId}
											data-exact
											className="col-span-full text-[15px] leading-[1.4] text-muted-foreground tabular-nums"
										>
											Exactly {exactly(exact)}.
										</p>
									)}
									{problems.length > 0 && (
										<div className="col-span-full">
											<ProblemText>{problems.join(" ")}</ProblemText>
										</div>
									)}
								</li>
							);
						})}
					</ul>
					{left && (
						<div
							data-left
							className="flex flex-wrap items-center gap-x-2 border-t border-border py-1"
						>
							<span className="min-w-0 flex-1 basis-40 text-[15px] leading-[1.4] break-words text-muted-foreground">
								{sentence(list(leftWords(left.who)))} left the table.
							</span>
							<Button
								ref={putBack}
								type="button"
								variant="ghost"
								size="touch"
								className="h-auto min-h-11 max-w-full py-2 text-left whitespace-normal"
								onClick={() => {
									change((d) => (d === left.after ? left.before : d));
									setRemoved(null);
									setFocus(left.back);
								}}
							>
								<span className="min-w-0 break-words">
									Put {left.who.length === 1 ? leftWords(left.who)[0] : "them"}{" "}
									back
								</span>
							</Button>
						</div>
					)}
					{empty > 0 && (
						<div
							data-empty-seats={empty}
							className="flex items-center gap-2 border-t border-border py-1"
						>
							<span className="flex-1 text-[15px] text-muted-foreground">
								{empty === 1 ? "1 empty seat" : `${empty} empty seats`}
							</span>
							<Button
								type="button"
								variant="ghost"
								size="touch"
								onClick={() => change(addPlayer)}
							>
								Add player
							</Button>
						</div>
					)}
				</div>
				<MoreSettings
					id="editor-more-players"
					of="for the players"
					{...moreProps("players")}
				>
					<SelectField
						place="hero"
						label="Hero"
						value={draft.heroSeat === null ? "" : String(draft.heroSeat)}
						onValue={(value) =>
							change((d) => setHero(d, value ? Number(value) : null))
						}
						options={[{ value: "", label: "No hero" }, ...players]}
						problem={problem("hero")}
					/>
				</MoreSettings>
			</Section>

			<Button
				type="submit"
				variant="outline"
				size="touch"
				className="self-start"
			>
				Continue to the actions
			</Button>
		</form>
	);
}

/** Words that start a sentence: "the BB" is "The BB". */
const sentence = (words: string) =>
	`${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;

/**
 * The players who left, in words: their names, in the order they sat, then
 * those with no name counted ("a player with no name", "2 players with no
 * name").
 */
const leftWords = (who: readonly string[]): string[] => {
	const nameless = who.filter((name) => !name).length;
	return [
		...who.filter(Boolean),
		...(nameless === 1
			? ["a player with no name"]
			: nameless > 1
				? [`${nameless} players with no name`]
				: []),
	];
};

/** A list in words: "the big blind", "the ante and the button". */
const list = (items: readonly string[]) =>
	items.length < 2
		? (items[0] ?? "")
		: `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/** A card that isn't set: the outline of a small card face. */
export function EmptyCard() {
	return (
		<span className="inline-block h-5 w-7 border border-dashed border-input" />
	);
}
