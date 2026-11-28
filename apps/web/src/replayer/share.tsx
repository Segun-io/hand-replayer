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
import { useAction, useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { type ReactNode, useId, useRef, useState } from "react";
import { PersonCheck } from "./person-check";
import { forgetToken, rememberToken } from "./saved-hands";
import { field, label } from "./ui";

export const handPath = (publicId: string) => `/h/${publicId}`;
const absolute = (path: string) => new URL(path, window.location.origin).href;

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

async function copy(text: string) {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}

/**
 * "Save & share" in the replay of a pasted hand. Opens the dialog, where the
 * person check runs; "Save" then saves the hand, keeps its edit token in this
 * browser and copies the link, and the dialog shows the link. A hand saved
 * once is shared again, not saved twice.
 */
export function SaveShareButton({ record }: { record: HandRecord }) {
	const create = useAction(api.hands.create);
	const [saved, setSaved] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [copied, setCopied] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [open, setOpen] = useState(false);
	const [token, setToken] = useState<string | null>(null);
	// A token is spent by the attempt that sends it; a new check makes another.
	const [attempt, setAttempt] = useState(0);

	const save = async () => {
		if (!token) return;
		setSaving(true);
		setError(null);
		try {
			const { publicId, editToken } = await create({
				record,
				turnstileToken: token,
			});
			rememberToken(publicId, editToken);
			setSaved(publicId);
			setCopied(await copy(absolute(handPath(publicId))));
		} catch (e) {
			setError(failureMessage(e, "Couldn't save the hand. Try again."));
			setToken(null);
			setAttempt((n) => n + 1);
		} finally {
			setSaving(false);
		}
	};

	return (
		<>
			<Button
				variant="outline"
				size="touch"
				disabled={saving}
				aria-label={saved ? "Share" : "Save & share"}
				onClick={() => {
					setCopied(false);
					setOpen(true);
				}}
			>
				{saving ? (
					"Saving…"
				) : saved ? (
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
				onOpenChange={(next) => {
					setOpen(next);
					// The widget goes with the dialog, and its token with it.
					if (!next) setToken(null);
				}}
				publicId={saved}
				copied={copied}
				error={error}
				save={
					// Drawn only while the dialog is open: Cloudflare's script loads
					// on the first open, and not on a page that never saves.
					open && !saved ? (
						<>
							<PersonCheck key={attempt} onToken={setToken} />
							<DialogFooter>
								<DialogClose render={<Button variant="ghost" size="touch" />}>
									Cancel
								</DialogClose>
								<Button size="touch" disabled={!token || saving} onClick={save}>
									{saving ? "Saving…" : "Save"}
								</Button>
							</DialogFooter>
						</>
					) : null
				}
			/>
		</>
	);
}

const LINK_GIVES =
	"Anyone with the link gets the whole hand: every player's screen name, which seat is the hero, and the original hand history. Names start hidden on the page, but anyone can show them.";

/** The link and the embed code of a saved hand, each with its own Copy. */
export function ShareDialog(props: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	publicId: string | null;
	/** The link was copied when the hand was saved. */
	copied?: boolean;
	error?: string | null;
	/**
	 * The person check and the Save button, for a hand not saved yet. Without
	 * it, a dialog with no hand says only why the save failed.
	 */
	save?: ReactNode;
}) {
	const { publicId } = props;
	const failure = props.error && (
		<p
			role="alert"
			className="border-l-4 border-destructive bg-background px-3 py-3"
		>
			{props.error}
		</p>
	);
	return (
		<Dialog open={props.open} onOpenChange={props.onOpenChange}>
			<DialogContent>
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
				) : props.save ? (
					<>
						<DialogHeader>
							<DialogTitle>
								{props.error ? "The hand wasn't saved" : "Save this hand"}
							</DialogTitle>
							<DialogDescription>
								{LINK_GIVES} Saving checks that you're a person first.
							</DialogDescription>
						</DialogHeader>
						{failure}
						{props.save}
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
