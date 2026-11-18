// Minimal stand-in for the `obsidian` module so core modules that import types from it
// can be loaded under vitest. Only what the tested code touches is defined.
export class Plugin {}
export class ItemView {}
export class Modal {}
export class SuggestModal {}
export class PluginSettingTab {}
export class Setting {}
/** Records every message, so a test of main.ts can read what the user was told. */
export class Notice {
	static shown: string[] = [];
	constructor(message = "") {
		if (message) Notice.shown.push(message);
	}
	setMessage(message: string): this {
		Notice.shown.push(message);
		return this;
	}
	hide(): void {}
}
export class TFile {
	path = "";
	basename = "";
	extension = "md";
}
export class TFolder {}
export class Vault {
	static recurseChildren(): void {}
}
export class MarkdownView {}
export class WorkspaceLeaf {}
export class FileSystemAdapter {}
export const Platform = { isDesktopApp: true, isWin: false, isMacOS: false, isLinux: true };
export const MarkdownRenderer = { render: async () => {} };
export function setIcon(): void {}
export function normalizePath(p: string): string {
	return p.replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/^\/+|\/+$/g, "");
}
export async function loadPdfJs(): Promise<never> {
	throw new Error("loadPdfJs is not available in tests");
}
export async function requestUrl(): Promise<never> {
	throw new Error("requestUrl is not available in tests");
}
