import {
	App,
	Component,
	MarkdownRenderer,
	Modal,
	Notice,
	Setting,
	TFile,
} from "obsidian";

import { ConfidenceLevel, LearningCoachQuizController, ReviewQueueEntry } from "./types";

export class MarkdownTextModal extends Modal {
	private readonly renderComponent: Component;

	constructor(
		app: App,
		private readonly titleText: string,
		private readonly markdown: string,
		private readonly sourcePath: string,
	) {
		super(app);
		this.renderComponent = new Component();
	}

	async onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		this.modalEl.addClass("learning-coach-modal");
		contentEl.addClass("learning-coach-modal-content");

		const header = contentEl.createDiv({ cls: "learning-coach-modal-header" });
		header.createEl("h2", { text: this.titleText });

		const headerActions = header.createDiv({ cls: "learning-coach-modal-actions" });
		const copyButton = headerActions.createEl("button", {
			text: "Copy Markdown",
			cls: "mod-cta",
		});
		copyButton.onClickEvent(async () => {
			await navigator.clipboard.writeText(this.markdown);
			new Notice("Learning Coach result copied");
		});

		const body = contentEl.createDiv({ cls: "learning-coach-rendered markdown-rendered" });
		this.renderComponent.load();
		await MarkdownRenderer.render(this.app, this.markdown, body, this.sourcePath, this.renderComponent);
	}

	onClose() {
		this.renderComponent.unload();
		this.modalEl.removeClass("learning-coach-modal");
		this.contentEl.empty();
	}
}

export class BusyModal extends Modal {
	constructor(app: App, private readonly jobLabel: string) {
		super(app);
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		this.modalEl.addClass("learning-coach-busy-modal");
		const wrapper = contentEl.createDiv({ cls: "learning-coach-busy" });
		wrapper.createDiv({ cls: "learning-coach-spinner" });
		wrapper.createEl("h3", { text: `Learning Coach: ${this.jobLabel}` });
		wrapper.createEl("p", {
			text: "Codex is analyzing the current note. This can take a bit on longer notes.",
		});
	}

	onClose() {
		this.modalEl.removeClass("learning-coach-busy-modal");
		this.contentEl.empty();
	}
}

export class ConfidenceModal extends Modal {
	private resolver!: (value: ConfidenceLevel | null) => void;

	openAndGetValue(): Promise<ConfidenceLevel | null> {
		return new Promise((resolve) => {
			this.resolver = resolve;
			this.open();
		});
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("h2", { text: "Mark confidence" });
		contentEl.createEl("p", { text: "Set your current confidence for this note and schedule the next review." });

		addConfidenceButton(contentEl, "Low", "low", this);
		addConfidenceButton(contentEl, "Medium", "medium", this);
		addConfidenceButton(contentEl, "High", "high", this);

		new Setting(contentEl)
			.addButton((button) =>
				button.setButtonText("Cancel").onClick(() => {
					this.close();
					this.resolver(null);
				}),
			);
	}

	onClose() {
		this.contentEl.empty();
	}

	resolve(value: ConfidenceLevel | null) {
		this.resolver(value);
	}
}

export class ReviewQueueModal extends Modal {
	constructor(
		app: App,
		private readonly controller: LearningCoachQuizController,
		private readonly entries: ReviewQueueEntry[],
	) {
		super(app);
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("h2", { text: "Review queue" });
		contentEl.createEl("p", {
			text: this.entries.length === 0
				? "No notes are due for review."
				: `${this.entries.length} note(s) are due for review.`,
		});

		if (this.entries.length > 0) {
			new Setting(contentEl)
				.setName("Start review session")
				.setDesc("Launch the interactive quiz panel and work through due notes one by one.")
				.addButton((button) =>
					button.setButtonText("Start").setCta().onClick(async () => {
						await this.controller.startReviewSession(this.entries, 0);
						this.close();
					}),
				);
		}

		for (const entry of this.entries) {
			new Setting(contentEl)
				.setName(entry.basename)
				.setDesc([
					`Due: ${entry.nextReview}`,
					entry.confidence ? `confidence: ${entry.confidence}` : null,
					entry.learnStatus ? `status: ${entry.learnStatus}` : null,
				].filter(Boolean).join(" | "))
				.addButton((button) =>
					button.setButtonText("Open").setCta().onClick(async () => {
						const file = this.app.vault.getAbstractFileByPath(entry.path);
						if (file instanceof TFile) {
							await this.app.workspace.getLeaf(true).openFile(file);
							this.close();
						}
					}),
				);
		}
	}

	onClose() {
		this.contentEl.empty();
	}
}

function addConfidenceButton(containerEl: HTMLElement, label: string, value: ConfidenceLevel, modal: ConfidenceModal) {
	new Setting(containerEl)
		.setName(label)
		.setDesc(
			value === "low"
				? "Needs another pass soon."
				: value === "medium"
					? "Understandable, but not fully solid yet."
					: "Feels stable enough for a longer review interval.",
		)
		.addButton((button) =>
			button.setButtonText(label).setCta().onClick(() => {
				modal.close();
				modal.resolve(value);
			}),
		);
}
