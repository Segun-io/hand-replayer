import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	resolve: {
		tsconfigPaths: true,
	},
	plugins: [
		cloudflare({
			viteEnvironment: { name: "ssr" },
			// scripts/e2e.mjs sets E2E_WEB_URL for the server it starts. Those
			// servers need no debugger, and the plugin would pick the first free
			// port from 9229, the same one for every run that starts together.
			...(process.env.E2E_WEB_URL ? { inspectorPort: false as const } : {}),
		}),
		tailwindcss(),
		tanstackStart(),
		viteReact(),
	],
});
