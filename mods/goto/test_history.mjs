// node --test mods/goto/test_history.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY, visit, step, arrived, withBack } from "./history.js";

const at = (tab, pane = null) => ({ space: "s", tab, pane, terminal: null });

test("a visit remembers where you came from and clears forward", () => {
  let h = visit(EMPTY, at("a"));
  h = visit(h, at("b"));
  assert.deepEqual(h.back.map((e) => e.tab), ["a", "b"]);
  assert.deepEqual(visit({ ...h, forward: [at("x")] }, at("c")).forward, []);
  // The same tab again (a pane changed in it, or two copies saw the same jump): its entry is updated, not added.
  h = visit(h, at("b", "p2"));
  assert.deepEqual(h.back.map((e) => [e.tab, e.pane]), [["a", null], ["b", "p2"]]);
  assert.equal(visit(EMPTY, null), EMPTY);
  assert.equal(visit(EMPTY, {}), EMPTY);
});

test("the history is bounded", () => {
  let h = EMPTY;
  for (let i = 0; i < 80; i++) h = visit(h, at(`t${i}`));
  assert.equal(h.back.length, 50);
  assert.equal(h.back[49].tab, "t79");
});

test("back and forward walk the same visits, skipping closed tabs and the tab shown", () => {
  const h = { back: [at("a"), at("gone"), at("b"), at("c")], forward: [], going: null };
  const alive = (e) => e.tab !== "gone";
  let r = step(h, "back", at("c"), alive); // c is where we are: skipped
  assert.equal(r.to.tab, "b");
  assert.equal(r.h.going, "b");
  assert.deepEqual(r.h.forward.map((e) => e.tab), ["c"]);
  r = step(r.h, "back", at("b"), alive);
  assert.equal(r.to.tab, "a"); // "gone" is dropped
  assert.deepEqual(r.h.back, []);
  assert.equal(step(r.h, "back", at("a"), alive), null);
  r = step(r.h, "forward", at("a"), alive);
  assert.equal(r.to.tab, "b");
  assert.deepEqual(r.h.back.map((e) => e.tab), ["a"]);
});

test("Back is the second row of the empty box, so Enter keeps the most urgent one", () => {
  assert.deepEqual(withBack(["urgent", "next"], "back"), ["urgent", "back", "next"]);
  assert.deepEqual(withBack([], "back"), ["back"]);
  assert.deepEqual(withBack(["urgent"], null), ["urgent"]);
});

test("arriving where a step went is not a new visit; any other tab is", () => {
  const h = { back: [at("a")], forward: [at("c")], going: "b" };
  assert.deepEqual(arrived(h, at("x"), at("b")), { ...h, going: null });
  const v = arrived(EMPTY, at("a"), at("b"));
  assert.deepEqual(v.back.map((e) => e.tab), ["a"]);
  assert.equal(arrived(EMPTY, at("a"), at("a", "p9")), null); // the same tab: nothing to remember
});
