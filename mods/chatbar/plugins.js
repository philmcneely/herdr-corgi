// The plug-in contract (PROVIDERS.md), as pure functions so node can test them without Herdr.

export const API_VERSION = 1;

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

// Every provider's fields per terminal address, merged in registration order (a later provider wins per field).
export function mergeProviders(names, read) {
  const out = {};
  for (const name of names ?? []) {
    for (const [address, fields] of Object.entries(read(name) ?? {})) {
      for (const [k, v] of Object.entries(fields ?? {})) if (v != null) (out[address] ??= {})[k] = v;
    }
  }
  return out;
}

// What the bar shows for an agent: provider fields first, then the context hook ("goto.context"), then Herdr's own data.
export function infoFor(a, extra, hook) {
  const x = extra ?? {};
  const context = x.context ?? hook?.terminals?.[a.address] ?? hook?.spaces?.[a.space] ?? null;
  return {
    // A terminal that never set a title is titled by its address ("t2"): the tab's name says more.
    title: clean(x.title) || (a.title !== a.address && clean(a.title)) || clean(a.tab_name) || a.program?.name || a.address,
    context,
    label: x.label ?? (context ? hook?.labels?.[context] ?? context : null),
    color: x.color ?? (context ? hook?.colors?.[context] ?? null : null),
    // Hidden: the hook shows one context now and this agent is in another.
    hidden: x.hidden ?? Boolean(hook?.current && context && context !== hook.current),
    // Task-list progress {done, total, eta?}, "now doing", and the transcript to read them from.
    progress: x.progress?.total > 0 ? { done: x.progress.done ?? 0, total: x.progress.total, eta: x.progress.eta ?? null } : null,
    doing: typeof x.doing === "string" && x.doing ? x.doing : null,
    session: typeof x.session === "string" && x.session ? x.session : null,
  };
}

// "3/7 · ~4 min left", or null without a task list.
export function progressLine(p) {
  if (!p?.total) return null;
  return [`${p.done ?? 0}/${p.total}`, p.eta ? `~${p.eta} min left` : null].filter(Boolean).join(" · ");
}

// "Go to": through the context hook when one listens in this layout (it switches context, then runs), else focus here.
export function goTo(address, context, hook, layout, at) {
  const run = [["pane.focus", { terminal: address }]];
  const live = hook?.request && (!hook.layouts || hook.layouts.includes(layout));
  return live ? { request: { key: hook.request, value: { context: context ?? null, run, at } }, run: [] } : { request: null, run };
}

// A "chatbar.request" -> { terminal, text, append } to open (text: a draft for the reply field; append: after
// what is typed there), or null if it isn't one.
export function readRequest(req) {
  if (!req || typeof req.terminal !== "string" || !["open", "draft"].includes(req.action)) return null;
  const text = req.action === "draft" && typeof req.text === "string" ? req.text : null;
  return { terminal: req.terminal, text, append: text != null && req.append === true };
}

// Go to's items (its PROVIDERS.md): "Reply to <title>" per agent that needs you or finished; picking one opens its bubble.
// No `at` in the request: the bar clears the key after taking it, so the same item works twice and the list stays stable.
export function gotoItems(list) {
  return list.filter(({ a }) => a.status === "blocked" || a.status === "done").map(({ a, info }) => ({
    id: a.address,
    title: `Reply to ${info.title}`,
    subtitle: `${a.space_name} · ${a.status === "blocked" ? "needs you" : "finished"}`,
    tag: "Chat",
    context: info.context ?? undefined,
    run: [["goto.set", { key: "chatbar.request", value: { action: "open", terminal: a.address, from: "goto" } }]],
  }));
}

// How long to hold a new Go to list back (ms): every write to shared state re-renders every mod, and with many agents
// the list changes on each status change. The first change goes out at once, later ones at most every GOTO_EVERY.
export const GOTO_EVERY = 5000;
export function publishDelay(lastAt, now, every = GOTO_EVERY) {
  return lastAt == null ? 0 : Math.max(0, lastAt + every - now);
}

// Shared "names.hidden" (a screen share): a made-up name per kind ("title", "space", "tag") and real string, always
// the same one for the same string (trimmed, any case), so the bubble, its head and other mods agree. Pure: no map,
// nothing stored. Only what is drawn changes; actions and comparisons keep the real values.
const NAMES = {
  title: [["Fix", "Refactor", "Add", "Speed up", "Clean up", "Test", "Document", "Split", "Rename", "Review"],
    ["the search index", "the login redirect", "cart totals", "image uploads", "the export job", "the settings page",
      "the queue worker", "date parsing", "error toasts", "the build cache", "the sidebar", "retry logic"]],
  space: [["atlas", "orbit", "harbor", "maple", "cobalt", "juniper", "nimbus", "quartz", "willow", "ember", "delta", "pixel"],
    ["", "-web", "-api", "-app", "-core", "-docs"]],
  tag: [["Studio", "North", "Garden", "Summit", "Meadow", "Canyon", "River", "Lantern"]],
};

export function alias(kind, real) {
  const s = String(real ?? "").trim().toLowerCase();
  if (!s || !NAMES[kind]) return real;
  let h = 2166136261; // FNV-1a over kind and string
  for (const c of `${kind}:${s}`) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0;
  return NAMES[kind].map((words, i) => words[(i ? Math.floor(h / 7919) : h) % words.length]).join(kind === "title" ? " " : "");
}
