// Run: node test_names.mjs  (Hide names: the made-up names are stable, by kind, and keep what says nothing about the work.)
import assert from "node:assert/strict";
import { alias, shownName } from "./names.js";

assert.equal(alias("repo", "acme/bookshelf"), alias("repo", " ACME/Bookshelf "), "a function of the real name as drawn");
assert.notEqual(alias("repo", "acme/bookshelf"), "acme/bookshelf");
assert.match(alias("repo", "acme/bookshelf"), /^[a-z]+\/[a-z]+-[a-z]+$/);
assert.equal(alias("repo", "acme/bookshelf").split("/")[0], alias("repo", "acme/other").split("/")[0], "one owner, one made-up owner");
assert.notEqual(alias("repo", "acme/bookshelf"), alias("repo", "acme/ledger-api"));
assert.equal(alias("repo", "bookshelf"), alias("repo", "acme/bookshelf").split("/")[1], "the bare name as in owner/name");
for (const b of ["main", "origin/main", "develop", "HEAD"]) assert.equal(alias("branch", b), b, `${b} stays`);
assert.match(alias("branch", "feat/due-reminders"), /^feat\/[a-z]+-[a-z-]+$/, "the prefix stays");
assert.match(alias("branch", "origin/fix/login"), /^origin\/fix\//);
assert.notEqual(alias("author", "ada"), "ada");
assert.notEqual(alias("author", "ada"), alias("author", "grace"));
assert.match(alias("title", "Ship the reminders"), /^[A-Z]/);
assert.equal(alias("space", ""), "");
assert.deepEqual([shownName(false, "repo", "acme/bookshelf"), shownName(true, "repo", "acme/bookshelf")], ["acme/bookshelf", alias("repo", "acme/bookshelf")]);
console.log("names ok");
