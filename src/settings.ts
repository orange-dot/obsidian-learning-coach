import { App, PluginSettingTab, Setting } from "obsidian";

import LearningCoachPlugin from "./main";
import { LearningCoachSettings } from "./types";

export const DEFAULT_SETTINGS: LearningCoachSettings = {
	codexPath: "codex",
	codexModel: "",
	codexProfile: "",
	codexReasoningEffort: "",
	executionTimeoutMs: 180000,
	quizQuestionCount: 5,
	interactiveQuizFollowUpEnabled: true,
	autoApplyConfidenceAfterSession: false,
	maxFollowUpsPerQuestion: 1,
	lowConfidenceIntervalDays: 1,
	mediumConfidenceIntervalDays: 3,
	highConfidenceIntervalDays: 7,
	showNotices: true,
};

export class LearningCoachSettingTab extends PluginSettingTab {
	plugin: LearningCoachPlugin;

	constructor(app: App, plugin: LearningCoachPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Codex path")
			.setDesc("Executable used for grounded explain and quiz jobs.")
			.addText((text) =>
				text
					.setPlaceholder("codex")
					.setValue(this.plugin.settings.codexPath)
					.onChange(async (value) => {
						this.plugin.settings.codexPath = value.trim() || DEFAULT_SETTINGS.codexPath;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Codex model override")
			.setDesc("Optional plugin-only model override. Leave blank to inherit your global Codex CLI default.")
			.addText((text) =>
				text
					.setPlaceholder("gpt-5.4")
					.setValue(this.plugin.settings.codexModel)
					.onChange(async (value) => {
						this.plugin.settings.codexModel = value.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Codex profile override")
			.setDesc("Optional plugin-only Codex profile from config.toml. Leave blank to use no profile override.")
			.addText((text) =>
				text
					.setPlaceholder("learning-coach")
					.setValue(this.plugin.settings.codexProfile)
					.onChange(async (value) => {
						this.plugin.settings.codexProfile = value.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Reasoning effort override")
			.setDesc("Optional plugin-only reasoning effort override. Leave blank to inherit the global Codex CLI setting.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("", "Inherit global default")
					.addOption("low", "low")
					.addOption("medium", "medium")
					.addOption("high", "high")
					.addOption("xhigh", "xhigh")
					.setValue(this.plugin.settings.codexReasoningEffort)
					.onChange(async (value) => {
						this.plugin.settings.codexReasoningEffort = value as LearningCoachSettings["codexReasoningEffort"];
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Execution timeout (ms)")
			.setDesc("How long the plugin waits for one grounded note request.")
			.addText((text) =>
				text
					.setPlaceholder("180000")
					.setValue(String(this.plugin.settings.executionTimeoutMs))
					.onChange(async (value) => {
						const parsed = Number.parseInt(value, 10);
						this.plugin.settings.executionTimeoutMs = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SETTINGS.executionTimeoutMs;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Quiz question count")
			.setDesc("How many recall questions to generate for the current note.")
			.addText((text) =>
				text
					.setPlaceholder("5")
					.setValue(String(this.plugin.settings.quizQuestionCount))
					.onChange(async (value) => {
						const parsed = Number.parseInt(value, 10);
						this.plugin.settings.quizQuestionCount = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SETTINGS.quizQuestionCount;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Interactive quiz follow-up")
			.setDesc("Allow one Socratic clarification step before final grading.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.interactiveQuizFollowUpEnabled)
					.onChange(async (value) => {
						this.plugin.settings.interactiveQuizFollowUpEnabled = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Max follow-ups per question")
			.setDesc("Upper bound for Socratic follow-up turns per question.")
			.addText((text) =>
				text
					.setPlaceholder("1")
					.setValue(String(this.plugin.settings.maxFollowUpsPerQuestion))
					.onChange(async (value) => {
						const parsed = Number.parseInt(value, 10);
						this.plugin.settings.maxFollowUpsPerQuestion = Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_SETTINGS.maxFollowUpsPerQuestion;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Auto-apply confidence after session")
			.setDesc("Immediately write the recommended confidence and review metadata after quiz completion.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.autoApplyConfidenceAfterSession)
					.onChange(async (value) => {
						this.plugin.settings.autoApplyConfidenceAfterSession = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Low confidence interval (days)")
			.setDesc("Next review interval after marking a note as low confidence.")
			.addText((text) =>
				text
					.setPlaceholder("1")
					.setValue(String(this.plugin.settings.lowConfidenceIntervalDays))
					.onChange(async (value) => {
						const parsed = Number.parseInt(value, 10);
						this.plugin.settings.lowConfidenceIntervalDays = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SETTINGS.lowConfidenceIntervalDays;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Medium confidence interval (days)")
			.setDesc("Next review interval after marking a note as medium confidence.")
			.addText((text) =>
				text
					.setPlaceholder("3")
					.setValue(String(this.plugin.settings.mediumConfidenceIntervalDays))
					.onChange(async (value) => {
						const parsed = Number.parseInt(value, 10);
						this.plugin.settings.mediumConfidenceIntervalDays = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SETTINGS.mediumConfidenceIntervalDays;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("High confidence interval (days)")
			.setDesc("Next review interval after marking a note as high confidence.")
			.addText((text) =>
				text
					.setPlaceholder("7")
					.setValue(String(this.plugin.settings.highConfidenceIntervalDays))
					.onChange(async (value) => {
						const parsed = Number.parseInt(value, 10);
						this.plugin.settings.highConfidenceIntervalDays = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SETTINGS.highConfidenceIntervalDays;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Show notices")
			.setDesc("Display notices for successful operations and warnings.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showNotices)
					.onChange(async (value) => {
						this.plugin.settings.showNotices = value;
						await this.plugin.saveSettings();
					}),
			);
	}
}
