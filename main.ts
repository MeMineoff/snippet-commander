import { Modal, Notice, Plugin, Setting, normalizePath, type App, type ListedFiles } from "obsidian";

const BUILD_MARKER = "snippet-commander diagnostics 2026-05-18 17:50";

interface CustomCssApi {
	enabledSnippets: Set<string>;
	setCssEnabledSnippets(snippets: string[] | Set<string>): void | Promise<void>;
	setCssEnabledStatus?: (snippet: string, enabled: boolean) => void | Promise<void>;
	updateCssSnippets?: () => void | Promise<void>;
}

interface SnippetCommanderApp extends App {
	customCss: CustomCssApi;
}

interface MatchingColorRule {
	selector: string;
	color: string;
	source: string;
	cssText: string;
}

export default class SnippetCommanderPlugin extends Plugin {
	onload() {
		console.log(`[Snippet Commander] loaded: ${BUILD_MARKER}`);

		this.addCommand({
			id: "toggle-css-snippets",
			name: "Snippet Commander: Toggle CSS Snippets",
			callback: () => {
				new SnippetCommanderModal(this.app as SnippetCommanderApp).open();
			},
		});

		this.addCommand({
			id: "diagnose-css-sources",
			name: "Snippet Commander: Diagnose CSS Sources",
			callback: () => {
				new SnippetCommanderDiagnosticsModal(this.app as SnippetCommanderApp).open();
			},
		});
	}
}

class SnippetCommanderModal extends Modal {
	private readonly snippetsPath: string;

	constructor(app: SnippetCommanderApp) {
		super(app);
		this.snippetsPath = normalizePath(`${app.vault.configDir}/snippets`);
	}

	async onOpen() {
		const { contentEl, titleEl } = this;

		titleEl.setText("Snippet Commander");
		contentEl.empty();
		contentEl.addClass("snippet-commander-modal");

		contentEl.createEl("p", {
			cls: "snippet-commander-description",
			text: `Build: ${BUILD_MARKER}`,
		});

		contentEl.createEl("p", {
			cls: "snippet-commander-description",
			text: "Toggle CSS snippets without opening Obsidian settings.",
		});

		const snippets = await this.loadSnippetNames();

		if (snippets.length === 0) {
			contentEl.createEl("p", {
				cls: "snippet-commander-empty",
				text: "No CSS snippets found in .obsidian/snippets.",
			});
			return;
		}

		const listEl = contentEl.createDiv({ cls: "snippet-commander-list" });

		for (const snippet of snippets) {
			const setting = new Setting(listEl).setName(`${snippet}.css`);
			const checkbox = setting.controlEl.createEl("input");

			checkbox.type = "checkbox";
			checkbox.checked = this.getEnabledSnippets().has(snippet);
			checkbox.addEventListener("change", async () => {
				const removedElements = await this.setSnippetEnabled(snippet, checkbox.checked);
				new Notice(
					`${snippet}.css ${checkbox.checked ? "enabled" : "disabled"}; active now: ${this.getEnabledSnippets().has(snippet)}; refreshed ${removedElements} cached CSS tag(s)`,
				);
			});
		}
	}

	onClose() {
		this.contentEl.empty();
	}

	private async loadSnippetNames(): Promise<string[]> {
		let listedFiles: ListedFiles;

		try {
			listedFiles = await this.app.vault.adapter.list(this.snippetsPath);
		} catch {
			return [];
		}

		return listedFiles.files
			.map((path) => path.split("/").pop() ?? "")
			.filter((fileName) => fileName.toLowerCase().endsWith(".css"))
			.map((fileName) => fileName.slice(0, -".css".length))
			.sort((a, b) => a.localeCompare(b));
	}

	private getEnabledSnippets(): Set<string> {
		return this.getCustomCss().enabledSnippets;
	}

	private async setSnippetEnabled(snippet: string, enabled: boolean): Promise<number> {
		const customCss = this.getCustomCss();
		const enabledSnippets = customCss.enabledSnippets;

		if (enabled) {
			enabledSnippets.add(snippet);
		} else {
			enabledSnippets.delete(snippet);
		}

		const snippets = Array.from(enabledSnippets);

		if (typeof customCss.setCssEnabledStatus === "function") {
			await customCss.setCssEnabledStatus(snippet, enabled);
		} else {
			await customCss.setCssEnabledSnippets(snippets);
		}

		this.replaceEnabledSnippets(snippets);
		return await this.refreshCssSnippets(snippet);
	}

	private replaceEnabledSnippets(snippets: string[]): void {
		const enabledSnippets = this.getCustomCss().enabledSnippets;

		enabledSnippets.clear();

		for (const snippet of snippets) {
			enabledSnippets.add(snippet);
		}
	}

	private async refreshCssSnippets(changedSnippet?: string): Promise<number> {
		const customCss = this.getCustomCss();
		const cachedSnippetElements = getSnippetCssElements(changedSnippet);

		cachedSnippetElements.forEach((element) => element.remove());

		if (typeof customCss.updateCssSnippets === "function") {
			await customCss.updateCssSnippets();
		}

		this.app.workspace.trigger("css-change");

		return cachedSnippetElements.length;
	}

	private getCustomCss(): CustomCssApi {
		return (this.app as SnippetCommanderApp).customCss;
	}
}

class SnippetCommanderDiagnosticsModal extends Modal {
	constructor(app: SnippetCommanderApp) {
		super(app);
	}

	onOpen() {
		const { contentEl, titleEl } = this;
		const heading = findHeadingElement();
		const snippetCssElements = getSnippetCssElements();

		titleEl.setText("Snippet Commander Diagnostics");
		contentEl.empty();
		contentEl.addClass("snippet-commander-modal");

		this.addSection("Loaded plugin build", BUILD_MARKER);
		this.addSection("Enabled snippets", formatList(Array.from(this.getCustomCss().enabledSnippets).sort()));
		this.addSection("Snippet CSS tags in document", formatList(snippetCssElements.map(describeCssElement)));
		this.addSection("Stylesheets with snippets in href", formatList(findSnippetStyleSheetSources()));

		if (!heading) {
			this.addSection("Heading lookup", "No heading element found in the current workspace. Open a note with a heading, then run diagnostics again.");
			return;
		}

		const computedStyle = getComputedStyle(heading);
		const matchingRules = findMatchingColorRules(heading);

		this.addSection(
			"Inspected heading",
			[
				`Tag: ${heading.tagName.toLowerCase()}`,
				`Classes: ${heading.className || "(none)"}`,
				`Text: ${heading.textContent?.trim().slice(0, 120) || "(empty)"}`,
				`Computed color: ${computedStyle.color}`,
			].join("\n"),
		);

		this.addSection(
			"Matching color rules",
			matchingRules.length > 0 ? matchingRules.map(formatMatchingRule).join("\n\n") : "No matching CSS color rules found.",
		);
	}

	onClose() {
		this.contentEl.empty();
	}

	private addSection(title: string, text: string): void {
		this.contentEl.createEl("h3", { text: title });
		this.contentEl.createEl("pre", {
			cls: "snippet-commander-diagnostics-block",
			text,
		});
	}

	private getCustomCss(): CustomCssApi {
		return (this.app as SnippetCommanderApp).customCss;
	}
}

function getSnippetCssElements(snippet?: string): HTMLElement[] {
	const selectors = [
		'style[id^="snippet-"]',
		"style[data-snippet]",
		"style[data-snippet-path]",
		'style[data-source-path*="/snippets/"]',
		'style[data-source-path*="\\\\snippets\\\\"]',
		'link[rel~="stylesheet"][href*="/snippets/"]',
		'link[rel~="stylesheet"][href*="%2Fsnippets%2F"]',
		'link[rel~="stylesheet"][href*="\\\\snippets\\\\"]',
	];

	if (snippet) {
		selectors.push(
			`style[id="snippet-${CSS.escape(snippet)}"]`,
			`style[id="snippet-${CSS.escape(`${snippet}.css`)}"]`,
			`link[rel~="stylesheet"][href*="${CSS.escape(snippet)}"]`,
		);
	}

	return Array.from(document.querySelectorAll<HTMLElement>(selectors.join(", ")));
}

function describeCssElement(element: HTMLElement): string {
	const attributes = Array.from(element.attributes).map((attr) => `${attr.name}=${JSON.stringify(attr.value)}`);
	const cssPreview = element instanceof HTMLStyleElement
		? element.textContent?.replace(/\s+/g, " ").trim().slice(0, 160) || "(empty)"
		: "(external stylesheet)";

	return [`<${element.tagName.toLowerCase()} ${attributes.join(" ")}>`, `CSS preview: ${cssPreview}`].join("\n");
}

function findSnippetStyleSheetSources(): string[] {
	return Array.from(document.styleSheets)
		.map(describeStyleSheet)
		.filter((source) => source.toLowerCase().includes("snippets"));
}

function findHeadingElement(): HTMLElement | null {
	return document.querySelector<HTMLElement>(
		[
			".markdown-preview-view h1",
			".markdown-preview-view h2",
			".markdown-preview-view h3",
			".markdown-rendered h1",
			".markdown-rendered h2",
			".markdown-rendered h3",
			".HyperMD-header",
			".cm-header",
		].join(", "),
	);
}

function findMatchingColorRules(element: HTMLElement): MatchingColorRule[] {
	const matches: MatchingColorRule[] = [];

	for (const styleSheet of Array.from(document.styleSheets)) {
		const source = describeStyleSheet(styleSheet);
		const cssRules = getCssRules(styleSheet);

		if (!cssRules) {
			continue;
		}

		collectMatchingColorRules(element, Array.from(cssRules), source, matches);
	}

	return matches.slice(-30);
}

function collectMatchingColorRules(
	element: HTMLElement,
	rules: CSSRule[],
	source: string,
	matches: MatchingColorRule[],
): void {
	for (const rule of rules) {
		if (rule instanceof CSSStyleRule) {
			if (rule.style.color && selectorMatches(element, rule.selectorText)) {
				matches.push({
					selector: rule.selectorText,
					color: rule.style.color,
					source,
					cssText: rule.cssText,
				});
			}
			continue;
		}

		if ("cssRules" in rule) {
			const groupingRule = rule as CSSGroupingRule;

			collectMatchingColorRules(element, Array.from(groupingRule.cssRules), source, matches);
		}
	}
}

function selectorMatches(element: HTMLElement, selectorText: string): boolean {
	return selectorText.split(",").some((selector) => {
		try {
			return element.matches(selector.trim());
		} catch {
			return false;
		}
	});
}

function getCssRules(styleSheet: CSSStyleSheet): CSSRuleList | null {
	try {
		return styleSheet.cssRules;
	} catch {
		return null;
	}
}

function describeStyleSheet(styleSheet: CSSStyleSheet): string {
	const ownerNode = styleSheet.ownerNode;

	if (ownerNode instanceof HTMLElement) {
		return describeCssElement(ownerNode);
	}

	return styleSheet.href ?? "inline stylesheet";
}

function formatMatchingRule(rule: MatchingColorRule): string {
	return [`Source: ${rule.source}`, `Selector: ${rule.selector}`, `Color: ${rule.color}`, `Rule: ${rule.cssText}`].join("\n");
}

function formatList(items: string[]): string {
	return items.length > 0 ? items.join("\n\n") : "(none)";
}