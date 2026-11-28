import { createFileRoute } from "@tanstack/react-router";
import { NewHandPage } from "@/editor/page";

// The hand editor on a new hand: build it from the setup to the showdown.
export const Route = createFileRoute("/new")({
	head: () => ({ meta: [{ title: "New hand · Hand Replayer" }] }),
	component: NewHandPage,
});
