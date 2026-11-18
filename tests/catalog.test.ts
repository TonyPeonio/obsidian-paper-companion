import { describe, expect, it } from "vitest";
import { authorLabel, emptyCatalog, emptyIndex, itemsNeedingEmbedding, pruneIndex, rankByKeywords, rankBySimilarity, resolveItemKey, semanticSearchState, syncSummary, type Catalog, type PaperItem } from "../src/core/catalog";

function item(key: string, title: string, abstract = "", over: Partial<PaperItem> = {}): PaperItem {
	return { key, version: 1, itemType: "journalArticle", title, creators: ["Lovelace, Ada"], abstract, tags: [], collections: [], ...over };
}

function catalog(...items: PaperItem[]): Catalog {
	const c = emptyCatalog("zotero");
	for (const i of items) c.items[i.key] = i;
	return c;
}

describe("itemsNeedingEmbedding / pruneIndex", () => {
	it("embeds new and changed items only, everything when the model changed, and prunes removed items", () => {
		const c = catalog(item("A", "a"), item("B", "b", "", { version: 2 }), item("C", "c"));
		const index = emptyIndex("nomic-embed-text");
		index.vectors.A = { version: 1, vec: [1, 0] };
		index.vectors.B = { version: 1, vec: [0, 1] };
		index.vectors.GONE = { version: 1, vec: [1, 1] };
		expect(itemsNeedingEmbedding(c, index, "nomic-embed-text").map((i) => i.key)).toEqual(["B", "C"]);
		expect(itemsNeedingEmbedding(c, index, "other-model")).toHaveLength(3);
		expect(Object.keys(pruneIndex(c, index).vectors)).toEqual(["A", "B"]);
	});
});

describe("ranking", () => {
	it("ranks by cosine similarity, skipping items without vectors", () => {
		const c = catalog(item("A", "a"), item("B", "b"), item("C", "c"));
		const index = emptyIndex("m");
		index.vectors.A = { version: 1, vec: [1, 0] };
		index.vectors.B = { version: 1, vec: [0.6, 0.8] };
		const out = rankBySimilarity([1, 0], c, index, 5);
		expect(out.map((r) => r.item.key)).toEqual(["A", "B"]);
		expect(out[0].score).toBeCloseTo(1);
		expect(out[1].score).toBeCloseTo(0.6);
		expect(out[0].by).toBe("semantic");
	});

	it("falls back to keyword overlap with title hits weighted double", () => {
		const c = catalog(item("A", "Graph neural networks for molecules", "We study GNNs."), item("B", "Protein folding", "Neural networks predict structure of molecules."), item("C", "Cooking pasta", "Boil water."));
		const out = rankByKeywords("neural molecules", c);
		expect(out.map((r) => r.item.key)).toEqual(["A", "B"]);
		expect(out[0].score).toBe(1);
		expect(out[1].score).toBe(0.5);
		expect(rankByKeywords("the and", c)).toEqual([]);
	});
});

describe("authorLabel", () => {
	it("formats one, two and many authors", () => {
		expect(authorLabel(item("A", "t", "", { creators: [] }))).toBe("Unknown");
		expect(authorLabel(item("A", "t"))).toBe("Lovelace");
		expect(authorLabel(item("A", "t", "", { creators: ["Lovelace, Ada", "Alan Turing"] }))).toBe("Lovelace and Turing");
		expect(authorLabel(item("A", "t", "", { creators: ["Lovelace, Ada", "Turing, Alan", "Hopper, Grace"] }))).toBe("Lovelace et al.");
	});
});

describe("resolveItemKey", () => {
	it("finds the paper by its Zotero key, whichever source the catalog was synced from", () => {
		const fromZotero = catalog(item("ABCD1234", "a", "", { citationKey: "lov43" }));
		const fromExport = catalog(item("bbt:ABCD1234", "a", "", { citationKey: "lov43" }));
		expect(resolveItemKey({ zotero_key: "ABCD1234" }, fromZotero)).toBe("ABCD1234");
		// The note was made from Zotero; the library was then synced from a Better BibTeX export.
		expect(resolveItemKey({ zotero_key: "ABCD1234" }, fromExport)).toBe("bbt:ABCD1234");
		// And the other way round.
		expect(resolveItemKey({ zotero_key: "bbt:ABCD1234" }, fromZotero)).toBe("ABCD1234");
	});

	it("falls back to the citation key when the Zotero key is unknown or absent", () => {
		const c = catalog(item("csl:lov43", "a", "", { citationKey: "lov43" }), item("B", "b"));
		expect(resolveItemKey({ zotero_key: "ABCD1234", citation_key: "lov43" }, c)).toBe("csl:lov43");
		expect(resolveItemKey({ citekey: "lov43" }, c)).toBe("csl:lov43");
		expect(resolveItemKey({ citekey: "", citation_key: "lov43" }, c)).toBe("csl:lov43");
	});

	it("is undefined for a note that names no paper in the catalog", () => {
		const c = catalog(item("A", "a"));
		expect(resolveItemKey({ zotero_key: "GONE" }, c)).toBeUndefined();
		expect(resolveItemKey({ citekey: "nobody2020" }, c)).toBeUndefined();
		expect(resolveItemKey({ zotero_key: 42, title: "x" }, c)).toBeUndefined();
		expect(resolveItemKey(undefined, c)).toBeUndefined();
		expect(resolveItemKey(null, c)).toBeUndefined();
	});
});

describe("semantic search readiness", () => {
	it("is not ready without vectors or after the embedding model changed, and says what to do", () => {
		const c = catalog(item("A", "a"), item("B", "b"));
		const index = emptyIndex("nomic-embed-text");
		expect(semanticSearchState(c, index, "nomic-embed-text")).toEqual({ ready: false, reason: expect.stringContaining("ollama pull nomic-embed-text") as unknown });
		index.vectors.A = { version: 1, vec: [1, 0] };
		expect(semanticSearchState(c, index, "nomic-embed-text")).toEqual({ ready: true, reason: "1 of 2 papers are embedded; sync to finish" });
		index.vectors.B = { version: 1, vec: [0, 1] };
		expect(semanticSearchState(c, index, "nomic-embed-text")).toEqual({ ready: true, reason: "" });
		expect(semanticSearchState(c, index, "bge-m3")).toEqual({ ready: false, reason: expect.stringContaining("embedding model changed to bge-m3") as unknown });
	});

	it("does not compare a query with vectors of another length", () => {
		const c = catalog(item("A", "a"), item("B", "b"));
		const index = emptyIndex("m");
		index.vectors.A = { version: 1, vec: [1, 0, 0] };
		index.vectors.B = { version: 1, vec: [1, 0] };
		expect(rankBySimilarity([1, 0], c, index).map((r) => r.item.key)).toEqual(["B"]);
	});
});

describe("syncSummary", () => {
	it("counts papers and PDFs, and names the setting to fix when PDFs could not be located", () => {
		expect(syncSummary({ count: 120, source: "zotero", withPdf: 97, linkedUnresolved: 0, embedNote: ", 120 embedded for search by meaning" })).toBe("Synced 120 papers from Zotero (97 with a PDF), 120 embedded for search by meaning.");
		expect(syncSummary({ count: 1, source: "export", withPdf: 0, linkedUnresolved: 0, embedNote: "" })).toBe("Synced 1 paper from the export file (0 with a PDF).");
		expect(syncSummary({ count: 40, source: "zotero", withPdf: 10, linkedUnresolved: 30, embedNote: "" })).toContain('30 papers have a linked PDF that could not be located: set "Linked attachment base directory"');
		expect(syncSummary({ count: 40, source: "zotero", withPdf: 0, linkedUnresolved: 0, embedNote: "" })).toContain('No PDF was found: check "Zotero data directory"');
	});
});
