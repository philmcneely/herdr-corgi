// Run: node --test test_owed.mjs
import assert from "node:assert/strict";
import { identity, markOwed, clearOwed, settleOwed, owedShared, watchTyping, readOwed } from "./owed.js";

const term = (address, created_ms, pid) => ({ address, created_ms, pid: 100, foreground: { pid } });
const t4 = term("t4", 1000, 41), t5 = term("t5", 2000, 51);
const idle = (address, status = "idle") => ({ address, status });

// Mark: keyed by who the terminal runs; marking again keeps the first time.
assert.equal(identity(t4), "1000:41");
assert.equal(identity({ created_ms: 1, pid: 9 }), "1:9"); // no foreground: the terminal's own pid
assert.equal(identity(undefined), null);
let m = markOwed({}, "t4", identity(t4), 10);
assert.deepEqual(m, { t4: { id: "1000:41", at: 10 } });
assert.equal(markOwed(m, "t4", identity(t4), 99).t4.at, 10);
assert.equal(markOwed(m, "t4", "1000:77", 99).t4.at, 99); // a new session starts its own wait
m = markOwed(m, "t5", identity(t5), 20);

// Holds while the agent waits, is done, or idle (Herdr turns done into idle once you look).
for (const s of ["blocked", "done", "idle"]) assert.equal(settleOwed(m, [t4, t5], [idle("t4", s), idle("t5")]), m);
// The agent works again: cleared.
assert.deepEqual(Object.keys(settleOwed(m, [t4, t5], [idle("t4", "working"), idle("t5")])), ["t5"]);
// You typed in its terminal: cleared.
assert.deepEqual(Object.keys(settleOwed(m, [t4, t5], [idle("t4"), idle("t5")], new Set(["t5"]))), ["t4"]);
// You replied from the bubble: cleared by hand.
assert.deepEqual(Object.keys(clearOwed(m, "t4")), ["t5"]);
assert.equal(clearOwed(m, "t9"), m);

// Restart: the same terminals keep their marks (no agents listed yet changes nothing), and before the core lists any
// terminal nothing is dropped.
const stored = readOwed(JSON.stringify(m));
assert.deepEqual(stored, m);
assert.equal(settleOwed(stored, [t4, t5], []), stored);
assert.equal(settleOwed(stored, [], []), stored);
// A new session in the same pane (another foreground program), or the address handed to a new terminal: dropped.
assert.deepEqual(Object.keys(settleOwed(stored, [term("t4", 1000, 42), t5], [])), ["t5"]);
assert.deepEqual(Object.keys(settleOwed(stored, [term("t4", 5000, 41), t5], [])), ["t5"]);
// The terminal is gone: dropped.
assert.deepEqual(Object.keys(settleOwed(stored, [t5], [])), ["t5"]);
// Junk in storage reads as no marks.
for (const raw of [null, "", "[1]", "not json", '{"t4":{"at":"x"}}']) assert.deepEqual(readOwed(raw), {});

// What other mods read: address -> {at}, nothing about the terminal.
assert.deepEqual(owedShared(m), { t4: { at: 10 }, t5: { at: 20 } });

// Typing: the first read after focusing is the baseline; a changed screen means you typed.
let w = watchTyping(null, "t4", "> ");
assert.deepEqual(w, { base: { address: "t4", text: "> " }, typed: false });
assert.equal(watchTyping(w.base, "t4", "> ").typed, false);
assert.equal(watchTyping(w.base, "t4", "> yes, use redis").typed, true);
assert.equal(watchTyping(w.base, "t5", "other").typed, false); // another terminal starts its own baseline

console.log("ok");
