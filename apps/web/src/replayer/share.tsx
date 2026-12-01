import { api } from "@hand-replayer/backend/api";
import type { HandRecord } from "@hand-replayer/engine";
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
import { ConvexHttpClient } from "convex/browser";
import { useConvex, useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { PersonCheck } from "./person-check";
import { QrCode } from "./qr-code";
import {
	contentOf,
	forgetHand,
	rememberHand,
	savedBefore,
} from "./saved-hands";
import {
	newEditToken,
	SaveNotSent,
	SaveUnanswered,
	sendSave,
} from "./send-save";
import { field, label } from "./ui";

export const handPath = (publicId: string) => `/h/${publicId}`;
export const absolute = (path: string) =>
	new URL(path, window.location.origin).href;

/**
 * Under the embed code. The code is the same whatever theme this page is in,
 * and the embed is dark unless its address asks for light (src/theme.ts).
 */
const EMBED_THEME_HINT = (
	<>
		The embed is dark. For the light theme, add{" "}
		<code className="font-mono text-[13px] whitespace-nowrap text-foreground">
			?theme=light
		</code>{" "}
		to the address in the code.
	</>
);

export function embedSnippet(publicId: string) {
	return `<iframe src="${absolute(`/embed/${publicId}`)}" width="960" height="600" style="border:0;max-width:100%" title="Poker hand replay" loading="lazy"></iframe>`;
}

/** What a Convex call that failed says, in words for the page. */
export function failureMessage(error: unknown, fallback: string) {
	if (
		error instanceof ConvexError &&
		typeof error.data === "object" &&
		error.data !== null &&
		typeof error.data.message === "string"
	)
		return error.data.message as string;
	return fallback;
}

/** The code of a refusal from the backend (`busy`, `stale`…), if it is one. */
export function failureCode(error: unknown): string | null {
	if (
		error instanceof ConvexError &&
		typeof error.data === "object" &&
		error.data !== null &&
		typeof error.data.code === "string"
	)
		return error.data.code as string;
	return null;
}

export async function copy(text: string) {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}

/**
 * Why nothing can be saved: the app was built with no `VITE_CONVEX_URL`, so
 * it has no backend. Replaying a pasted hand and building one still work.
 */
export const NO_BACKEND =
	"This copy of the app has no backend, so it can't save hands. Replaying and building hands still work.";

/**
 * Saves a new hand and keeps its edit token in this browser, with the words
 * the start screen's list shows for it (`rememberHand`). The one place
 * a hand is created from, for the replay and for the editor. A save needs
 * the token of a passed person check (`ShareDialog`'s `onSave` gives it), and
 * the type says so: a caller without one doesn't compile, here or anywhere
 * else `hands:create` is called (its type as the client sees it requires
 * the token; `create-hand-type.check.ts`). `null` when the app has no
 * backend (`NO_BACKEND`), so a page that can save renders without one.
 *
 * It is sent over HTTP, not the page's live connection, and given up after
 * `SAVE_TIME_LIMIT` (`sendSave`). The live connection keeps a call it
 * couldn't send and sends it when it connects again, so a save the page had
 * given up on could make a hand minutes later, unseen. Over HTTP an attempt
 * that was given up is never sent again; it may still have reached the
 * server, which is what the dialog then says (`NO_ANSWER_NEW`).
 *
 * `editToken` is the token the hand gets, made by the page (`newEditToken`;
 * issue #129). The server takes it as the save's key: sent again with the
 * same token and record, the save gets the hand the first one made, so a
 * save whose answer was lost can be sent again without making a second copy.
 */
export function useCreateHand():
	| ((
			record: HandRecord,
			turnstileToken: string,
			editToken: string,
	  ) => Promise<string>)
	| null {
	// `useConvex` is the one Convex hook that doesn't throw without a client.
	const convex = useConvex();
	if (!convex) return null;
	return async (record, turnstileToken, editToken) => {
		// Made while the save is on its way; kept with the hand's summary.
		const content = contentOf(record);
		const saved = await sendSave((signal) =>
			new ConvexHttpClient(convex.url, {
				fetch: async (input, init) => {
					const response = await fetch(input, { ...init, signal });
					// A server error that isn't the backend's own answer (560), such
					// as a gateway's 502 or 504, can't say whether the hand was
					// saved: it is no answer (N3 of #98's review, issue #95).
					if (response.status >= 500 && response.status !== 560)
						throw new SaveUnanswered();
					return response;
				},
			}).action(api.hands.create, { record, turnstileToken, editToken }),
		);
		rememberHand(saved.publicId, saved.editToken, record, await content);
		return saved.publicId;
	};
}

/** A new hand's save that wasn't sent, because the browser is offline. */
export const OFFLINE_NEW =
	"You're offline, so the hand wasn't saved. Save again once you're connected.";
/**
 * A new hand's save that got no answer. It may have been saved, under a
 * link this page never got. Saving again from the same dialog sends the same
 * edit token, so a save that goes through gets that hand if there is one
 * (issue #129); a dialog opened again makes a new token, and a new hand. A
 * save sent again is refused as `busy` while the hour's saves are used up,
 * like any other (R5 of #132's review), so the words say to keep the dialog
 * open until saving starts again. The page doesn't save again by itself.
 */
export const NO_ANSWER_NEW =
	"No answer came from the server, so this page can't tell whether the hand was saved. Save again from this dialog: if the first save went through, a save that goes through now gets its link, not a second copy. If saving is paused, keep this dialog open and save again once it starts again. Once the dialog is closed, this page can't get that link.";

/**
 * What a refusal says once an earlier save from the same dialog got no
 * answer: its own words, then that the hand may still be there and only this
 * dialog can get its link. After `busy` the save is to be sent again once
 * saving starts again, which its words say is within the hour. Only a save
 * that goes through gets that link, since the next one can be refused too
 * (#132's review, R7). Never after `token_used` (`TOKEN_USED_NEW`).
 */
export function afterNoAnswer(message: string, code: string | null) {
	return `${message} The save that got no answer may have gone through. Keep this dialog open and save again${code === "busy" ? " then" : ""}: if the first save went through, a save that goes through now gets its link, not a second copy. Once the dialog is closed, this page can't get that link.`;
}

/**
 * A refusal as `token_used`: the server has a hand with another record under
 * this dialog's edit token. The dialog drops that token, so the next Save
 * makes a new hand with a new one, from this same dialog. Its words are the
 * page's, not the backend's, whose `TOKEN_USED` says to close the dialog
 * (issue #133): after a lost answer, closing it is what loses that hand's
 * link. The save that got no answer made no hand with this record under
 * that token, or this save would have got it, so nothing more is said
 * about it.
 */
export const TOKEN_USED_NEW =
	"This save's edit token already belongs to another hand, so the hand wasn't saved. Save again: the next save that goes through makes a new hand, with an edit token of its own.";

/**
 * Which of several pasted hands a save is about (issue #164): its place, as
 * the picker's label says it, and its line in the picker.
 */
export interface WhichHand {
	/** "2 of 3". */
	place: string;
	/** The picker's line for it: "2 · #999000000302 · Q♥︎ J♥︎". */
	option: string;
}

/**
 * "Save & share" in the replay of a pasted hand. Opens the dialog, where the
 * person check runs; "Save" then saves the hand, keeps its edit token in this
 * browser and copies the link, and the dialog shows the link. With no backend
 * the dialog says only that this app can't save (`NO_BACKEND`).
 *
 * Whether the hand was saved, and its link, is the page's (`saved`,
 * `onSaved`), kept for the pasted text rather than in this button, so a hand
 * picked again from the list is shared again, not saved twice. With several
 * hands, `which` names the hand on the button and in the dialog. Before a
 * first save, a hand this browser saved before with the same record
 * (`savedBefore`) is offered as it is, with "Save another copy" as the
 * second choice.
 */
export function SaveShareButton(props: {
	record: HandRecord;
	/** The hand's link once it was saved from this paste. */
	saved: string | null;
	onSaved: (publicId: string) => void;
	which?: WhichHand;
}) {
	const { record, saved, which } = props;
	const create = useCreateHand();
	const [copied, setCopied] = useState(false);
	const [open, setOpen] = useState(false);
	// The hand this browser saved before with the same record, found when the
	// button is pressed; the dialog offers its link until "Save another copy".
	const [before, setBefore] = useState<string | null>(null);

	const wide = which
		? saved
			? "Saved · Share"
			: `Save hand ${which.place}`
		: saved
			? "Share"
			: "Save & share";
	// Below 640px the top bar has room for one word: "Share", or "Save" for
	// one of several hands not saved yet.
	const narrow = which && !saved ? "Save" : "Share";
	return (
		<>
			<Button
				variant="outline"
				size="touch"
				// The name is the same at every width, and holds the words shown
				// at each: with one hand "Save & share", and with several the hand
				// and whether it is saved ("Saved · Share hand 2 of 3"), which the
				// narrow button has no room to show (#178's review, R2).
				aria-label={
					which
						? saved
							? `Saved · Share hand ${which.place}`
							: `Save hand ${which.place}`
						: saved
							? "Share"
							: "Save & share"
				}
				onClick={async () => {
					setCopied(false);
					const content =
						saved || !create ? undefined : await contentOf(record);
					setBefore((content && savedBefore(content)) ?? null);
					setOpen(true);
				}}
			>
				<span className="hidden sm:inline">{wide}</span>
				<span className="sm:hidden">{narrow}</span>
			</Button>
			<ShareDialog
				open={open}
				onOpenChange={(next) => {
					setOpen(next);
					if (!next) setBefore(null);
				}}
				publicId={saved ?? before}
				copied={copied}
				which={which}
				before={saved ? undefined : (before ?? undefined)}
				onSaveAnother={() => setBefore(null)}
				error={create ? null : NO_BACKEND}
				onSave={
					create
						? async (turnstileToken, editToken) => {
								const publicId = await create(
									record,
									turnstileToken,
									editToken,
								);
								setCopied(await copy(absolute(handPath(publicId))));
								props.onSaved(publicId);
							}
						: undefined
				}
			/>
		</>
	);
}

/** What the dialog says when this browser saved the same hand before. */
export const SAVED_BEFORE =
	"This browser saved this same hand before, under this link. Share it, or save another copy with a link of its own.";

const LINK_GIVES =
	"Anyone with the link gets the whole hand: every player's screen name, which seat is the hero, and the original hand history. Names start hidden on the page, but anyone can show them.";

/**
 * The share dialog. With a saved hand: its link and its QR code, and the
 * embed code behind "Embed on a website", each field with its own Copy. Before that, with `onSave`: the save state, which owns the
 * person check, and "Save", which calls `onSave` with the check's token and
 * the new hand's edit token. A refusal `onSave` throws is shown above a fresh
 * check, since a check's token is good for one attempt. Without either, it
 * says only why a save failed (`error`).
 */
export function ShareDialog(props: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	publicId: string | null;
	/** The link was copied when the hand was saved. */
	copied?: boolean;
	/** Why a save made elsewhere failed, for the dialog with no `onSave`. */
	error?: string | null;
	/** That dialog's title, when "The hand wasn't saved" isn't sure to be true. */
	errorTitle?: string;
	/** Which of several pasted hands this is, named in every state. */
	which?: WhichHand;
	/**
	 * `publicId` is a hand this browser saved before with the same record,
	 * offered before a save: the dialog says so, and "Save another copy"
	 * calls `onSaveAnother`, which takes the dialog to its save state.
	 */
	before?: string;
	onSaveAnother?: () => void;
	/**
	 * Saves the hand with the person check's token and the edit token the
	 * hand gets (`useCreateHand`). It throws to refuse; the dialog shows why.
	 * Once it resolves the dialog stays as it is, so the caller sets
	 * `publicId` or leaves the page.
	 */
	onSave?: (turnstileToken: string, editToken: string) => Promise<void>;
}) {
	const { publicId, onSave, open, which } = props;
	// With several hands, the picker's line for this one, in every state.
	const named = which && (
		<p className="text-[15px] leading-[1.4] font-bold">Hand {which.option}</p>
	);
	const [token, setToken] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [refusal, setRefusal] = useState<string | null>(null);
	// An attempt since the dialog opened got no answer: the hand may have
	// been saved, whatever the attempts after it say about themselves. It goes
	// with the dialog, or once a save goes through.
	const [unanswered, setUnanswered] = useState(false);
	// A token is spent by the attempt that sends it; a new check makes another.
	const [attempt, setAttempt] = useState(0);
	// The edit token of the hand this dialog saves, which is also the save's
	// key (issue #129): made by the first Save and sent by every Save after
	// it while the dialog stays open, so one that follows a lost answer gets
	// the hand that save made. The dialog saves one record while it is open
	// (it covers the page), and a dialog opened again saves a new hand.
	const editToken = useRef<string | null>(null);

	// The check goes with the dialog, and its token and refusal with it.
	useEffect(() => {
		if (!open) {
			setToken(null);
			setRefusal(null);
			setUnanswered(false);
			editToken.current = null;
		}
	}, [open]);

	const save = async () => {
		if (!token || !onSave) return;
		setSaving(true);
		setRefusal(null);
		editToken.current ??= newEditToken();
		try {
			await onSave(token, editToken.current);
		} catch (e) {
			// Never sent: the token wasn't spent, and the check stays as it is
			// (a new one couldn't load offline anyway).
			// After a save that got no answer, every refusal keeps saying that
			// the hand may be there and this dialog is the way to its link.
			if (e instanceof SaveNotSent)
				return setRefusal(
					unanswered ? afterNoAnswer(OFFLINE_NEW, null) : OFFLINE_NEW,
				);
			if (e instanceof SaveUnanswered) {
				setUnanswered(true);
				setRefusal(NO_ANSWER_NEW);
			} else if (failureCode(e) === "token_used") {
				// The server has a hand with another record under this token, so
				// the next Save makes a new one, and no message after it speaks
				// of the old token's hand (#135's review, R1).
				editToken.current = null;
				setUnanswered(false);
				setRefusal(TOKEN_USED_NEW);
			} else {
				const message = failureMessage(e, "Couldn't save the hand. Try again.");
				setRefusal(
					unanswered ? afterNoAnswer(message, failureCode(e)) : message,
				);
			}
			setToken(null);
			setAttempt((n) => n + 1);
		} finally {
			setSaving(false);
		}
	};

	const error = onSave ? refusal : props.error;
	const failure = error && (
		<p
			role="alert"
			className="border-l-4 border-destructive bg-background px-3 py-3"
		>
			{error}
		</p>
	);
	return (
		<Dialog
			open={open}
			// A save in flight finishes in sight: the dialog stays until it has.
			onOpenChange={(next) => (next || !saving) && props.onOpenChange(next)}
		>
			<DialogContent showCloseButton={!saving}>
				{publicId ? (
					<>
						<DialogHeader>
							<DialogTitle>
								{props.before
									? "You saved this hand before"
									: props.copied
										? "Saved. The link is copied."
										: which
											? `Share hand ${which.place}`
											: "Share this hand"}
							</DialogTitle>
							{named}
							<DialogDescription>
								{props.before ? `${SAVED_BEFORE} ${LINK_GIVES}` : LINK_GIVES}
							</DialogDescription>
						</DialogHeader>
						<CopyField
							name="Link"
							copyLabel="Copy the link"
							value={absolute(handPath(publicId))}
							rows={1}
						/>
						<QrCode
							text={absolute(handPath(publicId))}
							label="QR code for the link"
						/>
						{/* Closed each time the dialog opens: the dialog's content is
						    drawn again when it opens. */}
						<details className="group">
							<summary className="flex h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold outline-none hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
								<span
									aria-hidden
									className="inline-block w-3 transition-none group-open:rotate-90"
								>
									▸
								</span>
								Embed on a website
							</summary>
							<div className="pt-2">
								<CopyField
									name="Embed code"
									copyLabel="Copy the embed code"
									value={embedSnippet(publicId)}
									rows={4}
									hint={EMBED_THEME_HINT}
								/>
							</div>
						</details>
						<DialogFooter>
							{props.before && props.onSaveAnother && (
								<Button
									variant="outline"
									size="touch"
									onClick={props.onSaveAnother}
								>
									Save another copy
								</Button>
							)}
							{/* A new tab, so the dialog and the page behind it stay. */}
							<a
								href={handPath(publicId)}
								target="_blank"
								rel="noopener noreferrer"
								className="inline-flex h-11 items-center justify-center px-4 text-sm font-semibold outline-none hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
							>
								Open the link
							</a>
						</DialogFooter>
					</>
				) : onSave ? (
					<>
						<DialogHeader>
							<DialogTitle>
								{unanswered
									? "The hand may have been saved"
									: error
										? "The hand wasn't saved"
										: which
											? `Save hand ${which.place}`
											: "Save this hand"}
							</DialogTitle>
							{named}
							<DialogDescription>
								{LINK_GIVES} Saving checks that you're a person first.
							</DialogDescription>
						</DialogHeader>
						{failure}
						{/* Drawn only while the dialog is open: Cloudflare's script loads
						    on the first open, and not on a page that never saves. */}
						<PersonCheck key={attempt} onToken={setToken} />
						<DialogFooter>
							<DialogClose
								disabled={saving}
								render={<Button variant="ghost" size="touch" />}
							>
								Cancel
							</DialogClose>
							<Button size="touch" disabled={!token || saving} onClick={save}>
								{saving ? "Saving…" : "Save"}
							</Button>
						</DialogFooter>
					</>
				) : (
					<>
						<DialogHeader>
							<DialogTitle>
								{props.errorTitle ?? "The hand wasn't saved"}
							</DialogTitle>
						</DialogHeader>
						{failure}
						<DialogFooter showCloseButton />
					</>
				)}
			</DialogContent>
		</Dialog>
	);
}

function CopyField(props: {
	name: string;
	copyLabel: string;
	value: string;
	rows: number;
	/** A muted line under the field, read out with it. */
	hint?: ReactNode;
}) {
	const id = useId();
	const hintId = useId();
	const box = useRef<HTMLTextAreaElement>(null);
	const [state, setState] = useState<"idle" | "copied" | "select">("idle");
	return (
		<div className="flex flex-col gap-1">
			<label htmlFor={id} className={label}>
				{props.name}
			</label>
			<div className="flex items-stretch gap-2">
				<textarea
					id={id}
					ref={box}
					readOnly
					rows={props.rows}
					value={props.value}
					aria-describedby={props.hint ? hintId : undefined}
					onFocus={(event) => event.currentTarget.select()}
					className={`${field} min-w-0 flex-1 resize-none bg-background px-3 py-2.5 font-mono text-[13px] leading-[1.5] break-all ${props.rows === 1 ? "h-11 overflow-hidden whitespace-nowrap" : ""}`}
				/>
				<Button
					variant="outline"
					size="touch"
					className="w-[84px]"
					aria-label={props.copyLabel}
					onClick={async () => {
						if (await copy(props.value)) setState("copied");
						else {
							box.current?.select();
							setState("select");
						}
					}}
				>
					{state === "copied" ? "Copied" : "Copy"}
				</Button>
			</div>
			<p className={`${label} min-h-4`} aria-live="polite">
				{state === "select" ? "Selected: press Ctrl+C or ⌘C to copy" : ""}
			</p>
			{props.hint && (
				<p id={hintId} className="text-muted-foreground">
					{props.hint}
				</p>
			)}
		</div>
	);
}

/**
 * The confirmation every delete goes through, and the one call that deletes:
 * on the saved hand's page and in the start screen's list. A hand the server
 * no longer has (or a token that unlocks nothing) is forgotten like one just
 * deleted: `not_found` is the server's own answer, and nothing is left to do
 * with that token. Any other failure keeps the hand and says so.
 */
export function DeleteDialog(props: {
	publicId: string;
	editToken: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Where the focus goes when the dialog closes, when not back to its opener. */
	finalFocus?: () => HTMLElement | null;
	/**
	 * The hand has just been forgotten here: deleted by this call (`true`),
	 * or answered `not_found` (`false`).
	 */
	onGone?: (deleted: boolean) => void;
}) {
	const { publicId, editToken, open, onOpenChange } = props;
	const remove = useMutation(api.hands.remove);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// A failure belongs to the attempt that was made while it was open.
	useEffect(() => {
		if (!open) setError(null);
	}, [open]);
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent finalFocus={props.finalFocus}>
				<DialogHeader>
					<DialogTitle>Delete this hand?</DialogTitle>
					<DialogDescription>
						The link stops working for everyone, and pages that embed it show
						"not found". This can't be undone.
					</DialogDescription>
				</DialogHeader>
				{error && (
					<p
						role="alert"
						className="border-l-4 border-destructive bg-background px-3 py-3"
					>
						{error}
					</p>
				)}
				<DialogFooter>
					<DialogClose render={<Button variant="outline" size="touch" />}>
						Cancel
					</DialogClose>
					<Button
						size="touch"
						// While the delete is on its way the button can't be pressed
						// but keeps the focus: a button disabled outright drops it on
						// the page behind the dialog, and a failed delete would leave
						// a keyboard there, away from the alert and "Delete hand".
						disabled={busy}
						focusableWhenDisabled
						className="bg-destructive text-white hover:bg-destructive/85 data-disabled:pointer-events-none data-disabled:opacity-50"
						onClick={async () => {
							setBusy(true);
							setError(null);
							let deleted = true;
							try {
								await remove({ publicId, editToken });
							} catch (e) {
								if (failureCode(e) !== "not_found") {
									setBusy(false);
									return setError(
										failureMessage(e, "Couldn't delete the hand. Try again."),
									);
								}
								deleted = false;
							}
							forgetHand(publicId);
							props.onGone?.(deleted);
							setBusy(false);
							onOpenChange(false);
						}}
					>
						{busy ? "Deleting…" : "Delete hand"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
