import { createFileRoute } from "@tanstack/react-router";
import ReplayerPage from "@/replayer/page";

// The replayer: it opens on the paste box, and replays what is pasted.
export const Route = createFileRoute("/replay")({
	head: () => ({
		meta: [{ title: "Replay a hand history · Hand Replayer" }],
	}),
	component: ReplayerPage,
});
