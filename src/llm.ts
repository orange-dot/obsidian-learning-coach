import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { spawn } from "node:child_process";

interface RunStructuredCodexOptions<T> {
	codexPath: string;
	cwd: string;
	prompt: string;
	timeoutMs: number;
	model?: string;
	profile?: string;
	reasoningEffort?: string;
	schema: object;
	validate: (raw: string) => T;
}

export async function runStructuredCodex<T>(options: RunStructuredCodexOptions<T>): Promise<T> {
	const tempRoot = await mkdtemp(path.join(tmpdir(), "learning-coach-"));
	const schemaPath = path.join(tempRoot, "schema.json");
	const outputPath = path.join(tempRoot, "output.json");

	try {
		await writeFile(schemaPath, JSON.stringify(options.schema, null, 2), "utf8");
		const args = [
			"exec",
			"--skip-git-repo-check",
			"--ephemeral",
			"-C",
			options.cwd,
			"--output-schema",
			schemaPath,
			"-o",
			outputPath,
		];
		if (options.profile) {
			args.push("-p", options.profile);
		}
		if (options.model) {
			args.push("-m", options.model);
		}
		if (options.reasoningEffort) {
			args.push("-c", `model_reasoning_effort="${options.reasoningEffort}"`);
		}
		args.push("-");

		await runSpawn(options.codexPath, args, options.prompt, options.cwd, options.timeoutMs);
		const rawOutput = await readFile(outputPath, "utf8");
		return options.validate(rawOutput);
	} finally {
		await rm(tempRoot, { recursive: true, force: true });
	}
}

async function runSpawn(
	command: string,
	args: string[],
	stdinText: string,
	cwd: string,
	timeoutMs: number,
): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, {
			cwd,
			stdio: ["pipe", "pipe", "pipe"],
		});

		let stderr = "";
		let timedOut = false;

		const timeout = setTimeout(() => {
			timedOut = true;
			child.kill("SIGTERM");
		}, timeoutMs);

		child.stderr.on("data", (chunk: Buffer | string) => {
			stderr += chunk.toString();
		});

		child.on("error", (error) => {
			clearTimeout(timeout);
			reject(error);
		});

		child.on("close", (code) => {
			clearTimeout(timeout);
			if (timedOut) {
				reject(new Error(`Learning Coach request timed out after ${timeoutMs}ms`));
				return;
			}
			if (code !== 0) {
				reject(new Error(stderr.trim() || `Codex exited with status ${code}`));
				return;
			}
			resolve();
		});

		child.stdin.write(stdinText);
		child.stdin.end();
	});
}
