import { ConvexQueryClient } from "@convex-dev/react-query";
import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
	const convexUrl = import.meta.env.VITE_CONVEX_URL;
	const convexQueryClient = convexUrl
		? new ConvexQueryClient(convexUrl)
		: undefined;
	const queryClient = new QueryClient(
		convexQueryClient
			? {
					defaultOptions: {
						queries: {
							queryKeyHashFn: convexQueryClient.hashFn(),
							queryFn: convexQueryClient.queryFn(),
						},
					},
				}
			: undefined,
	);
	convexQueryClient?.connect(queryClient);
	return createRouter({
		routeTree,
		context: { queryClient, convexClient: convexQueryClient?.convexClient },
	});
};

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
