import { createFileRoute, notFound } from "@tanstack/react-router";
import { lazy } from "react";
import type { TableLabSearch } from "@/dev/table-lab";

// Development builds only. In a production build the condition is false at
// build time, so the page and its fixture hands are left out of the bundle.
const TableLab = import.meta.env.DEV
	? lazy(() => import("@/dev/table-lab"))
	: () => null;

const oneOf = <T extends string>(value: unknown, options: readonly T[]) =>
	options.find((option) => option === value);
const number = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) ? value : undefined;

export const Route = createFileRoute("/dev/table")({
	validateSearch: (search: Record<string, unknown>): TableLabSearch => ({
		fixture: typeof search.fixture === "string" ? search.fixture : undefined,
		step: number(search.step),
		t: number(search.t),
		shape: oneOf(search.shape, ["wide", "tall", "square", "live"]),
		theme: oneOf(search.theme, ["dark", "light"]),
		units: oneOf(search.units, ["chips", "bb"]),
		cards: oneOf(search.cards, ["shown", "known"]),
		anon: search.anon === true ? true : undefined,
		overlay: search.overlay === true ? true : undefined,
		turn: search.turn === true ? true : undefined,
		note: typeof search.note === "string" ? search.note : undefined,
		w: number(search.w),
	}),
	beforeLoad: () => {
		if (!import.meta.env.DEV) throw notFound();
	},
	head: () => ({ meta: [{ title: "Table renderer · Hand Replayer dev" }] }),
	component: TableLabRoute,
});

function TableLabRoute() {
	return <TableLab initial={Route.useSearch()} />;
}
