// Run by start-local-convex.sh before `convex dev`. Exits 1, saying why, when
// the arguments are not the two port flags, or when `convex dev` would pick a
// cloud or self-hosted deployment instead of a local one.
//
// The Convex CLI (1.51) picks its target in `resolveBaseDeploymentSelection`
// (src/cli/lib/deploymentSelection.ts): from its flags, then from these
// variables in the environment, then in .env.local and .env in the folder it
// runs in (packages/backend). A deploy key or a self-hosted URL and key choose
// that deployment; CONVEX_DEPLOYMENT chooses its own unless it names an
// anonymous (local) one. Only with none of them does CONVEX_AGENT_MODE=anonymous
// give a local backend. The check is stricter than the CLI: a variable set
// anywhere counts, even where the CLI would read another value first.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BACKEND = join(dirname(dirname(fileURLToPath(import.meta.url))), "packages/backend");
const SELECTING = [
	"CONVEX_DEPLOY_KEY",
	"CONVEX_DEPLOYMENT_TOKEN",
	"CONVEX_SELF_HOSTED_URL",
	"CONVEX_SELF_HOSTED_ADMIN_KEY",
];
const LOCAL_DEPLOYMENT = /^(anonymous:)?anonymous-[\w-]+$/;

function refuse(message) {
	console.error(`start-local-convex.sh: ${message}`);
	process.exit(1);
}

const args = process.argv.slice(2);
const ports = {};
for (let i = 0; i < args.length; i += 2) {
	const [flag, value] = [args[i], args[i + 1]];
	if (
		!["--local-cloud-port", "--local-site-port"].includes(flag) ||
		flag in ports ||
		!/^\d+$/.test(value ?? "") ||
		Number(value) < 1 ||
		Number(value) > 65535
	) {
		refuse(
			`it takes no arguments, or exactly --local-cloud-port <port> --local-site-port <port>; got: ${args.join(" ")}`,
		);
	}
	ports[flag] = value;
}
if (args.length !== 0 && Object.keys(ports).length !== 2) {
	refuse("pass both --local-cloud-port and --local-site-port, or neither.");
}

/** The values a dotenv file sets, read loosely: an unclear value counts as set. */
function readEnvFile(path) {
	let text;
	try {
		text = readFileSync(path, "utf8");
	} catch (error) {
		refuse(`can't read ${path} to check it doesn't select a cloud deployment (${error.code}).`);
	}
	const values = [];
	// Line ends as the CLI's dotenv (16.6) reads them: CR, CRLF and LF.
	for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
		const match = /^\s*(?:export\s+)?([\w.-]+)\s*[=:]\s*(.*)$/.exec(line);
		if (!match) continue;
		let value = match[2].trim();
		const quote = /^(['"`])(.*)\1$/.exec(value);
		if (quote) value = quote[2];
		else value = value.replace(/\s+#.*$/, "").trim();
		values.push([match[1], value]);
	}
	return values;
}

const sources = [["the environment", Object.entries(process.env)]];
for (const name of [".env.local", ".env"]) {
	const path = join(BACKEND, name);
	if (existsSync(path)) sources.push([`packages/backend/${name}`, readEnvFile(path)]);
}
for (const [source, values] of sources) {
	for (const [name, value] of values) {
		const cloud =
			(SELECTING.includes(name) && value !== "") ||
			(name === "CONVEX_DEPLOYMENT" && value !== "" && !LOCAL_DEPLOYMENT.test(value));
		if (cloud) {
			refuse(
				`${name} in ${source} selects a Convex deployment that isn't local, and this script only starts a local backend. Remove it${source === "the environment" ? " from the environment" : ` from ${source}`} and run it again.`,
			);
		}
	}
}
