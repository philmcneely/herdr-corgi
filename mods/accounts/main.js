// Accounts: "All · Blue · Red" chips that pick which context (an account, a client, a profile) Herdr shows, and the
// one place that says which space belongs to which context.
// - Config: <app home>/accounts.config.json (config.js). A space's context: a manual choice from this mod's space
//   list, else the first matching rule (folder or git remote), else the view it was created in, else the default.
// - Publishes goto.context and pr-review.contexts from the same data (doc.js), plus accounts.view and accounts.api.
//   Go to, the chat bar, Worktrees, timetrack and PR review read them; this mod reads none of their files.
// - Takes requests on accounts.request: {context, run, at} from Go to and the chat bar (switch the view if needed,
//   then run the commands), and {action: "assign", space, context, at} from its own space list.
// - Commands: accounts.next, accounts.set:<id|all>, accounts.spaces (the space list), accounts.pin:<id|auto> (the
//   shown space, as a click in the space list).
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, agents, machines, run, theme, shared, setShared, props, openOverlay, closeOverlay, notify, appHome,
  readTextFile, writeTextFile, home, exec, checking, nextCommand, placement } from "herdr";
import * as fs from "fs/promises";
import { contextFor, effective, viewFor, nextView, visible, madeNow } from "./rules.js";
import { parseConfig } from "./config.js";
import { buildDocs, ours, VIEW_KEY, REQUEST_KEY } from "./doc.js";

const CONFIG = () => `${appHome()}/accounts.config.json`;
const STATE_DIR = () => `${appHome()}/data/accounts`;
const STATE = () => `${STATE_DIR()}/spaces.json`; // {manual: {space: context}, created: {space: context}}
const view = () => shared(VIEW_KEY) ?? "all";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const put = (k, v) => { if (!same(shared(k), v)) setShared(k, v); };

export default class Accounts extends View {
  init(_props, cx) {
    this.config = parseConfig(null).config;
    this.state = { manual: {}, created: {} };
    this.rule = {};
    this.remotes = new Map(); // folder -> git origin URL, or null
    this.known = new Set(spaces().map((s) => s.id));
    this.loaded = new Set(machines().filter((m) => m.layout === "ready").map((m) => m.name ?? null));
    if (checking()) return; // a check writes nothing
    if (props()?.list) { cx.spawn(async (cx) => { await this.load(); cx.notify(); }); return; } // the space list only draws
    put("accounts.api", { version: 1 });
    try { this.last = JSON.parse(localStorage.getItem("lastPerView") ?? "{}"); } catch { this.last = {}; }
    cx.spawn(async (cx) => { await this.load(); await this.resolve(); cx.notify(); });
    cx.timer.every(5000, (cx) => cx.spawn(async (cx) => { await this.load(); await this.resolve(); cx.notify(); }));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand());
        const ids = Object.keys(this.config.contexts);
        if (c === "next") this.setView(nextView(view(), ids));
        else if (c.startsWith("set:") && (c.slice(4) === "all" || ids.includes(c.slice(4)))) this.setView(c.slice(4));
        else if (c === "spaces") this.openList();
        else if (c.startsWith("pin:")) this.assign(spaces().find((s) => s.active)?.id, c.slice(4) === "auto" ? null : c.slice(4));
        cx.notify();
      }
    });
  }

  // The config and the manual choices, read again every few seconds so an edit applies without a reload.
  async load() {
    const text = await readTextFile(CONFIG()).catch(() => null);
    if (text !== this.configText) {
      this.configText = text;
      const { config, error } = parseConfig(text);
      this.config = config;
      if (error && error !== this.error) notify({ title: "Accounts: config not read", body: error, level: "error" });
      this.error = error;
    }
    try { this.state = { manual: {}, created: {}, ...JSON.parse((await readTextFile(STATE())) ?? "{}") }; } catch {}
  }

  async saveState() {
    const text = JSON.stringify(this.state, null, 2) + "\n";
    try {
      await fs.mkdir(STATE_DIR(), { recursive: true });
      await writeTextFile(STATE(), text, (await readTextFile(STATE())) ?? null);
    } catch (e) { notify({ title: "Accounts: choice not saved", body: String(e), level: "error" }); }
  }

  // Apply the rules to every local space and publish what the other mods read.
  async resolve() {
    const rule = {};
    for (const s of spaces()) {
      if (s.machine) continue; // ponytail: spaces on other machines take manual and created tags only; add remote git lookups if needed
      const folder = s.folder || home();
      if (!this.remotes.has(folder)) {
        const r = await exec("git", ["-C", folder, "remote", "get-url", "origin"]).catch(() => null);
        this.remotes.set(folder, r && r.code === 0 ? r.stdout.trim() : null);
      }
      const c = contextFor(folder, this.remotes.get(folder), this.config.rules, home());
      if (c) rule[s.id] = c;
    }
    this.rule = rule;
    this.publish();
  }

  spaceMap() {
    const fallback = this.config.default;
    return Object.fromEntries(spaces().map((s) => [s.id, effective(s.id, { ...this.state, rule: this.rule }, fallback)]));
  }

  publish() {
    const prev = shared("goto.context");
    const layouts = [...new Set([...(ours.goto(prev) ? prev.layouts ?? [] : []), shared("layout")].filter(Boolean))];
    const { goto, pr } = buildDocs({ config: this.config, spaces: this.spaceMap(), view: view(), layouts, home: home() });
    if (goto || ours.goto(prev)) put("goto.context", goto);
    if (pr || ours.pr(shared("pr-review.contexts"))) put("pr-review.contexts", pr);
  }

  setView(v) {
    const active = spaces().find((s) => s.active);
    const map = this.spaceMap();
    if (active && visible(view(), map[active.id])) this.last = { ...this.last, [view()]: active.id };
    try { localStorage.setItem("lastPerView", JSON.stringify(this.last)); } catch {}
    put(VIEW_KEY, v);
    this.publish();
    // Still shown in the new view: stay. Else back to where you were in that view, else its first space.
    if (!active || visible(v, map[active.id])) return;
    const back = spaces().find((s) => s.id === this.last?.[v] && visible(v, map[s.id]));
    const next = back ?? spaces().find((s) => visible(v, map[s.id]));
    if (next) run("space.select", { id: next.id });
  }

  // A new space belongs to the view it was made in, from its first frame; a rule or a manual choice still wins.
  tagNew(cx) {
    const fresh = madeNow(spaces(), machines(), this.known, this.loaded);
    if (!fresh.length) return;
    if (view() !== "all") {
      for (const id of fresh) this.state.created[id] = view();
      cx.spawn(async () => this.saveState());
    }
    cx.spawn(async (cx) => { await this.resolve(); cx.notify(); });
  }

  // Requests from Go to, the chat bar and the space list, once each, outside render.
  takeRequest(cx) {
    const req = shared(REQUEST_KEY);
    // A request left in shared state by an earlier session (older than 5 s at the first render) is dropped.
    if (!req || !(req.at > (this.reqAt ?? Date.now() - 5000))) return;
    this.reqAt = req.at;
    cx.timer.after(0, (cx) => {
      setShared(REQUEST_KEY, null);
      const ids = Object.keys(this.config.contexts);
      if (req.action === "assign") return this.assign(req.space, req.context);
      const v = viewFor(req.context, view(), (req.run ?? []).some(([name]) => name === "space.new"), ids);
      if (v) this.setView(v);
      for (const [name, args] of req.run ?? []) run(name, args ?? {});
    });
  }

  // Pin a space to a context, or drop the pin (context null or unknown): the rules decide again.
  assign(space, context) {
    if (!space) return;
    if (context && context in this.config.contexts) this.state.manual[space] = context;
    else delete this.state.manual[space];
    this.publish();
    this.saveState();
  }

  openList() {
    openOverlay({ mod: "accounts", kind: "popup", width: 320, height: Math.min(64 + spaces().length * 34, 420), props: { list: true } });
  }

  // The space list (props {list: true}): every space with its context; a click on a chip pins it, Auto drops the pin.
  list(t) {
    const hook = shared("goto.context");
    const ids = Object.keys(hook?.labels ?? {});
    const manual = this.state.manual;
    const assign = (space, context) => {
      setShared(REQUEST_KEY, { action: "assign", space, context, from: "accounts", at: Date.now() });
      this.state.manual = { ...manual }; if (context) this.state.manual[space] = context; else delete this.state.manual[space];
    };
    const chip = (id, label, color, on, click, tip) => h_flex().id(id).h(22).px(8).gap(5).items_center().rounded(6).text_size(12)
      .bg(on ? t.selected : t.popover).text_color(on ? t.foreground : t.muted).hover((s) => s.text_color(t.foreground))
      .tooltip(tip).on_click(click)
      .when(Boolean(color), (el) => el.child(div().size(7).rounded_full().bg(t[color] ?? color)))
      .child(label);
    const rows = spaces().map((s) => {
      const pinned = manual[s.id] ?? null, eff = hook?.spaces?.[s.id] ?? null;
      return h_flex().id(`row-${s.id}`).h(30).px(8).gap(6).items_center().rounded(6).hover((st) => st.bg(t.hover))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); assign(s.id, null); })
        .child(div().flex_1().truncate().text_size(13).text_color(t.foreground).child(s.name))
        .children(ids.map((id) => chip(`pick-${s.id}-${id}`, hook.labels[id], hook.colors?.[id], eff === id,
          () => assign(s.id, id), `Pin "${s.name}" to ${hook.labels[id]}.`)))
        .child(chip(`auto-${s.id}`, "Auto", null, !pinned, () => assign(s.id, null), "Let the rules decide (right-click the row does the same)."));
    });
    return v_flex().size_full().p(6).gap(2).bg(t.popover)
      .child(div().px(8).py(4).text_size(11.5).text_color(t.dim).child(ids.length ? "Which account each space belongs to" : "No accounts yet: add contexts to accounts.config.json."))
      .child(v_flex().id("rows").flex_1().overflow_y_scrollbar().gap(2).children(rows));
  }

  render(cx) {
    const t = theme();
    if (props()?.list) return this.list(t);
    this.tagNew(cx);
    this.takeRequest(cx);
    const ids = Object.keys(this.config.contexts);
    const cur = view();
    const map = this.spaceMap();
    // A hidden context with an agent waiting for you shows a dot, so nothing waits unseen.
    const waiting = new Set(agents().filter((a) => a.status === "blocked").map((a) => map[a.space]));
    const vertical = placement()?.vertical ?? false;
    const chip = (id, label, color, tip) => {
      const alarm = id !== "all" && cur !== "all" && id !== cur && waiting.has(id);
      return h_flex().id(`view-${id}`).h(22).px(8).gap(5).flex_none().items_center().rounded(6).text_size(12)
        .bg(cur === id ? t.selected : t.surface).text_color(alarm ? t.blocked : cur === id ? t.foreground : t.muted)
        .hover((s) => s.text_color(t.foreground)).tooltip(tip).accessibility_label(tip)
        .on_click(() => this.setView(id))
        .when(Boolean(color), (el) => el.child(div().size(7).rounded_full().bg(t[color] ?? color)))
        .child(label)
        .when(alarm, (el) => el.child(div().id(`alarm-${id}`).size(6).rounded_full().bg(t.blocked).tooltip("An agent here is waiting for you.")));
    };
    const chips = ids.length
      ? [chip("all", "All", null, "Show the spaces and agents of every account."),
        ...ids.map((id) => chip(id, this.config.contexts[id].label, this.config.contexts[id].color, `Show only ${this.config.contexts[id].label}.`))]
      : [div().px(8).text_size(12).text_color(t.dim).tooltip("Add contexts to accounts.config.json in Herdr's app home.").child("No accounts set up")];
    return (vertical ? v_flex() : h_flex()).id("accounts").p(2).gap(2).items_center().rounded(8).bg(t.surface)
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.openList(); })
      .tooltip("Right-click: which account each space belongs to.")
      .children(chips);
  }
}
