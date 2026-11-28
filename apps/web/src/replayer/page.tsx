import type { HandRecord } from "@hand-replayer/engine";
import { useEffect, useState } from "react";
import { type ImportResult, importHands } from "./import-hands";
import { PasteView } from "./paste-view";
import { ReplayView } from "./replay-view";

/** What the last paste that gave at least one hand gave. */
interface Loaded {
	/** Counts the imports, so a new paste starts a new replay. */
	id: number;
	site: string;
	hands: HandRecord[];
	problems: number;
}

/**
 * The replayer: paste a hand history and watch it back. Nothing is saved;
 * the hands live in this component.
 */
export default function ReplayerPage() {
	const [text, setText] = useState("");
	const [result, setResult] = useState<ImportResult | null>(null);
	const [loaded, setLoaded] = useState<Loaded | null>(null);
	const [index, setIndex] = useState(0);
	const [view, setView] = useState<"paste" | "replay">("paste");

	// Each view starts at its top: the replay opens on the table, not at the
	// scroll position the paste box was left at.
	const replay = view === "replay" ? loaded?.id : undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when the view changes.
	useEffect(() => {
		window.scrollTo(0, 0);
	}, [replay]);

	const importText = (value: string) => {
		const imported = importHands(value);
		setResult(imported);
		if (imported.kind !== "parsed" || imported.hands.length === 0) return;
		setLoaded({
			id: (loaded?.id ?? 0) + 1,
			site: imported.site,
			hands: imported.hands,
			problems: imported.errors.length,
		});
		setIndex(0);
		setView("replay");
	};

	if (view === "replay" && loaded)
		return (
			<ReplayView
				key={loaded.id}
				site={loaded.site}
				hands={loaded.hands}
				index={index}
				onPick={setIndex}
				problems={loaded.problems}
				onReview={() => setView("paste")}
				onNew={() => setView("paste")}
			/>
		);
	return (
		<PasteView
			text={text}
			result={result}
			onChange={(value) => {
				setText(value);
				// What the last import said no longer describes this text.
				setResult(null);
			}}
			onImport={importText}
			onBack={loaded ? () => setView("replay") : undefined}
		/>
	);
}
