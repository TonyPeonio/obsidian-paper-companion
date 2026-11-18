// main.ts's own paths, run against a stand-in for the Obsidian app: a vault that holds one
// note in memory, a metadata cache that knows its frontmatter, and modals whose answers the
// test supplies. The model is a function, so a test can change the note "while it answers".

import { beforeEach, describe, expect, it, vi } from "vitest";
import { Notice, TFile } from "obsidian";
import type { PaperItem } from "../src/core/catalog";
import { renderLiteratureNote, replaceSection, sectionBody, SECTION_READING } from "../src/core/notes";
import { OllamaError } from "../src/core/ollama";

const ui = vi.hoisted(() => ({
	/** Every yes/no question the plugin asked. */
	confirms: [] as { heading: string; message: string }[],
	/** The user's answers to them, in order; Cancel when the list is empty. */
	answers: [] as boolean[],
}));

vi.mock("../src/modals", () => {
	class ConfirmModal {
		result: Promise<boolean>;
		constructor(_app: unknown, heading: string, message: string) {
			ui.confirms.push({ heading, message });
			this.result = Promise.resolve(ui.answers.shift() ?? false);
		}
		open(): void {}
	}
	class QuestionModal {
		result = Promise.resolve(null);
		open(): void {}
	}
	class FindPapersModal {
		open(): void {}
	}
	return { ConfirmModal, QuestionModal, FindPapersModal };
});

import PaperCompanionPlugin from "../src/main";

const paper: PaperItem = {
	key: "ABCD1234",
	version: 3,
	itemType: "journalArticle",
	title: "Notes on the Analytical Engine",
	creators: ["Lovelace, Ada"],
	year: "1843",
	abstract: "We describe the engine.",
	tags: [],
	collections: [],
	pdfPath: "/z/storage/XY/engine.pdf",
};

const MODEL_NOTES = "### Claim\n- It computes [p. 1]";

/** A plugin wired to one in-memory note; `whileModelAnswers` runs in the middle of the model call. */
function setup(initial: string, whileModelAnswers: (note: { content: string }) => void = () => {}) {
	const note = { content: initial };
	const file = Object.assign(new TFile(), { path: "Papers/Lovelace 1843.md", basename: "Lovelace 1843" });
	const plugin = new (PaperCompanionPlugin as unknown as new () => PaperCompanionPlugin)();
	const internals = plugin as unknown as Record<string, unknown>;
	internals.app = {
		vault: {
			read: async () => note.content,
			process: async (_file: TFile, fn: (data: string) => string) => (note.content = fn(note.content)),
		},
		metadataCache: { getFileCache: () => ({ frontmatter: { zotero_key: paper.key } }) },
	};
	plugin.catalog = { version: 1, source: "zotero", updated: "", items: { [paper.key]: paper } };
	internals.ollama = {
		chat: async () => {
			whileModelAnswers(note);
			return MODEL_NOTES;
		},
	};
	// The PDF is not what is tested here.
	vi.spyOn(internals as { pagesFor: () => Promise<unknown> }, "pagesFor").mockResolvedValue({ pages: ["The engine computes."], numPages: 1 });
	return { plugin, file, note };
}

beforeEach(() => {
	ui.confirms.length = 0;
	ui.answers.length = 0;
	Notice.shown.length = 0;
});

describe("Sync, when the papers cannot be embedded", () => {
	/** A plugin whose Zotero lists one paper and whose Ollama fails every embedding with `error`. */
	function syncWith(error: Error) {
		const plugin = new (PaperCompanionPlugin as unknown as new () => PaperCompanionPlugin)();
		const internals = plugin as unknown as Record<string, unknown>;
		internals.saveData = async () => {};
		internals.zotero = { baseUrl: "http://127.0.0.1:23119", available: async () => true, collections: async () => new Map(), topItems: async () => [{ ...paper, pdfPath: undefined }], attachments: async () => [] };
		internals.ollama = {
			embed: async () => {
				throw error;
			},
		};
		return plugin;
	}

	it("does not tell the user to pull a model when Ollama is not running", async () => {
		const plugin = syncWith(new OllamaError("Cannot reach Ollama at http://localhost:11434. Is it running? (net::ERR_CONNECTION_REFUSED)"));
		await plugin.syncLibrary();
		const told = Notice.shown.find((m) => m.startsWith("Embedding stopped")) ?? "";
		expect(told).toMatch(/^Embedding stopped after 0\/1: Cannot reach Ollama at http:\/\/localhost:11434\. Is it running\?/);
		expect(told).not.toMatch(/ollama pull/);
		expect(told).toMatch(/Keyword search works meanwhile/);
		// The library itself was read and kept.
		expect(Object.keys(plugin.catalog.items)).toEqual([paper.key]);
	});

	it("names the pull command when Ollama answers that the model is not installed", async () => {
		const plugin = syncWith(new OllamaError('model "nomic-embed-text" not found, try pulling it first', 404));
		await plugin.syncLibrary();
		expect(Notice.shown.find((m) => m.startsWith("Embedding stopped"))).toMatch(/run `ollama pull nomic-embed-text` and sync again/);
	});
});

describe("Write reading notes, when the note is renamed while the model is answering", () => {
	it("does not leave the old name refused for the rest of the session", async () => {
		const ctx = setup(renderLiteratureNote(paper), () => {
			// Obsidian renames a note by changing the path of the same file object.
			ctx.file.path = "Papers/Read/Lovelace 1843.md";
		});
		await ctx.plugin.writeReadingNotes(ctx.file);
		expect(Notice.shown).toContain("Reading notes written.");
		// The note is moved back (or another paper's note takes the old name) and the command is run again.
		ctx.file.path = "Papers/Lovelace 1843.md";
		Notice.shown.length = 0;
		ui.answers.push(true);
		await ctx.plugin.writeReadingNotes(ctx.file);
		expect(Notice.shown).not.toContain("Reading notes for this paper are already being written.");
		expect(Notice.shown).toContain("Reading notes written.");
	});

	it("still refuses a second run on the renamed note while the first is working", async () => {
		const ctx = setup(renderLiteratureNote(paper));
		let second: Promise<void> | null = null;
		(ctx.plugin as unknown as { ollama: { chat: () => Promise<string> } }).ollama.chat = async () => {
			if (!second) {
				ctx.file.path = "Papers/Read/Lovelace 1843.md";
				second = ctx.plugin.writeReadingNotes(ctx.file);
				await second;
			}
			return MODEL_NOTES;
		};
		await ctx.plugin.writeReadingNotes(ctx.file);
		expect(Notice.shown).toContain("Reading notes for this paper are already being written.");
		expect(Notice.shown.filter((m) => m === "Reading notes written.")).toHaveLength(1);
	});
});

describe("Write reading notes, when the note changes while the model is answering", () => {
	const mine = "My own reading: check equation 3 against the table.";

	it("does not delete text typed under Reading notes in the meantime without asking", async () => {
		// The section held only the placeholder when the command started, so nothing was asked.
		const { plugin, file, note } = setup(renderLiteratureNote(paper), (n) => (n.content = replaceSection(n.content, SECTION_READING, mine)));
		await plugin.writeReadingNotes(file);
		// The user is asked now, and answers Cancel: the text is still there, nothing was written.
		expect(ui.confirms).toHaveLength(1);
		expect(ui.confirms[0].message).toMatch(/while/);
		expect(sectionBody(note.content, SECTION_READING)).toBe(mine);
		expect(Notice.shown.join("\n")).toMatch(/not written/);
		expect(Notice.shown.join("\n")).not.toMatch(/Reading notes written/);
	});

	it("writes the notes over that text when the user agrees", async () => {
		const { plugin, file, note } = setup(renderLiteratureNote(paper), (n) => (n.content = replaceSection(n.content, SECTION_READING, mine)));
		ui.answers.push(true);
		await plugin.writeReadingNotes(file);
		expect(ui.confirms).toHaveLength(1);
		expect(sectionBody(note.content, SECTION_READING)).toMatch(/^### Claim\n- It computes \[p\. 1\]\n\n_Written by /);
		expect(note.content).not.toContain(mine);
	});

	it("asks again when notes the user agreed to replace were edited in the meantime", async () => {
		const old = replaceSection(renderLiteratureNote(paper), SECTION_READING, "### Claim\n- old [p. 2]");
		const { plugin, file, note } = setup(old, (n) => (n.content = n.content.replace("- old [p. 2]", "- old [p. 2]\n- and a correction of mine")));
		ui.answers.push(true); // "Replace" for the notes as they were when the command started
		await plugin.writeReadingNotes(file);
		expect(ui.confirms).toHaveLength(2);
		expect(note.content).toContain("- and a correction of mine");
		expect(note.content).not.toContain("It computes");
	});

	it("asks nothing and writes when the section is as it was, keeping edits made elsewhere in the note", async () => {
		const { plugin, file, note } = setup(renderLiteratureNote(paper), (n) => (n.content += "A thought added under My notes.\n"));
		await plugin.writeReadingNotes(file);
		expect(ui.confirms).toHaveLength(0);
		expect(sectionBody(note.content, SECTION_READING)).toMatch(/^### Claim\n- It computes \[p\. 1\]/);
		expect(note.content).toContain("## My notes\n\nA thought added under My notes.\n");
		expect(Notice.shown).toContain("Reading notes written.");
	});
});
