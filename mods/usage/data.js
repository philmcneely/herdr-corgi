// The dashboard's numbers, from history.json and report.json (collect.py). Pure functions without "herdr", so
// test_data.mjs can run them under node.

export const RANGES = [["24h", "24 hours"], ["7d", "7 days"], ["30d", "30 days"], ["all", "All"]];
export const GROUPS = [["category", "Category"], ["project", "Project"], ["feature", "Feature"], ["task", "Session"]];
export const GRAINS = [["day", "Days"], ["week", "Weeks"], ["month", "Months"]];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const pad = (n) => String(n).padStart(2, "0");
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hourKey = (d) => `${ymd(d)}T${pad(d.getHours())}`;
const dateOf = (s) => new Date(`${s}T12:00:00`);
export const addDays = (s, n) => { const d = dateOf(s); d.setDate(d.getDate() + n); return ymd(d); };
export const monday = (s) => addDays(s, -((dateOf(s).getDay() + 6) % 7));
// ISO week (Mon-Sun, the year of its Thursday), as collect.py's iso_week.
export const isoWeek = (s) => {
  const th = addDays(monday(s), 3), y = Number(th.slice(0, 4));
  return `${y}-W${pad(1 + Math.floor(Math.round((dateOf(th) - dateOf(`${y}-01-01`)) / 864e5) / 7))}`;
};
export const weekStart = (w) => addDays(monday(`${w.slice(0, 4)}-01-04`), (Number(w.slice(6)) - 1) * 7);
export const dayLabel = (s) => `${DAYS[dateOf(s).getDay()]} ${Number(s.slice(8))} ${MONTHS[Number(s.slice(5, 7)) - 1]}`;
export const monthLabel = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

export const fmtTokens = (n) => n >= 1e9 ? `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`
  : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K` : String(Math.round(n));
// Dollars only when ccusage priced them; "–" otherwise, never an error.
export const usd = (n) => n == null ? "–" : n >= 100 ? `$${String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ",")}` : `$${n.toFixed(2)}`;
export const pct = (part, whole) => whole ? `${Math.round(100 * part / whole)}%` : "0%";
export const projectName = (key) => (key ?? "(no project)").replace(/^(local|dir):/, "");
const plus = (a, b) => a == null ? b : b == null ? a : a + b;

// Contexts for collect.py from goto.context: {id: CLAUDE_CONFIG_DIR or null (~/.claude)}; null without contexts.
export function contextDirs(ctx) {
  const ids = [...new Set([...Object.keys(ctx?.env ?? {}), ...Object.keys(ctx?.labels ?? {})])];
  return ids.length ? Object.fromEntries(ids.map((id) => [id, ctx.env?.[id]?.CLAUDE_CONFIG_DIR ?? null])) : null;
}

// Sessions of some entry maps ({sid: entry}), summed, in the context `only` (null: all).
export function rows(sources, tasks, only) {
  const by = new Map();
  for (const src of sources) for (const [id, e] of Object.entries(src ?? {})) {
    if (only && e.context !== only) continue;
    let r = by.get(id);
    if (!r) {
      const t = tasks?.[id] ?? { title: id.slice(0, 8), project: "(no project)", category: "Uncategorized" };
      r = { ...t, id, context: e.context, tokens: 0, in: 0, out: 0, cw: 0, cr: 0, cost: null, models: {}, parts: new Map() };
      by.set(id, r);
    }
    r.tokens += e.tokens; r.cost = plus(r.cost, e.cost);
    for (const k of ["in", "out", "cw", "cr"]) r[k] += e[k] ?? 0;
    for (const [m, [n, c]] of Object.entries(e.models ?? {})) {
      const x = r.models[m] ?? [0, null]; r.models[m] = [x[0] + n, plus(x[1], c)];
    }
    for (const p of e.parts ?? []) {
      const k = `${p.name}\u0000${p.kind}`, q = r.parts.get(k) ?? { name: p.name, kind: p.kind, tokens: 0, cost: null, calls: 0 };
      q.tokens += p.tokens; q.cost = plus(q.cost, p.cost); q.calls += p.calls ?? 0; r.parts.set(k, q);
    }
  }
  return [...by.values()].filter((r) => r.tokens > 0)
    .map((r) => ({ ...r, parts: [...r.parts.values()].sort((a, b) => b.tokens - a.tokens) }));
}

export function total(list) {
  const t = { tokens: 0, in: 0, out: 0, cw: 0, cr: 0, cost: null };
  for (const r of list) { for (const k of ["tokens", "in", "out", "cw", "cr"]) t[k] += r[k]; t.cost = plus(t.cost, r.cost); }
  return t;
}

export const ASPECTS = {
  category: (r) => r.category ?? "Uncategorized",
  project: (r) => projectName(r.project),
  feature: (r) => r.feature ?? "no ticket",
  task: (r) => r.id,
};

// [{name, tokens, cost, rows}] biggest first.
export function groupBy(list, fn) {
  const by = new Map();
  for (const r of list) {
    const name = fn(r), g = by.get(name) ?? { name, tokens: 0, cost: null, rows: [] };
    g.tokens += r.tokens; g.cost = plus(g.cost, r.cost); g.rows.push(r); by.set(name, g);
  }
  return [...by.values()].sort((a, b) => b.tokens - a.tokens);
}

export function models(list) {
  const by = new Map();
  for (const r of list) for (const [m, [n, c]] of Object.entries(r.models)) {
    const x = by.get(m) ?? { name: m, tokens: 0, cost: null }; x.tokens += n; x.cost = plus(x.cost, c); by.set(m, x);
  }
  return [...by.values()].sort((a, b) => b.tokens - a.tokens);
}

// The range's bars: 24 hours by hour, 7 and 30 days by day, All by month. Each {key, label, sources}.
export function rangeBuckets(range, hist, report, now) {
  const today = ymd(now);
  if (range === "24h") {
    return Array.from({ length: 24 }, (_, i) => {
      const d = new Date(now.getTime() - (23 - i) * 3600e3), k = hourKey(d);
      return { key: k, label: `${pad(d.getHours())}:00`, sources: [report?.recent?.[k]] };
    });
  }
  if (range === "7d" || range === "30d") {
    const n = range === "7d" ? 7 : 30;
    return Array.from({ length: n }, (_, i) => {
      const d = addDays(today, i - n + 1);
      return { key: d, label: dayLabel(d), sources: [hist?.days?.[d]] };
    });
  }
  return historyBuckets("month", hist, now).reverse();
}

// History bars, newest first: days (the last 60), ISO weeks or calendar months. A day lives in one place (days, or
// after 60 days its week and its month), so adding both never counts twice; months never come from weeks.
export function historyBuckets(grain, hist, now) {
  const h = hist ?? {}, map = new Map(), today = ymd(now);
  const put = (key, label, src) => { const b = map.get(key) ?? { key, label, sources: [] }; b.sources.push(src); map.set(key, b); };
  if (grain === "day") {
    for (let i = 0; i < 60; i++) { const d = addDays(today, -i); put(d, dayLabel(d), h.days?.[d]); }
  } else if (grain === "week") {
    const label = (w) => `${w.slice(5)} · ${dayLabel(weekStart(w)).slice(4)}`;
    for (const w of Object.keys(h.weeks ?? {})) put(w, label(w), h.weeks[w]);
    for (const d of Object.keys(h.days ?? {})) put(isoWeek(d), label(isoWeek(d)), h.days[d]);
  } else {
    for (const m of Object.keys(h.months ?? {})) put(m, monthLabel(m), h.months[m]);
    for (const d of Object.keys(h.days ?? {})) put(d.slice(0, 7), monthLabel(d.slice(0, 7)), h.days[d]);
  }
  return [...map.values()].sort((a, b) => b.key.localeCompare(a.key));
}

// The year: 53 weeks of days ending today (Monday rows first), each {day, tokens}; busiest day, active days, streak.
export function year(daily, only, now) {
  const today = ymd(now), start = monday(addDays(today, -364));
  const tokens = (d) => Object.entries(daily?.[d] ?? {}).reduce((s, [c, n]) => (only && c !== only ? s : s + n), 0);
  const weeks = [];
  let busiest = null, active = 0, streak = 0, run = 0;
  for (let d = start; d <= today; d = addDays(d, 1)) {
    if (d === start || dateOf(d).getDay() === 1) weeks.push([]);
    const n = tokens(d);
    weeks[weeks.length - 1].push({ day: d, tokens: n });
    if (n > 0) { active++; run++; streak = Math.max(streak, run); if (!busiest || n > busiest.tokens) busiest = { day: d, tokens: n }; } else run = 0;
  }
  return { weeks, busiest, active, streak };
}

// One sentence on top of the page.
export function headline(range, t, projects, label) {
  const span = { "24h": "in the last 24 hours", "7d": "in the last 7 days", "30d": "in the last 30 days", all: "since the first record" }[range];
  if (!t.tokens) return `No Claude Code usage ${span}${label ? ` in ${label}` : ""}.`;
  const top = projects[0];
  return `${label ? `${label} used` : "You used"} ${fmtTokens(t.tokens)} tokens ${span}${t.cost != null ? ` (${usd(t.cost)} at API list prices)` : ""}` +
    (top ? `, ${pct(top.tokens, t.tokens)} of it on ${top.name}.` : ".");
}
