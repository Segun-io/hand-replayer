import { createFileRoute } from "@tanstack/react-router";
import { SavedHand } from "@/replayer/saved-view";

// A saved hand alone, for other sites' iframes. This is the one page any
// site may frame; it shows no Delete, so a page laid over it can't make the
// viewer change anything.
export const Route = createFileRoute("/embed/$publicId")({
	headers: () => ({ "Content-Security-Policy": "frame-ancestors *" }),
	head: () => ({
		meta: [
			{ title: "Hand replay · Hand Replayer" },
			{ name: "robots", content: "noindex" },
		],
	}),
	component: EmbedRoute,
});

function EmbedRoute() {
	const { publicId } = Route.useParams();
	return <SavedHand key={publicId} publicId={publicId} embed />;
}
