import { createRunId, MAX_CODE_LENGTH } from "./executionProtocol.js";

const WANDBOX_API = "https://wandbox.org/api";
const MAX_OUTPUT_LENGTH = 4_000;
const LANGUAGE_NAMES = {
  c: "C",
  cpp: "C++",
  csharp: "C#",
  go: "Go",
  java: "Java",
  php: "PHP",
  python: "Python",
  rust: "Rust",
  shell: "Bash script",
  sql: "SQL",
  typescript: "TypeScript",
};

export class WandboxExecutionController {
  constructor({
    onEvent = () => {},
    fetchImpl = globalThis.fetch.bind(globalThis),
    timeoutMs = 45_000,
  } = {}) {
    this.onEvent = onEvent;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.active = null;
    this.runtimesPromise = null;
  }

  run(code, language) {
    this.cancel(false);
    if (typeof code !== "string" || code.length > MAX_CODE_LENGTH) {
      this.onEvent({
        type: "runtime-error",
        runId: null,
        error: {
          name: "InputError",
          message: `Code must be a string no longer than ${MAX_CODE_LENGTH} characters.`,
          stack: "",
        },
      });
      return null;
    }

    const languageName = LANGUAGE_NAMES[language];
    if (!languageName) {
      this.onEvent({
        type: "unsupported",
        runId: null,
        message: `Hosted execution is not available for ${language}.`,
      });
      return null;
    }

    const active = {
      runId: createRunId(),
      controller: new AbortController(),
      timer: null,
      timedOut: false,
    };
    this.active = active;
    active.timer = setTimeout(() => {
      active.timedOut = true;
      active.controller.abort();
    }, this.timeoutMs);

    this.onEvent({ type: "started", runId: active.runId });
    this.onEvent({
      type: "execution-notice",
      runId: active.runId,
      message: "Source code is sent to Wandbox for hosted execution.",
    });
    this.execute(active, code, languageName);
    return active.runId;
  }

  stop() {
    if (!this.active) return false;
    const runId = this.active.runId;
    this.cancel(false);
    this.onEvent({ type: "stopped", runId, reason: "stopped" });
    return runId;
  }

  dispose() {
    this.cancel(false);
  }

  cancel(notify) {
    const active = this.active;
    if (!active) return;
    this.active = null;
    clearTimeout(active.timer);
    this.runtimesPromise = null;
    active.controller.abort();
    if (notify) this.onEvent({ type: "stopped", runId: active.runId });
  }

  async execute(active, code, languageName) {
    const startedAt = performance.now();
    try {
      const runtimes = await this.loadRuntimes(active.controller.signal);
      if (this.active !== active) return;
      const compiler = runtimes.find(
        (runtime) =>
          runtime.language === languageName &&
          runtime.version &&
          !/head|experimental/i.test(runtime.name),
      );
      if (!compiler) {
        throw new Error(
          `Wandbox does not currently list a ${languageName} runtime.`,
        );
      }

      const submittedCode =
        languageName === "Java"
          ? stripLeadingPublicClassModifier(code)
          : code;
      const response = await this.fetchImpl(`${WANDBOX_API}/compile.json`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: submittedCode,
          compiler: compiler.name,
          stdin: "",
        }),
        signal: active.controller.signal,
      });
      const result = await response.json();
      if (this.active !== active) return;
      if (!response.ok) {
        throw new Error(
          result.message || `Wandbox returned HTTP ${response.status}.`,
        );
      }

      const fullOutput = [
        result.compiler_output,
        result.compiler_error,
        result.program_output,
        result.program_error,
      ]
        .filter(Boolean)
        .join("\n");
      const output = fullOutput.slice(0, MAX_OUTPUT_LENGTH);
      if (output) {
        this.onEvent({
          type: "log",
          runId: active.runId,
          level: "log",
          args: [{ kind: "string", value: output }],
        });
      }
      if (fullOutput.length > MAX_OUTPUT_LENGTH) {
        this.onEvent({
          type: "output-truncated",
          runId: active.runId,
        });
      }

      if (result.status && result.status !== "0") {
        this.finish(active, {
          type: "runtime-error",
          runId: active.runId,
          error: {
            name: "ExecutionError",
            message:
              result.program_message ||
              result.compiler_message ||
              result.status,
            stack: "",
          },
        });
        return;
      }

      this.finish(active, {
        type: "complete",
        runId: active.runId,
        durationMs: performance.now() - startedAt,
      });
    } catch (error) {
      if (this.active !== active) return;
      if (active.timedOut) {
        this.finish(active, {
          type: "timeout",
          runId: active.runId,
          timeoutMs: this.timeoutMs,
        });
      } else {
        this.finish(active, {
          type: "runtime-error",
          runId: active.runId,
          error: {
            name: error.name || "ExecutionError",
            message: error.message || "Hosted execution failed.",
            stack: "",
          },
        });
      }
    }
  }

  loadRuntimes(signal) {
    if (!this.runtimesPromise) {
      const runtimesPromise = this.fetchImpl(`${WANDBOX_API}/list.json`, {
        signal,
      }).then(async (response) => {
        if (!response.ok) {
          throw new Error(
            `Could not load Wandbox runtimes (HTTP ${response.status}).`,
          );
        }
        const runtimes = await response.json();
        if (!Array.isArray(runtimes))
          throw new Error("Wandbox returned an invalid runtime list.");
        return runtimes;
      });
      this.runtimesPromise = runtimesPromise;
      runtimesPromise.catch(() => {
        if (this.runtimesPromise === runtimesPromise) {
          this.runtimesPromise = null;
        }
      });
    }
    return this.runtimesPromise;
  }

  finish(active, event) {
    if (this.active !== active) return;
    this.active = null;
    clearTimeout(active.timer);
    this.onEvent(event);
  }
}

function stripLeadingPublicClassModifier(code) {
  const tokenPattern =
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|public\s+(?=(?:(?:abstract|final)\s+)?class\b)/g;
  let replaced = false;
  return code.replace(tokenPattern, (match) => {
    if (
      replaced ||
      match.startsWith("//") ||
      match.startsWith("/*") ||
      match.startsWith('"') ||
      match.startsWith("'")
    ) {
      return match;
    }
    replaced = true;
    return "";
  });
}
