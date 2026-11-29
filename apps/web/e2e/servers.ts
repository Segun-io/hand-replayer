/**
 * The servers this run's tests use. scripts/e2e.mjs starts them on free
 * ports for the run and passes their URLs in; run the tests with
 * `pnpm --filter web test:e2e`.
 */
function required(name: string): string {
	const value = process.env[name];
	if (!value)
		throw new Error(
			`${name} is not set. Run the e2e tests with \`pnpm --filter web test:e2e\`, which starts the servers they use.`,
		);
	return value;
}

/** This run's web server. */
export const webUrl = () => required("E2E_WEB_URL");

/** This run's local Convex backend. */
export const BACKEND = process.env.E2E_NO_BACKEND
	? ""
	: required("E2E_CONVEX_URL");
