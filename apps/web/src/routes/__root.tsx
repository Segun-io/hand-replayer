import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createRootRouteWithContext,
	HeadContent,
	Outlet,
	ScriptOnce,
	Scripts,
} from "@tanstack/react-router";
import type { ConvexReactClient } from "convex/react";
import { ConvexProvider } from "convex/react";
import type { ReactNode } from "react";
import { themeScript } from "@/theme";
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
				{/* The page is dark unless the script in the head adds `light` to
				    this element, from the visitor's stored choice and before the
				    body is parsed (src/theme.ts). The server can't know the choice
				    and React never sets the class, so hydration is told to accept
				    the one it finds here. */}
				<html lang="en" suppressHydrationWarning>
					<head>
						<HeadContent />
						<ScriptOnce>{themeScript}</ScriptOnce>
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
