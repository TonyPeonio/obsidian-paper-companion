import { describe, expect, it } from "vitest";
import type { PaperItem } from "../src/core/catalog";
import { appendQA, freshNotePath, hasReadingNotes, hasSection, localDate, mergeLiteratureNote, noteBaseName, pdfCandidates, renderLiteratureNote, replaceSection, sectionBody, SECTION_READING, tameModelMarkdown } from "../src/core/notes";

const paper: PaperItem = {
	key: "ABCD1234",
	version: 3,
	itemType: "journalArticle",
	title: "Notes on the Analytical Engine: A Study",
	creators: ["Lovelace, Ada", "Babbage, Charles"],
	year: "1843",
	doi: "10.1000/engine",
	abstract: "We describe the engine. It computes.",
	tags: ["history", "computing machines"],
	collections: ["Thesis"],
	pdfPath: "/z/storage/XY/engine.pdf",
};

describe("noteBaseName", () => {
	it("prefers the citation key and otherwise builds Author Year Title", () => {
		expect(noteBaseName({ ...paper, citationKey: "lovelace1843notes" })).toBe("lovelace1843notes");
		expect(noteBaseName(paper)).toBe("Lovelace 1843 Notes on the Analytical Engine A");
		expect(noteBaseName({ ...paper, creators: [], year: undefined, title: 'Odd: "chars" / <here>' })).toBe("Unknown Odd chars here");
	});
});

describe("renderLiteratureNote / mergeLiteratureNote", () => {
	it("renders frontmatter, citation, abstract and the managed sections", () => {
		const md = renderLiteratureNote(paper);
		expect(md).toMatch(/^---\ntitle: "Notes on the Analytical Engine: A Study"\ntype: "paper"\nauthors:\n  - "Lovelace, Ada"\n  - "Babbage, Charles"\nyear: "1843"\ndoi: "10.1000\/engine"\nzotero_key: "ABCD1234"\ntags:\n  - "history"\n  - "computing-machines"\npdf: "\/z\/storage\/XY\/engine.pdf"\n---\n/);
		expect(md).toContain("# Notes on the Analytical Engine: A Study\n\nLovelace, Ada; Babbage, Charles (1843). *Notes on the Analytical Engine: A Study*. https://doi.org/10.1000/engine");
		expect(md).toContain("## Abstract\n\nWe describe the engine. It computes.");
		expect(md).toContain("## Reading notes\n\n_Run");
		expect(md).toMatch(/## My notes\n\n$/);
	});

	it("is idempotent and only adds missing keys and sections, never touching the user's text", () => {
		const fresh = renderLiteratureNote(paper);
		expect(mergeLiteratureNote(fresh, paper)).toBe(fresh);
		const edited = "---\ntitle: \"My own title\"\nzotero_key: \"ABCD1234\"\n---\n\n# Mine\n\n## My notes\n\nKeep this.\n";
		const merged = mergeLiteratureNote(edited, { ...paper, citationKey: "lov43" });
		expect(merged).toContain('title: "My own title"');
		expect(merged).not.toContain("Notes on the Analytical Engine: A Study\"\ntitle");
		expect(merged).toContain('citation_key: "lov43"');
		expect(merged).toContain("year: \"1843\"");
		expect(merged).toContain("Keep this.");
		expect(merged).toContain("## Reading notes");
		expect(merged.indexOf("## My notes")).toBeLessThan(merged.indexOf("## Reading notes"));
		expect(mergeLiteratureNote(merged, { ...paper, citationKey: "lov43" })).toBe(merged);
	});
});

describe("mergeLiteratureNote on notes that were not written by this plugin", () => {
	const complete = { ...paper, citationKey: "lov43" };
	const keys = 'title: "t"\ntype: "paper"\nauthors: [a]\nyear: 1843\ndoi: x\nzotero_key: "ABCD1234"\ncitation_key: lov43\ntags: [x]\npdf: p';

	it("returns a complete note byte for byte, whatever its line endings and spacing", () => {
		const tight = `---\n${keys}\n---\n# No blank line after the frontmatter\n## Reading notes\nmine\n## My notes\n`;
		expect(mergeLiteratureNote(tight, complete)).toBe(tight);
		const crlf = tight.replace(/\n/g, "\r\n");
		expect(mergeLiteratureNote(crlf, complete)).toBe(crlf);
	});

	it("adds missing keys inside the existing frontmatter and leaves the body as it was", () => {
		const note = '---\ncitekey: lov43\n---\n# Imported by Zotero Integration\n\n> a highlight\n\n## Reading notes\n\n## My notes\n';
		const merged = mergeLiteratureNote(note, complete);
		expect(merged.startsWith('---\ncitekey: lov43\ntitle: "Notes on the Analytical Engine: A Study"\n')).toBe(true);
		expect(merged.endsWith("---\n# Imported by Zotero Integration\n\n> a highlight\n\n## Reading notes\n\n## My notes\n")).toBe(true);
		expect(mergeLiteratureNote(merged, complete)).toBe(merged);
	});

	it("fills an empty frontmatter block instead of stacking a second one on top", () => {
		const merged = mergeLiteratureNote("---\n---\nbody\n", paper);
		expect(merged.match(/^---$/gm)).toHaveLength(2);
		expect(merged.startsWith('---\ntitle: "Notes on the Analytical Engine: A Study"\n')).toBe(true);
		expect(merged).toContain("---\nbody\n\n## Reading notes");
	});

	it("gives a note without frontmatter one, keeping every line of its text", () => {
		const merged = mergeLiteratureNote("My thoughts so far.\n", paper);
		expect(merged).toMatch(/^---\ntitle: [\s\S]*\n---\n\nMy thoughts so far\.\n\n## Reading notes\n/);
	});
});

describe("pdfCandidates", () => {
	it("tries the note's own pdf field first, then the synced path, once each", () => {
		expect(pdfCandidates("/old/a.pdf", "/new/a.pdf")).toEqual(["/old/a.pdf", "/new/a.pdf"]);
		expect(pdfCandidates("/same.pdf", "/same.pdf")).toEqual(["/same.pdf"]);
		expect(pdfCandidates("", "/new/a.pdf")).toEqual(["/new/a.pdf"]);
		expect(pdfCandidates(["not", "a string"], undefined)).toEqual([]);
	});
});

describe("replaceSection / sectionBody / appendQA", () => {
	const note = "# T\n\n## Abstract\n\nabs\n\n## Reading notes\n\n_placeholder_\n\n## My notes\n\nmine\n";

	it("replaces only the target section", () => {
		const out = replaceSection(note, SECTION_READING, "### Claim\n- It computes [p. 2]");
		expect(out).toBe("# T\n\n## Abstract\n\nabs\n\n## Reading notes\n\n### Claim\n- It computes [p. 2]\n\n## My notes\n\nmine\n");
		expect(sectionBody(out, "Reading notes")).toBe("### Claim\n- It computes [p. 2]");
		expect(sectionBody(out, "Nope")).toBeNull();
		expect(replaceSection("# T\n", "New", "body")).toBe("# T\n\n## New\n\nbody\n");
	});

	it("appends Q&A entries, creating the section once", () => {
		const one = appendQA(note, "What?", "That [p. 1]", "2026-11-07");
		expect(one).toMatch(/## Q&A\n\n\*\*Q \(2026-11-07\):\*\* What\?\n\n\*\*A:\*\* That \[p\. 1\]\n$/);
		const two = appendQA(one, "Why?", "Because [p. 3]", "2026-11-08");
		expect(two.match(/## Q&A/g)).toHaveLength(1);
		expect(sectionBody(two, "Q&A")).toBe("**Q (2026-11-07):** What?\n\n**A:** That [p. 1]\n\n**Q (2026-11-08):** Why?\n\n**A:** Because [p. 3]");
		expect(two).toContain("## My notes\n\nmine");
	});

	it("keeps a later answer out of the middle of an earlier one that used headings or code", () => {
		// The model answered with its own "## " headings and a code block with "# " comments.
		const answer = "## Summary\nThey use Adam [p. 4]\n\n```python\n# learning rate\nlr = 1e-3\n```\n\n# Caveat\nNone given.";
		const one = appendQA(note, "How was it trained?", answer, "2026-11-07");
		expect(one).toContain("**A:** ### Summary\nThey use Adam [p. 4]");
		expect(one).toContain("```python\n# learning rate\nlr = 1e-3\n```");
		expect(one).toContain("### Caveat\nNone given.");
		const two = appendQA(one, "And evaluated?", "On MNIST [p. 6]", "2026-11-08");
		expect(two.match(/## Q&A/g)).toHaveLength(1);
		expect(two.endsWith("None given.\n\n**Q (2026-11-08):** And evaluated?\n\n**A:** On MNIST [p. 6]\n")).toBe(true);
		expect(two).toContain("## My notes\n\nmine");
	});

	it("does not take a # line inside a code block for the end of a section", () => {
		const withCode = "## Reading notes\n\n```sh\n# install\n## twice\npip install x\n```\n\nstill reading notes\n\n## My notes\n\nmine\n";
		expect(sectionBody(withCode, "Reading notes")).toBe("```sh\n# install\n## twice\npip install x\n```\n\nstill reading notes");
		expect(replaceSection(withCode, SECTION_READING, "new")).toBe("## Reading notes\n\nnew\n\n## My notes\n\nmine\n");
		// A heading that only appears inside a code block is not the section.
		expect(hasSection("```\n## Reading notes\n```\n", "Reading notes")).toBe(false);
		// An unclosed fence above the section does not hide it.
		expect(replaceSection("```\nnever closed\n\n## Reading notes\n\nold\n", SECTION_READING, "new")).toBe("```\nnever closed\n\n## Reading notes\n\nnew\n");
	});

	it("never stretches a section over the user's sections because of a code fence that is not closed", () => {
		// Reading notes written by 0.1.2 (which did not close a fence the model left open), with the user's notes below.
		const open = "## Reading notes\n\n### Method\n```python\nx = 1\n\n## My notes\n\nmine, keep\n\n## Q&A\n\n**Q:** a\n";
		expect(sectionBody(open, "Reading notes")).toBe("### Method\n```python\nx = 1");
		expect(replaceSection(open, SECTION_READING, "new")).toBe("## Reading notes\n\nnew\n\n## My notes\n\nmine, keep\n\n## Q&A\n\n**Q:** a\n");
		expect(hasReadingNotes(open)).toBe(true);
		expect(sectionBody(open, "My notes")).toBe("mine, keep");
		// The sections below it are still found, so nothing is appended a second time.
		expect(appendQA(open, "b", "c", "2026-11-17").match(/## Q&A/g)).toHaveLength(1);
		expect(appendQA(open, "b", "c", "2026-11-17")).toContain("## My notes\n\nmine, keep\n\n## Q&A\n\n**Q:** a\n\n**Q (2026-11-17):** b\n\n**A:** c\n");
		// Code blocks that are closed keep their protection when a later fence is left open.
		const mixed = "## Q&A\n\n```sh\n# a comment\n```\n\nmore\n\n## My notes\n\n```\nopen\n\n# Mine\n";
		expect(sectionBody(mixed, "Q&A")).toBe("```sh\n# a comment\n```\n\nmore");
		expect(sectionBody(mixed, "My notes")).toBe("```\nopen");
	});

	it("does not take the user's sections for code when a fence left open in the reading notes meets a later code block", () => {
		// Reading notes written by 0.1.2 that end inside a code block, the user's notes below them,
		// and a complete code block of the user's own further down. Markdown pairs the fence that
		// was left open with the next bare ``` line, so "## My notes" sits inside "code" and the
		// fence counts as closed.
		const legacy = "## Reading notes\n\n### Method\n```python\nx = 1\n\n## My notes\n\nmine, keep\n\n```sh\npip install x\n```\n\nmore of mine\n";
		expect(sectionBody(legacy, "Reading notes")).toBe("### Method\n```python\nx = 1");
		expect(replaceSection(legacy, SECTION_READING, "new")).toBe("## Reading notes\n\nnew\n\n## My notes\n\nmine, keep\n\n```sh\npip install x\n```\n\nmore of mine\n");
		// My notes is still found, so opening the note does not append a second one.
		expect(hasSection(legacy, "My notes")).toBe(true);
		expect(sectionBody(legacy, "My notes")).toBe("mine, keep\n\n```sh\npip install x\n```\n\nmore of mine");

		// The same with the later code block in an answer under Q&A: no fence typed by the user at all.
		const withQa = "## Reading notes\n\n```\nx = 1\n\n## My notes\n\nmine, keep\n\n## Q&A\n\n**Q (2026-11-01):** a\n\n**A:** run\n```\n# a comment\nmake\n```\nand wait.\n";
		const below = "## My notes\n\nmine, keep\n\n## Q&A\n\n**Q (2026-11-01):** a\n\n**A:** run\n```\n# a comment\nmake\n```\nand wait.\n";
		expect(replaceSection(withQa, SECTION_READING, "new")).toBe(`## Reading notes\n\nnew\n\n${below}`);
		const asked = appendQA(withQa, "b", "c", "2026-11-17");
		expect(asked.match(/## Q&A/g)).toHaveLength(1);
		expect(asked.endsWith(`${below}\n**Q (2026-11-17):** b\n\n**A:** c\n`)).toBe(true);

		// A code block of the user's own that shows these headings is still a code block.
		expect(hasSection("## My notes\n\n```\n## Reading notes\n\n## Q&A\n```\n", "Reading notes")).toBe(false);
		expect(sectionBody("## My notes\n\n```\n## Q&A\n```\nmine\n", "My notes")).toBe("```\n## Q&A\n```\nmine");
	});

	it("does not take a line of inline code for the start of a code block", () => {
		// "```x``` …" on one line is inline code (a backtick fence cannot have a backtick after it).
		const inline = "## Reading notes\n\n```pip install x``` installs it\n\n## My notes\n\nmine\n\n```\ncode\n```\n";
		expect(sectionBody(inline, "Reading notes")).toBe("```pip install x``` installs it");
		expect(replaceSection(inline, SECTION_READING, "new")).toBe("## Reading notes\n\nnew\n\n## My notes\n\nmine\n\n```\ncode\n```\n");
		expect(tameModelMarkdown("```pip install x``` installs it\n## Next")).toBe("```pip install x``` installs it\n### Next");
	});

	it("works on notes with Windows line endings", () => {
		const crlf = "# T\r\n\r\n## Reading notes\r\n\r\nold\r\n\r\n## My notes\r\n\r\nmine\r\n";
		expect(sectionBody(crlf, "Reading notes")).toBe("old");
		expect(replaceSection(crlf, SECTION_READING, "new")).toBe("# T\r\n\r\n## Reading notes\n\nnew\n\n## My notes\r\n\r\nmine\r\n");
	});
});

describe("tameModelMarkdown", () => {
	it("demotes headings that would end a managed section and leaves the rest alone", () => {
		expect(tameModelMarkdown("# Title\n## Claim\n### Method\n- a [p. 1]\n#tag stays\n")).toBe("### Title\n### Claim\n### Method\n- a [p. 1]\n#tag stays");
		expect(tameModelMarkdown("~~~\n# not a heading\n~~~\n## Heading")).toBe("~~~\n# not a heading\n~~~\n### Heading");
	});

	it("closes a code fence the model left open, so it cannot swallow the sections below", () => {
		expect(tameModelMarkdown("See:\n````python\nx = 1")).toBe("See:\n````python\nx = 1\n````");
		expect(tameModelMarkdown("```\na\n```")).toBe("```\na\n```");
	});
});

describe("hasReadingNotes", () => {
	it("is false for a missing, empty or placeholder section and true once there is text", () => {
		expect(hasReadingNotes("# T\n")).toBe(false);
		expect(hasReadingNotes("## Reading notes\n\n## My notes\n")).toBe(false);
		expect(hasReadingNotes(renderLiteratureNote(paper))).toBe(false);
		expect(hasReadingNotes(replaceSection(renderLiteratureNote(paper), SECTION_READING, "### Claim\n- x [p. 1]"))).toBe(true);
	});
});

describe("localDate / freshNotePath", () => {
	it("formats the date in local time, not UTC", () => {
		// 23:30 local on the 17th is the 18th in UTC for anyone west of Greenwich.
		expect(localDate(new Date(2026, 10, 17, 23, 30))).toBe("2026-11-17");
		expect(localDate(new Date(2026, 0, 5, 0, 10))).toBe("2026-01-05");
	});

	it("never returns the path of an existing note", () => {
		const taken = new Set(["Papers/Quotes/How is attention defined.md", "Papers/Quotes/How is attention defined 2.md"]);
		expect(freshNotePath("Papers/Quotes", "New question", (p) => taken.has(p))).toBe("Papers/Quotes/New question.md");
		expect(freshNotePath("Papers/Quotes", "How is attention defined", (p) => taken.has(p))).toBe("Papers/Quotes/How is attention defined 3.md");
		expect(freshNotePath("", "Root", () => false)).toBe("Root.md");
	});
});
