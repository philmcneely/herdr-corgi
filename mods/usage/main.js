// Usage: Claude Code tokens (and dollars, with ccusage) by range, project, model, session, category and over the
// year, in the current context. collect.py writes <app home>/usage-data/history.json and report.json; this dialog
// only reads them, runs collect.py when the data is old, and writes overrides.json (right-click a session).
// The numbers are computed in data.js (tested under node). Opens with mod.open {name: "usage"}.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { theme, shared, props, openOverlay, closeOverlay, exec, appHome, readTextFile, writeTextFile, notify,
  watchFolder, nextCommand, checking } from "herdr";
import * as D from "./data.js";

// Sections in page order. Phase 3 (weekly limits, forecast, ruler, burning now) adds its sections here, before
// "range", from fields collect.py will add to report.json; nothing else needs to change.
const SECTIONS = ["headline", "range", "totals", "bars", "projects", "models", "sessions", "breakdown", "history", "year"];
// Mid-tone colors that read on dark and light themes; a project keeps its color by its rank in the range.
const PALETTE = ["#4e79a7", "#f28e2b", "#59a14f", "#e15759", "#76b7b2", "#edc948", "#b07aa1", "#ff9da7"];
const STALE_MS = 10 * 60 * 1000;
const dir = () => `${appHome()}/usage-data`;
const why = (source, reason) => source === "user" ? "set by you" : source === "prefix" ? reason
  : source === "categorizer" ? `categorizer (paid): ${reason}` : reason ?? "";

async function readJson(name) {
  try { const s = await readTextFile(`${dir()}/${name}`); return s ? JSON.parse(s) : null; } catch { return null; }
}

export default class Usage extends View {
  init(_props, cx) {
    if (props()?.recat) return;
    const saved = (k, d) => localStorage.getItem(k) ?? d;
    this.range = saved("range", "7d");
    this.group = saved("group", "category");
    this.grain = saved("grain", "week");
    this.open = new Set();
    this.scroll = ScrollHandle.new();
    this.status = null;
    if (checking()) return;
    cx.spawn(async (cx) => { await this.load(cx); });
    cx.spawn(async (cx) => { for (;;) { try { await watchFolder(dir()); } catch { return; } await this.load(cx); } });
    cx.spawn(async (cx) => { for (;;) { await this.command(await nextCommand(), cx); cx.notify(); } });
    cx.timer.every(STALE_MS, (cx) => this.refresh(cx));
  }

  // usage.range:7d, usage.group:project, usage.grain:month, usage.section:year, usage.refresh, usage.categorize.
  async command(c, cx) {
    const i = c.indexOf(":"), name = i < 0 ? c : c.slice(0, i), arg = i < 0 ? "" : c.slice(i + 1);
    if (name === "range" && D.RANGES.some(([k]) => k === arg)) this.set("range", arg);
    else if (name === "group" && D.GROUPS.some(([k]) => k === arg)) this.set("group", arg);
    else if (name === "grain" && D.GRAINS.some(([k]) => k === arg)) this.set("grain", arg);
    else if (name === "section" && SECTIONS.includes(arg)) this.scroll.scroll_to_item(SECTIONS.indexOf(arg));
    else if (name === "open") this.open.add(arg);
    else if (name === "refresh") await this.refresh(cx);
    else if (name === "categorize") await this.refresh(cx, true);
  }

  set(key, value) { this[key] = value; localStorage.setItem(key, value); this.open.clear(); }

  async load(cx) {
    [this.hist, this.report, this.over] = await Promise.all(["history.json", "report.json", "overrides.json"].map(readJson));
    cx.notify();
  }

  // collect.py: exit 0 complete, 2 written but a source was unreadable (shown from report.errors), else broken.
  async refresh(cx, categorize = false) {
    if (this.busy || checking()) return;
    this.busy = true; this.status = categorize ? "categorizing (paid)…" : "updating…"; cx.notify();
    const dirs = D.contextDirs(shared("goto.context"));
    this.dirsKey = JSON.stringify(dirs);
    try {
      const r = await exec("python3", [`${appHome()}/mods/usage/collect.py`, "--data", dir(),
        ...(dirs ? ["--contexts", JSON.stringify(dirs)] : []), ...(categorize ? ["--categorize"] : [])], { timeout: 600000 });
      this.status = r.code === 0 || r.code === 2 ? null : `Error (${r.code}): ${(r.stderr || "").trim().slice(-160)}`;
    } catch (e) {
      this.status = `Error: ${e}`;
    }
    this.busy = false;
    await this.load(cx);
  }

  // The data is old, or the contexts changed: collect again (from render, so a new goto.context counts at once).
  maybeRefresh(cx) {
    if (this.busy || checking() || this.hist === undefined) return;
    const dirs = JSON.stringify(D.contextDirs(shared("goto.context")));
    const age = this.report ? Date.now() - new Date(this.report.generated_at).getTime() : Infinity;
    if (age > STALE_MS || (this.dirsKey !== undefined && dirs !== this.dirsKey) || (this.dirsKey === undefined && !this.ran)) {
      this.ran = true;
      cx.timer.after(0, (cx) => { this.refresh(cx); });  // not from render itself: refresh notifies
    }
  }

  toggle(key) { return (_e, cx) => { this.open.has(key) ? this.open.delete(key) : this.open.add(key); cx.notify(); }; }

  recatMenu(r) {
    return (_e, cx) => {
      cx.stop_propagation();
      openOverlay({ mod: "usage", kind: "popup", width: 240, height: 300, props: {
        recat: r.id, current: r.category, categories: this.report?.categories ?? [] } });
    };
  }

  // --- The popup copy (props.recat): a session's category, written to overrides.json only if the file is as read.
  menu(t) {
    const { recat, categories, current, overlay } = props();
    const set = (cat) => async () => {
      closeOverlay(overlay);
      try {
        const before = await readTextFile(`${dir()}/overrides.json`).catch(() => null);
        const doc = before ? JSON.parse(before) : {};
        if (cat === null) delete doc[recat]; else doc[recat] = cat;
        await writeTextFile(`${dir()}/overrides.json`, JSON.stringify(doc, null, 1), before);
        notify({ title: "Category saved", body: "It applies with the next update.", timeout: 2500 });
      } catch (e) { notify({ title: "Category not saved", body: String(e), level: "error" }); }
    };
    const item = (id, text, on, action, tip) => div().id(id).tooltip(tip).px(10).py(4).rounded(6).text_size(12.5)
      .text_color(on ? t.foreground : t.muted).when(on, (el) => el.font_semibold()).hover((s) => s.bg(t.hover)).on_click(action).child(text);
    return v_flex().size_full().p(6).gap(1).bg(t.popover).overflow_y_scrollbar()
      .child(div().px(10).pt(6).pb(3).text_size(11).text_color(t.dim).child("Category of this session"))
      .children(categories.filter((c) => c !== "Uncategorized").map((c, i) => item(`cat-${i}`, c, c === current, set(c), "Set this session's category.")))
      .child(item("cat-auto", "Automatic", false, set(null), "Drop your choice: the title prefix or the categorizer decide again."));
  }

  // --- Building blocks

  heading(t, text, right) {
    return h_flex().items_center().justify_between().pt(18).pb(8)
      .child(div().text_size(11.5).font_semibold().text_color(t.muted).child(text))
      .when(Boolean(right), (el) => el.child(right));
  }

  seg(t, id, list, current) {
    return h_flex().p(2).gap(2).rounded(8).border(1).border_color(t.border).bg(t.surface)
      .children(list.map(([k, label], i) => div().id(`${id}-${k}`).px(10).h(24).flex().items_center().rounded(6).text_size(12)
        .bg(current === k ? t.selected : t.surface).text_color(current === k ? t.foreground : t.muted)
        .when(id === "range", (el) => el.tooltip(`${label} (usage.range:${k})`))
        .on_click((_e, cx) => { this.set(id, k); cx.notify(); }).child(label)));
  }

  // name · [extra] · tokens · $ · share, with a thin share bar under the name.
  line(t, id, { dot, name, sub, extra, tokens, cost, share, onClick, onRight, tip, depth = 0 }) {
    const num = (w, text, c) => div().w(w).flex_none().flex().justify_end().text_size(12).text_color(c).child(text);
    return h_flex().id(id).gap(10).items_center().pl(6 + depth * 16).pr(6).py(5).rounded(6).hover((s) => s.bg(t.hover))
      .when(Boolean(tip), (el) => el.tooltip(tip)).when(Boolean(onClick), (el) => el.on_click(onClick))
      .when(Boolean(onRight), (el) => el.on_mouse_down("right", onRight))
      .child(div().w(8).h(8).flex_none().rounded(2).bg(dot ?? t.border))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(depth ? 12 : 12.5).text_color(depth ? t.muted : t.foreground).child(name))
        .when(Boolean(sub), (el) => el.child(div().truncate().text_size(11).text_color(t.dim).child(sub))))
      .when(Boolean(extra), (el) => el.child(extra))
      .child(num(64, D.fmtTokens(tokens), t.foreground))
      .child(num(64, D.usd(cost), t.muted))
      .when(share !== undefined, (el) => el.child(num(40, share, t.dim)));
  }

  sparkline(t, values, color) {
    const max = Math.max(1, ...values), w = Math.max(1, Math.floor(84 / values.length) - 1);
    return h_flex().w(84).h(18).flex_none().items_end().gap(1)
      .children(values.map((v) => div().w(w).h(Math.max(v ? 2 : 1, Math.round(18 * v / max))).rounded(1).bg(v ? color : this.t.border)));
  }

  // --- Sections

  render(cx) {
    const t = (this.t = theme());
    if (props()?.recat) return this.menu(t);
    this.maybeRefresh(cx);
    const gc = shared("goto.context");
    const only = gc?.current ?? null;
    const label = only ? gc?.labels?.[only] ?? only : null;
    const now = new Date();
    const buckets = D.rangeBuckets(this.range, this.hist, this.report, now);
    const tasks = this.hist?.tasks ?? {};
    const rows = D.rows(buckets.flatMap((b) => b.sources), tasks, only);
    const tot = D.total(rows);
    const projects = D.groupBy(rows, D.ASPECTS.project);
    this.colors = new Map(projects.map((p, i) => [p.name, p.name.startsWith("(") ? t.dim : PALETTE[i % PALETTE.length]]));
    const color = (name) => this.colors.get(name) ?? t.dim;
    const perBucket = buckets.map((b) => D.rows(b.sources, tasks, only));
    const ctx = { t, only, label, rows, tot, projects, color, buckets, perBucket, tasks, now };
    const body = SECTIONS.map((s) => this[`s_${s}`](ctx, cx) ?? div());
    const r = this.report;
    const problems = [...(r?.errors ?? []),
      ...Object.entries(r?.contexts ?? {}).filter(([, c]) => c.status !== "ok").map(([id, c]) => `${gc?.labels?.[id] ?? id}: ${c.status}`)];
    const notes = [this.status, ...problems].filter(Boolean);
    const chipColor = only ? t[gc?.colors?.[only]] ?? gc?.colors?.[only] ?? t.accent : t.muted;
    return v_flex().id("root").size_full().min_h(0).bg(t.popover).text_size(13)
      .on_size_change((size, cx) => { if (size.width !== this.width) { this.width = size.width; cx.notify(); } })
      .child(h_flex().px(20).py(12).gap(10).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(15).font_semibold().text_color(t.foreground).child("Usage"))
        .child(h_flex().id("context").gap(6).items_center().px(8).h(22).rounded(11).bg(t.raised)
          .tooltip(only ? "The current context, from your context mod (goto.context)." : "Every context. A context mod can narrow this.")
          .child(div().w(7).h(7).rounded_full().bg(chipColor))
          .child(div().text_size(11.5).text_color(t.muted).child(label ?? "All contexts")))
        .child(div().flex_1())
        .child(div().text_size(11).text_color(problems.length ? t.blocked : t.dim).max_w(420).truncate()
          .child(notes.length ? notes.join(" · ") : r ? `as of ${r.generated_at.slice(11, 16)}` : ""))
        .child(div().id("refresh").px(6).py(2).rounded(5).text_size(13).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Read the transcripts again (usage.refresh).").accessibility_label("Refresh usage")
          .on_click((_e, cx) => this.refresh(cx)).child(this.busy ? "…" : "↻")))
      .child(v_flex().id("scroll").flex_1().min_h(0).px(20).pb(20).overflow_y_scrollbar().track_scroll(this.scroll).children(body));
  }

  s_headline({ t, label, tot, projects }) {
    const text = this.hist === undefined ? "Reading…" : this.hist === null ? (this.busy ? "Reading your Claude Code transcripts…" : "No data yet.")
      : D.headline(this.range, tot, projects, label);
    return div().pt(16).text_size(17).text_color(t.foreground).child(text);
  }

  s_range({ t }) {
    return h_flex().pt(12).child(this.seg(t, "range", D.RANGES, this.range));
  }

  s_totals({ t, tot }) {
    const part = (name, n, tip) => v_flex().id(`split-${name}`).tooltip(tip).gap(1)
      .child(div().text_size(11).text_color(t.dim).child(name))
      .child(div().text_size(13).text_color(t.muted).child(D.fmtTokens(n)));
    return h_flex().pt(16).gap(28).items_end()
      .child(v_flex().gap(1)
        .child(div().text_size(11).text_color(t.dim).child("Total tokens"))
        .child(div().text_size(30).font_semibold().text_color(t.foreground).child(D.fmtTokens(tot.tokens))))
      .child(part("Input", tot.in, "Fresh input tokens."))
      .child(part("Output", tot.out, "Tokens the model wrote."))
      .child(part("Cache write", tot.cw, "Context written to the prompt cache."))
      .child(part("Cache read", tot.cr, "Context read back from the prompt cache, at a tenth of the input price."))
      .child(div().flex_1())
      .child(v_flex().id("dollars").gap(1).items_end()
        .tooltip(this.report?.priced ? "At API list prices, from ccusage; a subscription isn't billed per token." : "Install ccusage to see dollars at API list prices.")
        .child(div().text_size(11).text_color(t.dim).child("API list prices"))
        .child(div().text_size(20).text_color(t.foreground).child(D.usd(tot.cost))));
  }

  s_bars({ t, buckets, perBucket, color, projects }) {
    const sums = perBucket.map((rs) => rs.reduce((s, r) => s + r.tokens, 0));
    const max = Math.max(1, ...sums), H = 120;
    const top = new Set(projects.slice(0, PALETTE.length).map((p) => p.name));
    const last = buckets.length - 1;
    return v_flex().pt(18).gap(6)
      .child(h_flex().h(H).items_end().gap(buckets.length > 31 ? 1 : 3)
        .children(buckets.map((b, i) => {
          const segs = D.groupBy(perBucket[i], (r) => (top.has(D.projectName(r.project)) ? D.projectName(r.project) : "Other"));
          return v_flex().id(`bar-${i}`).flex_1().min_w(1).h(Math.max(1, Math.round(H * sums[i] / max))).rounded(2).overflow_hidden()
            .bg(sums[i] ? t.border : t.raised).tooltip(`${b.label} · ${D.fmtTokens(sums[i])} tokens`)
            .children(segs.slice().reverse().map((g, j) => div().w_full().flex_none()
              .h(Math.max(1, Math.round(H * g.tokens / max))).bg(g.name === "Other" ? t.dim : color(g.name))));
        })))
      .child(h_flex().justify_between().text_size(11).text_color(t.dim)
        .child(div().child(buckets[0]?.label ?? "")).child(div().child(buckets[Math.floor(last / 2)]?.label ?? ""))
        .child(div().child(buckets[last]?.label ?? "")));
  }

  s_projects({ t, projects, tot, perBucket, color }) {
    if (!projects.length) return null;
    const spark = (name) => perBucket.map((rs) => rs.filter((r) => D.projectName(r.project) === name).reduce((s, r) => s + r.tokens, 0));
    return v_flex()
      .child(this.heading(t, "Projects"))
      .children(projects.slice(0, 12).map((p, i) => this.line(t, `proj-${i}`, {
        dot: color(p.name), name: p.name, sub: `${p.rows.length} session${p.rows.length === 1 ? "" : "s"}`,
        extra: this.sparkline(t, spark(p.name), color(p.name)), tokens: p.tokens, cost: p.cost, share: D.pct(p.tokens, tot.tokens) })));
  }

  s_models({ t, rows, tot }) {
    const ms = D.models(rows);
    if (!ms.length) return null;
    const W = 120;
    return v_flex()
      .child(this.heading(t, "Models"))
      .children(ms.slice(0, 8).map((m, i) => this.line(t, `model-${i}`, {
        dot: t.accent, name: m.name, tokens: m.tokens, cost: m.cost, share: D.pct(m.tokens, tot.tokens),
        extra: div().w(W).h(4).flex_none().rounded(2).bg(t.border)
          .child(div().h(4).rounded(2).bg(t.accent).w(Math.max(2, Math.round(W * m.tokens / (tot.tokens || 1))))) })));
  }

  s_sessions({ t, rows, color }) {
    if (!rows.length) return null;
    const avg = rows.reduce((s, r) => s + r.tokens, 0) / rows.length;
    const big = rows.filter((r) => r.tokens >= avg).sort((a, b) => b.tokens - a.tokens).slice(0, 8);
    return v_flex()
      .child(this.heading(t, "Biggest sessions", div().text_size(11).text_color(t.dim).child("at or over the range's average")))
      .children(big.map((r) => this.line(t, `big-${r.id}`, {
        dot: color(D.projectName(r.project)), name: r.title, sub: [D.projectName(r.project), r.category, r.ticket].filter(Boolean).join(" · "),
        tokens: r.tokens, cost: r.cost, tip: "Right-click to set its category.", onRight: r.id.startsWith("mods-") ? null : this.recatMenu(r) })));
  }

  // Grouped by category, project or feature, then sessions; a session opens to its details and parts.
  s_breakdown({ t, rows, color }) {
    const c = this.report?.categorizer;
    const button = c?.enabled && c.pending ? div().id("categorize").px(10).py(3).rounded(6).text_size(11.5).bg(t.raised).text_color(t.foreground)
      .hover((s) => s.bg(t.hover)).tooltip(`A paid Claude call (${c.model}) per 25 sessions, logged to the ledger. Only titles, folder names, branches and first prompts are sent.`)
      .on_click((_e, cx) => this.refresh(cx, true)).child(`Categorize ${c.pending} with Claude · paid`) : null;
    const out = [this.heading(t, "Breakdown", button), h_flex().pb(6).child(this.seg(t, "group", D.GROUPS, this.group))];
    this.tree(out, rows, this.group === "task" ? [] : [this.group], "b", 0, t, color);
    return v_flex().children(out);
  }

  tree(out, rows, aspects, path, depth, t, color) {
    if (!aspects.length) {
      rows.slice().sort((a, b) => b.tokens - a.tokens).slice(0, 40).forEach((r) => this.session(out, r, path, depth, t, color));
      return;
    }
    const [aspect, ...rest] = aspects;
    for (const g of D.groupBy(rows, D.ASPECTS[aspect])) {
      const key = `${path}/${aspect}:${g.name}`, open = this.open.has(key);
      out.push(this.line(t, key, { dot: aspect === "project" ? color(g.name) : t.border, name: `${open ? "▾" : "▸"} ${g.name}`,
        sub: `${g.rows.length} session${g.rows.length === 1 ? "" : "s"}`, tokens: g.tokens, cost: g.cost, depth, onClick: this.toggle(key) }));
      if (open) this.tree(out, g.rows, rest, key, depth + 1, t, color);
    }
  }

  session(out, r, path, depth, t, color) {
    const key = `${path}/s:${r.id}`, open = this.open.has(key);
    out.push(this.line(t, key, { dot: color(D.projectName(r.project)), name: `${open ? "▾" : "▸"} ${r.title}`,
      sub: [D.projectName(r.project), this.group === "category" ? r.ticket : r.category].filter(Boolean).join(" · "),
      tokens: r.tokens, cost: r.cost, depth, onClick: this.toggle(key), tip: "Click for details; right-click to set its category.",
      onRight: r.id.startsWith("mods-") ? null : this.recatMenu(r) }));
    if (!open) return;
    const info = (id, text) => out.push(div().id(`${key}/${id}`).pl(6 + (depth + 1) * 16 + 18).py(1).text_size(11).text_color(t.dim).child(text));
    info("cat", `Category: ${r.category} — ${why(r.category_source, r.category_reason)}`);
    info("prj", `Project: ${D.projectName(r.project)}${r.folder ? ` (folder ${r.folder})` : ""}${r.context ? ` · context ${r.context}` : ""}`);
    if (r.ticket) info("tkt", `Ticket: ${r.ticket} (named in the title or branch)`);
    info("tok", `Input ${D.fmtTokens(r.in)} · output ${D.fmtTokens(r.out)} · cache write ${D.fmtTokens(r.cw)} · cache read ${D.fmtTokens(r.cr)}`);
    r.parts.slice(0, 8).forEach((p, n) => out.push(this.line(t, `${key}/p${n}`, { dot: t.border, name: p.name,
      sub: p.calls ? `${p.kind} · ${p.calls} call${p.calls === 1 ? "" : "s"}` : p.kind === "main" ? "" : p.kind, tokens: p.tokens, cost: p.cost, depth: depth + 1 })));
  }

  s_history({ t, only, color, tasks, now }) {
    const list = D.historyBuckets(this.grain, this.hist, now).slice(0, this.grain === "day" ? 60 : 26)
      .map((b) => { const rs = D.rows(b.sources, tasks, only); return { ...b, rows: rs, tokens: rs.reduce((s, r) => s + r.tokens, 0), cost: D.total(rs).cost }; });
    const max = Math.max(1, ...list.map((b) => b.tokens)), W = 220;
    const out = [this.heading(t, "History", div().text_size(11).text_color(t.dim).child("kept after Claude Code deletes its transcripts")),
      h_flex().pb(6).child(this.seg(t, "grain", D.GRAINS, this.grain))];
    for (const b of list) {
      const key = `h/${b.key}`, open = this.open.has(key);
      const bar = h_flex().w(W).h(8).flex_none().rounded(2).overflow_hidden().bg(t.raised)
        .children(D.groupBy(b.rows, D.ASPECTS.project).map((g, i) => div().id(`${key}/s${i}`).h(8).flex_none()
          .w(Math.max(1, Math.round(W * g.tokens / max))).bg(color(g.name)).tooltip(`${g.name} · ${D.fmtTokens(g.tokens)}`)));
      out.push(this.line(t, key, { name: `${open ? "▾" : "▸"} ${b.label}`, extra: bar, tokens: b.tokens, cost: b.cost, onClick: this.toggle(key) }));
      if (open) this.tree(out, b.rows, ["category"], key, 1, t, color);
    }
    return v_flex().children(out);
  }

  s_year({ t, only, now }) {
    const y = D.year(this.hist?.daily, only, now);
    const levels = y.weeks.flat().map((d) => d.tokens).filter(Boolean).sort((a, b) => a - b);
    const q = (p) => levels[Math.floor(p * (levels.length - 1))] ?? 0;
    const cut = [q(0.25), q(0.5), q(0.75)];
    const fill = (n) => !n ? t.raised : n <= cut[0] ? 0.3 : n <= cut[1] ? 0.5 : n <= cut[2] ? 0.75 : 1;
    const S = 11, G = 3;
    const months = y.weeks.map((w) => w.find((d) => d.day.endsWith("-01"))?.day ?? null);
    const stat = (name, value) => v_flex().gap(1).child(div().text_size(11).text_color(t.dim).child(name))
      .child(div().text_size(13).text_color(t.foreground).child(value));
    return v_flex()
      .child(this.heading(t, "The year"))
      .child(h_flex().gap(G).pb(4).children(months.map((m, i) => div().w(S).flex_none().whitespace_nowrap().text_size(10).text_color(t.dim)
        .child(m && i < months.length - 2 ? D.monthLabel(m).slice(0, 3) : ""))))
      .child(h_flex().gap(G).items_start().children(y.weeks.map((w, i) => v_flex().gap(G).flex_none().h(7 * S + 6 * G)
        .when(i === 0, (el) => el.justify_end())
        .children(w.map((d) => {
          const f = fill(d.tokens);
          return div().id(`day-${d.day}`).w(S).h(S).rounded(2).bg(typeof f === "number" ? t.accent : f)
            .when(typeof f === "number", (el) => el.opacity(f)).tooltip(`${D.dayLabel(d.day)} · ${D.fmtTokens(d.tokens)} tokens`);
        })))))
      .child(h_flex().pt(12).gap(28)
        .child(stat("Busiest day", y.busiest ? `${D.dayLabel(y.busiest.day)} · ${D.fmtTokens(y.busiest.tokens)}` : "–"))
        .child(stat("Active days", String(y.active)))
        .child(stat("Longest streak", `${y.streak} day${y.streak === 1 ? "" : "s"}`)));
  }
}
