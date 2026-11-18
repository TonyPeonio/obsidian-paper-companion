import { describe, expect, it } from "vitest";
import { connectionReport, missingModels } from "../src/core/ollama";
import { cleanNotesFolder, DEFAULT_SETTINGS, intInRange, NUM_CTX_MAX, NUM_CTX_MIN, sanitizeSettings } from "../src/settings";

describe("sanitizeSettings", () => {
	it("gives the defaults for a first run or an unreadable data file", () => {
		expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
		expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
		expect(sanitizeSettings("oops")).toEqual(DEFAULT_SETTINGS);
	});

	it("keeps what the user set, trimmed", () => {
		const saved = { ...DEFAULT_SETTINGS, zoteroDataDir: " D:/Zotero ", notesFolder: "/Reading/Papers/", quoteSearchPapers: 10, numCtx: 65536, thinking: "auto", exportFilePath: "~/lib.json", chatModel: "gemma3:12b" };
		expect(sanitizeSettings(saved)).toEqual({ ...saved, zoteroDataDir: "D:/Zotero", notesFolder: "Reading/Papers" });
	});

	it("replaces values of the wrong type or out of range with the defaults", () => {
		const out = sanitizeSettings({ zoteroDataDir: 5, zoteroApiUrl: "  ", notesFolder: null, quoteSearchPapers: "many", numCtx: 12, thinking: "sometimes", chatModel: "", embeddingModel: ["x"], linkedAttachmentBaseDir: 7, ollamaUrl: undefined });
		expect(out).toEqual(DEFAULT_SETTINGS);
		expect(sanitizeSettings({ quoteSearchPapers: 0 }).quoteSearchPapers).toBe(5);
		expect(sanitizeSettings({ quoteSearchPapers: "12" }).quoteSearchPapers).toBe(12);
		expect(sanitizeSettings({ numCtx: 9_000_000 }).numCtx).toBe(32768);
	});

	it("switches the localhost URL saved by 0.1.0 to 127.0.0.1 and leaves other URLs alone", () => {
		expect(sanitizeSettings({ zoteroApiUrl: "http://localhost:23119" }).zoteroApiUrl).toBe("http://127.0.0.1:23119");
		expect(sanitizeSettings({ zoteroApiUrl: "http://192.168.1.4:23119" }).zoteroApiUrl).toBe("http://192.168.1.4:23119");
	});
});

describe("intInRange / cleanNotesFolder", () => {
	it("accepts whole numbers inside the range only", () => {
		expect(intInRange("32768", NUM_CTX_MIN, NUM_CTX_MAX)).toBe(32768);
		expect(intInRange(" 8192 ", NUM_CTX_MIN, NUM_CTX_MAX)).toBe(8192);
		expect(intInRange("4095", NUM_CTX_MIN, NUM_CTX_MAX)).toBeNull();
		expect(intInRange("", 1, 30)).toBeNull();
		expect(intInRange("8k", 1, 30)).toBeNull();
		expect(intInRange("4.6", 1, 30)).toBe(5);
		expect(intInRange(NaN, 1, 30)).toBeNull();
		expect(intInRange(true, 1, 30)).toBeNull();
	});

	it("turns what was typed into a vault folder path", () => {
		expect(cleanNotesFolder(" /Papers/ ")).toBe("Papers");
		expect(cleanNotesFolder("Reading\\Papers")).toBe("Reading/Papers");
		expect(cleanNotesFolder(" / ")).toBe("Papers");
		expect(cleanNotesFolder("")).toBe("Papers");
	});
});

describe("connection test report", () => {
	it("lists the models that are not installed, once each, with the commands to pull them", () => {
		const installed = ["qwen3.5:9b", "nomic-embed-text:latest", "llama3.2:3b"];
		expect(missingModels(installed, ["qwen3.5:9b", "nomic-embed-text"])).toEqual([]);
		expect(missingModels(installed, ["gemma3:12b", "gemma3:12b", " bge-m3 ", ""])).toEqual(["gemma3:12b", "bge-m3"]);
		expect(connectionReport("0.12.3", installed, ["qwen3.5:9b", "nomic-embed-text"])).toBe("Connected to Ollama 0.12.3 (3 models). The chat and embedding models are installed.");
		expect(connectionReport("0.12.3", [], ["qwen3.5:9b", "nomic-embed-text"])).toBe("Connected to Ollama 0.12.3 (0 models). Not installed: qwen3.5:9b, nomic-embed-text. In a terminal, run: ollama pull qwen3.5:9b && ollama pull nomic-embed-text");
	});
});
