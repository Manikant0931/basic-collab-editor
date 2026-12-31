import assert from "node:assert/strict";
import test from "node:test";
import { languageForFilename } from "./useCollaborativeWorkspace.js";

test("derives editor and runtime language from the file extension", () => {
  assert.equal(languageForFilename("main.py"), "python");
  assert.equal(languageForFilename("Main.JAVA"), "java");
  assert.equal(languageForFilename("main.js"), "javascript");
  assert.equal(languageForFilename("component.tsx"), "typescript");
  assert.equal(languageForFilename("index.html"), "html");
  assert.equal(languageForFilename("styles.css"), "css");
  assert.equal(languageForFilename("README"), "plaintext");
});
