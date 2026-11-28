import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createRootRouteWithContext,
	HeadContent,
	Outlet,
	Scripts,
} from "@tanstack/react-router";
import type { ConvexReactClient } from "convex/react";
import { ConvexProvider } from "convex/react";
import type { ReactNode } from "react";
import "../styles.css";

export const Route = createRootRouteWithContext<{
	queryClient: QueryClient;
	/** Missing when the app is built with no `VITE_CONVEX_URL`. */
	convexClient?: ConvexReactClient;
}>()({
	// No page may be framed by another site, so that no one can lay a page
	// over its buttons (Delete, above all). `/embed/...` lifts this for
	// itself; it has no buttons that change anything.
	headers: () => ({ "Content-Security-Policy": "frame-ancestors 'none'" }),
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{ name: "viewport", content: "width=device-width, initial-scale=1" },
			{ title: "Hand Replayer" },
		],
	}),
	component: Root,
});

function Root() {
	const { queryClient, convexClient } = Route.useRouteContext();
	return (
		<QueryClientProvider client={queryClient}>
			<MaybeConvex client={convexClient}>
				<html lang="en">
					<head>
						<HeadContent />
					</head>
					<body>
						<Outlet />
						<Scripts />
					</body>
				</html>
			</MaybeConvex>
		</QueryClientProvider>
	);
}

function MaybeConvex(props: {
	client?: ConvexReactClient;
	children: ReactNode;
}) {
	return props.client ? (
		<ConvexProvider client={props.client}>{props.children}</ConvexProvider>
	) : (
		props.children
	);
}
