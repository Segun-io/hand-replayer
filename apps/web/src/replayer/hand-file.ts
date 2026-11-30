/**
 * A hand-history file chosen or dropped on the paste view: read in the
 * browser, never sent anywhere, and then imported as a paste is.
 */

/**
 * The largest file that is read, in bytes. A paste has no such limit, only
 * the 2,000 hands an import takes (`MAX_HANDS`); 2,000 hands of either site
 * are a few megabytes, so 20 MB holds a whole session with room to spare
 * while keeping a mistaken choice (a video, a disk image) out of the box.
 */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

const megabytes = (bytes: number) =>
	`${(bytes / (1024 * 1024)).toLocaleString("en-US", { maximumFractionDigits: 1 })} MB`;

/** What is wrong with a file before it is read, or null when it can be read. */
export function fileProblem(file: {
	name: string;
	type: string;
	size: number;
}): string | null {
	const text = /\.txt$/i.test(file.name) || file.type === "text/plain";
	if (!text)
		return `“${file.name}” isn’t a text file. Choose a .txt hand history.`;
	if (file.size > MAX_FILE_BYTES)
		return `“${file.name}” is ${megabytes(file.size)}. A file of at most ${megabytes(MAX_FILE_BYTES)} can be read.`;
	return null;
}

/**
 * The text of a file, with its line ends made the ones a paste box gives,
 * or a message when it can't be had: a file that isn't text, is too large,
 * can't be read, or turns out to hold binary data under a .txt name.
 */
export async function readHandFile(
	file: File,
): Promise<{ text: string } | { problem: string }> {
	const before = fileProblem(file);
	if (before) return { problem: before };
	let text: string;
	try {
		text = await file.text();
	} catch {
		return { problem: `“${file.name}” couldn’t be read.` };
	}
	// A NUL is never in a hand history and always in an image or archive.
	if (text.includes("\u0000"))
		return {
			problem: `“${file.name}” isn’t a text file. Choose a .txt hand history.`,
		};
	return { text: text.replace(/\r\n?/g, "\n") };
}
