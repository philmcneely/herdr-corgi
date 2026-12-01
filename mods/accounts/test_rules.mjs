// Run: node --test test_rules.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { contextFor, effective, viewFor, nextView, visible, madeNow } from "./rules.js";
import { normalize, parseConfig } from "./config.js";

const H = "/h";
const R = [
  { path: "~/code/red", context: "red" },
  { path: "~/code", context: "blue" },
  { remote: "github\\.com[:/]red-org/", context: "red" },
  { remote: "(", context: "red" }, // a broken regex matches nothing
];

test("path rules: the folder and everything under it, case-insensitive, prefix stops at /", () => {
  assert.equal(contextFor("/h/code/red/app", null, R, H), "red");
  assert.equal(contextFor("/h/Code/Red", null, R, H), "red");
  assert.equal(contextFor("/h/code/web", null, R, H), "blue");
  assert.equal(contextFor("/h/codex", null, R, H), null);
  assert.equal(contextFor("/h/code/", null, R, H), "blue");
});

test("first matching rule wins, path before remote when listed first", () => {
  assert.equal(contextFor("/h/code/fork", "git@github.com:red-org/x.git", R, H), "blue");
  assert.equal(contextFor("/tmp/x", "https://github.com/red-org/x.git", R, H), "red");
  assert.equal(contextFor("/tmp/x", "https://github.com/blue-org/x.git", R, H), null);
  const remoteFirst = [R[2], R[1]];
  assert.equal(contextFor("/h/code/fork", "git@github.com:red-org/x.git", remoteFirst, H), "red");
});

test("no folder, no rules", () => {
  assert.equal(contextFor(null, null, R, H), null);
  assert.equal(contextFor("/h/code/a", null, undefined, H), null);
});

test("manual beats rule beats created beats default", () => {
  const s = { manual: { a: "blue" }, rule: { a: "red", b: "red" }, created: { b: "blue", c: "red" } };
  assert.equal(effective("a", s, "blue"), "blue");
  assert.equal(effective("b", s, "blue"), "red");
  assert.equal(effective("c", s, "blue"), "red");
  assert.equal(effective("d", s, "blue"), "blue");
  assert.equal(effective("d", {}, null), null);
});

test("viewFor: switch only when the view hides the context or a new space needs it", () => {
  const ids = ["blue", "red"];
  assert.equal(viewFor("red", "blue", false, ids), "red");
  assert.equal(viewFor("red", "all", false, ids), null);
  assert.equal(viewFor("red", "all", true, ids), "red");
  assert.equal(viewFor("red", "red", true, ids), null);
  assert.equal(viewFor(null, "blue", true, ids), null);
  assert.equal(viewFor("green", "blue", false, ids), null);
});

test("nextView cycles All and the contexts; visible", () => {
  assert.equal(nextView("all", ["blue", "red"]), "blue");
  assert.equal(nextView("red", ["blue", "red"]), "all");
  assert.equal(nextView("gone", ["blue"]), "all");
  assert.equal(visible("all", "red"), true);
  assert.equal(visible("blue", "red"), false);
  assert.equal(visible("blue", "blue"), true);
});

test("madeNow: spaces at a machine's first layout are stock, later ones are new", () => {
  const known = new Set(), loaded = new Set();
  assert.deepEqual(madeNow([], [{ name: null, layout: "loading" }], known, loaded), []);
  assert.deepEqual(madeNow([{ id: "s1" }], [{ name: null, layout: "ready" }], known, loaded), []);
  assert.deepEqual(madeNow([{ id: "s1" }, { id: "s2" }], [{ name: null, layout: "ready" }], known, loaded), ["s2"]);
});

test("config: defaults, colors, reserved id, unknown-context rules dropped", () => {
  const c = normalize({ contexts: { blue: {}, red: { label: "Red", claudeConfigDir: "~/.claude-red" }, all: {} },
    rules: [{ path: "~/x", context: "green" }, { remote: "r", context: "red" }, { context: "red" }] });
  assert.deepEqual(Object.keys(c.contexts), ["blue", "red"]);
  assert.equal(c.default, "blue");
  assert.equal(c.contexts.blue.label, "blue");
  assert.equal(c.contexts.blue.color, "ansi4");
  assert.equal(c.contexts.red.color, "ansi5");
  assert.deepEqual(c.rules, [{ remote: "r", context: "red" }]);
  assert.equal(normalize({ default: "red", contexts: { blue: {}, red: {} } }).default, "red");
  assert.deepEqual(parseConfig(null).config, { default: null, contexts: {}, rules: [] });
  assert.match(parseConfig("{nope").error, /not valid JSON/);
});
