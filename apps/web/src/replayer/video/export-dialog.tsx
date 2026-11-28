import {
	loadTableFonts,
	type ThemeName,
	type Timeline,
	type Units,
} from "@hand-replayer/table";
import { Button } from "@hand-replayer/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@hand-replayer/ui/components/dialog";
import { Switch } from "@hand-replayer/ui/components/switch";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { namesOf } from "../hand-text";
import { field, label } from "../ui";
import { SPEEDS, type Speed } from "../use-playback";
import {
	browserEnv,
	type ExportMode,
	encodeFast,
	exportMode,
	recordRealtime,
} from "./encode";
import { equityByStep } from "./equity-all";
import {
	FPS,
	RATIOS,
	type Ratio,
	RUN_TWICE_CAPTION,
	videoFileName,
	videoPlan,
} from "./frames";

type Phase =
	| { kind: "setup"; said?: string }
	| { kind: "equity"; done: number; total: number }
	| { kind: "frames"; done: number; total: number }
	| {
			kind: "done";
			url: string;
			name: string;
			size: number;
			duration: number;
	  }
	| { kind: "failed"; message: string };

const count = (n: number) => n.toLocaleString("en-US");
const clock = (ms: number) => {
	const s = Math.round(ms / 1000);
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const megabytes = (bytes: number) =>
	`${(bytes / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 1 })} MB`;

/**
 * "Export video" in the replay, and its dialog: the video's shape, speed and
 * what it shows, then the progress, and the file to download. The video is
 * made in this browser; nothing is sent anywhere.
 */
export function ExportVideoButton(props: {
	timeline: Timeline;
	units: Units;
	anonymize: boolean;
	speed: Speed;
	theme: ThemeName;
}) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button variant="outline" size="touch" onClick={() => setOpen(true)}>
				Export video
			</Button>
			{open && <ExportDialog {...props} onClose={() => setOpen(false)} />}
		</>
	);
}

function ExportDialog(props: {
	timeline: Timeline;
	units: Units;
	anonymize: boolean;
	speed: Speed;
	theme: ThemeName;
	onClose: () => void;
}) {
	const { timeline } = props;
	const hasNotes = !!timeline.frames.some((f) => f.note);
	const [ratio, setRatio] = useState<Ratio>("9:16");
	const [speed, setSpeed] = useState<Speed>(props.speed);
	const [units, setUnits] = useState<Units>(props.units);
	const [anonymize, setAnonymize] = useState(props.anonymize);
	const [notes, setNotes] = useState(true);
	const [stats, setStats] = useState(true);
	const [phase, setPhase] = useState<Phase>({ kind: "setup" });
	const [mode, setMode] = useState<ExportMode | null>(null);
	const job = useRef<AbortController | null>(null);
	const speedId = useId();

	const { width, height } = RATIOS[ratio];
	const duration = timeline.duration / speed;

	useEffect(() => {
		let current = true;
		setMode(null);
		exportMode(browserEnv(), width, height).then((m) => current && setMode(m));
		return () => {
			current = false;
		};
	}, [width, height]);

	// Closing the dialog, or leaving the page, stops the work and lets go of the file.
	const url = phase.kind === "done" ? phase.url : null;
	useEffect(() => () => job.current?.abort(), []);
	useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

	const start = async () => {
		if (!mode || mode.kind === "none") return;
		const controller = new AbortController();
		job.current = controller;
		const { signal } = controller;
		// Nothing from a cancelled export reaches the dialog, which has moved on.
		const show = (next: Phase) => {
			if (!signal.aborted) setPhase(next);
		};
		const names = namesOf(timeline, anonymize);
		try {
			const text = [
				...Object.values(names.short),
				...(notes ? timeline.frames.map((f) => f.note ?? "") : []),
				RUN_TWICE_CAPTION,
			].join(" ");
			await loadTableFonts(text);
			let equity: Awaited<ReturnType<typeof equityByStep>> = [];
			if (stats) {
				show({ kind: "equity", done: 0, total: 1 });
				equity = await equityByStep(timeline, signal, (done, total) =>
					show({ kind: "equity", done, total }),
				);
			}
			const options = {
				ratio,
				speed,
				units,
				theme: props.theme,
				notes: notes && hasNotes,
				stats,
			};
			const plan = videoPlan(timeline, options, names, equity);
			show({ kind: "frames", done: 0, total: plan.frameCount });
			// Brought up to date once a frame of the page, not once a frame of video.
			let shown = 0;
			const onProgress = (done: number) => {
				if (performance.now() - shown < 100 && done < plan.frameCount) return;
				shown = performance.now();
				show({ kind: "frames", done, total: plan.frameCount });
			};
			const blob =
				mode.kind === "fast"
					? await encodeFast(plan, { signal, onProgress })
					: await recordRealtime(plan, mode, { signal, onProgress });
			if (signal.aborted) return;
			show({
				kind: "done",
				url: URL.createObjectURL(blob),
				name: videoFileName(timeline, ratio, anonymize, mode.extension),
				size: blob.size,
				duration: plan.duration,
			});
		} catch (error) {
			if (signal.aborted) return;
			show({
				kind: "failed",
				message: error instanceof Error ? error.message : String(error),
			});
		} finally {
			if (job.current === controller) job.current = null;
		}
	};

	const cancel = () => {
		job.current?.abort();
		job.current = null;
		setPhase({ kind: "setup", said: "Export cancelled. No file was made." });
	};

	const working = phase.kind === "equity" || phase.kind === "frames";

	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) props.onClose();
			}}
		>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						{phase.kind === "done" ? "The video is ready" : "Export video"}
					</DialogTitle>
					<DialogDescription>
						The video is made in this browser from the replay, and nothing is
						sent anywhere.
					</DialogDescription>
				</DialogHeader>

				{(phase.kind === "setup" || phase.kind === "failed") && (
					<>
						<fieldset className="flex flex-col gap-1">
							<legend className={`${label} mb-1`}>Shape</legend>
							<div className="grid grid-cols-3 border border-input bg-background">
								{(Object.keys(RATIOS) as Ratio[]).map((r) => (
									<ShapeOption
										key={r}
										ratio={r}
										checked={ratio === r}
										onPick={() => setRatio(r)}
									/>
								))}
							</div>
						</fieldset>

						<div className="flex flex-wrap items-end gap-x-6 gap-y-1">
							<div className="flex flex-col gap-1">
								<label htmlFor={speedId} className={label}>
									Speed
								</label>
								<select
									id={speedId}
									className={`${field} h-11 w-[76px] px-2 text-sm font-semibold tabular-nums`}
									value={speed}
									onChange={(e) => setSpeed(Number(e.target.value) as Speed)}
								>
									{SPEEDS.map((s) => (
										<option key={s} value={s}>
											{s}×
										</option>
									))}
								</select>
							</div>
							<div className="grid grid-cols-2 gap-x-6">
								<Toggle
									label="BB"
									checked={units === "bb"}
									onChange={(on) => setUnits(on ? "bb" : "chips")}
								/>
								<Toggle
									label="Hide names"
									checked={anonymize}
									onChange={setAnonymize}
								/>
								<Toggle
									label="Notes"
									checked={notes && hasNotes}
									disabled={!hasNotes}
									onChange={setNotes}
								/>
								<Toggle
									label="Stats and equity"
									checked={stats}
									onChange={setStats}
								/>
							</div>
						</div>

						<p className={`${label} tabular-nums`} data-video-plan>
							{width} × {height} · {FPS} fps · {clock(duration)}
							{!hasNotes && " · No notes in this hand"}
						</p>

						{timeline.record.secondBoard && (
							<Bar>
								<span className="font-bold">Run twice.</span> The video shows
								the first board only, and says so along its bottom edge.
							</Bar>
						)}

						<ModeLine mode={mode} duration={duration} />

						{phase.kind === "failed" && (
							<p
								role="alert"
								className="border-l-4 border-destructive bg-background px-3 py-3"
							>
								<span className="font-bold">The video wasn't made.</span>{" "}
								{phase.message}
							</p>
						)}
						{phase.kind === "setup" && phase.said && (
							<p role="status" className="text-muted-foreground">
								{phase.said}
							</p>
						)}

						<DialogFooter>
							<Button
								size="touch"
								disabled={!mode || mode.kind === "none"}
								onClick={start}
							>
								{mode?.kind === "realtime" && mode.extension === "webm"
									? "Record WebM"
									: mode?.kind === "realtime"
										? "Record MP4"
										: "Export MP4"}
							</Button>
						</DialogFooter>
					</>
				)}

				{working && (
					<>
						<div className="flex flex-col gap-2">
							<p className={`${label} tabular-nums`} aria-live="off">
								{phase.kind === "equity"
									? `Working out equity · ${count(phase.done)} of ${count(phase.total)}`
									: mode?.kind === "realtime"
										? `Recording · ${clock((phase.done / FPS) * 1000)} of ${clock(duration)}`
										: `Encoding · frame ${count(phase.done)} of ${count(phase.total)}`}
							</p>
							<progress
								className="reading"
								aria-label="Exporting the video"
								max={phase.total}
								value={phase.done}
							/>
						</div>
						<ModeLine mode={mode} duration={duration} />
						<DialogFooter>
							<Button variant="ghost" size="touch" onClick={cancel}>
								Cancel
							</Button>
						</DialogFooter>
					</>
				)}

				{phase.kind === "done" && (
					<>
						<p className="break-all">
							<span className="font-bold">{phase.name}</span>
							<span className="text-muted-foreground">
								{" "}
								· {clock(phase.duration)} · {megabytes(phase.size)}
							</span>
						</p>
						<DialogFooter>
							<Button
								variant="ghost"
								size="touch"
								onClick={() => setPhase({ kind: "setup" })}
							>
								Make another
							</Button>
							<a
								href={phase.url}
								download={phase.name}
								className="inline-flex h-11 items-center justify-center bg-primary px-4 text-sm font-semibold text-primary-foreground outline-none hover:bg-primary/85 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px"
							>
								Download
							</a>
						</DialogFooter>
					</>
				)}
			</DialogContent>
		</Dialog>
	);
}

/** Says how this browser makes the video, so a slow one is no surprise. */
function ModeLine({
	mode,
	duration,
}: {
	mode: ExportMode | null;
	duration: number;
}) {
	if (!mode)
		return <p className="text-muted-foreground">Checking this browser…</p>;
	if (mode.kind === "fast")
		return (
			<p className="text-muted-foreground" data-mode="fast">
				Encoded as H.264 MP4 with WebCodecs, faster than real time.
			</p>
		);
	if (mode.kind === "realtime")
		return (
			<Bar data-mode="realtime">
				<span className="font-bold">Recorded in real time.</span> This browser
				can't encode H.264 quickly, so the hand is recorded as it plays, which
				takes {clock(duration)}
				{mode.extension === "webm"
					? ", as a WebM file (it can't record MP4)"
					: ""}
				. Keep this tab in front until it is done.
			</Bar>
		);
	return (
		<Bar data-mode="none">
			<span className="font-bold">This browser can't make video.</span> Use a
			recent Chrome, Edge, Firefox or Safari.
		</Bar>
	);
}

function Bar(props: { children: ReactNode; "data-mode"?: string }) {
	return (
		<p
			data-mode={props["data-mode"]}
			className="border-l-4 border-primary bg-background px-3 py-2"
		>
			{props.children}
		</p>
	);
}

function ShapeOption(props: {
	ratio: Ratio;
	checked: boolean;
	onPick: () => void;
}) {
	const { width, height, name } = RATIOS[props.ratio];
	const scale = 22 / Math.max(width, height);
	return (
		<label
			className={`relative flex h-16 cursor-pointer flex-col items-center justify-center gap-1 border-l border-border text-sm font-semibold first:border-l-0 hover:bg-muted has-[:focus-visible]:z-10 has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring ${
				props.checked
					? "bg-muted text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:bg-primary"
					: "text-muted-foreground"
			}`}
		>
			<input
				type="radio"
				name="video-shape"
				// The whole tile is the radio, so a click anywhere on it picks it.
				className="absolute inset-0 m-0 cursor-pointer appearance-none opacity-0"
				checked={props.checked}
				onChange={props.onPick}
				aria-label={`${name} ${props.ratio}`}
			/>
			<span
				aria-hidden="true"
				className="border-2 border-current"
				style={{ width: width * scale, height: height * scale }}
			/>
			<span className="tabular-nums">
				{props.ratio}{" "}
				<span className="hidden font-medium sm:inline">{name}</span>
			</span>
		</label>
	);
}

function Toggle(props: {
	label: string;
	checked: boolean;
	disabled?: boolean;
	onChange: (checked: boolean) => void;
}) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: the switch is the control.
		<label
			className={`flex h-11 items-center gap-2 text-sm font-semibold ${props.disabled ? "opacity-50" : "cursor-pointer"}`}
		>
			<Switch
				checked={props.checked}
				disabled={props.disabled}
				onCheckedChange={props.onChange}
			/>
			{props.label}
		</label>
	);
}
