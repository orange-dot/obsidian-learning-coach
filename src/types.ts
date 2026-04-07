export type ConfidenceLevel = "low" | "medium" | "high";
export type LearnStatus = "new" | "learning" | "review" | "solid";
export type CodexReasoningEffort = "" | "low" | "medium" | "high" | "xhigh";

export interface LearningCoachSettings {
	codexPath: string;
	codexModel: string;
	codexProfile: string;
	codexReasoningEffort: CodexReasoningEffort;
	executionTimeoutMs: number;
	quizQuestionCount: number;
	interactiveQuizFollowUpEnabled: boolean;
	autoApplyConfidenceAfterSession: boolean;
	maxFollowUpsPerQuestion: number;
	lowConfidenceIntervalDays: number;
	mediumConfidenceIntervalDays: number;
	highConfidenceIntervalDays: number;
	showNotices: boolean;
}

export interface ParsedNoteDocument {
	frontmatter: Record<string, unknown>;
	body: string;
	hasFrontmatter: boolean;
}

export interface ExplainResult {
	summary: string;
	key_points: string[];
	supporting_context_used: string[];
	local_missing_context: string[];
	recall_prompts: string[];
}

export interface QuizQuestion {
	question: string;
	hint: string;
	answer_criteria: string;
}

export interface QuizResult {
	note_focus: string[];
	questions: QuizQuestion[];
}

export type QuizSessionPhase =
	| "idle"
	| "generating"
	| "answering"
	| "grading"
	| "follow_up"
	| "feedback"
	| "complete"
	| "error";

export interface QuizEvaluation {
	needs_follow_up: boolean;
	follow_up_question: string;
	score: 0 | 1 | 2 | 3;
	source_evidence: string[];
	correct_parts: string[];
	missing_parts: string[];
	incorrect_parts: string[];
	feedback: string;
	recommended_confidence: ConfidenceLevel;
}

export interface QuizSessionQuestion {
	question: string;
	hint: string;
	answer_criteria: string;
	userAnswer: string;
	followUpQuestion: string;
	followUpAnswer: string;
	evaluation: QuizEvaluation | null;
	showHint: boolean;
	skipped: boolean;
}

export interface QuizSessionSummary {
	totalScore: number;
	maxScore: number;
	scorePercent: number;
	recommendedConfidence: ConfidenceLevel;
	commonMissingParts: string[];
	commonIncorrectParts: string[];
}

export interface ReviewQueueEntry {
	path: string;
	basename: string;
	nextReview: string;
	confidence: ConfidenceLevel | null;
	learnStatus: LearnStatus | null;
}

export interface QuizSupportingContextNote {
	relation: string;
	path: string;
	title: string;
	body: string;
}

export interface SupportingContextBundle {
	relatedNotes: QuizSupportingContextNote[];
	nearbySectionTitles: string[];
}

export interface QuizSession {
	notePath: string;
	noteTitle: string;
	sourceFrontmatter: Record<string, unknown>;
	sourceBody: string;
	supportingNotes: QuizSupportingContextNote[];
	nearbySectionTitles: string[];
	supportingContextUsed: string[];
	noteFocus: string[];
	questions: QuizSessionQuestion[];
	currentQuestionIndex: number;
	phase: QuizSessionPhase;
	errorMessage: string;
	summary: QuizSessionSummary | null;
	autoAppliedConfidence: ConfidenceLevel | null;
	isReviewSession: boolean;
	reviewEntries: ReviewQueueEntry[];
	reviewIndex: number;
}

export interface LearningCoachQuizController {
	getQuizSession(): QuizSession | null;
	subscribeQuizSession(listener: () => void): () => void;
	startInteractiveQuizFromActiveNote(): Promise<void>;
	startReviewSession(entries?: ReviewQueueEntry[], startIndex?: number): Promise<void>;
	updateQuizAnswerDraft(value: string): Promise<void>;
	updateQuizFollowUpDraft(value: string): Promise<void>;
	toggleQuizHint(): Promise<void>;
	submitCurrentQuizAnswer(): Promise<void>;
	submitCurrentQuizFollowUp(): Promise<void>;
	skipCurrentQuizQuestion(): Promise<void>;
	advanceQuizSession(): Promise<void>;
	advanceToNextReviewNote(): Promise<void>;
	restartCurrentQuizSession(): Promise<void>;
	applyQuizConfidence(confidence: ConfidenceLevel): Promise<void>;
}
