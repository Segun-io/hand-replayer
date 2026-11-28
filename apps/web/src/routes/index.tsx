import { convexQuery } from "@convex-dev/react-query";
import { api } from "@hand-replayer/backend/api";
import { buttonVariants } from "@hand-replayer/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({ component: HomePage });

function HomePage() {
	const hello = useQuery(convexQuery(api.hello.hello, {}));
	return (
		<main className="home">
			<div className="eyebrow">HAND REPLAYER</div>
			<h1>Every hand has a story.</h1>
			<p>Build, replay, and share your poker hands.</p>
			<p role="status">{hello.data ?? "Connecting to backend…"}</p>
			<a className={buttonVariants()} href="#start">
				Get started <span aria-hidden="true">→</span>
			</a>
		</main>
	);
}
