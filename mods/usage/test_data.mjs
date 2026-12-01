// Run: node --test test_data.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as D from "./data.js";

const e = (context, tokens, cost = null, model = "claude-sonnet-4-5") =>
  ({ context, tokens, in: tokens, out: 0, cw: 0, cr: 0, cost, models: { [model]: [tokens, cost] } });
const tasks = { a: { title: "A", project: "acme/shelf", category: "Review" }, b: { title: "B", project: "dir:notes", category: "Research" } };

test("contexts for collect.py come from goto.context", () => {
  assert.equal(D.contextDirs(null), null);
  assert.equal(D.contextDirs({ current: null }), null);
  assert.deepEqual(D.contextDirs({ labels: { blue: "Blue", red: "Red" }, env: { red: { CLAUDE_CONFIG_DIR: "/x/.claude-red" } } }),
    { red: "/x/.claude-red", blue: null });
});

test("rows sum a session over days and keep only the current context", () => {
  const days = [{ a: e("blue", 10, 1), b: e("red", 5) }, { a: e("blue", 20, null), b: e("red", 1) }];
  const all = D.rows(days, tasks, null);
  assert.deepEqual(all.map((r) => [r.id, r.tokens, r.cost]), [["a", 30, 1], ["b", 6, null]]);
  assert.deepEqual(D.rows(days, tasks, "red").map((r) => r.id), ["b"]);
  const t = D.total(all);
  assert.equal(t.tokens, 36); assert.equal(t.cost, 1);
  assert.equal(D.total(D.rows(days, tasks, "red")).cost, null);  // never priced: "–", not $0.00
  assert.deepEqual(D.groupBy(all, D.ASPECTS.project).map((g) => [g.name, g.tokens]), [["acme/shelf", 30], ["notes", 6]]);
  assert.deepEqual(D.models(all), [{ name: "claude-sonnet-4-5", tokens: 36, cost: 1 }]);
});

test("range bars: 24 hourly, 7 and 30 daily, All monthly from days and months", () => {
  const now = new Date(2026, 10, 20, 15, 30);
  const hist = { days: { "2026-11-20": { a: e("blue", 1) }, "2026-11-01": { a: e("blue", 2) } }, months: { "2026-08": { a: e("blue", 4) } }, weeks: { "2026-W35": { a: e("blue", 4) } } };
  const report = { recent: { "2026-11-20T15": { a: e("blue", 1) } } };
  const h = D.rangeBuckets("24h", hist, report, now);
  assert.equal(h.length, 24); assert.equal(h[23].key, "2026-11-20T15"); assert.equal(h[0].key, "2026-11-19T16");
  assert.equal(D.rangeBuckets("7d", hist, report, now).length, 7);
  assert.equal(D.rangeBuckets("30d", hist, report, now)[0].key, "2026-10-22");
  const all = D.rangeBuckets("all", hist, report, now);
  assert.deepEqual(all.map((b) => b.key), ["2026-08", "2026-11"]);  // oldest first, weeks never added on top
  assert.equal(D.total(D.rows(all.flatMap((b) => b.sources), tasks, null)).tokens, 7);
});

test("history: days, ISO weeks and months, each day once", () => {
  const now = new Date(2026, 10, 9, 12);
  const hist = { days: { "2026-11-09": { a: e("blue", 1) }, "2026-11-02": { a: e("blue", 2) } }, weeks: { "2026-W36": { a: e("blue", 30) } }, months: { "2026-09": { a: e("blue", 20) } } };
  assert.equal(D.historyBuckets("day", hist, now).length, 60);
  assert.deepEqual(D.historyBuckets("week", hist, now).map((b) => b.key), ["2026-W46", "2026-W45", "2026-W36"]);
  assert.deepEqual(D.historyBuckets("month", hist, now).map((b) => b.key), ["2026-11", "2026-09"]);
  assert.equal(D.isoWeek("2024-12-30"), "2025-W01"); assert.equal(D.isoWeek("2027-01-03"), "2026-W53");
  assert.equal(D.weekStart("2026-W46"), "2026-11-09");
});

test("year: 53 weeks, busiest day, active days and the longest streak in the context", () => {
  const now = new Date(2026, 10, 20, 12);
  const daily = { "2026-11-18": { blue: 5 }, "2026-11-19": { blue: 9, red: 100 }, "2026-11-20": { blue: 1 }, "2026-11-10": { red: 3 } };
  const y = D.year(daily, "blue", now);
  assert.ok(y.weeks.length >= 52 && y.weeks.length <= 54);
  assert.equal(y.weeks.at(-1).at(-1).day, "2026-11-20");
  assert.deepEqual([y.busiest, y.active, y.streak], [{ day: "2026-11-19", tokens: 9 }, 3, 3]);
  assert.equal(D.year(daily, null, now).busiest.tokens, 109);
});

test("formats and the headline", () => {
  assert.equal(D.fmtTokens(950), "950"); assert.equal(D.fmtTokens(48_200_000), "48M"); assert.equal(D.fmtTokens(1_234_000), "1.2M");
  assert.equal(D.usd(null), "–"); assert.equal(D.usd(3.456), "$3.46"); assert.equal(D.usd(1234.5), "$1,235");
  assert.equal(D.headline("7d", { tokens: 0 }, [], null), "No Claude Code usage in the last 7 days.");
  assert.equal(D.headline("7d", { tokens: 2_000_000, cost: null }, [{ name: "acme/shelf", tokens: 1_500_000 }], "Blue"),
    "Blue used 2.0M tokens in the last 7 days, 75% of it on acme/shelf.");
});
