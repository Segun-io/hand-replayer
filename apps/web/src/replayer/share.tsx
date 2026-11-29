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
import { useConvex, useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { useEffect, useId, useRef, useState } from "react";
import { PersonCheck } from "./person-check";
import { forgetToken, rememberToken } from "./saved-hands";
import { field, label } from "./ui";

export const handPath = (publicId: string) => `/h/${publicId}`;
export const absolute = (path: string) =>
	new URL(path, window.location.origin).href;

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
 * Saves a new hand and keeps its edit token in this browser. The one place
 * a hand is created from, for the replay and for the editor. A save needs
 * the token of a passed person check (`ShareDialog`'s `onSave` gives it), and
 * the type says so: a caller without one doesn't compile. `null` when the app
 * has no backend (`NO_BACKEND`), so a page that can save renders without one.
 */
export function useCreateHand():
	| ((record: HandRecord, turnstileToken: string) => Promise<string>)
	| null {
	// `useConvex` is the one Convex hook that doesn't throw without a client.
	const convex = useConvex();
	if (!convex) return null;
	return async (record, turnstileToken) => {
		const { publicId, editToken } = await convex.action(api.hands.create, {
			record,
			turnstileToken,
		});
		rememberToken(publicId, editToken);
		return publicId;
	};
}

/**
 * "Save & share" in the replay of a pasted hand. Opens the dialog, where the
 * person check runs; "Save" then saves the hand, keeps its edit token in this
 * browser and copies the link, and the dialog shows the link. A hand saved
 * once is shared again, not saved twice. With no backend the dialog says only
 * that this app can't save (`NO_BACKEND`).
 */
export function SaveShareButton({ record }: { record: HandRecord }) {
	const create = useCreateHand();
	const [saved, setSaved] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const [open, setOpen] = useState(false);

	return (
		<>
			<Button
				variant="outline"
				size="touch"
				aria-label={saved ? "Share" : "Save & share"}
				onClick={() => {
					setCopied(false);
					setOpen(true);
				}}
			>
				{saved ? (
					"Share"
				) : (
					<>
						{/* Below 640px the top bar has room for one word. */}
						<span className="hidden sm:inline">Save &amp; share</span>
						<span className="sm:hidden">Share</span>
					</>
				)}
			</Button>
			<ShareDialog
				open={open}
				onOpenChange={setOpen}
				publicId={saved}
				copied={copied}
				error={create ? null : NO_BACKEND}
				onSave={
					create
						? async (turnstileToken) => {
								const publicId = await create(record, turnstileToken);
								setCopied(await copy(absolute(handPath(publicId))));
								setSaved(publicId);
							}
						: undefined
				}
			/>
		</>
	);
}

const LINK_GIVES =
	"Anyone with the link gets the whole hand: every player's screen name, which seat is the hero, and the original hand history. Names start hidden on the page, but anyone can show them.";

/**
 * The share dialog. With a saved hand: its link and embed code, each with
 * its own Copy. Before that, with `onSave`: the save state, which owns the
 * person check, and "Save", which calls `onSave` with the check's token. A
 * refusal `onSave` throws is shown above a fresh check, since a token is good
 * for one attempt. Without either, it says only why a save failed (`error`).
 */
export function ShareDialog(props: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	publicId: string | null;
	/** The link was copied when the hand was saved. */
	copied?: boolean;
	/** Why a save made elsewhere failed, for the dialog with no `onSave`. */
	error?: string | null;
	/**
	 * Saves the hand with the person check's token. It throws to refuse; the
	 * dialog shows why. Once it resolves the dialog stays as it is, so the
	 * caller sets `publicId` or leaves the page.
	 */
	onSave?: (turnstileToken: string) => Promise<void>;
}) {
	const { publicId, onSave, open } = props;
	const [token, setToken] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [refusal, setRefusal] = useState<string | null>(null);
	// A token is spent by the attempt that sends it; a new check makes another.
	const [attempt, setAttempt] = useState(0);

	// The check goes with the dialog, and its token and refusal with it.
	useEffect(() => {
		if (!open) {
			setToken(null);
			setRefusal(null);
		}
	}, [open]);

	const save = async () => {
		if (!token || !onSave) return;
		setSaving(true);
		setRefusal(null);
		try {
			await onSave(token);
		} catch (e) {
			setRefusal(failureMessage(e, "Couldn't save the hand. Try again."));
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
								{props.copied
									? "Saved. The link is copied."
									: "Share this hand"}
							</DialogTitle>
							<DialogDescription>{LINK_GIVES}</DialogDescription>
						</DialogHeader>
						<CopyField
							name="Link"
							copyLabel="Copy the link"
							value={absolute(handPath(publicId))}
							rows={1}
						/>
						<CopyField
							name="Embed code"
							copyLabel="Copy the embed code"
							value={embedSnippet(publicId)}
							rows={4}
						/>
						<DialogFooter>
							<a
								href={handPath(publicId)}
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
								{error ? "The hand wasn't saved" : "Save this hand"}
							</DialogTitle>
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
							<DialogTitle>The hand wasn't saved</DialogTitle>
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
}) {
	const id = useId();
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
		</div>
	);
}

/**
 * "Delete" for the browser that saved the hand. Asks first; once the hand is
 * gone its page turns into "not found" by itself, for everyone.
 */
export function DeleteButton(props: { publicId: string; editToken: string }) {
	const remove = useMutation(api.hands.remove);
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	return (
		<>
			<Button
				variant="outline"
				size="touch"
				onClick={() => {
					setError(null);
					setOpen(true);
				}}
			>
				Delete
			</Button>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent>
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
							disabled={busy}
							className="bg-destructive text-white hover:bg-destructive/85"
							onClick={async () => {
								setBusy(true);
								setError(null);
								try {
									await remove(props);
									forgetToken(props.publicId);
									setOpen(false);
								} catch (e) {
									setError(
										failureMessage(e, "Couldn't delete the hand. Try again."),
									);
								} finally {
									setBusy(false);
								}
							}}
						>
							{busy ? "Deleting…" : "Delete hand"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
