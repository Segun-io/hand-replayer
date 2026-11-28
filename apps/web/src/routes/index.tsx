import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({ component: HomePage });

function HomePage() {
	return (
		<main className="home">
			<div className="eyebrow">HAND REPLAYER</div>
			<h1>Every hand has a story.</h1>
			<p>Build, replay, and share your poker hands.</p>
			<a href="#start">
				Get started <span aria-hidden="true">→</span>
			</a>
		</main>
	);
}
