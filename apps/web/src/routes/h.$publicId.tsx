import { createFileRoute } from "@tanstack/react-router";
import { SavedHand } from "@/replayer/saved-view";

// A saved hand. Its link is all it takes to watch it, so search engines are
// asked to leave it out.
export const Route = createFileRoute("/h/$publicId")({
	head: () => ({
		meta: [
			{ title: "Saved hand · Hand Replayer" },
			{ name: "robots", content: "noindex" },
		],
	}),
	component: SavedHandRoute,
});

function SavedHandRoute() {
	const { publicId } = Route.useParams();
	return <SavedHand key={publicId} publicId={publicId} />;
}
