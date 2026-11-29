// Type checks only (`pnpm check-types`); nothing imports this file. A save
// calls `hands:create` with the person check's token, whichever way it is
// called: the action's type as the client sees it requires the token, so a
// second caller that leaves it out doesn't compile (issue #65). The lines
// below fail the type check if the token ever becomes optional again.
import { api } from "@hand-replayer/backend/api";
import type { ConvexReactClient } from "convex/react";

export const withoutToken = (convex: ConvexReactClient) =>
	// @ts-expect-error A save needs the person check's token.
	convex.action(api.hands.create, { record: {} });

export const withToken = (convex: ConvexReactClient) =>
	convex.action(api.hands.create, { record: {}, turnstileToken: "token" });
