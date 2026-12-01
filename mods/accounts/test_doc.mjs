// Run: node --test test_doc.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDocs, ours, VIEW_KEY } from "./doc.js";
import { normalize } from "./config.js";

const config = normalize({
  default: "blue",
  contexts: {
    blue: { label: "Blue", color: "ansi4", claudeConfigDir: null, cloneRoot: "~/code" },
    red: { label: "Red", color: "ansi5", claudeConfigDir: "~/.claude-red" },
  },
  rules: [{ path: "~/code/red", context: "red" }, { remote: "github\\.com[:/]red-org/", context: "red" }],
});
const spaces = { s1: "blue", s2: "red" };
const build = (view) => buildDocs({ config, spaces, view, layouts: ["main"], home: "/h" });
// pr-review's own reading of `show` (its context.js): shown while shared(key) is one of values, or unset.
const shown = (doc, id, view) => doc.contexts[id].show.values.includes(view);

test("goto.context and pr-review.contexts say the same thing", () => {
  const { goto, pr } = build("all");
  assert.deepEqual(goto.spaces, pr.spaces);
  for (const id of ["blue", "red"]) {
    assert.equal(goto.labels[id], pr.contexts[id].label);
    assert.equal(goto.colors[id], pr.contexts[id].color);
    assert.deepEqual(goto.env[id], pr.contexts[id].env);
  }
  assert.deepEqual(goto.folders, pr.rules.filter((r) => r.path).map((r) => [r.path, r.context]));
  assert.deepEqual(goto.remotes, pr.rules.filter((r) => r.remote).map((r) => [r.remote, r.context]));
});

test("env: null unsets CLAUDE_CONFIG_DIR, ~ is expanded", () => {
  const { goto, pr } = build("all");
  assert.deepEqual(goto.env, { blue: { CLAUDE_CONFIG_DIR: null }, red: { CLAUDE_CONFIG_DIR: "/h/.claude-red" } });
  assert.equal(pr.contexts.blue.cloneRoot, "/h/code");
  assert.equal("cloneRoot" in pr.contexts.red, false);
  assert.equal(pr.default, "blue");
});

test("view all: current is null and every context is shown", () => {
  const { goto, pr } = build("all");
  assert.equal(goto.current, null);
  assert.equal(shown(pr, "blue", "all") && shown(pr, "red", "all"), true);
});

test("view red: current red, pr-review shows only red and reveals through accounts.view", () => {
  const { goto, pr } = build("red");
  assert.equal(goto.current, "red");
  assert.equal(shown(pr, "red", "red"), true);
  assert.equal(shown(pr, "blue", "red"), false);
  assert.deepEqual(pr.contexts.blue.reveal, { key: VIEW_KEY, value: "blue" });
  assert.equal(goto.request, "accounts.request");
});

test("an unknown view counts as all; no contexts publishes nothing", () => {
  assert.equal(build("green").goto.current, null);
  assert.deepEqual(buildDocs({ config: normalize({}), spaces: {}, view: "all", layouts: [], home: "/h" }), { goto: null, pr: null });
});

test("ours: only our own documents", () => {
  const { goto, pr } = build("all");
  assert.equal(ours.goto(goto) && ours.pr(pr), true);
  assert.equal(ours.goto({ request: "other.request" }) || ours.pr({ contexts: { a: {} } }), false);
});
