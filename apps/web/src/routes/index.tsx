import { createFileRoute } from "@tanstack/react-router";
import ReplayerPage from "@/replayer/page";

// The home page is the replayer: it opens on the paste box.
export const Route = createFileRoute("/")({ component: ReplayerPage });
