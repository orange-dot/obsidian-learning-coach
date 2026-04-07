import * as path from "node:path";

import { App, TAbstractFile, TFile } from "obsidian";

import { asString, asStringArray, normalizePathForPrompt, splitFrontmatter } from "./helpers";
import { ParsedNoteDocument, QuizSupportingContextNote, SupportingContextBundle } from "./types";

export class SupportingContextService {
	constructor(private readonly app: App) {}

	async readNoteDocument(file: TFile): Promise<ParsedNoteDocument> {
		const text = await this.app.vault.cachedRead(file);
		return splitFrontmatter(text);
	}

	async buildSupportingContext(file: TFile, note: ParsedNoteDocument): Promise<SupportingContextBundle> {
		const relatedNotes: QuizSupportingContextNote[] = [];
		const seen = new Set<string>();
		const candidateRelations: Array<{ field: string; relation: string; multiple?: boolean }> = [
			{ field: "parent_source", relation: "Parent note" },
			{ field: "grandparent_source", relation: "Topic note" },
			{ field: "generated_from", relation: "Generated from", multiple: true },
			{ field: "source_cards", relation: "Source card", multiple: true },
			{ field: "derived_from", relation: "Derived from", multiple: true },
			{ field: "related_raw", relation: "Related raw source", multiple: true },
		];

		for (const candidate of candidateRelations) {
			const rawPaths = candidate.multiple
				? asStringArray(note.frontmatter[candidate.field])
				: (() => {
					const single = asString(note.frontmatter[candidate.field]);
					return single ? [single] : [];
				})();

			for (const rawPath of rawPaths) {
				const relatedFile = this.resolveRelativeVaultFile(file, rawPath);
				if (!(relatedFile instanceof TFile) || seen.has(relatedFile.path)) {
					continue;
				}
				const relatedDocument = await this.readNoteDocument(relatedFile);
				if (!relatedDocument.body.trim()) {
					continue;
				}
				relatedNotes.push({
					relation: candidate.relation,
					path: relatedFile.path,
					title: this.noteDisplayTitle(relatedFile, relatedDocument),
					body: relatedDocument.body.trim(),
				});
				seen.add(relatedFile.path);
			}
		}

		const nearbySectionTitles = this.shouldUseSupportingContext(note)
			? await this.collectNearbySectionTitles(file)
			: [];

		return { relatedNotes, nearbySectionTitles };
	}

	private resolveRelativeVaultFile(baseFile: TFile, relativePath: string): TAbstractFile | null {
		const directPath = normalizePathForPrompt(relativePath);
		const directFile = this.app.vault.getAbstractFileByPath(directPath);
		if (directFile) {
			return directFile;
		}

		const resolvedPath = normalizePathForPrompt(
			path.posix.normalize(path.posix.join(path.posix.dirname(baseFile.path), relativePath)),
		);
		return this.app.vault.getAbstractFileByPath(resolvedPath);
	}

	private shouldUseSupportingContext(note: ParsedNoteDocument): boolean {
		const kbType = asString(note.frontmatter.kb_type);
		return asString(note.frontmatter.type) === "generated" ||
			Boolean(asString(note.frontmatter.parent_source)) ||
			Boolean(asString(note.frontmatter.grandparent_source)) ||
			asStringArray(note.frontmatter.generated_from).length > 0 ||
			asStringArray(note.frontmatter.source_cards).length > 0 ||
			asStringArray(note.frontmatter.derived_from).length > 0 ||
			asStringArray(note.frontmatter.related_raw).length > 0 ||
			kbType === "compiled-note" ||
			kbType === "generated-output" ||
			kbType === "source-card";
	}

	private async collectNearbySectionTitles(file: TFile): Promise<string[]> {
		const siblings = this.app.vault
			.getMarkdownFiles()
			.filter((candidate) =>
				candidate.path !== file.path &&
				candidate.parent?.path === file.parent?.path &&
				candidate.basename !== "README" &&
				candidate.basename !== "00-summary",
			)
			.sort((a, b) => a.basename.localeCompare(b.basename));

		const titles: string[] = [];
		for (const sibling of siblings.slice(0, 8)) {
			const parsed = await this.readNoteDocument(sibling);
			titles.push(this.noteDisplayTitle(sibling, parsed));
		}
		return titles;
	}

	private noteDisplayTitle(file: TFile, note: ParsedNoteDocument): string {
		const match = note.body.match(/^#\s+(.+)$/m);
		return match?.[1]?.trim() || file.basename;
	}
}

export function summarizeSupportingContext(context: SupportingContextBundle): string[] {
	const summary = context.relatedNotes.map((related) => `${related.relation}: ${related.title}`);
	if (context.nearbySectionTitles.length > 0) {
		summary.push(`Nearby sections: ${context.nearbySectionTitles.join(", ")}`);
	}
	return summary;
}

export function renderSupportingContextForPrompt(context: SupportingContextBundle): string[] {
	if (context.relatedNotes.length === 0 && context.nearbySectionTitles.length === 0) {
		return ["No supporting notes were provided.", "", "Nearby section titles in the same folder:", "None."];
	}

	const relatedNoteBlocks = context.relatedNotes.length === 0
		? ["No supporting notes were provided."]
		: context.relatedNotes.flatMap((related) => [
			`${related.relation}: ${related.title} (${normalizePathForPrompt(related.path)})`,
			"```markdown",
			related.body,
			"```",
			"",
		]);
	const nearbySectionBlock = context.nearbySectionTitles.length === 0
		? "None."
		: context.nearbySectionTitles.map((title) => `- ${title}`).join("\n");

	return [
		...relatedNoteBlocks,
		"",
		"Nearby section titles in the same folder:",
		nearbySectionBlock,
	];
}
