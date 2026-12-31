import assert from "node:assert/strict";
import test from "node:test";
import { WandboxExecutionController } from "./wandboxExecutionController.js";

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

test("runs a supported language using a listed compiler and forwards output", async () => {
  const events = [];
  const requests = [];
  const controller = new WandboxExecutionController({
    onEvent: (event) => events.push(event),
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (url.endsWith("list.json")) {
        return jsonResponse([
          { language: "Python", name: "cpython-head", version: "" },
          { language: "Python", name: "cpython-3.13", version: "3.13" },
        ]);
      }
      return jsonResponse({ status: "0", program_output: "hello\n" });
    },
  });

  const runId = controller.run('print("hello")', "python");
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(requests[1].url, "https://wandbox.org/api/compile.json");
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    code: 'print("hello")',
    compiler: "cpython-3.13",
    stdin: "",
  });
  assert.deepEqual(
    events.map((event) => event.type),
    ["started", "execution-notice", "log", "complete"],
  );
  assert.ok(events.every((event) => event.runId === runId));
});

test("reports unsupported document languages without sending code", () => {
  const events = [];
  const controller = new WandboxExecutionController({
    onEvent: (event) => events.push(event),
    fetchImpl: () =>
      assert.fail("Unsupported languages must not call the runner"),
  });

  assert.equal(controller.run("# Notes", "markdown"), null);
  assert.equal(events[0].type, "unsupported");
});

test("adapts a public top-level Java class to Wandbox's prog.java filename", async () => {
  let compileBody;
  const controller = new WandboxExecutionController({
    fetchImpl: async (url, options = {}) => {
      if (url.endsWith("list.json")) {
        return jsonResponse([
          { language: "Java", name: "openjdk-jdk-22", version: "22" },
        ]);
      }
      compileBody = JSON.parse(options.body);
      return jsonResponse({ status: "0", program_output: "java-ok" });
    },
  });

  controller.run(
    "public class Main { public static void main(String[] args) {} }",
    "java",
  );
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.match(compileBody.code, /^class Main/);
});

test("surfaces provider errors in the console event stream", async () => {
  const events = [];
  const controller = new WandboxExecutionController({
    onEvent: (event) => events.push(event),
    fetchImpl: async (url) =>
      url.endsWith("list.json")
        ? jsonResponse([
            { language: "Rust", name: "rust-1.90", version: "1.90" },
          ])
        : jsonResponse({ message: "compiler unavailable" }, 503),
  });

  controller.run("fn main() {}", "rust");
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(events.at(-1).type, "runtime-error");
  assert.match(events.at(-1).error.message, /compiler unavailable/);
});

test("a replacement run does not inherit an aborted compiler lookup", async () => {
  const events = [];
  let lookupCount = 0;
  const controller = new WandboxExecutionController({
    onEvent: (event) => events.push(event),
    fetchImpl: (url, options = {}) => {
      if (url.endsWith("list.json")) {
        lookupCount += 1;
        if (lookupCount === 1) {
          return new Promise((_, reject) => {
            options.signal.addEventListener("abort", () =>
              reject(new Error("aborted")),
            );
          });
        }
        return Promise.resolve(
          jsonResponse([
            { language: "Python", name: "cpython-3.13", version: "3.13" },
          ]),
        );
      }
      return Promise.resolve(
        jsonResponse({ status: "0", program_output: "ok" }),
      );
    },
  });

  controller.run("print('old')", "python");
  const latestRunId = controller.run("print('new')", "python");
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(lookupCount, 2);
  assert.equal(events.at(-1).type, "complete");
  assert.equal(events.at(-1).runId, latestRunId);
});
