// node --test mods/goto/test_alias.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { alias, hider, namesBoot } from "./alias.js";

test("a made-up name is a pure function of the kind and the real string", () => {
  assert.equal(alias("project", "bookshelf"), alias("project", " BookShelf "));
  assert.notEqual(alias("project", "bookshelf"), "bookshelf");
  assert.notEqual(alias("project", "bookshelf"), alias("project", "ledger"));
  assert.match(alias("project", "bookshelf"), /^[a-z]+-[a-z]+$/);
  assert.match(alias("tab", "reminders"), /^[A-Z][a-z]+ [a-z]+$/);
  assert.match(alias("machine", "build-01"), /^[a-z]+-\d$/);
});

test("what stays: common branches, a branch's prefix, numbers, ~ and empty", () => {
  for (const s of ["main", "master", "develop", "HEAD", "12", "~", ""]) assert.equal(alias("branch", s), s);
  assert.notEqual(alias("tab", "dev"), "dev"); // kept as a branch only
  assert.match(alias("branch", "feat/due-reminders"), /^feat\/[a-z]+-[a-z]+$/);
  assert.equal(alias("branch", "feat/due-reminders").split("/")[1], alias("branch", "due-reminders"));
});

test("the hider replaces whole names in drawn text, longest first, case ignored", () => {
  const hide = hider([["project", "orbit"], ["project", "orbit-sync"], ["tab", "login"], ["branch", "fix/login-redirect"], ["project", "x"]]);
  const o = alias("project", "orbit"), os = alias("project", "orbit-sync"), l = alias("tab", "login");
  assert.equal(hide("Already open: orbit-sync · login"), `Already open: ${os} · ${l}`);
  assert.equal(hide("Open Orbit as space"), `Open ${o} as space`);
  assert.equal(hide("~/code/orbit-sync"), `~/code/${os}`);
  assert.equal(hide("on fix/login-redirect"), `on ${alias("branch", "fix/login-redirect")}`);
  assert.equal(hide("loginpage x-ray"), "loginpage x-ray"); // not inside other words; one letter is never hidden
  assert.equal(hider([])("anything"), "anything");
  assert.equal(hide.exact("Login"), l);
  assert.equal(hide.exact("Fix login page"), "Fix login page");
});

test("names hidden in an earlier run of Herdr are shown again", () => {
  assert.deepEqual(namesBoot(true, null, "41"), { boot: "41" }); // hidden in this run: remembered
  assert.equal(namesBoot(true, "41", "41"), null);
  assert.deepEqual(namesBoot(true, "41", "97"), { hidden: false, boot: null }); // Herdr started again
  assert.equal(namesBoot(false, "41", "97"), null);
  assert.equal(namesBoot(true, "41", null), null); // the run is not known: leave it
});
