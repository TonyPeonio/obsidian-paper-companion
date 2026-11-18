// Literature notes: file names, rendering, idempotent merging, section replacement, Q&A.

import { lastName, type PaperItem } from "./catalog";

export const SECTION_ABSTRACT = "Abstract";
export const SECTION_READING = "Reading notes";
export const SECTION_MY_NOTES = "My notes";
export const SECTION_QA = "Q&A";
export const READING_PLACEHOLDER = '_Run "Paper Companion: Write reading notes" with this note open to fill this section from the PDF._';

/** Characters Obsidian and file systems reject in names. */
export function safeFileName(name: string): string {
	return name
		.replace(/[\\/:*?"<>|#^[\]]/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 120);
}

/** `citationKey`, else "Author Year Short-title". */
export function noteBaseName(item: PaperItem): string {
	if (item.citationKey) return safeFileName(item.citationKey);
	const author = item.creators.length ? lastName(item.creators[0]) : "Unknown";
	const words = item.title.split(/\s+/).filter(Boolean).slice(0, 6).join(" ");
	return safeFileName([author, item.year, words].filter(Boolean).join(" "));
}

export function citationLine(item: PaperItem): string {
	const authors = item.creators.length ? item.creators.join("; ") : "Unknown";
	const where = item.doi ? `https://doi.org/${item.doi}` : (item.url ?? "");
	return `${authors}${item.year ? ` (${item.year})` : ""}. *${item.title}*.${where ? ` ${where}` : ""}`;
}

function yaml(v: string): string {
	return JSON.stringify(v);
}

export function frontmatterFor(item: PaperItem): Record<string, string | string[]> {
	const fm: Record<string, string | string[]> = { title: item.title, type: "paper" };
	if (item.creators.length) fm.authors = item.creators;
	if (item.year) fm.year = item.year;
	if (item.doi) fm.doi = item.doi;
	if (item.url) fm.url = item.url;
	fm.zotero_key = item.key;
	if (item.citationKey) fm.citation_key = item.citationKey;
	if (item.tags.length) fm.tags = item.tags.map((t) => t.replace(/\s+/g, "-"));
	if (item.pdfPath) fm.pdf = item.pdfPath;
	return fm;
}

export function renderFrontmatter(fm: Record<string, string | string[]>): string {
	const lines = ["---"];
	for (const [k, v] of Object.entries(fm)) {
		if (Array.isArray(v)) {
			lines.push(`${k}:`);
			for (const x of v) lines.push(`  - ${yaml(x)}`);
		} else lines.push(`${k}: ${yaml(v)}`);
	}
	lines.push("---");
	return lines.join("\n");
}

export function renderLiteratureNote(item: PaperItem): string {
	return [
		renderFrontmatter(frontmatterFor(item)),
		"",
		`# ${item.title}`,
		"",
		citationLine(item),
		"",
		`## ${SECTION_ABSTRACT}`,
		"",
		item.abstract || "_No abstract in Zotero._",
		"",
		`## ${SECTION_READING}`,
		"",
		READING_PLACEHOLDER,
		"",
		`## ${SECTION_MY_NOTES}`,
		"",
		"",
	].join("\n");
}

/** Splits a note into its leading frontmatter block (without the fences) and body. An empty block ("---\n---") counts. */
export function splitFrontmatter(content: string): { frontmatter: string | null; body: string } {
	const m = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(content);
	if (!m) return { frontmatter: null, body: content };
	return { frontmatter: m[1] ?? "", body: content.slice(m[0].length) };
}

/**
 * PDF paths to try for a note, in order, without repeats: the note's own `pdf` field first
 * (the user may have pointed it somewhere), then the path from the last sync.
 */
export function pdfCandidates(notePdf: unknown, catalogPdf: string | undefined): string[] {
	const out: string[] = [];
	for (const p of [notePdf, catalogPdf]) {
		const t = typeof p === "string" ? p.trim() : "";
		if (t && !out.includes(t)) out.push(t);
	}
	return out;
}

/** Top-level keys of a frontmatter block. */
export function frontmatterKeys(block: string): Set<string> {
	const keys = new Set<string>();
	for (const line of block.split(/\r?\n/)) {
		const m = /^([A-Za-z_][\w-]*):/.exec(line);
		if (m) keys.add(m[1]);
	}
	return keys;
}

/**
 * Brings an existing literature note up to date without touching the user's text: missing
 * frontmatter keys are added, missing managed sections are appended; nothing else changes.
 */
export function mergeLiteratureNote(existing: string, item: PaperItem): string {
	const { frontmatter, body } = splitFrontmatter(existing);
	const wanted = frontmatterFor(item);
	const have = frontmatter === null ? new Set<string>() : frontmatterKeys(frontmatter);
	const missing: Record<string, string | string[]> = {};
	for (const [k, v] of Object.entries(wanted)) if (!have.has(k)) missing[k] = v;
	const addKeys = Object.keys(missing).length > 0;
	const addReading = !hasSection(body, SECTION_READING);
	const addMyNotes = !hasSection(body, SECTION_MY_NOTES);
	// Nothing to add: the note is returned byte for byte (its line endings and spacing are the user's).
	if (frontmatter !== null && !addKeys && !addReading && !addMyNotes) return existing;

	let head: string;
	if (frontmatter === null) {
		head = `${renderFrontmatter(wanted)}\n${/^\r?\n/.test(body) ? "" : "\n"}`;
	} else if (!addKeys) {
		head = existing.slice(0, existing.length - body.length);
	} else {
		const extra = renderFrontmatter(missing).split("\n").slice(1, -1).join("\n");
		head = `---\n${[frontmatter, extra].filter(Boolean).join("\n")}\n---\n`;
	}
	let newBody = body;
	if (addReading) newBody = `${newBody.replace(/\s+$/, "")}\n\n## ${SECTION_READING}\n\n${READING_PLACEHOLDER}\n`;
	if (addMyNotes) newBody = `${newBody.replace(/\s+$/, "")}\n\n## ${SECTION_MY_NOTES}\n\n`;
	return `${head}${newBody}`;
}

/** Tracks whether a line sits inside a fenced code block (``` or ~~~), line by line. */
function fenceTracker(): (line: string) => boolean {
	let open: { ch: string; len: number } | null = null;
	return (line) => {
		const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
		if (!m) return open !== null;
		if (!open) {
			// "```x``` and more" is inline code: nothing after an opening backtick fence may hold a backtick.
			if (m[1][0] === "`" && m[2].includes("`")) return false;
			open = { ch: m[1][0], len: m[1].length };
			return true;
		}
		if (m[1][0] === open.ch && m[1].length >= open.len && m[2].trim() === "") open = null;
		return true;
	};
}

/** The heading lines the plugin writes itself; it never writes one inside a code block. */
const SECTION_HEADINGS = new Set([SECTION_ABSTRACT, SECTION_READING, SECTION_MY_NOTES, SECTION_QA].map((h) => `## ${h}`));
/** Those of them under which model text is written. */
const MODEL_HEADINGS = new Set([SECTION_READING, SECTION_QA].map((h) => `## ${h}`));

interface SectionRange {
	/** Offset just after the heading line's text (before its line break). */
	bodyStart: number;
	/** Offset of the next `# ` or `## ` heading, or the end of the note. */
	end: number;
}

/**
 * Where the body under `## heading` lies. A `#` line inside a fenced code block (a Python
 * comment in an answer, say) is not a heading, so it neither starts nor ends a section.
 *
 * A fence that is never closed is not a code block here: from its opening line on (`plainFrom`)
 * every heading counts. Otherwise the section holding it would run to the end of the note and
 * replacing it would delete the user's sections below, and a section below it would be
 * reported missing and appended a second time.
 *
 * A fence left open in model text does not always stay open to the end of the note: markdown
 * closes it at the next bare fence line, which may be the start or end of a code block far
 * below (the user's own under My notes, or one in an answer under Q&A). The "code block" then
 * covers the headings in between. So a fence that opens under a heading the model writes under
 * and holds one of the plugin's own section headings is not a code block either: its opening
 * line is read as plain text (`notFences`) and the fences after it pair up afresh.
 */
function sectionRange(content: string, heading: string, plainFrom = Infinity, notFences: number[] = []): SectionRange | null {
	const want = `## ${heading}`;
	const inFence = fenceTracker();
	let bodyStart = -1;
	/** Offset of the line that opened the fence still open, or -1. */
	let openedAt = -1;
	/** Whether the last heading outside code is one the model writes under. */
	let underModelHeading = false;
	/** The same, at the line that opened the fence still open. */
	let openedUnderModelHeading = false;
	let pos = 0;
	for (;;) {
		const nl = content.indexOf("\n", pos);
		const raw = content.slice(pos, nl < 0 ? content.length : nl);
		const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
		const bare = line.replace(/[ \t]+$/, "");
		if (pos < plainFrom && !notFences.includes(pos) && inFence(line)) {
			if (openedAt < 0) {
				openedAt = pos;
				openedUnderModelHeading = underModelHeading;
			}
			// A plain line reports the state the tracker is left in after this line.
			else if (!inFence("")) openedAt = -1;
			else if (openedUnderModelHeading && SECTION_HEADINGS.has(bare)) return sectionRange(content, heading, plainFrom, [...notFences, openedAt]);
		} else {
			const isHeading = /^#{1,2} /.test(line);
			if (isHeading) underModelHeading = MODEL_HEADINGS.has(bare);
			if (bodyStart >= 0) {
				if (isHeading) return { bodyStart, end: pos };
			} else if (bare === want) bodyStart = pos + line.length;
		}
		if (nl < 0) break;
		pos = nl + 1;
	}
	if (openedAt >= 0) return sectionRange(content, heading, openedAt, notFences);
	return bodyStart >= 0 ? { bodyStart, end: content.length } : null;
}

export function hasSection(content: string, heading: string): boolean {
	return sectionRange(content, heading) !== null;
}

/** The body under `## heading` (to the next `## ` or `# `), or null. */
export function sectionBody(content: string, heading: string): string | null {
	const range = sectionRange(content, heading);
	return range ? content.slice(range.bodyStart, range.end).trim() : null;
}

/** Replaces the body under `## heading`, appending the section when it is missing. */
export function replaceSection(content: string, heading: string, body: string): string {
	const range = sectionRange(content, heading);
	const text = body.trim();
	if (!range) return `${content.replace(/\s+$/, "")}\n\n## ${heading}\n\n${text}\n`;
	const after = content.slice(range.end);
	return `${content.slice(0, range.bodyStart)}\n\n${text}\n${after ? `\n${after}` : ""}`;
}

/**
 * Makes a model's markdown safe to put inside a managed section. A `# ` or `## ` line would
 * end the section as far as the next write is concerned (the next answer would land in the
 * middle of this one), so those become `###`; a code fence the model never closed would
 * swallow the user's sections below it, so it is closed.
 */
export function tameModelMarkdown(text: string): string {
	const inFence = fenceTracker();
	let opener = "```";
	let open = false;
	const lines = text
		.trim()
		.split(/\r?\n/)
		.map((line) => {
			const fenced = inFence(line);
			if (fenced && !open) opener = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? opener;
			// A plain line reports the state the tracker is left in after this line.
			open = inFence("");
			return fenced ? line : line.replace(/^#{1,2}(?=\s)/, "###");
		});
	if (open) lines.push(opener);
	return lines.join("\n");
}

/** True when the *Reading notes* section holds text other than the plugin's placeholder. */
export function hasReadingNotes(content: string): boolean {
	const body = sectionBody(content, SECTION_READING);
	return body !== null && body !== "" && body !== READING_PLACEHOLDER;
}

export function appendQA(content: string, question: string, answer: string, date: string): string {
	const entry = `**Q (${date}):** ${question.replace(/\s+/g, " ").trim()}\n\n**A:** ${tameModelMarkdown(answer)}`;
	if (!hasSection(content, SECTION_QA)) return `${content.replace(/\s+$/, "")}\n\n## ${SECTION_QA}\n\n${entry}\n`;
	const current = sectionBody(content, SECTION_QA) ?? "";
	return replaceSection(content, SECTION_QA, current ? `${current}\n\n${entry}` : entry);
}

/** YYYY-MM-DD in the user's own time zone (an ISO string is UTC: the wrong day every evening west of Greenwich). */
export function localDate(d: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * A path in `folder` for a new note called `base` that does not replace an existing file:
 * "base.md", then "base 2.md", "base 3.md", …
 */
export function freshNotePath(folder: string, base: string, exists: (path: string) => boolean): string {
	const dir = folder ? `${folder}/` : "";
	for (let n = 1; ; n++) {
		const path = `${dir}${base}${n === 1 ? "" : ` ${n}`}.md`;
		if (!exists(path)) return path;
	}
}
