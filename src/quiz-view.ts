import { ItemView, WorkspaceLeaf } from "obsidian";

import { ConfidenceLevel, LearningCoachQuizController, QuizSession, QuizSessionQuestion } from "./types";

export const LEARNING_COACH_QUIZ_VIEW_TYPE = "learning-coach-quiz";

export class LearningCoachQuizView extends ItemView {
	navigation = false;
	private readonly controller: LearningCoachQuizController;
	private unsubscribe: (() => void) | null = null;

	constructor(leaf: WorkspaceLeaf, controller: LearningCoachQuizController) {
		super(leaf);
		this.controller = controller;
	}

	getViewType(): string {
		return LEARNING_COACH_QUIZ_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Learning Quiz";
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("learning-coach-quiz-view");
		this.unsubscribe = this.controller.subscribeQuizSession(() => {
			void this.render();
		});
		await this.render();
	}

	async onClose(): Promise<void> {
		this.unsubscribe?.();
		this.unsubscribe = null;
		this.contentEl.empty();
	}

	private async render(): Promise<void> {
		const { contentEl } = this;
		contentEl.empty();

		const session = this.controller.getQuizSession();
		if (!session) {
			this.renderIdleState(contentEl);
			return;
		}

		const header = contentEl.createDiv({ cls: "learning-coach-quiz-header" });
		header.createEl("h2", { text: session.noteTitle });
		header.createEl("div", {
			text: `Question ${Math.min(session.currentQuestionIndex + 1, Math.max(session.questions.length, 1))} of ${Math.max(session.questions.length, 1)}`,
			cls: "learning-coach-quiz-progress",
		});
		if (session.isReviewSession) {
			header.createEl("div", {
				text: `Review ${session.reviewIndex + 1} of ${session.reviewEntries.length}`,
				cls: "learning-coach-review-progress",
			});
		}

		if (session.noteFocus.length > 0) {
			const focusCard = contentEl.createDiv({ cls: "learning-coach-card" });
			focusCard.createEl("h3", { text: "Focus" });
			const list = focusCard.createEl("ul");
			for (const item of session.noteFocus) {
				list.createEl("li", { text: item });
			}
		}

		if (session.supportingContextUsed.length > 0) {
			const contextCard = contentEl.createDiv({ cls: "learning-coach-card" });
			contextCard.createEl("h3", { text: "Context used" });
			const list = contextCard.createEl("ul");
			for (const item of session.supportingContextUsed) {
				list.createEl("li", { text: item });
			}
		}

		switch (session.phase) {
			case "generating":
				this.renderBusyState(contentEl, "Creating grounded quiz questions...");
				return;
			case "grading":
				this.renderBusyState(contentEl, "Evaluating your answer...");
				return;
			case "answering":
				this.renderAnsweringState(contentEl, session, session.questions[session.currentQuestionIndex]);
				return;
			case "follow_up":
				this.renderFollowUpState(contentEl, session, session.questions[session.currentQuestionIndex]);
				return;
			case "feedback":
				this.renderFeedbackState(contentEl, session, session.questions[session.currentQuestionIndex]);
				return;
			case "complete":
				this.renderCompleteState(contentEl, session);
				return;
			case "error":
				this.renderErrorState(contentEl, session.errorMessage);
				return;
			default:
				this.renderIdleState(contentEl);
		}
	}

	private renderIdleState(containerEl: HTMLElement) {
		const card = containerEl.createDiv({ cls: "learning-coach-card" });
		card.createEl("h2", { text: "Interactive quiz" });
		card.createEl("p", {
			text: "Start a quiz from the current note to get one-question-at-a-time study feedback.",
		});

		const actions = card.createDiv({ cls: "learning-coach-actions" });
		const button = actions.createEl("button", { text: "Start from active note", cls: "mod-cta" });
		button.onClickEvent(async () => {
			await this.controller.startInteractiveQuizFromActiveNote();
		});
		const reviewButton = actions.createEl("button", { text: "Start review session" });
		reviewButton.onClickEvent(async () => {
			await this.controller.startReviewSession();
		});
	}

	private renderBusyState(containerEl: HTMLElement, message: string) {
		const card = containerEl.createDiv({ cls: "learning-coach-card learning-coach-busy-card" });
		card.createDiv({ cls: "learning-coach-spinner" });
		card.createEl("p", { text: message });
	}

	private renderAnsweringState(containerEl: HTMLElement, session: QuizSession, question: QuizSessionQuestion) {
		const card = containerEl.createDiv({ cls: "learning-coach-card" });
		card.createEl("h3", { text: question.question });

		if (question.showHint) {
			const hint = card.createDiv({ cls: "learning-coach-hint" });
			hint.createEl("strong", { text: "Hint" });
			hint.createEl("p", { text: question.hint });
		}

		const textarea = card.createEl("textarea", { cls: "learning-coach-answer-box" });
		textarea.placeholder = "Write your answer here...";
		textarea.value = question.userAnswer;
		textarea.rows = 8;

		const actions = card.createDiv({ cls: "learning-coach-actions" });
		const hintButton = actions.createEl("button", { text: question.showHint ? "Hide hint" : "Show hint" });
		hintButton.onClickEvent(async () => {
			await this.controller.toggleQuizHint();
		});

		const skipButton = actions.createEl("button", { text: "Skip" });
		skipButton.onClickEvent(async () => {
			await this.controller.skipCurrentQuizQuestion();
		});

		const submitButton = actions.createEl("button", { text: "Submit answer", cls: "mod-cta" });
		submitButton.disabled = question.userAnswer.trim().length === 0;
		textarea.oninput = async () => {
			submitButton.disabled = textarea.value.trim().length === 0;
			await this.controller.updateQuizAnswerDraft(textarea.value);
		};
		submitButton.onClickEvent(async () => {
			await this.controller.submitCurrentQuizAnswer();
		});
	}

	private renderFollowUpState(containerEl: HTMLElement, _session: QuizSession, question: QuizSessionQuestion) {
		const card = containerEl.createDiv({ cls: "learning-coach-card" });
		card.createEl("h3", { text: "Clarify your answer" });
		card.createEl("p", { text: question.followUpQuestion });

		const textarea = card.createEl("textarea", { cls: "learning-coach-answer-box" });
		textarea.placeholder = "Add a short clarification...";
		textarea.value = question.followUpAnswer;
		textarea.rows = 6;

		const actions = card.createDiv({ cls: "learning-coach-actions" });
		const submitButton = actions.createEl("button", { text: "Submit clarification", cls: "mod-cta" });
		submitButton.disabled = question.followUpAnswer.trim().length === 0;
		textarea.oninput = async () => {
			submitButton.disabled = textarea.value.trim().length === 0;
			await this.controller.updateQuizFollowUpDraft(textarea.value);
		};
		submitButton.onClickEvent(async () => {
			await this.controller.submitCurrentQuizFollowUp();
		});
	}

	private renderFeedbackState(containerEl: HTMLElement, session: QuizSession, question: QuizSessionQuestion) {
		const evaluation = question.evaluation;
		if (!evaluation) {
			this.renderErrorState(containerEl, "Missing evaluation result.");
			return;
		}

		const card = containerEl.createDiv({ cls: "learning-coach-card" });
		card.createEl("h3", { text: `Feedback for Q${session.currentQuestionIndex + 1}` });
		card.createEl("div", {
			text: `Score: ${evaluation.score}/3`,
			cls: "learning-coach-score-badge",
		});
		card.createEl("p", { text: evaluation.feedback });

		if (evaluation.source_evidence.length > 0) {
			const evidenceBlock = card.createDiv({ cls: "learning-coach-evidence-block" });
			evidenceBlock.createEl("h4", { text: "Source evidence" });
			for (const item of evaluation.source_evidence) {
				evidenceBlock.createEl("blockquote", { text: item });
			}
		}

		this.renderListBlock(card, "Correct parts", evaluation.correct_parts);
		this.renderListBlock(card, "Missing parts", evaluation.missing_parts);
		this.renderListBlock(card, "Incorrect parts", evaluation.incorrect_parts);

		const actions = card.createDiv({ cls: "learning-coach-actions" });
		const isLast = session.currentQuestionIndex >= session.questions.length - 1;
		const nextButton = actions.createEl("button", {
			text: isLast ? "Finish session" : "Next question",
			cls: "mod-cta",
			});
			nextButton.onClickEvent(async () => {
				await this.controller.advanceQuizSession();
			});
	}

	private renderCompleteState(containerEl: HTMLElement, session: QuizSession) {
		const summary = session.summary;
		if (!summary) {
			this.renderErrorState(containerEl, "Missing session summary.");
			return;
		}

		const card = containerEl.createDiv({ cls: "learning-coach-card" });
		card.createEl("h2", { text: "Quiz complete" });
		card.createEl("p", {
			text: `Total score: ${summary.totalScore}/${summary.maxScore} (${summary.scorePercent}%).`,
		});
		card.createEl("p", {
			text: `Suggested confidence: ${summary.recommendedConfidence}.`,
		});
		if (session.isReviewSession) {
			const remaining = Math.max(session.reviewEntries.length - session.reviewIndex - 1, 0);
			card.createEl("p", {
				text: remaining > 0
					? `${remaining} due note(s) remain in this review session.`
					: "This was the last due note in the current review session.",
			});
		}

		if (session.autoAppliedConfidence) {
			const applied = card.createDiv({ cls: "learning-coach-success" });
			applied.setText(`Applied confidence automatically: ${session.autoAppliedConfidence}.`);
		}

		this.renderListBlock(card, "Most common missing parts", summary.commonMissingParts);
		this.renderListBlock(card, "Most common incorrect parts", summary.commonIncorrectParts);

		const actions = card.createDiv({ cls: "learning-coach-actions" });
		this.addApplyButton(actions, "Apply suggested", summary.recommendedConfidence);
		this.addApplyButton(actions, "Mark low", "low");
		this.addApplyButton(actions, "Mark medium", "medium");
		this.addApplyButton(actions, "Mark high", "high");

		const secondaryActions = card.createDiv({ cls: "learning-coach-actions" });
			if (session.isReviewSession && session.reviewIndex < session.reviewEntries.length - 1) {
				const nextReviewButton = secondaryActions.createEl("button", { text: "Next due note", cls: "mod-cta" });
				nextReviewButton.onClickEvent(async () => {
					await this.controller.advanceToNextReviewNote();
				});
			}
			const restartButton = secondaryActions.createEl("button", { text: "Restart quiz" });
			restartButton.onClickEvent(async () => {
				await this.controller.restartCurrentQuizSession();
			});
	}

	private renderErrorState(containerEl: HTMLElement, errorMessage: string) {
		const card = containerEl.createDiv({ cls: "learning-coach-card learning-coach-error-card" });
		card.createEl("h3", { text: "Quiz failed" });
		card.createEl("p", { text: errorMessage || "Unknown error." });

		const actions = card.createDiv({ cls: "learning-coach-actions" });
		const retryButton = actions.createEl("button", { text: "Retry", cls: "mod-cta" });
		retryButton.onClickEvent(async () => {
			await this.controller.restartCurrentQuizSession();
		});
	}

	private renderListBlock(containerEl: HTMLElement, title: string, items: string[]) {
		const block = containerEl.createDiv({ cls: "learning-coach-list-block" });
		block.createEl("h4", { text: title });
		const list = block.createEl("ul");
		if (items.length === 0) {
			list.createEl("li", { text: "None" });
			return;
		}
		for (const item of items) {
			list.createEl("li", { text: item });
		}
	}

	private addApplyButton(containerEl: HTMLElement, label: string, confidence: ConfidenceLevel) {
		const button = containerEl.createEl("button", {
			text: label,
			cls: label === "Apply suggested" ? "mod-cta" : "",
		});
		button.onClickEvent(async () => {
			await this.controller.applyQuizConfidence(confidence);
		});
	}
}
