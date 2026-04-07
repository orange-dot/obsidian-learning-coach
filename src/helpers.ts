import { App, FileSystemAdapter, normalizePath, parseYaml, stringifyYaml } from "obsidian";

import { ConfidenceLevel, LearnStatus, LearningCoachSettings, ParsedNoteDocument } from "./types";

export function splitFrontmatter(text: string): ParsedNoteDocument {
	if (!text.startsWith("---\n")) {
		return { frontmatter: {}, body: text, hasFrontmatter: false };
	}

	const endMarker = "\n---\n";
	const endIndex = text.indexOf(endMarker, 4);
	if (endIndex === -1) {
		return { frontmatter: {}, body: text, hasFrontmatter: false };
	}

	const rawFrontmatter = text.slice(4, endIndex);
	const body = text.slice(endIndex + endMarker.length);

	try {
		const parsed = parseYaml(rawFrontmatter);
		return {
			frontmatter: isPlainObject(parsed) ? parsed : {},
			body,
			hasFrontmatter: true,
		};
	} catch {
		return { frontmatter: {}, body: text, hasFrontmatter: false };
	}
}

export function composeMarkdown(frontmatter: Record<string, unknown>, body: string): string {
	const normalizedBody = body.replace(/^\n+/, "").replace(/\s+$/, "") + "\n";
	if (Object.keys(frontmatter).length === 0) {
		return normalizedBody;
	}

	const yaml = stringifyYaml(frontmatter).trim();
	return `---\n${yaml}\n---\n\n${normalizedBody}`;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function asString(value: unknown): string | null {
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function asNumber(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function asStringArray(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

export function getVaultBasePath(app: App): string | null {
	if (app.vault.adapter instanceof FileSystemAdapter) {
		return app.vault.adapter.getBasePath();
	}
	return null;
}

export function normalizeDateOnly(value: Date): string {
	return value.toISOString().slice(0, 10);
}

export function todayIsoDate(): string {
	return normalizeDateOnly(new Date());
}

export function addDaysIsoDate(days: number): string {
	const date = new Date();
	date.setDate(date.getDate() + days);
	return normalizeDateOnly(date);
}

export function nextReviewForConfidence(
	confidence: ConfidenceLevel,
	settings: LearningCoachSettings,
): string {
	const interval = confidence === "low"
		? settings.lowConfidenceIntervalDays
		: confidence === "medium"
			? settings.mediumConfidenceIntervalDays
			: settings.highConfidenceIntervalDays;
	return addDaysIsoDate(interval);
}

export function learnStatusForConfidence(confidence: ConfidenceLevel): LearnStatus {
	if (confidence === "low") {
		return "learning";
	}
	if (confidence === "medium") {
		return "review";
	}
	return "solid";
}

export function frontmatterConfidence(frontmatter: Record<string, unknown>): ConfidenceLevel | null {
	const value = asString(frontmatter.confidence);
	if (value === "low" || value === "medium" || value === "high") {
		return value;
	}
	return null;
}

export function frontmatterLearnStatus(frontmatter: Record<string, unknown>): LearnStatus | null {
	const value = asString(frontmatter.learn_status);
	if (value === "new" || value === "learning" || value === "review" || value === "solid") {
		return value;
	}
	return null;
}

export function normalizePathForPrompt(path: string): string {
	return normalizePath(path);
}

export function preferredResponseLanguageInstruction(frontmatter: Record<string, unknown>): string {
	const lang = asString(frontmatter.lang) ?? asString(frontmatter.language);
	if (lang === "sr") {
		return "Write all prose in Serbian Latin script. Preserve canonical product names, plugin names, note names, MIDI tokens, and music-technology terms such as DAW, DSP, FFT, PCM, Logic Pro, and Pro Tools exactly where translation would reduce precision.";
	}
	if (lang === "en") {
		return "Write all prose in English. Preserve note-local Serbian names, canonical product names, plugin names, note names, MIDI tokens, and music-technology terms exactly where they function as names or fixed terminology.";
	}
	if (lang === "mixed") {
		return "Prefer Serbian Latin for prose unless the note is clearly English-dominant. Preserve canonical product names, plugin names, note names, meters, chord symbols, MIDI tokens, and music-technology terms exactly where translation would reduce precision.";
	}
	return "Mirror the dominant language of the note. If it is unclear, prefer Serbian Latin for prose while preserving canonical product names, plugin names, note names, meters, chord symbols, MIDI tokens, and music-technology terms exactly where translation would reduce precision.";
}
