// node --test mods/goto/test_files.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileQuery, looksLikeFile, prepareFiles, rankFiles, remember, repoRoot } from "./files.js";

const FILES = prepareFiles(["README.md", "git-panel/main.js", "git-panel/style.css", "go-to-file/main.js", "src/gp.js", "src/main.rs",
  "docs/git-panel.md", "packages/page/main.ts"]);
const paths = (q, recent) => rankFiles(fileQuery(q).words, FILES, recent).map((r) => r.path);

test("a query's words and its :line or :line:column suffix", () => {
  assert.deepEqual(fileQuery("gp main"), { words: ["gp", "main"], line: null, col: null });
  assert.deepEqual(fileQuery("Main.js:12"), { words: ["main.js"], line: 12, col: null });
  assert.deepEqual(fileQuery("  gp main:12:5 "), { words: ["gp", "main"], line: 12, col: 5 });
  assert.deepEqual(fileQuery("note: fix it"), { words: ["note:", "fix", "it"], line: null, col: null });
});

test("what reads as a file: a line suffix, a slash or an extension", () => {
  assert.ok(looksLikeFile("main.js"));
  assert.ok(looksLikeFile("gp main:12"));
  assert.ok(looksLikeFile("git-panel/main"));
  assert.ok(!looksLikeFile("reminder mail"));
  assert.ok(!looksLikeFile("bookshelf: add retry to the mailer"));
});

test("words in any order, each anywhere in the path; the name counts most", () => {
  assert.equal(paths("gp main")[0], "git-panel/main.js");
  assert.equal(paths("main gp")[0], "git-panel/main.js");
  assert.deepEqual(paths("style"), ["git-panel/style.css"]);
  assert.ok(!paths("gp main").includes("README.md"));
  // In the name in one piece beats in the folders beats letters in order.
  assert.deepEqual(paths("panel").slice(0, 2), ["docs/git-panel.md", "git-panel/main.js"]);
  assert.deepEqual(paths("zzz"), []);
  // A word with a slash is looked for in the whole path.
  assert.deepEqual(paths("panel/ma"), ["git-panel/main.js"]);
});

test("among equal results a file opened lately wins, and the result is capped", () => {
  assert.equal(paths("main")[0], "src/main.rs"); // the shortest
  assert.equal(paths("main", ["go-to-file/main.js"])[0], "go-to-file/main.js");
  assert.equal(rankFiles(["a"], FILES, [], 3).length, 3);
});

test("the letters that matched are marked in the path", () => {
  const [r] = rankFiles(["gp", "main"], FILES);
  assert.equal(r.path, "git-panel/main.js");
  assert.deepEqual(r.hits, [0, 4, 10, 11, 12, 13]);
});

test("files opened lately: newest first, once each, bounded", () => {
  assert.deepEqual(remember(["a", "b", "c"], "b"), ["b", "a", "c"]);
  assert.deepEqual(remember(undefined, "a"), ["a"]);
  assert.equal(remember(Array.from({ length: 30 }, (_, i) => `f${i}`), "x").length, 20);
});

test("the repo root of a folder, found by reading .git upward", async () => {
  const fs = { "/h/code/app/.git": "dir", "/h/code/wt/.git": "gitdir: /h/code/app/.git/worktrees/wt\n" };
  const read = async (p) => { if (fs[p] === "dir") throw new Error("Is a directory (os error 21)"); return fs[p] ?? null; };
  assert.equal(await repoRoot("/h/code/app/src/lib", read), "/h/code/app");
  assert.equal(await repoRoot("/h/code/wt", read), "/h/code/wt");
  assert.equal(await repoRoot("/h/elsewhere", read), null);
});
