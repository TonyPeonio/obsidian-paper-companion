// Library export files, for people who do not run Zotero's local API: CSL-JSON (Zotero's
// "CSL JSON" export, a JSON array) and Better BibTeX's "Better BibTeX JSON" (an object with
// `items`, each a Zotero item plus `citationKey` and `attachments[].path`).

import { hashVersion, PAPER_TYPES, type PaperItem } from "./catalog";
import { creatorName, yearOf } from "./zotero";

type Json = Record<string, unknown>;

/** Why an export file could not be used, with what to do about it. */
export function explainExportError(path: string, err: unknown): string {
	const code = typeof err === "object" && err !== null && "code" in err && typeof err.code === "string" ? err.code : "";
	const message = err instanceof Error ? err.message : String(err);
	const fix = 'Check "Export file" in the plugin settings, or start Zotero and sync again.';
	if (code === "ENOENT") return `Zotero is not reachable and there is no export file at ${path}. ${fix}`;
	if (code === "EISDIR") return `Zotero is not reachable and the export file setting points at a folder (${path}), not a file. ${fix}`;
	if (code === "EACCES" || code === "EPERM") return `Zotero is not reachable and the export file at ${path} cannot be read (permission denied). ${fix}`;
	if (err instanceof SyntaxError) return `The export file at ${path} is not valid JSON (${message}). Export the library again as CSL JSON or Better BibTeX JSON.`;
	return `The export file at ${path} could not be used: ${message} Export the library as CSL JSON or Better BibTeX JSON.`;
}

export function parseExport(text: string): PaperItem[] {
	// A file saved by a Windows editor may start with a byte-order mark, which JSON.parse rejects.
	const json = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown;
	if (Array.isArray(json)) return json.map((row) => fromCsl(row as Json)).filter((x): x is PaperItem => x !== null);
	if (json && typeof json === "object" && Array.isArray((json as Json).items)) {
		return ((json as Json).items as Json[]).map(fromBetterBibTeX).filter((x): x is PaperItem => x !== null);
	}
	throw new Error("Not a CSL-JSON array or a Better BibTeX JSON export.");
}

const CSL_TYPES: Record<string, string> = {
	"article-journal": "journalArticle",
	"paper-conference": "conferencePaper",
	article: "preprint",
	book: "book",
	chapter: "bookSection",
	thesis: "thesis",
	report: "report",
	webpage: "webpage",
	manuscript: "manuscript",
	document: "document",
};

export function fromCsl(row: Json): PaperItem | null {
	const itemType = CSL_TYPES[typeof row.type === "string" ? row.type : ""] ?? "";
	if (!PAPER_TYPES.has(itemType)) return null;
	const title = typeof row.title === "string" ? row.title : "(untitled)";
	const authors = Array.isArray(row.author)
		? (row.author as Json[]).map((a) => (typeof a.literal === "string" ? a.literal : [a.family, a.given].filter((x) => typeof x === "string" && x).join(", "))).filter(Boolean)
		: [];
	const issued = (row.issued as Json | undefined)?.["date-parts"];
	const year = Array.isArray(issued) && Array.isArray(issued[0]) && issued[0][0] !== undefined ? String(issued[0][0]) : undefined;
	const id = typeof row.id === "string" ? row.id : typeof row.id === "number" ? String(row.id) : title;
	const abstract = typeof row.abstract === "string" ? row.abstract.trim() : "";
	const tags = typeof row.keyword === "string" ? row.keyword.split(/[,;]\s*/).filter(Boolean) : [];
	return {
		key: `csl:${id}`,
		version: hashVersion(`${title}|${abstract}|${year ?? ""}`),
		itemType,
		title,
		creators: authors,
		year,
		doi: typeof row.DOI === "string" && row.DOI ? row.DOI : undefined,
		url: typeof row.URL === "string" && row.URL ? row.URL : undefined,
		abstract,
		tags,
		collections: [],
		citationKey: typeof row["citation-key"] === "string" ? row["citation-key"] : /^[A-Za-z][\w-]{2,}$/.test(id) ? id : undefined,
	};
}

export function fromBetterBibTeX(row: Json): PaperItem | null {
	const itemType = typeof row.itemType === "string" ? row.itemType : "";
	if (!PAPER_TYPES.has(itemType)) return null;
	const title = typeof row.title === "string" ? row.title : "(untitled)";
	const creators = Array.isArray(row.creators) ? (row.creators as Json[]).map(creatorName).filter(Boolean) : [];
	const abstract = typeof row.abstractNote === "string" ? row.abstractNote.trim() : "";
	const key = typeof row.itemKey === "string" ? row.itemKey : typeof row.key === "string" ? row.key : typeof row.citationKey === "string" ? row.citationKey : title;
	const tags = Array.isArray(row.tags) ? (row.tags as (Json | string)[]).map((t) => (typeof t === "string" ? t : typeof t.tag === "string" ? t.tag : "")).filter(Boolean) : [];
	const attachments = Array.isArray(row.attachments) ? (row.attachments as Json[]) : [];
	const pathOf = (a: Json): string => (typeof a.localPath === "string" ? a.localPath : typeof a.path === "string" ? a.path : "");
	const pdf = attachments.find((a) => (typeof a.contentType === "string" && a.contentType === "application/pdf") || /\.pdf$/i.test(pathOf(a)));
	const pdfPath = pdf ? (typeof pdf.localPath === "string" ? pdf.localPath : typeof pdf.path === "string" ? pdf.path : undefined) : undefined;
	const year = yearOf(typeof row.date === "string" ? row.date : "");
	return {
		key: `bbt:${key}`,
		version: hashVersion(`${title}|${abstract}|${year ?? ""}|${pdfPath ?? ""}`),
		itemType,
		title,
		creators,
		year,
		doi: typeof row.DOI === "string" && row.DOI ? row.DOI : undefined,
		url: typeof row.url === "string" && row.url ? row.url : undefined,
		abstract,
		tags,
		collections: [],
		citationKey: typeof row.citationKey === "string" && row.citationKey ? row.citationKey : undefined,
		pdfPath,
		dateModified: typeof row.dateModified === "string" ? row.dateModified : undefined,
	};
}
