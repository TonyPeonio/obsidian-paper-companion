// Settings. Every row is declared once (name, description, how to render its controls) and used
// two ways: Obsidian 1.13+ reads them through getSettingDefinitions(), which also makes every
// setting findable in the settings search; older versions get the same rows from display().

import { type App, PluginSettingTab, Setting, type SettingDefinitionItem } from "obsidian";
import { connectionReport, missingModels } from "./core/ollama";
import type PaperCompanionPlugin from "./main";
import { cleanNotesFolder, DEFAULT_SETTINGS, intInRange, NUM_CTX_MAX, NUM_CTX_MIN, QUOTE_PAPERS_MAX, QUOTE_PAPERS_MIN, type PaperCompanionSettings } from "./settings";

interface Row {
	name: string;
	desc?: string;
	/** Extra words the settings search should find this row by. */
	aliases?: string[];
	/** Adds the controls to the row. */
	render: (setting: Setting) => void;
}

interface Section {
	heading: string;
	rows: Row[];
}

type NumberKey = { [K in keyof PaperCompanionSettings]: PaperCompanionSettings[K] extends number ? K : never }[keyof PaperCompanionSettings];
/** Keys of plain string settings (not the ones restricted to a few values). */
type StringKey = { [K in keyof PaperCompanionSettings]: string extends PaperCompanionSettings[K] ? K : never }[keyof PaperCompanionSettings];

export class PaperCompanionSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: PaperCompanionPlugin,
	) {
		super(app, plugin);
	}

	private get s(): PaperCompanionSettings {
		return this.plugin.settings;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return this.sections().map((sec) => ({
			type: "group" as const,
			heading: sec.heading,
			items: sec.rows.map((r) => ({
				name: r.name,
				desc: r.desc,
				aliases: r.aliases,
				render: (setting: Setting) => {
					setting.setName(r.name);
					if (r.desc) setting.setDesc(r.desc);
					r.render(setting);
				},
			})),
		}));
	}

	/** For Obsidian before 1.13 (and as the declarative API's fallback). */
	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		for (const sec of this.sections()) {
			new Setting(containerEl).setName(sec.heading).setHeading();
			for (const r of sec.rows) {
				const setting = new Setting(containerEl).setName(r.name);
				if (r.desc) setting.setDesc(r.desc);
				r.render(setting);
			}
		}
	}

	// ------------------------------------------------------------- helpers

	/** A text box bound to a string setting; an empty box stores `fallback` (the default when the setting needs a value). */
	private text(key: StringKey, opts: { placeholder?: string; fallback?: string; clean?: (v: string) => string } = {}): (st: Setting) => void {
		return (st) =>
			st.addText((c) =>
				c.setPlaceholder(opts.placeholder ?? "").setValue(this.s[key]).onChange(async (v) => {
					this.s[key] = opts.clean ? opts.clean(v) : v.trim() || (opts.fallback ?? "");
					await this.plugin.saveSettings();
				}),
			);
	}

	/**
	 * A number box. A value outside [min, max] is not saved; the box is marked invalid and
	 * goes back to the saved value when it loses focus, so what is shown is what is in use.
	 */
	private number(key: NumberKey, min: number, max: number): (st: Setting) => void {
		return (st) =>
			st.addText((c) => {
				c.inputEl.type = "number";
				c.inputEl.min = String(min);
				c.inputEl.max = String(max);
				c.setPlaceholder(String(DEFAULT_SETTINGS[key])).setValue(String(this.s[key]));
				c.onChange(async (v) => {
					const n = intInRange(v, min, max);
					c.inputEl.toggleClass("pc-invalid", n === null);
					c.inputEl.setAttribute("aria-invalid", n === null ? "true" : "false");
					if (n === null) return;
					this.s[key] = n;
					await this.plugin.saveSettings();
				});
				c.inputEl.addEventListener("blur", () => {
					c.inputEl.value = String(this.s[key]);
					c.inputEl.removeClass("pc-invalid");
					c.inputEl.setAttribute("aria-invalid", "false");
				});
			});
	}

	/** A line under the description that holds the outcome of a Test button, so it stays readable. */
	private result(st: Setting): HTMLElement {
		return st.descEl.createDiv({ cls: "pc-setting-result", attr: { "aria-live": "polite" } });
	}

	private show(el: HTMLElement, ok: boolean, text: string): void {
		el.setText(text);
		el.toggleClass("pc-ok", ok);
		el.toggleClass("pc-error", !ok);
	}

	// ------------------------------------------------------------ sections

	private sections(): Section[] {
		const s = this.s;
		return [
			{
				heading: "Zotero",
				rows: [
					{
						name: "Local API URL",
						desc: 'Zotero 7+ serves a read-only API at this address when Settings → Advanced → "Allow other applications on this computer to communicate with Zotero" is on. Keep 127.0.0.1 unless Zotero runs elsewhere.',
						aliases: ["zotero", "connection", "test", "port", "23119"],
						render: (st) => {
							const result = this.result(st);
							this.text("zoteroApiUrl", { placeholder: DEFAULT_SETTINGS.zoteroApiUrl, fallback: DEFAULT_SETTINGS.zoteroApiUrl })(st);
							st.addButton((b) =>
								b.setButtonText("Test").onClick(async () => {
									b.setDisabled(true);
									this.show(result, true, "Asking Zotero…");
									const ok = await this.plugin.zotero.available();
									b.setDisabled(false);
									this.show(
										result,
										ok,
										ok
											? `Zotero answered at ${this.plugin.zotero.baseUrl}. Run "Sync Zotero library" to read it.`
											: `No Zotero at ${this.plugin.zotero.baseUrl}. Start Zotero 7 or later and enable "Allow other applications on this computer to communicate with Zotero" (Settings → Advanced), or set an export file below.`,
									);
								}),
							);
						},
					},
					{
						name: "Zotero data directory",
						desc: 'Where Zotero keeps storage/<key>/<file>.pdf (Zotero → Settings → Advanced → Files and Folders). "~" is your home folder. Takes effect at the next sync.',
						aliases: ["pdf", "storage", "folder"],
						render: this.text("zoteroDataDir", { placeholder: DEFAULT_SETTINGS.zoteroDataDir, fallback: DEFAULT_SETTINGS.zoteroDataDir }),
					},
					{
						name: "Linked attachment base directory",
						desc: "Only for libraries that use linked files (attachments: paths). Leave empty otherwise. Takes effect at the next sync.",
						aliases: ["pdf", "linked files"],
						render: this.text("linkedAttachmentBaseDir"),
					},
					{
						name: "Export file (fallback)",
						desc: "Path of a CSL JSON or Better BibTeX JSON export of your library, used when the local API is not reachable. Better BibTeX's auto-export keeps it current.",
						aliases: ["csl json", "better bibtex", "bibliography"],
						render: this.text("exportFilePath", { placeholder: "~/Zotero/library.json" }),
					},
				],
			},
			{
				heading: "Notes",
				rows: [
					{
						name: "Literature notes folder",
						desc: "Where notes for papers are created, one per paper, named by citation key when Zotero has one. Quote searches go to its Quotes subfolder.",
						aliases: ["papers", "location"],
						render: this.text("notesFolder", { placeholder: DEFAULT_SETTINGS.notesFolder, clean: cleanNotesFolder }),
					},
					{
						name: "Papers read per quote search",
						desc: `Find quotes across papers ranks the library by your question and reads this many PDFs (${QUOTE_PAPERS_MIN} to ${QUOTE_PAPERS_MAX}). Each paper takes a model call; 5 is a good start, 10 on a fast GPU.`,
						aliases: ["find quotes", "top papers"],
						render: this.number("quoteSearchPapers", QUOTE_PAPERS_MIN, QUOTE_PAPERS_MAX),
					},
				],
			},
			{
				heading: "Model (Ollama)",
				rows: [
					{
						name: "Ollama URL",
						desc: "Where Ollama answers. Abstracts, PDF text and your questions are sent to this address and nowhere else.",
						aliases: ["server", "connection", "test", "11434"],
						render: (st) => {
							const result = this.result(st);
							this.text("ollamaUrl", { placeholder: DEFAULT_SETTINGS.ollamaUrl, fallback: DEFAULT_SETTINGS.ollamaUrl })(st);
							st.addButton((b) =>
								b.setButtonText("Test connection").onClick(async () => {
									b.setDisabled(true);
									this.show(result, true, "Asking Ollama…");
									try {
										const version = await this.plugin.ollama.version();
										const models = (await this.plugin.ollama.listModels()).map((m) => m.name);
										const wanted = [s.chatModel, s.embeddingModel];
										this.show(result, missingModels(models, wanted).length === 0, connectionReport(version, models, wanted));
									} catch (err) {
										this.show(result, false, `Connection failed: ${(err as Error).message}. Start Ollama (ollama serve, or open the Ollama app) and test again.`);
									}
									b.setDisabled(false);
								}),
							);
						},
					},
					{
						name: "Chat model",
						desc: "Writes reading notes, answers questions and finds quotes. Needs a context window large enough for a paper; qwen3.5:9b at 32k is a good start.",
						aliases: ["llm", "qwen", "reading notes"],
						render: this.text("chatModel", { placeholder: DEFAULT_SETTINGS.chatModel, fallback: DEFAULT_SETTINGS.chatModel }),
					},
					{
						name: "Embedding model",
						desc: "Indexes titles and abstracts for search by meaning. After changing it, search uses keywords until the next sync, which embeds the library again.",
						aliases: ["semantic search", "nomic", "index", "vectors"],
						render: this.text("embeddingModel", { placeholder: DEFAULT_SETTINGS.embeddingModel, fallback: DEFAULT_SETTINGS.embeddingModel }),
					},
					{
						name: "Context window (num_ctx)",
						desc: `Tokens the model reads at once (${NUM_CTX_MIN} to ${NUM_CTX_MAX}). Pages of a paper are fitted into this; more lets more of the paper in and needs more memory.`,
						aliases: ["tokens", "memory", "context length"],
						render: this.number("numCtx", NUM_CTX_MIN, NUM_CTX_MAX),
					},
					{
						name: "Thinking mode",
						desc: "Reasoning for Qwen3-style models. Off is faster; reading notes rarely need it.",
						aliases: ["reasoning", "think"],
						render: (st) =>
							st.addDropdown((d) =>
								d
									.addOptions({ off: "Off", auto: "Model default", on: "On" })
									.setValue(s.thinking)
									.onChange(async (v) => {
										s.thinking = v === "on" ? "on" : v === "auto" ? "auto" : "off";
										await this.plugin.saveSettings();
									}),
							),
					},
				],
			},
		];
	}
}
