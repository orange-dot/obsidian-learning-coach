import { TFile } from "obsidian";

import { asNumber, asString, asStringArray, normalizePathForPrompt, preferredResponseLanguageInstruction } from "./helpers";
import { renderSupportingContextForPrompt } from "./supporting-context";
import {
	ExplainResult,
	ParsedNoteDocument,
	QuizEvaluation,
	QuizQuestion,
	QuizResult,
	QuizSession,
	QuizSessionQuestion,
	SupportingContextBundle,
} from "./types";

export const EXPLAIN_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["summary", "key_points", "supporting_context_used", "local_missing_context", "recall_prompts"],
	properties: {
		summary: { type: "string" },
		key_points: { type: "array", items: { type: "string" } },
		supporting_context_used: { type: "array", items: { type: "string" } },
		local_missing_context: { type: "array", items: { type: "string" } },
		recall_prompts: { type: "array", items: { type: "string" } },
	},
};

export const QUIZ_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["note_focus", "questions"],
	properties: {
		note_focus: { type: "array", items: { type: "string" } },
		questions: {
			type: "array",
			items: {
				type: "object",
				additionalProperties: false,
				required: ["question", "hint", "answer_criteria"],
				properties: {
					question: { type: "string" },
					hint: { type: "string" },
					answer_criteria: { type: "string" },
				},
			},
		},
	},
};

export const QUIZ_EVALUATION_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: [
		"needs_follow_up",
		"follow_up_question",
		"score",
		"source_evidence",
		"correct_parts",
		"missing_parts",
		"incorrect_parts",
		"feedback",
		"recommended_confidence",
	],
	properties: {
		needs_follow_up: { type: "boolean" },
		follow_up_question: { type: "string" },
		score: { type: "integer", minimum: 0, maximum: 3 },
		source_evidence: { type: "array", items: { type: "string" } },
		correct_parts: { type: "array", items: { type: "string" } },
		missing_parts: { type: "array", items: { type: "string" } },
		incorrect_parts: { type: "array", items: { type: "string" } },
		feedback: { type: "string" },
		recommended_confidence: { type: "string", enum: ["low", "medium", "high"] },
	},
};

export function buildExplainPrompt(file: TFile, note: ParsedNoteDocument, context: SupportingContextBundle): string {
	return [
		"You are a source-grounded learning assistant for an Obsidian vault.",
		"",
		"You must use only the supplied note content and supporting note context.",
		"Do not invent facts beyond the provided material.",
		"Return JSON matching the provided schema and nothing else.",
		preferredResponseLanguageInstruction(note.frontmatter),
		"Preserve canonical musical terms, chord symbols, scale and mode names, rhythmic groupings, MIDI tokens, and product names exactly where translation would reduce precision.",
		"",
		"Task:",
		"- Explain the primary note clearly.",
		"- Extract the most important points.",
		"- Identify what the primary note assumes or does not explain on its own.",
		"- If something is defined in supporting context, do not label it as a true gap in the module. At most note that the primary note assumes that background.",
		"- List supporting context actually used in the explanation.",
		"- Create short recall prompts for active study.",
		"",
		`Primary note path: ${normalizePathForPrompt(file.path)}`,
		`Primary note title: ${file.basename}`,
		"",
		"Primary note frontmatter JSON:",
		JSON.stringify(note.frontmatter, null, 2),
		"",
		"Primary note markdown body:",
		"```markdown",
		note.body.trim(),
		"```",
		"",
		"Supporting note context:",
		...renderSupportingContextForPrompt(context),
	].join("\n");
}

export function buildQuizPrompt(
	file: TFile,
	note: ParsedNoteDocument,
	context: SupportingContextBundle,
	questionCount: number,
): string {
	return [
		"You are a source-grounded learning assistant for an Obsidian vault.",
		"",
		"You must use only the supplied note content and any explicitly provided supporting context.",
		"If the note does not support a question, do not invent one.",
		"Return JSON matching the provided schema and nothing else.",
		preferredResponseLanguageInstruction(note.frontmatter),
		"Preserve canonical musical terms, chord symbols, scale and mode names, rhythmic groupings, MIDI tokens, and product names exactly where translation would reduce precision.",
		"",
		"Task:",
		`- Generate ${questionCount} recall questions from the note.`,
		"- Prefer questions that test conceptual understanding, not surface memorization.",
		"- For each question, include a short hint and concise answer criteria.",
		"- Keep the questions grounded in the current note as the primary study target.",
		"- Use supporting context only to avoid false gaps for thin child notes and to frame assumptions accurately.",
		"- Do not create questions whose answer exists only in supporting notes.",
		"",
		`Source note path: ${normalizePathForPrompt(file.path)}`,
		`Source note title: ${file.basename}`,
		"",
		"Frontmatter JSON:",
		JSON.stringify(note.frontmatter, null, 2),
		"",
		"Markdown body:",
		"```markdown",
		note.body.trim(),
		"```",
		"",
		"Supporting note context:",
		...renderSupportingContextForPrompt(context),
	].join("\n");
}

export function buildQuizEvaluationPrompt(
	session: QuizSession,
	question: QuizSessionQuestion,
	includeFollowUp: boolean,
): string {
	return [
		"You are grading an answer for a source-grounded learning quiz in an Obsidian vault.",
		"",
		"You must use only the supplied note content and any explicitly provided supporting context.",
		"Do not grade against general outside knowledge.",
		"Return JSON matching the provided schema and nothing else.",
		preferredResponseLanguageInstruction(session.sourceFrontmatter),
		"Preserve canonical musical terms, chord symbols, scale and mode names, rhythmic groupings, MIDI tokens, and product names exactly where translation would reduce precision.",
		"",
		"Scoring rubric:",
		"- 0 = off-topic, fundamentally wrong, or unsupported by the note",
		"- 1 = partially relevant or directionally correct, but weak, imprecise, or missing core note-level details",
		"- 2 = mostly correct with notable omissions",
		"- 3 = correct and complete relative to the note",
		"- Reserve 0 only for answers that miss the core concept, contradict the note, or fail to answer the question in a note-grounded way.",
		"- If the answer contains some correct note-grounded substance but is imprecise or incomplete, prefer 1 over 0.",
		"- If the answer gets the main idea right and misses only one or two important details, prefer 2 over 1.",
		"- Always provide 1-3 short source_evidence items showing the exact lines, phrases, or direct support in the note that justify the grade.",
		"- Keep each source_evidence item concise and directly tied to the grading decision.",
		"- Treat the current note as the primary grading target.",
		"- Use supporting context only as background for assumptions, definitions, and framing around thin child notes.",
		"- Do not penalize the user for a missing definition if the current note assumes it and supporting context provides it.",
		"- Do not require details that appear only in supporting context unless the current note clearly relies on them.",
		"",
		"Follow-up rule:",
		includeFollowUp
			? "- This is the final grading pass after one clarification. Set needs_follow_up=false."
			: "- If one short clarification question would materially improve grading, set needs_follow_up=true and provide exactly one concise follow_up_question.",
		"",
		`Source note path: ${normalizePathForPrompt(session.notePath)}`,
		`Source note title: ${session.noteTitle}`,
		"",
		"Source note markdown body:",
		"```markdown",
		session.sourceBody.trim(),
		"```",
		"",
		"Supporting note context:",
		...renderSupportingContextForPrompt({
			relatedNotes: session.supportingNotes,
			nearbySectionTitles: session.nearbySectionTitles,
		}),
		"",
		"Question:",
		question.question,
		"",
		"Answer criteria:",
		question.answer_criteria,
		"",
		"User answer:",
		question.userAnswer.trim(),
		"",
		"Follow-up answer:",
		includeFollowUp ? question.followUpAnswer.trim() : "None.",
	].join("\n");
}

export function validateExplainResult(raw: string): ExplainResult {
	const parsed = parseJsonObject(raw);
	const summary = asString(parsed.summary);
	if (!summary) {
		throw new Error("Explain response is missing summary");
	}
	return {
		summary,
		key_points: asStringArray(parsed.key_points),
		supporting_context_used: asStringArray(parsed.supporting_context_used),
		local_missing_context: asStringArray(parsed.local_missing_context),
		recall_prompts: asStringArray(parsed.recall_prompts),
	};
}

export function validateQuizResult(raw: string): QuizResult {
	const parsed = parseJsonObject(raw);
	const noteFocus = asStringArray(parsed.note_focus);
	const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
	const questions: QuizQuestion[] = rawQuestions.map((item) => {
		if (!item || typeof item !== "object") {
			throw new Error("Quiz response contains invalid questions");
		}
		const record = item as Record<string, unknown>;
		const question = asString(record.question);
		const hint = asString(record.hint);
		const answerCriteria = asString(record.answer_criteria);
		if (!question || !hint || !answerCriteria) {
			throw new Error("Quiz response contains incomplete questions");
		}
		return {
			question,
			hint,
			answer_criteria: answerCriteria,
		};
	});
	if (questions.length === 0) {
		throw new Error("Quiz response contains no questions");
	}
	return {
		note_focus: noteFocus,
		questions,
	};
}

export function validateQuizEvaluation(raw: string): QuizEvaluation {
	const parsed = parseJsonObject(raw);
	const needsFollowUp = typeof parsed.needs_follow_up === "boolean" ? parsed.needs_follow_up : null;
	const followUpQuestion = asString(parsed.follow_up_question) ?? "";
	const rawScore = asNumber(parsed.score);
	const feedback = asString(parsed.feedback);
	const recommendedConfidence = asString(parsed.recommended_confidence);

	if (needsFollowUp === null) {
		throw new Error("Quiz evaluation is missing needs_follow_up");
	}
	if (rawScore === null || !Number.isInteger(rawScore) || rawScore < 0 || rawScore > 3) {
		throw new Error("Quiz evaluation returned an invalid score");
	}
	if (!feedback) {
		throw new Error("Quiz evaluation is missing feedback");
	}
	if (
		recommendedConfidence !== "low" &&
		recommendedConfidence !== "medium" &&
		recommendedConfidence !== "high"
	) {
		throw new Error("Quiz evaluation returned an invalid recommended confidence");
	}
	if (needsFollowUp && followUpQuestion.length === 0) {
		throw new Error("Quiz evaluation requested a follow-up without a follow-up question");
	}
	const sourceEvidence = asStringArray(parsed.source_evidence).slice(0, 3);
	if (sourceEvidence.length === 0) {
		throw new Error("Quiz evaluation did not include source evidence");
	}
	const correctParts = asStringArray(parsed.correct_parts);
	const missingParts = asStringArray(parsed.missing_parts);
	const incorrectParts = asStringArray(parsed.incorrect_parts);
	const score = calibrateQuizScore(rawScore, correctParts, missingParts, incorrectParts, feedback);

	return {
		needs_follow_up: needsFollowUp,
		follow_up_question: followUpQuestion,
		score: score as 0 | 1 | 2 | 3,
		source_evidence: sourceEvidence,
		correct_parts: correctParts,
		missing_parts: missingParts,
		incorrect_parts: incorrectParts,
		feedback,
		recommended_confidence: recommendedConfidence,
	};
}

export function renderExplainMarkdown(file: TFile, result: ExplainResult): string {
	return [
		`# Explain: ${file.basename}`,
		"",
		result.supporting_context_used.length > 0
			? [
				"> [!info] Context Used",
				...renderCalloutBulletLines(result.supporting_context_used),
			].join("\n")
			: "",
		"",
		"> [!summary] Summary",
		"> " + result.summary.replace(/\n/g, "\n> "),
		"",
		"## Key Points",
		renderBulletList(result.key_points),
		"",
		"> [!note] What This Note Assumes Or Does Not Explain On Its Own",
		...renderCalloutBulletLines(result.local_missing_context),
		"",
		"## Recall Prompts",
		renderNumberedList(result.recall_prompts),
	].join("\n");
}

function parseJsonObject(raw: string): Record<string, unknown> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		throw new Error(`Learning Coach returned invalid JSON: ${String(error)}`);
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error("Learning Coach returned a non-object response");
	}
	return parsed as Record<string, unknown>;
}

function calibrateQuizScore(
	score: number,
	correctParts: string[],
	missingParts: string[],
	incorrectParts: string[],
	feedback: string | null,
): number {
	if (score !== 0) {
		return score;
	}

	const feedbackText = (feedback ?? "").toLowerCase();
	const hasPositiveSignal = correctParts.length > 0 ||
		feedbackText.includes("partially") ||
		feedbackText.includes("captures") ||
		feedbackText.includes("directionally") ||
		feedbackText.includes("relevant");
	const notFundamentallyWrong = incorrectParts.length <= 2;
	const likelyImpreciseInsteadOfWrong = missingParts.length > 0;

	if (hasPositiveSignal && notFundamentallyWrong && likelyImpreciseInsteadOfWrong) {
		return 1;
	}

	return score;
}

function renderBulletList(items: string[]): string {
	if (items.length === 0) {
		return "- None";
	}
	return items.map((item) => `- ${item}`).join("\n");
}

function renderNumberedList(items: string[]): string {
	if (items.length === 0) {
		return "1. None";
	}
	return items.map((item, index) => `${index + 1}. ${item}`).join("\n");
}

function renderCalloutBulletLines(items: string[]): string[] {
	if (items.length === 0) {
		return ["> - None"];
	}
	return items.map((item) => `> - ${item}`);
}
