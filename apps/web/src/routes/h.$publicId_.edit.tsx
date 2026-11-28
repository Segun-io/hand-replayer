import { createFileRoute } from "@tanstack/react-router";
import { EditSavedHand } from "@/editor/edit-saved";

// The hand editor on a saved hand, for the browser that holds its edit
// token. Like the hand's own page, it is left out of search engines.
export const Route = createFileRoute("/h/$publicId_/edit")({
	head: () => ({
		meta: [
			{ title: "Edit hand · Hand Replayer" },
			{ name: "robots", content: "noindex" },
		],
	}),
	component: EditRoute,
});

function EditRoute() {
	const { publicId } = Route.useParams();
	return <EditSavedHand key={publicId} publicId={publicId} />;
}
