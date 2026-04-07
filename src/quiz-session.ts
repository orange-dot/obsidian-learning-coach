import { App, TFile } from "obsidian";

import {
	asNumber,
	asString,
	composeMarkdown,
	frontmatterConfidence,
	frontmatterLearnStatus,
	learnStatusForConfidence,
	nextReviewForConfidence,
	todayIsoDate,
} from "./helpers";
import { runStructuredCodex } from "./llm";
import {
	buildQuizEvaluationPrompt,
	buildQuizPrompt,
	QUIZ_EVALUATION_SCHEMA,
	QUIZ_SCHEMA,
	validateQuizEvaluation,
	validateQuizResult,
} from "./quiz-protocol";
import { SupportingContextService, summarizeSupportingContext } from "./supporting-context";
import {
	ConfidenceLevel,
	LearningCoachSettings,
	QuizEvaluation,
	QuizSession,
	QuizSessionQuestion,
	QuizSessionSummary,
	ReviewQueueEntry,
} from "./types";

interface QuizSessionManagerOptions {
	app: App;
	quizViewType: string;
	supportingContext: SupportingContextService;
	getSettings: () => LearningCoachSettings;
	validateEnvironment: (showNotice: boolean) => Promise<boolean>;
	getVaultBasePathOrThrow: () => string;
	ensureQuizView: () => Promise<void>;
	beginBusy: (label: string) => void;
	endBusy: () => void;
	notice: (message: string) => void;
	errorMessage: (error: unknown) => string;
}

export class QuizSessionManager {
	private quizSession: QuizSession | null = null;
	private readonly quizListeners = new Set<() => void>();

	constructor(private readonly options: QuizSessionManagerOptions) {}

	getQuizSession(): QuizSession | null {
		return this.quizSession;
	}

	subscribeQuizSession(listener: () => void): () => void {
		this.quizListeners.add(listener);
		return () => {
			this.quizListeners.delete(listener);
		};
	}

	async startInteractiveQuizFromActiveNote(): Promise<void> {
		const file = this.options.app.workspace.getActiveFile();
		if (!file || file.extension !== "md") {
			this.options.notice("Open a markdown note first.");
			return;
		}
		await this.startInteractiveQuiz(file);
	}

	async startInteractiveQuiz(file: TFile): Promise<void> {
		await this.startQuizSession(file, [], 0, false);
	}

	async startReviewSession(entries?: ReviewQueueEntry[], startIndex = 0): Promise<void> {
		const reviewEntries = entries ?? await this.collectReviewQueue();
		if (reviewEntries.length === 0) {
			this.options.notice("No notes are due for review.");
			return;
		}

		const resolved = this.resolveReviewStart(reviewEntries, startIndex);
		if (!resolved) {
			this.options.notice("Could not find a markdown note for the review session.");
			return;
		}

		await this.startQuizSession(resolved.file, reviewEntries, resolved.index, true);
	}

	async collectReviewQueue(): Promise<ReviewQueueEntry[]> {
		const today = todayIsoDate();
		const entries: ReviewQueueEntry[] = [];
		for (const file of this.options.app.vault.getMarkdownFiles()) {
			const parsed = await this.supportingContext.readNoteDocument(file);
			const nextReview = asString(parsed.frontmatter.next_review);
			if (!nextReview || nextReview > today) {
				continue;
			}

			entries.push({
				path: file.path,
				basename: file.basename,
				nextReview,
				confidence: frontmatterConfidence(parsed.frontmatter),
				learnStatus: frontmatterLearnStatus(parsed.frontmatter),
			});
		}

		entries.sort((a, b) => {
			if (a.nextReview !== b.nextReview) {
				return a.nextReview.localeCompare(b.nextReview);
			}
			return a.basename.localeCompare(b.basename);
		});
		return entries;
	}

	async advanceToNextReviewNote(): Promise<void> {
		const session = this.quizSession;
		if (!session || !session.isReviewSession) {
			this.options.notice("No review session is active.");
			return;
		}

		const resolved = this.resolveReviewStart(session.reviewEntries, session.reviewIndex + 1);
		if (!resolved) {
			this.options.notice("Review session complete.");
			return;
		}

		await this.startQuizSession(resolved.file, session.reviewEntries, resolved.index, true);
	}

	async restartCurrentQuizSession(): Promise<void> {
		if (!this.quizSession) {
			this.options.notice("No quiz session to restart.");
			return;
		}
		const file = this.options.app.vault.getAbstractFileByPath(this.quizSession.notePath);
		if (!(file instanceof TFile)) {
			this.options.notice(`Quiz source note not found: ${this.quizSession.notePath}`);
			return;
		}
		const reviewEntries = this.quizSession.reviewEntries;
		const reviewIndex = this.quizSession.reviewIndex;
		const openSourceFile = this.quizSession.isReviewSession;
		this.quizSession = null;
		this.notifyQuizSessionChanged();
		await this.startQuizSession(file, reviewEntries, reviewIndex, openSourceFile);
	}

	async updateQuizAnswerDraft(value: string): Promise<void> {
		const question = this.currentQuizQuestion();
		if (!question) {
			return;
		}
		question.userAnswer = value;
	}

	async updateQuizFollowUpDraft(value: string): Promise<void> {
		const question = this.currentQuizQuestion();
		if (!question) {
			return;
		}
		question.followUpAnswer = value;
	}

	async toggleQuizHint(): Promise<void> {
		const question = this.currentQuizQuestion();
		if (!question) {
			return;
		}
		question.showHint = !question.showHint;
		this.notifyQuizSessionChanged();
	}

	async submitCurrentQuizAnswer(): Promise<void> {
		const session = this.quizSession;
		const question = this.currentQuizQuestion();
		if (!session || !question) {
			return;
		}
		if (!question.userAnswer.trim()) {
			this.options.notice("Write an answer first.");
			return;
		}

		session.phase = "grading";
		session.errorMessage = "";
		this.notifyQuizSessionChanged();
		this.options.beginBusy("Grading answer");

		try {
			const evaluation = await this.evaluateQuizQuestion(question, false);
			if (!this.quizSession) {
				return;
			}
			question.evaluation = null;
			if (
				this.settings.interactiveQuizFollowUpEnabled &&
				this.settings.maxFollowUpsPerQuestion > 0 &&
				evaluation.needs_follow_up &&
				evaluation.follow_up_question.trim().length > 0 &&
				question.followUpQuestion.trim().length === 0
			) {
				question.followUpQuestion = evaluation.follow_up_question;
				question.followUpAnswer = "";
				session.phase = "follow_up";
				this.notifyQuizSessionChanged();
				return;
			}

			question.evaluation = {
				...evaluation,
				needs_follow_up: false,
				follow_up_question: "",
			};
			session.phase = "feedback";
			this.notifyQuizSessionChanged();
		} catch (error) {
			if (!this.quizSession) {
				return;
			}
			session.phase = "error";
			session.errorMessage = this.options.errorMessage(error);
			this.notifyQuizSessionChanged();
			this.options.notice(`Quiz grading failed: ${session.errorMessage}`);
		} finally {
			this.options.endBusy();
		}
	}

	async submitCurrentQuizFollowUp(): Promise<void> {
		const session = this.quizSession;
		const question = this.currentQuizQuestion();
		if (!session || !question) {
			return;
		}
		if (!question.followUpAnswer.trim()) {
			this.options.notice("Write a clarification first.");
			return;
		}

		session.phase = "grading";
		this.notifyQuizSessionChanged();
		this.options.beginBusy("Grading follow-up");

		try {
			const evaluation = await this.evaluateQuizQuestion(question, true);
			if (!this.quizSession) {
				return;
			}
			question.evaluation = {
				...evaluation,
				needs_follow_up: false,
				follow_up_question: "",
			};
			session.phase = "feedback";
			this.notifyQuizSessionChanged();
		} catch (error) {
			if (!this.quizSession) {
				return;
			}
			session.phase = "error";
			session.errorMessage = this.options.errorMessage(error);
			this.notifyQuizSessionChanged();
			this.options.notice(`Quiz grading failed: ${session.errorMessage}`);
		} finally {
			this.options.endBusy();
		}
	}

	async skipCurrentQuizQuestion(): Promise<void> {
		const session = this.quizSession;
		const question = this.currentQuizQuestion();
		if (!session || !question) {
			return;
		}
		question.skipped = true;
		question.evaluation = {
			needs_follow_up: false,
			follow_up_question: "",
			score: 0,
			source_evidence: [],
			correct_parts: [],
			missing_parts: ["Question skipped."],
			incorrect_parts: [],
			feedback: "You skipped this question, so it counts as unanswered for the session summary.",
			recommended_confidence: "low",
		};
		session.phase = "feedback";
		this.notifyQuizSessionChanged();
	}

	async advanceQuizSession(): Promise<void> {
		const session = this.quizSession;
		if (!session) {
			return;
		}
		if (session.currentQuestionIndex >= session.questions.length - 1) {
			await this.completeQuizSession();
			return;
		}
		session.currentQuestionIndex += 1;
		session.phase = "answering";
		session.errorMessage = "";
		this.notifyQuizSessionChanged();
	}

	async applyQuizConfidence(confidence: ConfidenceLevel): Promise<void> {
		const session = this.quizSession;
		if (!session || !session.summary) {
			this.options.notice("No completed quiz session to apply.");
			return;
		}

		const file = this.options.app.vault.getAbstractFileByPath(session.notePath);
		if (!(file instanceof TFile)) {
			this.options.notice(`Quiz source note not found: ${session.notePath}`);
			return;
		}

		await this.applyConfidenceToFile(file, confidence, session.summary.scorePercent);
		session.autoAppliedConfidence = confidence;
		this.notifyQuizSessionChanged();
		this.options.notice(`Applied ${confidence} confidence to ${file.basename}`);
	}

	async applyConfidenceToFile(file: TFile, confidence: ConfidenceLevel, lastQuizScorePercent?: number): Promise<void> {
		const current = await this.supportingContext.readNoteDocument(file);
		const nextFrontmatter = { ...current.frontmatter };
		const existingReviewCount = asNumber(current.frontmatter.review_count) ?? 0;

		nextFrontmatter.learn_status = learnStatusForConfidence(confidence);
		nextFrontmatter.confidence = confidence;
		nextFrontmatter.last_reviewed = todayIsoDate();
		nextFrontmatter.next_review = nextReviewForConfidence(confidence, this.settings);
		nextFrontmatter.review_count = existingReviewCount + 1;

		if (typeof lastQuizScorePercent === "number" && Number.isFinite(lastQuizScorePercent)) {
			nextFrontmatter.last_quiz_score = lastQuizScorePercent;
			nextFrontmatter.last_quiz_completed_at = new Date().toISOString();
		}

		await this.options.app.vault.modify(file, composeMarkdown(nextFrontmatter, current.body));
	}

	private get settings(): LearningCoachSettings {
		return this.options.getSettings();
	}

	private get supportingContext(): SupportingContextService {
		return this.options.supportingContext;
	}

	private async startQuizSession(
		file: TFile,
		reviewEntries: ReviewQueueEntry[],
		reviewIndex: number,
		openSourceFile: boolean,
	): Promise<void> {
		if (!(await this.options.validateEnvironment(true))) {
			return;
		}

		const note = await this.supportingContext.readNoteDocument(file);
		if (!note.body.trim()) {
			this.options.notice("Current note is empty.");
			return;
		}

		const sameSessionTarget = this.quizSession?.notePath === file.path &&
			this.quizSession.isReviewSession === (reviewEntries.length > 0) &&
			this.quizSession.reviewIndex === reviewIndex &&
			this.quizSession.phase !== "error";
		if (sameSessionTarget) {
			await this.options.ensureQuizView();
			this.options.notice(
				reviewEntries.length > 0
					? "Review session already active for this note."
					: "Quiz session already active for this note.",
			);
			return;
		}

		if (this.quizSession) {
			this.options.notice(`Replacing quiz session for ${this.quizSession.noteTitle}.`);
		}

		const context = await this.supportingContext.buildSupportingContext(file, note);
		if (openSourceFile) {
			await this.openStudyFile(file);
		}

		this.quizSession = {
			notePath: file.path,
			noteTitle: file.basename,
			sourceFrontmatter: { ...note.frontmatter },
			sourceBody: note.body,
			supportingNotes: context.relatedNotes,
			nearbySectionTitles: context.nearbySectionTitles,
			supportingContextUsed: summarizeSupportingContext(context),
			noteFocus: [],
			questions: [],
			currentQuestionIndex: 0,
			phase: "generating",
			errorMessage: "",
			summary: null,
			autoAppliedConfidence: null,
			isReviewSession: reviewEntries.length > 0,
			reviewEntries,
			reviewIndex,
		};
		this.notifyQuizSessionChanged();
		await this.options.ensureQuizView();
		this.options.beginBusy(reviewEntries.length > 0 ? "Preparing review note" : "Generating quiz");

		try {
			const prompt = buildQuizPrompt(file, note, context, this.settings.quizQuestionCount);
			const result = await runStructuredCodex({
				codexPath: this.settings.codexPath,
				cwd: this.options.getVaultBasePathOrThrow(),
				prompt,
				timeoutMs: this.settings.executionTimeoutMs,
				model: this.settings.codexModel || undefined,
				profile: this.settings.codexProfile || undefined,
				reasoningEffort: this.settings.codexReasoningEffort || undefined,
				schema: QUIZ_SCHEMA,
				validate: validateQuizResult,
			});

			if (!this.quizSession || this.quizSession.notePath !== file.path) {
				return;
			}

			this.quizSession.noteFocus = result.note_focus;
			this.quizSession.questions = result.questions.map((question) => ({
				...question,
				userAnswer: "",
				followUpQuestion: "",
				followUpAnswer: "",
				evaluation: null,
				showHint: false,
				skipped: false,
			}));
			this.quizSession.currentQuestionIndex = 0;
			this.quizSession.phase = "answering";
			this.quizSession.errorMessage = "";
			this.quizSession.summary = null;
			this.quizSession.autoAppliedConfidence = null;
			this.notifyQuizSessionChanged();
		} catch (error) {
			if (!this.quizSession || this.quizSession.notePath !== file.path) {
				return;
			}
			this.quizSession.phase = "error";
			this.quizSession.errorMessage = this.options.errorMessage(error);
			this.notifyQuizSessionChanged();
			this.options.notice(`Quiz failed: ${this.quizSession.errorMessage}`);
		} finally {
			this.options.endBusy();
		}
	}

	private resolveReviewStart(entries: ReviewQueueEntry[], startIndex: number): { entry: ReviewQueueEntry; index: number; file: TFile } | null {
		for (let index = Math.max(0, startIndex); index < entries.length; index += 1) {
			const entry = entries[index];
			const file = this.options.app.vault.getAbstractFileByPath(entry.path);
			if (file instanceof TFile) {
				return { entry, index, file };
			}
		}
		return null;
	}

	private async openStudyFile(file: TFile): Promise<void> {
		const activeLeaf = this.options.app.workspace.activeLeaf;
		if (activeLeaf && activeLeaf.view.getViewType() !== this.options.quizViewType) {
			await activeLeaf.openFile(file);
			return;
		}

		const markdownLeaf = this.options.app.workspace.getLeavesOfType("markdown")[0];
		if (markdownLeaf) {
			await markdownLeaf.openFile(file);
			return;
		}

		await this.options.app.workspace.getLeaf(true).openFile(file);
	}

	private notifyQuizSessionChanged() {
		for (const listener of this.quizListeners) {
			listener();
		}
	}

	private currentQuizQuestion(): QuizSessionQuestion | null {
		if (!this.quizSession) {
			return null;
		}
		return this.quizSession.questions[this.quizSession.currentQuestionIndex] ?? null;
	}

	private async evaluateQuizQuestion(question: QuizSessionQuestion, includeFollowUp: boolean): Promise<QuizEvaluation> {
		const session = this.quizSession;
		if (!session) {
			throw new Error("No active quiz session.");
		}

		const evaluation = await runStructuredCodex({
			codexPath: this.settings.codexPath,
			cwd: this.options.getVaultBasePathOrThrow(),
			prompt: buildQuizEvaluationPrompt(session, question, includeFollowUp),
			timeoutMs: this.settings.executionTimeoutMs,
			model: this.settings.codexModel || undefined,
			profile: this.settings.codexProfile || undefined,
			reasoningEffort: this.settings.codexReasoningEffort || undefined,
			schema: QUIZ_EVALUATION_SCHEMA,
			validate: validateQuizEvaluation,
		});

		if (includeFollowUp && evaluation.needs_follow_up) {
			return {
				...evaluation,
				needs_follow_up: false,
				follow_up_question: "",
			};
		}

		return evaluation;
	}

	private async completeQuizSession(): Promise<void> {
		const session = this.quizSession;
		if (!session) {
			return;
		}

		const summary = this.buildQuizSessionSummary(session);
		session.summary = summary;
		session.phase = "complete";
		session.errorMessage = "";
		this.notifyQuizSessionChanged();

		if (this.settings.autoApplyConfidenceAfterSession) {
			await this.applyQuizConfidence(summary.recommendedConfidence);
		}
	}

	private buildQuizSessionSummary(session: QuizSession): QuizSessionSummary {
		const evaluations = session.questions
			.map((question) => question.evaluation)
			.filter((evaluation): evaluation is QuizEvaluation => Boolean(evaluation));

		const totalScore = evaluations.reduce((sum, evaluation) => sum + evaluation.score, 0);
		const maxScore = Math.max(session.questions.length * 3, 1);
		const scorePercent = Math.round((totalScore / maxScore) * 100);
		const averageScore = totalScore / Math.max(session.questions.length, 1);
		const recommendedConfidence: ConfidenceLevel = averageScore >= 2.5
			? "high"
			: averageScore >= 1.5
				? "medium"
				: "low";

		return {
			totalScore,
			maxScore,
			scorePercent,
			recommendedConfidence,
			commonMissingParts: aggregateTopItems(evaluations.flatMap((evaluation) => evaluation.missing_parts)),
			commonIncorrectParts: aggregateTopItems(evaluations.flatMap((evaluation) => evaluation.incorrect_parts)),
		};
	}
}

function aggregateTopItems(items: string[], limit = 5): string[] {
	const counts = new Map<string, number>();
	for (const item of items) {
		const normalized = item.trim();
		if (!normalized) {
			continue;
		}
		counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
	}

	return [...counts.entries()]
		.sort((a, b) => {
			if (a[1] !== b[1]) {
				return b[1] - a[1];
			}
			return a[0].localeCompare(b[0]);
		})
		.slice(0, limit)
		.map(([item, count]) => (count > 1 ? `${item} (${count})` : item));
}
