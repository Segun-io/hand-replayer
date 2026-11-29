import { createFileRoute } from "@tanstack/react-router";
import StartPage from "@/replayer/start";

// The home page is the start screen: the two ways to get a hand.
export const Route = createFileRoute("/")({ component: StartPage });
