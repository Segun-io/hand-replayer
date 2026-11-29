import { convexQuery } from "@convex-dev/react-query";
import { api } from "@hand-replayer/backend/api";
import type { HandRecord } from "@hand-replayer/engine";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useEditToken } from "@/replayer/saved-hands";
import { Message, newer } from "@/replayer/saved-view";
import { TopBar } from "@/replayer/ui";
import { draftFromRecord } from "./model";
import { EditorPage, type Stored, type Tab } from "./page";

/** The hand as the editor opened it, with this browser's token for it. */
interface Opened {
	record: HandRecord;
	editToken: string;
	updatedAt: number;
}

/**
 * The editor on a saved hand, at `/h/<id>/edit`. Only the browser that saved
 * the hand holds its edit token, so only there can it be edited.
 *
 * Once the editor is open it stays open, whatever the server says about the
 * hand afterwards: what is being edited is only on this page. If the hand is
 * deleted or saved again somewhere else meanwhile, the editor says so and
 * offers to save the work as a new hand, or, once it was saved again, over
 * that version. A save sends the `updatedAt` the editor opened, so the
 * backend refuses one that would overwrite another save unseen. An editor
 * that has just opened and not been touched (no change, no focus, no key or
 * pointer input: "in use" in `docs/design/editor.md`) has no work to keep: a
 * version saved somewhere else opens in its place (the page may have opened
 * on an older one from its cache, coming back with the Back button, say).
 */
export function EditSavedHand({ publicId }: { publicId: string }) {
	const hand = useQuery(convexQuery(api.hands.get, { publicId }));
	const editToken = useEditToken(publicId);
	// The token is read in the browser, after the page comes alive.
	const [alive, setAlive] = useState(false);
	useEffect(() => setAlive(true), []);
	const record = hand.data?.record as HandRecord | undefined;
	const updatedAt = hand.data?.updatedAt;
	const [opened, setOpened] = useState<Opened | null>(null);
	// Whether the open editor is in use; set by the editor.
	const inUse = useRef<(() => boolean) | null>(null);
	// The tab that is open, for a newer version opened in its place.
	const tab = useRef<Tab | undefined>(undefined);
	const onTab = useMemo(
		() => (open: Tab) => {
			tab.current = open;
		},
		[],
	);
	const openable =
		alive && record && !newer(record) && editToken && updatedAt !== undefined
			? { record, editToken, updatedAt }
			: null;
	// Decided while drawing, so that an editor about to be replaced is never
	// drawn with the newer version as one saved somewhere else.
	if (
		openable &&
		(!opened || (openable.updatedAt > opened.updatedAt && !inUse.current?.()))
	)
		setOpened(openable);
	// `null` is the server saying there is no such hand; while the answer is
	// on its way, or the connection is down, nothing is known.
	const stored = useMemo<Stored | null | undefined>(
		() =>
			hand.data === null
				? null
				: hand.data
					? {
							record: hand.data.record as HandRecord,
							updatedAt: hand.data.updatedAt,
						}
					: undefined,
		[hand.data],
	);

	if (opened)
		return (
			<Loaded
				// A newer version opened in place of an untouched one.
				key={opened.updatedAt}
				opened={opened}
				publicId={publicId}
				stored={stored}
				inUse={inUse}
				tab={tab.current}
				onTab={onTab}
			/>
		);
	if (hand.isPending || !alive || openable)
		return <Message title="Loading the hand…" />;
	if (hand.isError)
		return (
			<Message
				title="The hand couldn't be loaded"
				text="Check your connection and reload the page."
			/>
		);
	if (!record)
		return (
			<Message
				title="Hand not found"
				text="No hand is saved at this link. It may have been deleted, or the link may be mistyped."
				home
			/>
		);
	if (newer(record))
		return (
			<Message
				title="Reload to edit this hand"
				text="This hand was saved with a newer version of the replayer. Reload the page to edit it."
			/>
		);
	return <NotHere publicId={publicId} />;
}

/**
 * The editor, started from the record as it was when the page opened. What
 * the server sends later doesn't replace what is being edited.
 */
function Loaded(props: {
	opened: Opened;
	publicId: string;
	stored: Stored | null | undefined;
	inUse: { current: (() => boolean) | null };
	tab: Tab | undefined;
	onTab: (tab: Tab) => void;
}) {
	const [initial] = useState(() => draftFromRecord(props.opened.record));
	const [saved] = useState(() => ({
		publicId: props.publicId,
		editToken: props.opened.editToken,
		updatedAt: props.opened.updatedAt,
	}));
	return (
		<EditorPage
			initial={initial}
			saved={saved}
			stored={props.stored}
			inUse={props.inUse}
			tab={props.tab}
			onTab={props.onTab}
		/>
	);
}

function NotHere({ publicId }: { publicId: string }) {
	return (
		<div className="flex min-h-dvh flex-col">
			<TopBar home />
			<main className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 pt-8 pb-12 sm:px-6">
				<div className="flex flex-col gap-3">
					<h1 className="text-[32px] leading-[1.05] font-bold md:text-[44px]">
						This hand can't be edited here
					</h1>
					<p className="text-[15px] leading-[1.4] text-muted-foreground">
						A saved hand can be edited only in the browser that saved it, which
						keeps the hand's edit key. This browser doesn't have it.
					</p>
				</div>
				<Link
					to="/h/$publicId"
					params={{ publicId }}
					className="inline-flex h-11 w-fit items-center bg-primary px-4 text-sm font-semibold text-primary-foreground outline-none hover:bg-primary/85 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
				>
					Back to the hand
				</Link>
			</main>
		</div>
	);
}
