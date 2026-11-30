import { Button } from "@hand-replayer/ui/components/button";
import { useEffect, useRef, useState } from "react";
import { pageTheme } from "../theme";

/**
 * Cloudflare Turnstile: the check that a save comes from a person in a
 * browser. `PersonCheck` draws the widget and hands its token up; the server
 * (`hands:create`) asks Cloudflare whether the token is good before it saves
 * anything. It has no tie to any one dialog, so every way of creating a hand
 * can put it in front of its save.
 *
 * Cloudflare's script is loaded the first time a `PersonCheck` is drawn, and
 * not before, so a page that never saves makes no request to Cloudflare.
 */

const SCRIPT =
	"https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/**
 * The site key of the `hand-replayer` Turnstile widget (issue #52). It is
 * public by design, and it is the only key a production build can have: the
 * build can't lack it, and can't carry a test key in its place (the build
 * fails if one is in it; see `apps/web/vite.config.ts`).
 */
export const PRODUCTION_SITE_KEY = "0x4AAAAAAGXZY4gu4S8-BaTI";
/**
 * In development and tests: `VITE_TURNSTILE_SITE_KEY` if set, or else
 * Cloudflare's always-pass test site key, which works on any host and whose
 * token only a test secret accepts. A production build drops this branch.
 */
const SITE_KEY: string = import.meta.env.PROD
	? PRODUCTION_SITE_KEY
	: import.meta.env.VITE_TURNSTILE_SITE_KEY || "1x00000000000000000000AA";

/** The widget's width at `size: "flexible"` is at least this. */
const FLEXIBLE_MIN_WIDTH = 300;

type Turnstile = {
	render(
		container: HTMLElement,
		options: {
			sitekey: string;
			action?: string;
			theme?: "auto" | "light" | "dark";
			size?: "normal" | "flexible" | "compact";
			callback?: (token: string) => void;
			"expired-callback"?: () => void;
			"error-callback"?: (code: string) => boolean | undefined;
		},
	): string | undefined;
	remove(widgetId: string): void;
};

declare global {
	interface Window {
		turnstile?: Turnstile;
	}
}

let loading: Promise<Turnstile> | null = null;

/** Loads Cloudflare's script once; a failed load is tried again next time. */
function loadTurnstile(): Promise<Turnstile> {
	if (window.turnstile) return Promise.resolve(window.turnstile);
	loading ??= new Promise<Turnstile>((resolve, reject) => {
		const script = document.createElement("script");
		script.src = SCRIPT;
		script.async = true;
		const failed = () => {
			loading = null;
			script.remove();
			reject(new Error("Turnstile didn't load"));
		};
		script.onload = () =>
			window.turnstile ? resolve(window.turnstile) : failed();
		script.onerror = failed;
		document.head.append(script);
	});
	return loading;
}

type State = "loading" | "waiting" | "passed" | "failed" | "blocked";

const MESSAGES: Record<State, string> = {
	loading: "Loading the check that you're a person…",
	waiting: "",
	passed: "",
	// Not "reload": a reload loses the hand that is being saved. Not "close
	// this" either: after a save that got no answer, closing the dialog drops
	// the edit token that is the only way to that hand's link (issue #133), so
	// the check is tried again in place, with `RETRY`.
	failed:
		"The check that you're a person didn't work. Try it again; the hand stays on the page.",
	blocked:
		"The check that you're a person couldn't load, so the hand can't be saved. Check the connection, or let challenges.cloudflare.com through if a blocker stops it, then try it again.",
};

/** The button under a failed or blocked check, which draws it again. */
const RETRY = "Try the check again";

/**
 * The Turnstile widget. Calls `onToken` with a token once the check passes,
 * and with `null` when the token expires or the check fails. A token is good
 * for one save: after a save is tried, draw a new `PersonCheck` (change its
 * `key`) to get another. A check that failed or couldn't load offers "Try the
 * check again", which draws it again in place (loading Cloudflare's script
 * again if it never loaded), so whatever holds it stays open.
 */
export function PersonCheck(props: {
	onToken: (token: string | null) => void;
}) {
	const box = useRef<HTMLDivElement>(null);
	const onToken = useRef(props.onToken);
	onToken.current = props.onToken;
	const [state, setState] = useState<State>("loading");
	// Each round draws the widget once; "Try the check again" starts another.
	const [round, setRound] = useState(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new round draws the widget again
	useEffect(() => {
		let gone = false;
		let widget: string | undefined;
		loadTurnstile().then(
			(turnstile) => {
				const container = box.current;
				if (gone || !container) return;
				widget = turnstile.render(container, {
					sitekey: SITE_KEY,
					action: "save",
					// In the page's theme, which can't change while the dialog
					// that holds this is open.
					theme: pageTheme(),
					// A phone's dialog is narrower than the flexible widget's least.
					size:
						container.clientWidth >= FLEXIBLE_MIN_WIDTH
							? "flexible"
							: "compact",
					callback: (token) => {
						setState("passed");
						onToken.current(token);
					},
					"expired-callback": () => onToken.current(null),
					"error-callback": () => {
						setState("failed");
						onToken.current(null);
						// Handled: Turnstile retries by itself.
						return true;
					},
				});
				setState("waiting");
			},
			() => {
				if (!gone) setState("blocked");
			},
		);
		return () => {
			gone = true;
			if (widget) window.turnstile?.remove(widget);
		};
	}, [round]);

	const message = MESSAGES[state];
	return (
		<div className="flex flex-col gap-2" data-person-check={state}>
			<div ref={box} className={state === "blocked" ? "hidden" : "min-h-16"} />
			{message &&
				(state === "loading" ? (
					<p className="text-muted-foreground">{message}</p>
				) : (
					<p
						role="alert"
						className="border-l-4 border-destructive bg-background px-3 py-3"
					>
						{message}
					</p>
				))}
			{(state === "failed" || state === "blocked") && (
				<Button
					variant="outline"
					size="touch"
					className="self-start"
					onClick={() => {
						onToken.current(null);
						setState("loading");
						setRound((n) => n + 1);
					}}
				>
					{RETRY}
				</Button>
			)}
		</div>
	);
}
