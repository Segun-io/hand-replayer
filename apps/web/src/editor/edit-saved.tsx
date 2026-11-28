import { convexQuery } from "@convex-dev/react-query";
import { api } from "@hand-replayer/backend/api";
import type { HandRecord } from "@hand-replayer/engine";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useEditToken } from "@/replayer/saved-hands";
import { Message, newer } from "@/replayer/saved-view";
import { TopBar } from "@/replayer/ui";
import { draftFromRecord } from "./model";
import { EditorPage } from "./page";

/**
 * The editor on a saved hand, at `/h/<id>/edit`. Only the browser that saved
 * the hand holds its edit token, so only there can it be edited.
 */
export function EditSavedHand({ publicId }: { publicId: string }) {
	const hand = useQuery(convexQuery(api.hands.get, { publicId }));
	const editToken = useEditToken(publicId);
	// The token is read in the browser, after the page comes alive.
	const [alive, setAlive] = useState(false);
	useEffect(() => setAlive(true), []);
	const record = hand.data?.record as HandRecord | undefined;

	if (hand.isPending || !alive) return <Message title="Loading the hand…" />;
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
	if (!editToken) return <NotHere publicId={publicId} />;
	return <Loaded record={record} publicId={publicId} editToken={editToken} />;
}

/**
 * The editor, started from the record as it was when the page opened. What
 * the server sends later doesn't replace what is being edited.
 */
function Loaded(props: {
	record: HandRecord;
	publicId: string;
	editToken: string;
}) {
	const [initial] = useState(() => draftFromRecord(props.record));
	const [saved] = useState(() => ({
		publicId: props.publicId,
		editToken: props.editToken,
	}));
	return <EditorPage initial={initial} saved={saved} />;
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
