// The paper catalog (one compact record per Zotero item), the semantic index over it, and
// ranking. Persisted by the plugin as JSON; nothing here imports `obsidian`.

import { cosine } from "./ollama";

export interface PaperItem {
	/** Zotero item key, or a stable id from an export file. */
	key: string;
	/** Changes whenever the item changes (Zotero version, or a content hash for exports). */
	version: number;
	itemType: string;
	title: string;
	/** "Last, First" or a single name per creator, authors first. */
	creators: string[];
	year?: string;
	doi?: string;
	url?: string;
	abstract: string;
	tags: string[];
	/** Collection names. */
	collections: string[];
	citationKey?: string;
	/** Absolute path of the PDF when it could be resolved. */
	pdfPath?: string;
	dateModified?: string;
}

export interface Catalog {
	version: 1;
	source: "zotero" | "export";
	updated: string;
	items: Record<string, PaperItem>;
}

export interface PaperIndex {
	version: 1;
	model: string;
	/** Item key → the catalog version that was embedded and the vector. */
	vectors: Record<string, { version: number; vec: number[] }>;
}

export const PAPER_TYPES = new Set(["journalArticle", "conferencePaper", "preprint", "book", "bookSection", "thesis", "report", "webpage", "manuscript", "document"]);

export function emptyCatalog(source: Catalog["source"]): Catalog {
	return { version: 1, source, updated: new Date(0).toISOString(), items: {} };
}

export function emptyIndex(model: string): PaperIndex {
	return { version: 1, model, vectors: {} };
}

/** What the embedding model sees for an item. */
export function embedText(item: PaperItem): string {
	return `${item.title}\n${item.abstract}`.trim();
}

/** Items that have no vector yet, or whose catalog version differs from the embedded one, or when the model changed. */
export function itemsNeedingEmbedding(catalog: Catalog, index: PaperIndex, model: string): PaperItem[] {
	if (index.model !== model) return Object.values(catalog.items);
	return Object.values(catalog.items).filter((it) => index.vectors[it.key]?.version !== it.version);
}

/** Drops vectors of items no longer in the catalog. */
export function pruneIndex(catalog: Catalog, index: PaperIndex): PaperIndex {
	const vectors: PaperIndex["vectors"] = {};
	for (const [key, v] of Object.entries(index.vectors)) if (catalog.items[key]) vectors[key] = v;
	return { ...index, vectors };
}

export interface Ranked {
	item: PaperItem;
	score: number;
	/** How the score was produced. */
	by: "semantic" | "keyword";
}

/**
 * The catalog key of the paper a note's frontmatter names, or undefined when the catalog has
 * no such paper. `zotero_key` wins when the catalog knows it. Otherwise the same paper may be
 * listed under another key: a Better BibTeX export prefixes Zotero's key with "bbt:", so a
 * note made while syncing from Zotero must still match after a sync from the export file, and
 * the other way round. Failing that, the citation key decides (`citekey` is what the Zotero
 * Integration plugin writes, `citation_key` what this plugin writes).
 */
export function resolveItemKey(frontmatter: Record<string, unknown> | null | undefined, catalog: Catalog): string | undefined {
	if (!frontmatter) return undefined;
	const key = typeof frontmatter.zotero_key === "string" ? frontmatter.zotero_key.trim() : "";
	if (key) {
		if (catalog.items[key]) return key;
		const other = key.startsWith("bbt:") ? key.slice(4) : `bbt:${key}`;
		if (catalog.items[other]) return other;
	}
	const citekey = [frontmatter.citekey, frontmatter.citation_key].find((v): v is string => typeof v === "string" && v.trim() !== "")?.trim();
	if (!citekey) return undefined;
	return Object.values(catalog.items).find((item) => item.citationKey === citekey)?.key;
}

/**
 * Whether a query can be ranked by meaning, and if not, why, as a clause for the search box.
 * Vectors made by one embedding model cannot be compared with a query embedded by another.
 */
export function semanticSearchState(catalog: Catalog, index: PaperIndex, model: string): { ready: boolean; reason: string } {
	const total = Object.keys(catalog.items).length;
	const embedded = Object.keys(index.vectors).filter((k) => catalog.items[k]).length;
	if (index.model !== model && embedded > 0) return { ready: false, reason: `the embedding model changed to ${model}; sync to search by meaning again` };
	if (embedded === 0) return { ready: false, reason: `no paper is embedded yet; sync with Ollama running (ollama pull ${model}) to search by meaning` };
	if (embedded < total) return { ready: true, reason: `${embedded} of ${total} papers are embedded; sync to finish` };
	return { ready: true, reason: "" };
}

export interface SyncResult {
	count: number;
	source: Catalog["source"];
	withPdf: number;
	/** Papers without a PDF only because the linked-attachment base directory is not set. */
	linkedUnresolved: number;
	/** ", 12 embedded for search by meaning" and the like; may be empty. */
	embedNote: string;
}

/** The sentence(s) shown when a sync ends, including what the user can still fix. */
export function syncSummary(r: SyncResult): string {
	const papers = r.count === 1 ? "1 paper" : `${r.count} papers`;
	let text = `Synced ${papers} from ${r.source === "zotero" ? "Zotero" : "the export file"} (${r.withPdf} with a PDF)${r.embedNote}.`;
	if (r.linkedUnresolved > 0) {
		text += ` ${r.linkedUnresolved === 1 ? "1 paper has" : `${r.linkedUnresolved} papers have`} a linked PDF that could not be located: set "Linked attachment base directory" in the plugin settings (Zotero shows it under Settings → Advanced → Files and Folders) and sync again.`;
	} else if (r.count > 0 && r.withPdf === 0 && r.source === "zotero") {
		text += ' No PDF was found: check "Zotero data directory" in the plugin settings.';
	}
	return text;
}

export function rankBySimilarity(queryVec: number[], catalog: Catalog, index: PaperIndex, limit = 20): Ranked[] {
	const out: Ranked[] = [];
	for (const item of Object.values(catalog.items)) {
		const v = index.vectors[item.key];
		// A vector of another length came from another model; its cosine would be noise.
		if (!v || v.vec.length !== queryVec.length) continue;
		out.push({ item, score: cosine(queryVec, v.vec), by: "semantic" });
	}
	return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Word-overlap scoring over title, abstract, tags and creators; title hits count double. */
export function rankByKeywords(query: string, catalog: Catalog, limit = 20): Ranked[] {
	const terms = tokens(query);
	if (terms.length === 0) return [];
	const out: Ranked[] = [];
	for (const item of Object.values(catalog.items)) {
		const title = tokens(item.title);
		const rest = tokens(`${item.abstract} ${item.tags.join(" ")} ${item.creators.join(" ")} ${item.year ?? ""}`);
		let score = 0;
		for (const t of terms) {
			if (title.some((w) => w.startsWith(t))) score += 2;
			else if (rest.some((w) => w.startsWith(t))) score += 1;
		}
		if (score > 0) out.push({ item, score: score / (terms.length * 2), by: "keyword" });
	}
	return out.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title)).slice(0, limit);
}

export function tokens(s: string): string[] {
	return s
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter((w) => w.length >= 3 && !STOP.has(w));
}

const STOP = new Set(["the", "and", "for", "with", "from", "that", "this", "are", "was", "were", "has", "have", "into", "over", "under", "about", "between", "using", "based", "toward", "towards", "via", "per", "its", "our", "their", "than", "then", "can", "not", "all", "any"]);

/** "Last, First" → "Last"; "Full Name" → last word. */
export function lastName(creator: string): string {
	const comma = creator.indexOf(",");
	if (comma >= 0) return creator.slice(0, comma).trim();
	const parts = creator.trim().split(/\s+/);
	return parts[parts.length - 1] ?? creator;
}

/** "Smith et al. (2024)" style author label for lists. */
export function authorLabel(item: PaperItem): string {
	const names = item.creators.map(lastName).filter(Boolean);
	if (names.length === 0) return "Unknown";
	if (names.length === 1) return names[0];
	if (names.length === 2) return `${names[0]} and ${names[1]}`;
	return `${names[0]} et al.`;
}

/** A stable positive integer from text, used as the version of items from export files. */
export function hashVersion(text: string): number {
	let h = 2166136261;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
	return h >>> 0;
}
