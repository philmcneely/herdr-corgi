// Which context a space belongs to. Pure functions; main.js feeds them Herdr's live data.

const norm = (p, home) => String(p ?? "").replace(/^~(?=\/|$)/, home).replace(/\/+$/, "").toLowerCase();

// Rules: [{path, context} | {remote, context}], first match wins. A path rule matches the folder and everything
// under it (case-insensitive, ~ is home); a remote rule is a case-insensitive regex on the git origin URL.
// null: no rule matched.
export function contextFor(folder, remote, rules, home) {
  const f = norm(folder, home);
  for (const r of rules ?? []) {
    if (r.path) {
      const p = norm(r.path, home);
      if (p && f && (f === p || f.startsWith(`${p}/`))) return r.context;
    } else if (r.remote && remote) {
      try { if (new RegExp(r.remote, "i").test(remote)) return r.context; } catch { /* a bad regex matches nothing */ }
    }
  }
  return null;
}

// A space's context: a manual choice beats a rule, a rule beats the view the space was created in, and that beats
// the default.
export const effective = (id, { manual = {}, rule = {}, created = {} }, fallback) =>
  manual[id] ?? rule[id] ?? created[id] ?? fallback ?? null;

// The view to switch to before running a request for `context`, or null to stay. A context the view hides needs its
// own view; so does a new space, because a space is tagged with the view it was created in.
export function viewFor(context, view, isNew, ids) {
  if (!ids.includes(context) || view === context) return null;
  return view !== "all" || isNew ? context : null;
}

// accounts.next: All, then each context in config order, then All again.
export function nextView(view, ids) {
  const all = ["all", ...ids];
  return all[(all.indexOf(view) + 1) % all.length];
}

// Whether a view shows a space of this context.
export const visible = (view, context) => !view || view === "all" || view === context;

// The spaces made while this mod was running, by id. What is there when a machine's layout arrives (the app's start,
// a machine connecting) is the stock and not new. `known` (space ids) and `loaded` (machines whose layout was seen,
// null for this computer) are updated in place.
export function madeNow(spaces, machines, known, loaded) {
  const fresh = spaces.filter((s) => !known.has(s.id));
  const made = fresh.filter((s) => loaded.has(s.machine ?? null)).map((s) => s.id);
  for (const m of machines) if (m.layout === "ready") loaded.add(m.name ?? null);
  for (const s of fresh) known.add(s.id);
  return made;
}
