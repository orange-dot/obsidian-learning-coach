import { App, Notice, Plugin, TFile, WorkspaceLeaf } from "obsidian";
import { spawn } from "node:child_process";

import { getVaultBasePath } from "./helpers";
import { runStructuredCodex } from "./llm";
import { BusyModal, ConfidenceModal, MarkdownTextModal, ReviewQueueModal } from "./modals";
import {
	buildExplainPrompt,
	EXPLAIN_SCHEMA,
	renderExplainMarkdown,
	validateExplainResult,
} from "./quiz-protocol";
import { QuizSessionManager } from "./quiz-session";
import { LEARNING_COACH_QUIZ_VIEW_TYPE, LearningCoachQuizView } from "./quiz-view";
import { DEFAULT_SETTINGS, LearningCoachSettingTab } from "./settings";
import { SupportingContextService } from "./supporting-context";
import { ConfidenceLevel, LearningCoachQuizController, LearningCoachSettings, QuizSession, ReviewQueueEntry } from "./types";

export default class LearningCoachPlugin extends Plugin implements LearningCoachQuizController {
	settings!: LearningCoachSettings;
	private statusBarEl!: HTMLElement;
	private activeJobs = 0;
	private supportingContext!: SupportingContextService;
	private quizSessionManager!: QuizSessionManager;

	async onload() {
		await this.loadSettings();
		this.supportingContext = new SupportingContextService(this.app);
		this.quizSessionManager = new QuizSessionManager({
			app: this.app,
			quizViewType: LEARNING_COACH_QUIZ_VIEW_TYPE,
			supportingContext: this.supportingContext,
			getSettings: () => this.settings,
			validateEnvironment: (showNotice) => this.validateEnvironment(showNotice),
			getVaultBasePathOrThrow: () => this.getVaultBasePathOrThrow(),
			ensureQuizView: async () => {
				await this.ensureQuizView();
			},
			beginBusy: (label) => this.beginBusy(label),
			endBusy: () => this.endBusy(),
			notice: (message) => this.notice(message),
			errorMessage: (error) => this.errorMessage(error),
		});

		this.statusBarEl = this.addStatusBarItem();
		this.updateBusyUI();
		this.registerView(LEARNING_COACH_QUIZ_VIEW_TYPE, (leaf) => new LearningCoachQuizView(leaf, this));

		this.addCommand({
			id: "explain-current-note",
			name: "Explain current note",
			checkCallback: (checking) => this.requireMarkdownFile(checking, async (file) => {
				await this.explainCurrentNote(file);
			}),
		});

		this.addCommand({
			id: "quiz-current-note",
			name: "Start interactive quiz on current note",
			checkCallback: (checking) => this.requireMarkdownFile(checking, async (file) => {
				await this.startInteractiveQuiz(file);
			}),
		});

		this.addCommand({
			id: "restart-interactive-quiz",
			name: "Restart interactive quiz",
			callback: async () => {
				await this.restartCurrentQuizSession();
			},
		});

		this.addCommand({
			id: "mark-confidence",
			name: "Mark confidence for current note",
			checkCallback: (checking) => this.requireMarkdownFile(checking, async (file) => {
				await this.markConfidence(file);
			}),
		});

		this.addCommand({
			id: "open-review-queue",
			name: "Open review queue",
			callback: async () => {
				await this.openReviewQueue();
			},
		});

		this.addCommand({
			id: "start-review-session",
			name: "Start review session from due notes",
			callback: async () => {
				await this.startReviewSession();
			},
		});

		this.addCommand({
			id: "open-learning-coach-settings",
			name: "Open Learning Coach settings",
			callback: () => {
				const settingsManager = (this.app as App & {
					setting?: {
						open: () => void;
						openTabById: (id: string) => void;
					};
				}).setting;
				settingsManager?.open();
				settingsManager?.openTabById(this.manifest.id);
			},
		});

		this.addSettingTab(new LearningCoachSettingTab(this.app, this));
	}

	onunload() {
		this.app.workspace.detachLeavesOfType(LEARNING_COACH_QUIZ_VIEW_TYPE);
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData() as Partial<LearningCoachSettings>);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	public getQuizSession(): QuizSession | null {
		return this.quizSessionManager.getQuizSession();
	}

	public subscribeQuizSession(listener: () => void): () => void {
		return this.quizSessionManager.subscribeQuizSession(listener);
	}

	public async startInteractiveQuizFromActiveNote(): Promise<void> {
		await this.quizSessionManager.startInteractiveQuizFromActiveNote();
	}

	public async startReviewSession(entries?: ReviewQueueEntry[], startIndex = 0): Promise<void> {
		await this.quizSessionManager.startReviewSession(entries, startIndex);
	}

	public async updateQuizAnswerDraft(value: string): Promise<void> {
		await this.quizSessionManager.updateQuizAnswerDraft(value);
	}

	public async updateQuizFollowUpDraft(value: string): Promise<void> {
		await this.quizSessionManager.updateQuizFollowUpDraft(value);
	}

	public async toggleQuizHint(): Promise<void> {
		await this.quizSessionManager.toggleQuizHint();
	}

	public async submitCurrentQuizAnswer(): Promise<void> {
		await this.quizSessionManager.submitCurrentQuizAnswer();
	}

	public async submitCurrentQuizFollowUp(): Promise<void> {
		await this.quizSessionManager.submitCurrentQuizFollowUp();
	}

	public async skipCurrentQuizQuestion(): Promise<void> {
		await this.quizSessionManager.skipCurrentQuizQuestion();
	}

	public async advanceQuizSession(): Promise<void> {
		await this.quizSessionManager.advanceQuizSession();
	}

	public async advanceToNextReviewNote(): Promise<void> {
		await this.quizSessionManager.advanceToNextReviewNote();
	}

	public async restartCurrentQuizSession(): Promise<void> {
		await this.quizSessionManager.restartCurrentQuizSession();
	}

	public async applyQuizConfidence(confidence: ConfidenceLevel): Promise<void> {
		await this.quizSessionManager.applyQuizConfidence(confidence);
	}

	private async startInteractiveQuiz(file: TFile): Promise<void> {
		await this.quizSessionManager.startInteractiveQuiz(file);
	}

	private requireMarkdownFile(checking: boolean, callback: (file: TFile) => Promise<void>): boolean {
		const file = this.app.workspace.getActiveFile();
		if (!file || file.extension !== "md") {
			return false;
		}
		if (!checking) {
			void callback(file);
		}
		return true;
	}

	private async validateEnvironment(showNotice: boolean): Promise<boolean> {
		const basePath = getVaultBasePath(this.app);
		if (!basePath) {
			if (showNotice) {
				this.notice("Learning Coach requires a local filesystem vault.");
			}
			return false;
		}

		try {
			await this.checkCodexBinary();
			return true;
		} catch (error) {
			if (showNotice) {
				this.notice(this.errorMessage(error));
			}
			return false;
		}
	}

	private async checkCodexBinary(): Promise<void> {
		await new Promise<void>((resolve, reject) => {
			const child = spawn(this.settings.codexPath, ["--version"], { stdio: "ignore" });
			child.on("error", reject);
			child.on("close", (code) => {
				if (code === 0) {
					resolve();
					return;
				}
				reject(new Error(`Codex exited with status ${code}`));
			});
		});
	}

	private async explainCurrentNote(file: TFile): Promise<void> {
		if (!(await this.validateEnvironment(true))) {
			return;
		}

		const note = await this.supportingContext.readNoteDocument(file);
		if (!note.body.trim()) {
			this.notice("Current note is empty.");
			return;
		}

		const context = await this.supportingContext.buildSupportingContext(file, note);
		const prompt = buildExplainPrompt(file, note, context);
		const result = await this.runWithBusyState("Explain", () =>
			runStructuredCodex({
				codexPath: this.settings.codexPath,
				cwd: this.getVaultBasePathOrThrow(),
				prompt,
				timeoutMs: this.settings.executionTimeoutMs,
				model: this.settings.codexModel || undefined,
				profile: this.settings.codexProfile || undefined,
				reasoningEffort: this.settings.codexReasoningEffort || undefined,
				schema: EXPLAIN_SCHEMA,
				validate: validateExplainResult,
			}),
		);
		if (!result) {
			return;
		}

		new MarkdownTextModal(this.app, "Learning Coach: Explain", renderExplainMarkdown(file, result), file.path).open();
	}

	private async markConfidence(file: TFile): Promise<void> {
		const selected = await new ConfidenceModal(this.app).openAndGetValue();
		if (!selected) {
			return;
		}
		await this.quizSessionManager.applyConfidenceToFile(file, selected);
		this.notice(`Marked ${file.basename} as ${selected} confidence`);
	}

	private async openReviewQueue(): Promise<void> {
		const entries = await this.quizSessionManager.collectReviewQueue();
		new ReviewQueueModal(this.app, this, entries).open();
	}

	private async ensureQuizView(): Promise<WorkspaceLeaf> {
		const existing = this.app.workspace.getLeavesOfType(LEARNING_COACH_QUIZ_VIEW_TYPE)[0];
		const leaf = existing ?? await this.app.workspace.ensureSideLeaf(LEARNING_COACH_QUIZ_VIEW_TYPE, "right", {
			active: true,
			reveal: true,
		});
		await leaf.setViewState({
			type: LEARNING_COACH_QUIZ_VIEW_TYPE,
			active: true,
		});
		await this.app.workspace.revealLeaf(leaf);
		return leaf;
	}

	private beginBusy(label: string) {
		this.activeJobs += 1;
		this.updateBusyUI(label);
	}

	private endBusy() {
		this.activeJobs = Math.max(0, this.activeJobs - 1);
		this.updateBusyUI();
	}

	private async runWithBusyState<T>(label: string, work: () => Promise<T>): Promise<T | null> {
		const busyModal = new BusyModal(this.app, label);
		this.beginBusy(label);
		busyModal.open();

		try {
			return await work();
		} catch (error) {
			this.notice(`${label} failed: ${this.errorMessage(error)}`);
			return null;
		} finally {
			busyModal.close();
			this.endBusy();
		}
	}

	private updateBusyUI(activeLabel?: string) {
		if (!this.statusBarEl) {
			return;
		}
		if (this.activeJobs > 0) {
			this.statusBarEl.setText(`Learning Coach: ${activeLabel ?? "Working"}...`);
			this.statusBarEl.show();
			return;
		}
		this.statusBarEl.empty();
		this.statusBarEl.hide();
	}

	private getVaultBasePathOrThrow(): string {
		const basePath = getVaultBasePath(this.app);
		if (!basePath) {
			throw new Error("Learning Coach requires a local filesystem vault.");
		}
		return basePath;
	}

	private errorMessage(error: unknown): string {
		return error instanceof Error ? error.message : String(error);
	}

	private notice(message: string) {
		if (this.settings.showNotices) {
			new Notice(message, 6000);
		}
	}
}
