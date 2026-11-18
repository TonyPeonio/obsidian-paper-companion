export interface PaperCompanionSettings {
	/** Zotero data directory, where `storage/<key>/<file>.pdf` lives. "~" is the home folder. */
	zoteroDataDir: string;
	/** Base URL of Zotero's local API. */
	zoteroApiUrl: string;
	/** Linked-attachment base directory (Zotero → Settings → Advanced → Files and Folders), for `attachments:` paths. */
	linkedAttachmentBaseDir: string;
	/** Fallback: a CSL-JSON or Better BibTeX JSON export file, used when the local API is off. */
	exportFilePath: string;
	/** Folder for literature notes. */
	notesFolder: string;
	/** How many top-ranked papers "Find quotes across papers" reads per question. */
	quoteSearchPapers: number;
	ollamaUrl: string;
	chatModel: string;
	embeddingModel: string;
	numCtx: number;
	/** "auto" uses the model default. */
	thinking: "auto" | "on" | "off";
}

export const DEFAULT_SETTINGS: PaperCompanionSettings = {
	zoteroDataDir: "~/Zotero",
	// 127.0.0.1 rather than localhost: Zotero listens on IPv4 only, and "localhost" may try ::1 first.
	zoteroApiUrl: "http://127.0.0.1:23119",
	linkedAttachmentBaseDir: "",
	exportFilePath: "",
	notesFolder: "Papers",
	quoteSearchPapers: 5,
	ollamaUrl: "http://localhost:11434",
	chatModel: "qwen3.5:9b",
	embeddingModel: "nomic-embed-text",
	numCtx: 32768,
	thinking: "off",
};

export const QUOTE_PAPERS_MIN = 1;
export const QUOTE_PAPERS_MAX = 30;
export const NUM_CTX_MIN = 4096;
export const NUM_CTX_MAX = 262144;

/** A whole number within [min, max] from a text box or a saved value, or null. */
export function intInRange(value: unknown, min: number, max: number): number | null {
	const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
	if (!Number.isFinite(n)) return null;
	const rounded = Math.round(n);
	return rounded >= min && rounded <= max ? rounded : null;
}

/** A vault folder as typed: no leading or trailing slashes or spaces; the default when empty. */
export function cleanNotesFolder(value: string): string {
	return (
		value
			.trim()
			.replace(/\\/g, "/")
			.replace(/^\/+|\/+$/g, "")
			.trim() || DEFAULT_SETTINGS.notesFolder
	);
}

/**
 * Settings as saved, made safe to use: a value of the wrong type or out of range (a data file
 * edited by hand, synced from another version, or half-written) falls back to its default
 * rather than reaching Zotero, Ollama or the vault as it is.
 */
export function sanitizeSettings(saved: unknown): PaperCompanionSettings {
	const raw = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
	const text = (key: keyof PaperCompanionSettings, allowEmpty = false): string => {
		const v = raw[key];
		const fallback = DEFAULT_SETTINGS[key] as string;
		if (typeof v !== "string") return fallback;
		return v.trim() || (allowEmpty ? "" : fallback);
	};
	let zoteroApiUrl = text("zoteroApiUrl");
	// 0.1.0 defaulted to "localhost", which can resolve to ::1 while Zotero listens on IPv4.
	if (zoteroApiUrl === "http://localhost:23119") zoteroApiUrl = DEFAULT_SETTINGS.zoteroApiUrl;
	return {
		zoteroDataDir: text("zoteroDataDir"),
		zoteroApiUrl,
		linkedAttachmentBaseDir: text("linkedAttachmentBaseDir", true),
		exportFilePath: text("exportFilePath", true),
		notesFolder: cleanNotesFolder(typeof raw.notesFolder === "string" ? raw.notesFolder : ""),
		quoteSearchPapers: intInRange(raw.quoteSearchPapers, QUOTE_PAPERS_MIN, QUOTE_PAPERS_MAX) ?? DEFAULT_SETTINGS.quoteSearchPapers,
		ollamaUrl: text("ollamaUrl"),
		chatModel: text("chatModel"),
		embeddingModel: text("embeddingModel"),
		numCtx: intInRange(raw.numCtx, NUM_CTX_MIN, NUM_CTX_MAX) ?? DEFAULT_SETTINGS.numCtx,
		thinking: raw.thinking === "on" || raw.thinking === "auto" ? raw.thinking : "off",
	};
}
