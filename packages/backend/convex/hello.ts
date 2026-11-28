import { query } from "./_generated/server";

export const hello = query({
	args: {},
	handler: () => "hand-replayer backend ready",
});
