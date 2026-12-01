// Chat bar: a box per agent that needs you (blocked), finished-and-unseen agents as round heads.
// Answer from any layout: numbered choices as buttons (hc keys), a reply field (hc send),
// the live terminal in a window, or go to its pane. Floats bottom-right through the layouts'
// "floating" lists; renders nothing (so the float hides) when nobody waits.
// Screens are read (hc read, ~0.4 s) only for open blocked boxes: on a status change or open, then again every 5 s
// and after an answer from here, because an agent stays blocked while a prompt with several questions moves on.
// Claude Code agents shown here get task-list progress and "now doing" (progress.py, every 5 s at most),
// unless a provider already publishes them. Working agents with a task list wait as small ringed heads.
// Other mods plug in through shared state only (PROVIDERS.md): chatbar.request, chatbar.agents.<provider>,
// the "goto.context" hook, and Go to's items.
// "Later" folds a bubble into a compact reminder that you owe the agent an answer (owed.js): kept in localStorage
// across restarts, published as "chatbar.owed", cleared when you reply, type in its terminal, or it works again.

import { View, div, image, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, spaces, panes, terminals, focused, shared, setShared, theme, run, hc, exec, appHome, openOverlay, notify, settings, nextCommand, checking } from "herdr";
import { parseScreen, nextScreen, paragraphs, codey } from "./screen.js";
import { API_VERSION, mergeProviders, infoFor, goTo, readRequest, gotoItems, progressLine, publishDelay, alias } from "./plugins.js";
import { identity, markOwed, clearOwed, settleOwed, owedShared, watchTyping, readOwed } from "./owed.js";

const MAX_OPEN = 3, MAX_BUSY = 4, W = 360, LINE = 18;
// Option rows (26 px and a 2 px gap), and the body's height cap: past it the options scroll, not the question.
const ROW = 28, MAX_BODY = 560, QLINE = 21; // QLINE: a 13 px UI-font line
const MOTION = { duration: 180, easing: "ease-out" };
const STATUS = { blocked: "needs you", done: "finished", working: "working", idle: "idle" };

// Closed boxes, by the status they were closed in; shared so every layout's copy agrees.
const closedMap = () => shared("chatbar.closed") ?? {};
// Owed answers, from localStorage: every copy of the bar (one per layout) shares it, and it survives a restart.
const owedMap = () => { try { return readOwed(localStorage.getItem("owed")); } catch { return {}; } };

function ago(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}


function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

const isClaude = (a) => /claude/i.test(a.app ?? a.program?.name ?? "");

// A ring as a stroked polyline in % of its box (paint_path), from 12 o'clock clockwise.
function ringPath(frac, width, size) {
  const r = 50 - (50 * width) / size, n = Math.max(2, Math.round(48 * frac) + 1);
  const pts = Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * frac * i) / (n - 1);
    return [`${50 + r * Math.sin(a)}%`, `${50 - r * Math.cos(a)}%`];
  });
  return PathBuilder.stroke(width).add_polygon(pts, frac >= 1).build();
}

// done/total as a ring: the track, then the part done.
function ring(size, frac, track, fill, width = 2.5) {
  const layer = (f, c) => window.paint_path(ringPath(f, width, size), c).absolute().top(0).left(0).size_full();
  return div().relative().size(size).flex_none().child(layer(1, track)).when(frac > 0, (el) => el.child(layer(Math.min(frac, 1), fill)));
}

export default class Chatbar extends View {
  init(_props, cx) {
    // Others detect the contract here (pr-review hands drafts over only when it is set).
    if (shared("chatbar.api")?.version !== API_VERSION) setShared("chatbar.api", { version: API_VERSION });
    const p = shared("goto.providers") ?? [];
    if (!p.includes("chatbar")) setShared("goto.providers", [...p, "chatbar"]);
    this.since = {};          // address -> { status, at }: when it started waiting
    this.screens = {};        // address -> parsed screen for its current status ({ loading } while read)
    this.min = new Set();     // boxes folded to their header
    this.picked = [];         // opened from a head, newest first
    this.grown = new Set();   // boxes past their open flip (native height transition)
    this.reads = 0;
    this.asked = new Set();   // opened by a chatbar.request: shown whatever their status, until closed
    this.drafts = {};         // address -> {text, append} for its reply field, from a "draft" request
    this.progress = {};       // address -> {done, total, eta, doing} from progress.py, for agents no provider covers
    // One input per open slot, made here (InputState needs init); owner[i] is the address it types to.
    this.owner = Array(MAX_OPEN).fill(null);
    this.inputs = this.owner.map((_, i) => {
      const s = InputState.new({ placeholder: "Reply…" });
      s.on("submit", (_e, cx) => this.reply(i, cx));
      return s;
    });
    // `herdr-app check` runs init and the first render for real: there the bar starts no timer, reads no screen
    // (hc) and starts no progress.py.
    this.dry = checking();
    if (this.dry) return;
    // Data only: the "waiting 5m" labels, and progress for the agents shown (poll skips when there are none).
    cx.timer.every(30000, (cx) => cx.notify());
    cx.timer.every(5000, (cx) => { this.poll(cx); for (const x of this.live ?? []) this.reread(x, cx); this.watchTyping(cx); });
    // keys.json "chatbar.mic": dictate into the front bubble (chatbar.mic:<address>: into that agent's).
    // "chatbar.later": answer the front bubble later (chatbar.later:<address>: that agent).
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand());
        if (c === "mic" || c.startsWith("mic:")) this.dictate(c.slice(4) || this.front);
        if (c === "later" || c.startsWith("later:")) this.later(c.slice(6) || this.front);
        cx.notify();
      }
    });
  }

  // Removed or closed: what the bar announces goes with it, so pr-review falls back to its own window and Go to stops
  // offering "Reply to". Another copy that still runs announces them again on its next render.
  async close() {
    setShared("chatbar.api", null);
    setShared("goto.items.chatbar", null);
    setShared("chatbar.owed", null);
  }

  // Keep the marks and tell other mods ("chatbar.owed"). Outside render: setting shared state re-renders every mod.
  saveOwed(marks) {
    if (this.dry) return;
    try { localStorage.setItem("owed", JSON.stringify(marks)); } catch {}
    const pub = owedShared(marks);
    if (JSON.stringify(pub) !== JSON.stringify(shared("chatbar.owed") ?? {})) setShared("chatbar.owed", pub);
  }

  // "Later": fold the bubble into the compact owed state until you answer.
  later(addr) {
    const a = agents().find((x) => x.address === addr);
    const id = identity(terminals().find((x) => x.address === addr));
    if (!a || !id || a.status === "working") return;
    this.saveOwed(markOwed(owedMap(), addr, id, Date.now()));
    this.picked = this.picked.filter((x) => x !== addr);
    this.asked.delete(addr);
  }

  // You typed in the terminal of an owed agent you focused (here, or in "Open terminal"): its screen changed.
  watchTyping(cx) {
    const f = focused()?.terminal;
    if (!f || !(f in owedMap())) { this.typedBase = null; return; }
    if (this.typing) return;
    this.typing = true;
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["read", f, "--json"]);
        if (r.code === 0) {
          const w = watchTyping(this.typedBase, f, JSON.parse(r.stdout).text ?? "");
          this.typedBase = w.base;
          if (w.typed) { this.saveOwed(clearOwed(owedMap(), f)); cx.notify(); }
        }
      } catch {}
      this.typing = false;
    });
  }

  // Task-list progress and "now doing" for this.want ({address, pid, cwd, session}), outside render.
  poll(cx) {
    if (this.dry || !this.want?.length || this.polling) return;
    this.polling = true;
    const want = this.want;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("python3", [`${appHome()}/mods/chatbar/progress.py`, JSON.stringify(want)], { timeout: 15000 });
        const out = r.stdout.trim();
        if (r.code === 0 && out && out !== this.lastProgress) {
          this.lastProgress = out;
          this.progress = JSON.parse(out);
          cx.notify();
        }
      } catch {}
      this.polling = false;
    });
  }

  // A provider's progress and "now doing" win over the bar's own read.
  progressOf(address) {
    const i = this.info.get(address) ?? {}, own = this.progress[address] ?? {};
    const p = i.progress ?? (own.total ? own : null);
    return { done: p?.done ?? 0, total: p?.total ?? 0, eta: p?.eta ?? null, doing: i.doing ?? own.doing ?? null };
  }

  read(address, cx, retry = false) {
    if (this.dry) return;
    const id = ++this.reads;
    this.screens[address] = { loading: id, lines: [], options: [] };
    cx.spawn(async (cx) => {
      let next;
      try {
        const r = await hc(["read", address, "--json"]);
        next = r.code === 0 ? parseScreen(JSON.parse(r.stdout).text ?? "") : { lines: [], options: [], error: (r.stderr || r.stdout).trim() };
      } catch (e) {
        next = { lines: [], options: [], error: String(e) };
      }
      // Dropped when the status moved on (or another read started) meanwhile.
      if (this.screens[address]?.loading !== id) return;
      // The status can arrive before the prompt is drawn: an empty screen is read once more, a second later.
      if (!retry && !next.error && !next.lines.length && !next.options.length) {
        return cx.timer.after(1000, (cx) => { if (this.screens[address]?.loading === id) this.read(address, cx, true); });
      }
      this.screens[address] = next;
      cx.notify();
    });
  }

  // The screen of an open blocked box, read again without the "Reading the screen…" note: the box changes only when
  // the screen did (screen.js nextScreen).
  reread(address, cx) {
    const cached = this.screens[address];
    if (!cached || cached.loading || cached.rereading) return;
    cached.rereading = true;
    cx.spawn(async (cx) => {
      let read;
      try {
        const r = await hc(["read", address, "--json"]);
        read = r.code === 0 ? parseScreen(JSON.parse(r.stdout).text ?? "") : { lines: [], options: [], error: true };
      } catch { read = { lines: [], options: [], error: true }; }
      if (this.screens[address] !== cached) return; // the status moved on, or the box was opened again, meanwhile
      cached.rereading = false;
      const next = nextScreen(cached, read);
      if (next !== cached) { this.screens[address] = next; cx.notify(); }
    });
  }

  // Always by address: the box's own agent, never the focused terminal.
  send(address, args, what, cx) {
    if (this.screens[address]) this.screens[address].sent = what;
    cx.notify();
    cx.spawn(async (cx) => {
      let r;
      try { r = await hc(args); } catch (e) { r = { code: 1, stderr: String(e), stdout: "" }; }
      if (r.code !== 0) {
        notify({ title: `Couldn't send to ${address}`, body: (r.stderr || r.stdout).trim().slice(0, 200), level: "error" });
        if (this.screens[address]) this.screens[address].sent = null;
      } else {
        this.saveOwed(clearOwed(owedMap(), address)); // answered: owed no more
        cx.timer.after(700, (cx) => this.reread(address, cx)); // what the answer led to: the next question, if any
      }
      cx.notify();
    });
  }

  reply(slot, cx) {
    const address = this.owner[slot];
    const text = this.inputs[slot].value().trim();
    const a = agents().find((x) => x.address === address);
    if (!a || !text) return;
    this.inputs[slot].set_value("");
    // A blocked program refuses plain sends; --force types into its dialog, as asked.
    this.send(address, ["send", ...(a.status === "blocked" ? ["--force"] : []), "--", address, text], `“${text}”`, cx);
  }

  open(address) {
    this.min.delete(address);
    this.picked = [address, ...this.picked.filter((x) => x !== address)];
    delete this.screens[address];
  }

  closeBox(a) {
    setShared("chatbar.closed", { ...closedMap(), [a.address]: a.status });
    this.picked = this.picked.filter((x) => x !== a.address);
    this.asked.delete(a.address);
  }

  // Another mod asks for a bubble: open it (and fill its reply field) once, then clear the key so the same ask works again.
  // Outside render: setting shared state re-renders every mod.
  take(cx) {
    const req = shared("chatbar.request");
    if (!req || this.taking) return;
    this.taking = true;
    cx.timer.after(0, (cx) => {
      this.taking = false;
      setShared("chatbar.request", null);
      const r = readRequest(req);
      if (!r) return;
      if (r.terminal in closedMap()) {
        const { [r.terminal]: _gone, ...closed } = closedMap();
        setShared("chatbar.closed", closed);
      }
      this.asked.add(r.terminal);
      if (r.text != null) this.drafts[r.terminal] = { text: r.text, append: r.append };
      this.open(r.terminal);
      cx.notify();
    });
  }

  // Agent info from the providers and the context hook, for every agent once per render.
  infos(all) {
    const extra = mergeProviders(shared("chatbar.providers"), (name) => shared(`chatbar.agents.${name}`));
    const hook = shared("goto.context") ?? null;
    return { hook, info: new Map(all.map((a) => [a.address, infoFor(a, extra[a.address], hook)])) };
  }

  publishGoto(all, info, cx) {
    const items = gotoItems(all.map((a) => ({ a, info: info.get(a.address) })));
    const json = JSON.stringify(items);
    if (json === this.lastItems) return;
    this.lastItems = json;
    this.gotoList = items;
    if (this.publishing) return; // the scheduled write takes the newest list
    this.publishing = true;
    // Outside render, and held back while the list keeps changing (publishDelay): a write re-renders every mod.
    cx.timer.after(publishDelay(this.publishedAt, Date.now()), () => {
      this.publishing = false;
      this.publishedAt = Date.now();
      if (JSON.stringify(this.gotoList) !== JSON.stringify(shared("goto.items.chatbar"))) setShared("goto.items.chatbar", this.gotoList);
    });
  }

  openTerminal(address) {
    openOverlay({
      kind: "window", key: `chatbar-${address}`, width: 780, height: 480,
      layout: { type: "column", children: [
        { type: "block", size: { px: 30 }, content: { mod: "peek", props: { terminal: address } } },
        { type: "block", content: { terminal: address } },
      ] },
    });
  }

  render(cx) {
    const t = theme();
    const now = Date.now();
    const all = agents();
    this.take(cx);
    if (shared("chatbar.api")?.version !== API_VERSION && !this.announcing) {
      this.announcing = true;
      cx.timer.after(0, () => { this.announcing = false; setShared("chatbar.api", { version: API_VERSION }); });
    }
    if (!shared("goto.items.chatbar")) this.lastItems = null;
    const { hook, info } = this.infos(all);
    this.info = info;
    this.hook = hook;
    this.publishGoto(all, info, cx);
    const tabs = new Map(spaces().flatMap((s) => s.tabs.map((tb) => [tb.id, tb])));

    // A status change starts the wait clock again and drops the cached screen.
    for (const a of all) {
      const prev = this.since[a.address];
      if (prev?.status === a.status) continue;
      let at = now;
      if (!prev) { const c = tabs.get(a.tab)?.changed_at; if (c) at = c < 1e12 ? c * 1000 : c; }
      this.since[a.address] = { status: a.status, at };
      delete this.screens[a.address];
    }

    // A closed box comes back once its agent's status changes.
    const closed = closedMap();
    const stale = Object.keys(closed).filter((k) => all.find((a) => a.address === k)?.status !== closed[k]);
    if (stale.length) {
      const next = { ...closed };
      for (const k of stale) delete next[k];
      setShared("chatbar.closed", next);
    }

    // Owed answers: drop the marks that served (it works again, another program in its terminal), keep the rest.
    const stored = owedMap(), owed = settleOwed(stored, terminals(), all);
    if ((owed !== stored || JSON.stringify(owedShared(owed)) !== JSON.stringify(shared("chatbar.owed") ?? {})) && !this.settling && !this.dry) {
      this.settling = true;
      cx.timer.after(0, () => { this.settling = false; this.saveOwed(settleOwed(owedMap(), terminals(), agents())); });
    }

    // Agents already on screen (any pane of the shown tab, or the focused one) get no box: you can see them.
    const shownTab = spaces().find((s) => s.active)?.tabs?.find((tb) => tb.active)?.id;
    const onScreen = new Set(panes().filter((p) => p.tab === shownTab && p.terminal).map((p) => p.terminal));
    const focusedT = focused()?.terminal;
    for (const x of this.asked) if (!all.some((a) => a.address === x)) this.asked.delete(x);
    const waiting = all.filter((a) => this.asked.has(a.address) || ((a.status === "blocked" || a.status === "done" || a.address in owed)
      && closed[a.address] !== a.status && !onScreen.has(a.address) && a.address !== focusedT));
    const byAddr = new Map(waiting.map((a) => [a.address, a]));
    this.picked = this.picked.filter((x) => byAddr.has(x));
    const at = (a) => this.since[a.address]?.at ?? now;
    // Owed agents never open by themselves: they wait folded until you click them.
    const blocked = waiting.filter((a) => a.status === "blocked" && !(a.address in owed) && !this.picked.includes(a.address)).sort((x, y) => at(x) - at(y));
    const open = [...this.picked.map((x) => byAddr.get(x)), ...blocked].slice(0, MAX_OPEN);
    const openSet = new Set(open.map((a) => a.address));
    this.front = open[0]?.address ?? null;
    const folded = waiting.filter((a) => a.address in owed && !openSet.has(a.address)).sort((x, y) => owed[x.address].at - owed[y.address].at);
    const heads = waiting.filter((a) => !openSet.has(a.address) && !(a.address in owed))
      .sort((x, y) => (x.status === y.status ? at(y) - at(x) : x.status === "blocked" ? -1 : 1));

    // Progress: Claude Code agents shown here, or working out of sight, that no provider covers.
    const offScreen = all.filter((a) => isClaude(a) && (byAddr.has(a.address)
      || (a.status === "working" && !onScreen.has(a.address) && a.address !== focusedT)));
    const pids = new Map(terminals().map((x) => [x.address, x.pid ?? null]));
    const cwds = new Map(panes().filter((p) => p.terminal).map((p) => [p.terminal, p.cwd]));
    const want = offScreen.filter((a) => !info.get(a.address).progress && !info.get(a.address).doing)
      .map((a) => ({ address: a.address, pid: pids.get(a.address) ?? null, cwd: cwds.get(a.address) ?? null, session: info.get(a.address).session }));
    const wantKey = JSON.stringify(want);
    if (wantKey !== this.wantKey) { this.wantKey = wantKey; this.want = want; this.poll(cx); }
    // Working agents with a task list: small ringed heads, newest change first. Without a list a ring says nothing.
    const busy = offScreen.filter((a) => a.status === "working" && !byAddr.has(a.address) && this.progressOf(a.address).total > 0)
      .sort((x, y) => at(y) - at(x)).slice(0, MAX_BUSY);

    // Inputs follow their agent; a freed one is cleared before another agent gets it.
    this.owner.forEach((addr, i) => {
      if (addr && !openSet.has(addr)) { this.owner[i] = null; this.inputs[i].set_value(""); }
    });
    for (const a of open) if (!this.owner.includes(a.address)) this.owner[this.owner.indexOf(null)] = a.address;
    for (const [addr, d] of Object.entries(this.drafts)) {
      const slot = this.owner.indexOf(addr);
      if (slot < 0) continue;
      const cur = this.inputs[slot].value().trim();
      this.inputs[slot].set_value(d.append && cur ? `${cur} ${d.text}` : d.text);
      delete this.drafts[addr];
    }
    for (const x of this.grown) if (!openSet.has(x)) this.grown.delete(x);

    this.live = open.filter((a) => a.status === "blocked" && !this.min.has(a.address)).map((a) => a.address); // the screens to keep current
    for (const x of this.live) if (!this.screens[x]) this.read(x, cx);
    // New boxes mount folded and grow one flip later; GPUI animates the height natively.
    // ponytail: a one-shot flip, not an animation timer.
    if (open.some((a) => !this.grown.has(a.address)) && !this.flipping) {
      this.flipping = true;
      cx.timer.after(30, (cx) => {
        this.flipping = false;
        for (const x of this.owner) if (x) this.grown.add(x);
        cx.notify();
      });
    }

    this.owed = owed;
    if (!open.length && !heads.length && !busy.length && !folded.length) return div();
    return h_flex().id("chatbar").items_end().gap(10).px(4)
      .when(busy.length > 0, (el) => el.child(h_flex().gap(4).pb(9).items_center().children(busy.map((a) => this.head(t, a, true)))))
      .when(heads.length > 0, (el) => el.child(h_flex().gap(6).pb(4).items_center().children(heads.map((a) => this.head(t, a)))))
      .when(folded.length > 0, (el) => el.child(v_flex().gap(6).children(folded.map((a) => this.owedBox(t, a, now)))))
      // Right to left: the first box sits at the corner.
      .children([...open].reverse().map((a) => this.box(t, a, now)));
  }

  // What is drawn for title, space and tag: made-up names while shared "names.hidden" is on (a screen share).
  names(a, acc) {
    const h = shared("names.hidden") === true;
    return h ? { title: alias("title", acc.title), space: alias("space", a.space_name), tag: alias("tag", acc.label) }
      : { title: acc.title, space: a.space_name, tag: acc.label };
  }

  // Owed, folded: one compact line. Click opens the bubble (still owed); ✕ forgets the mark.
  owedBox(t, a, now) {
    const addr = a.address, acc = this.info.get(addr), n = this.names(a, acc);
    return h_flex().id(`owed-${addr}`).w(240).h(36).px(10).gap(8).items_center().rounded(10).overflow_hidden()
      .border_1().border_color(t.border).bg(t.popover).opacity(acc.hidden ? 0.5 : 1)
      .child(h_flex().id(`owed-open-${addr}`).flex_1().min_w(0).gap(8).items_center().cursor_pointer()
        .tooltip(`You owe ${n.title} an answer. Click to open it.`).accessibility_label(`Open chat with ${n.title}, answer owed`)
        .on_click((_e, cx) => { this.open(addr); cx.notify(); })
        .child(div().size(8).flex_none().rounded_full().bg(t[a.status] ?? t.done))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(n.title))
        .child(div().flex_none().text_size(12).text_color(t.muted).child(`owed ${ago(now - this.owed[addr].at)}`)))
      .child(div().id(`owed-x-${addr}`).w(24).h(24).flex_none().rounded(6).flex().items_center().justify_center()
        .text_size(13).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip("Forget it: you don't owe it an answer").accessibility_label("Forget the owed answer")
        .on_click((_e, cx) => { this.saveOwed(clearOwed(owedMap(), addr)); cx.notify(); }).child("✕"));
  }

  // The context's colour (a theme colour name or #hex), else the accent.
  tint(t, info) {
    return info.color ? t[info.color] ?? info.color : t.accent;
  }

  // small: a working agent with a task list (28 px, opens as an asked bubble). A task list draws the ring
  // in place of the status border.
  head(t, a, small = false) {
    const acc = this.info.get(a.address), n = this.names(a, acc);
    const color = this.tint(t, acc);
    const p = this.progressOf(a.address);
    const size = small ? 28 : 38;
    const pic = icon(a.program, small ? 14 : 18, t.foreground);
    return div().id(`head-${a.address}`).relative().size(size).flex_none().rounded_full()
      .bg(t.raised).when(!p.total, (el) => el.border_2().border_color(t[a.status] ?? t.done))
      .flex().items_center().justify_center().cursor_pointer().accessibility_label(`Open chat with ${n.title}`).opacity(acc.hidden ? 0.45 : 1)
      .hover((s) => s.bg(t.hover))
      .tooltip([n.title, n.space, n.tag, STATUS[a.status] ?? a.status, progressLine(p),
        a.status === "working" ? p.doing : null].filter(Boolean).join(" · "))
      .on_click((_e, cx) => { if (small) this.asked.add(a.address); this.open(a.address); cx.notify(); })
      .child(pic ?? div().text_size(small ? 12 : 14).font_semibold().text_color(t.foreground).child(n.title.slice(0, 1).toUpperCase()))
      .when(p.total > 0, (el) => el.child(ring(size, p.done / p.total, t.border, t[a.status] ?? t.done).absolute().top(0).left(0)))
      .child(div().absolute().right(-2).bottom(-2).size(small ? 10 : 12).rounded_full().border_2().border_color(t.background).bg(color));
  }

  box(t, a, now) {
    const addr = a.address;
    const acc = this.info.get(addr), n = this.names(a, acc);
    const color = this.tint(t, acc);
    const min = this.min.has(addr);
    const grown = !min && this.grown.has(addr);
    const blocked = a.status === "blocked";
    const screen = this.screens[addr];
    const slot = this.owner.indexOf(addr);
    const waited = ago(now - (this.since[addr]?.at ?? now));
    const mono = settings().font_family ?? "JetBrains Mono";
    const p = this.progressOf(addr);

    const hdrBtn = (id, label, tip, fn) => div().id(id).w(24).h(24).flex_none().rounded(6)
      .flex().items_center().justify_center().text_size(13).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).accessibility_label(tip).on_click(fn).child(label);
    const toggle = (_e, cx) => {
      if (min) { this.min.delete(addr); delete this.screens[addr]; } else this.min.add(addr);
      cx.notify();
    };

    // One calm line: status dot (or the task ring), title, then space, tag and wait as secondary text. A context's
    // colour (work, personal) stays as the line under the header.
    const header = h_flex().h(36).px(10).gap(8).items_center().border_b_1().border_color(t.border)
      .when(Boolean(acc.color), (el) => el.border_b_2().border_color(color))
      .child(h_flex().id(`hd-${addr}`).flex_1().min_w(0).gap(8).items_center().cursor_pointer().tooltip(min ? "Open this chat." : "Minimize this chat.")
        .on_click(toggle)
        .child(p.total > 0
          ? div().id(`ring-${addr}`).flex_none().tooltip(progressLine(p)).child(ring(14, p.done / p.total, t.border, t[a.status] ?? t.done, 2.5))
          : div().id(`dot-${addr}`).size(8).flex_none().rounded_full().tooltip(`Agent status: ${a.status}.`).accessibility_label(`Agent status: ${a.status}`).bg(t[a.status] ?? t.done))
        .child(div().flex_none().max_w(200).truncate().text_size(13).font_semibold().text_color(t.foreground).child(n.title))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted)
          .child([n.space, n.tag, addr in this.owed ? `owed ${ago(now - this.owed[addr].at)}` : null, blocked ? `waiting ${waited}` : a.status === "done" ? `done ${waited} ago` : `${a.status} ${waited}`,
            progressLine(p)].filter(Boolean).join(" · "))))
      .child(hdrBtn(`min-${addr}`, min ? "▴" : "▾", min ? "Open" : "Minimize", toggle))
      .child(hdrBtn(`x-${addr}`, "✕", "Close until its status changes", (_e, cx) => { this.closeBox(a); cx.notify(); }));

    // "Type something." and "Chat about this" only open Claude Code's own input: the reply field does that.
    const options = blocked ? (screen?.options ?? []).filter((o) => !o.free) : [];
    // A permission card says it all; a plan card keeps the plan's lines above it.
    const card = blocked ? screen?.card ?? null : null;
    const lines = card?.kind === "permission" ? [] : paragraphs(screen?.lines ?? []);
    const heading = blocked && card?.kind !== "permission" ? screen?.header ?? null : null;
    const note = a.status === "done" ? "Finished. Reply to give it its next task."
      : a.status === "working" ? (p.doing ? `Working: ${p.doing}. A reply goes in as its next message.` : "Working. A reply goes in as its next message.")
      : !blocked ? "Idle. Reply to give it a task."
      : screen?.loading ? "Reading the screen…"
      : screen?.error ? `Couldn't read the screen: ${screen.error}`
      : card?.kind === "permission" ? null
      : !lines.length && !options.length ? "Waiting for you." : null;
    // Wrapped lines, roughly: UI-font prose ~50 characters a line at 360 px, monospace ~42.
    const wraps = (text, per) => (text ?? "").split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / per)), 0);
    const cardH = card ? 8 + 20 + (card.snippet ? 12 + wraps(card.snippet, 42) * 17 : 0) + (card.note ? 4 + wraps(card.note, 50) * 17 : 0) : 0;
    const questionH = note ? 16 + LINE : card?.kind === "permission" ? 0
      : 16 + (heading ? 20 : 0) + Math.max(2, lines.reduce((n, l) => n + wraps(l, codey(l) ? 42 : 50), 0)) * QLINE;
    // Explicit heights so open/minimize animates. The question gets what it needs; when the body would pass MAX_BODY
    // the options give way first (down to three rows, then they scroll), then the question scrolls.
    const fixedH = cardH + (options.length ? 8 : 0) + (screen?.sent ? 22 : 0) + 44 + 36;
    const optsH = options.length * ROW, room = MAX_BODY - fixedH;
    const shownH = Math.min(questionH, Math.max(QLINE * 3, room - Math.min(optsH, 3 * ROW)));
    const listH = Math.max(Math.min(optsH, ROW * 2), Math.min(optsH, room - shownH));
    const bodyH = shownH + listH + fixedH;

    const screenEl = v_flex().id(`scr-${addr}`).flex_1().min_h(0).overflow_y_scrollbar().px(12).py(8)
      .bg(t.background).text_size(13)
      .when(Boolean(note), (el) => el.text_color(t.muted).child(note))
      .when(!note && Boolean(heading), (el) => el.child(div().pb(4).text_size(11.5).font_semibold().text_color(t.muted).truncate().child(heading)))
      .when(!note, (el) => el.text_color(t.foreground)
        .children(lines.map((l) => codey(l) ? div().font_family(mono).text_size(12).whitespace_normal().child(l) : div().whitespace_normal().child(l || " "))));

    const body = v_flex().id(`body-${addr}`).w_full().overflow_hidden()
      .h(grown ? bodyH : 0).opacity(grown ? 1 : 0)
      .transition("height", MOTION).transition("opacity", MOTION)
      .when(shownH > 0, (el) => el.child(screenEl))
      .when(Boolean(card), (el) => el.child(v_flex().px(10).pt(8).gap(4)
        .child(div().text_size(13).font_semibold().text_color(t.foreground).child(card.title))
        .when(Boolean(card.snippet), (el) => el.child(div().px(8).py(5).rounded(6).bg(t.background).border_1().border_color(t.border)
          .font_family(mono).text_size(12).text_color(t.foreground).children(card.snippet.split("\n").map((l) => div().whitespace_normal().child(l)))))
        .when(Boolean(card.note), (el) => el.child(div().whitespace_normal().text_size(12).text_color(t.muted).child(card.note)))))
      // The margin sits on a wrapper: on the scroll element itself it lands inside the scrolled area.
      .when(options.length > 0, (el) => el.child(div().flex_none().pt(8).child(v_flex().id(`opts-${addr}`).h(listH).px(8).gap(2).overflow_y_scrollbar()
        .children(options.map((o) =>
          h_flex().id(`opt-${addr}-${o.key}`).h(26).flex_none().pl(4).pr(10).gap(6).items_center().rounded(6)
            .border_1().border_color(o.recommended ? t.accent : t.border).when(Boolean(o.recommended), (el) => el.bg(t.raised))
            .text_size(12.5).text_color(t.foreground).cursor_pointer()
            .hover((s) => s.bg(t.hover).border_color(t.accent)).tooltip(`Answer the agent with option ${o.key}.`)
            .on_click((_e, cx) => this.send(addr, ["keys", addr, o.key], `option ${o.key}`, cx))
            .child(h_flex().w(16).flex_none().justify_end().font_family(mono).text_size(12)
              .text_color(o.recommended ? t.accent : t.muted).child(o.key))
            .child(div().flex_1().min_w(0).truncate().child(o.label))
            .when(Boolean(o.recommended), (el) => el.child(div().flex_none().text_size(11).text_color(t.accent).child("Recommended"))))))))
      .when(Boolean(screen?.sent), (el) => el.child(div().px(10).pt(6).text_size(12.5).text_color(t.muted).truncate().child(`Sent ${screen.sent}`)))
      .child(h_flex().px(8).pt(8).gap(6).items_center()
        // A press here must not reach the float: unstopped, it drags the box and the field never gets the cursor.
        .child(div().id(`reply-${addr}`).flex_1().min_w(0).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.inputs[slot]).h(34).px(10).rounded(17)
          .border_1().border_color(t.input).bg(t.background).text_size(13).text_color(t.foreground)))
        .children([this.mic(t, addr)].filter(Boolean))) // no mic without the dictate mod: child(null) throws
      .child(h_flex().h(36).px(8).gap(6).items_center().justify_end()
        .when(a.status !== "working", (el) => el.child(this.action(t, `later-${addr}`, "Later", () => this.later(addr),
          "Answer later: fold this chat until you reply, type in its terminal, or it works again.")))
        .child(this.action(t, `term-${addr}`, "Open terminal", () => this.openTerminal(addr), "Open this agent's terminal."))
        .child(this.action(t, `go-${addr}`, "Go to", () => {
          // A context hook that listens here switches context first (e.g. a hidden one), then focuses.
          const g = goTo(addr, acc.context, this.hook, shared("layout"), Date.now());
          if (g.request) setShared(g.request.key, g.request.value);
          for (const [name, args] of g.run) run(name, args);
        }, "Jump to this agent's tab and focus it.")));

    return v_flex().id(`box-${addr}`).w(W).flex_none().rounded(10).overflow_hidden()
      .border_1().border_color(t.border).bg(t.popover).opacity(acc.hidden ? 0.5 : 1)
      .child(header).child(body);
  }

  // With the dictate mod (its dictate.api): record, and its text lands in this reply field (appended, not sent).
  // The mic's click and the chatbar.mic command: record, the text comes back as a draft for this bubble.
  dictate(addr) {
    const api = shared("dictate.api"), st = shared("dictate.state");
    if (!addr || !api?.ready || (st?.id === `chatbar:${addr}` && st.status === "transcribing")) return;
    setShared("dictate.request", { action: "toggle", id: `chatbar:${addr}`, from: "chatbar", at: Date.now(),
      reply: { key: "chatbar.request", value: { action: "draft", terminal: addr, append: true } } });
  }

  mic(t, addr) {
    const api = shared("dictate.api");
    if (!api) return null;
    const st = shared("dictate.state");
    const mine = st?.id === `chatbar:${addr}` ? st.status : null;
    const tip = !api.ready ? api.hint ?? "Dictation isn't set up"
      : mine === "recording" ? "Stop and transcribe" : mine === "transcribing" ? "Transcribing…" : "Dictate a reply (click again to stop)";
    return div().id(`mic-${addr}`).size(30).flex_none().rounded_full().flex().items_center().justify_center()
      .border_1().border_color(mine === "recording" ? t.blocked : t.input).cursor_pointer().tooltip(tip).accessibility_label(tip)
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.dictate(addr))
      .child(mine === "recording" ? div().size(10).rounded_full().bg(t.blocked).loop("opacity", { from: 0.35, to: 1, period: 1000 })
        : mine === "transcribing" ? div().text_size(13).frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)
        : svg("mods/chatbar/mic.svg").size(15).text_color(api.ready ? t.muted : t.dim));
  }

  action(t, id, label, fn, tip) {
    return div().id(id).h(26).px(10).rounded(6).flex().items_center().text_size(12.5).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_click(() => fn()).child(label);
  }
}
