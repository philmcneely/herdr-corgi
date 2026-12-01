// "Answer later": agents you read but still owe an answer. Pure, so node can test it without Herdr.
// A mark is {id, at}: id is who the terminal runs (identity()), at when you marked it.

// A terminal's start and its foreground program: a new session in the same pane (the program started again, or the
// core restarted and handed the address to a new terminal) gets another id, so it never inherits a mark.
export const identity = (t) => (t ? `${t.created_ms ?? ""}:${t.foreground?.pid ?? t.pid ?? ""}` : null);

// Marking again keeps the first time: the wait counts from when you first put it off.
export function markOwed(marks, address, id, at) {
  return { ...marks, [address]: { id, at: marks[address]?.id === id ? marks[address].at : at } };
}

export function clearOwed(marks, address) {
  if (!(address in marks)) return marks;
  const { [address]: _gone, ...rest } = marks;
  return rest;
}

// The marks that still hold. A mark goes when its agent works again, when you typed in its terminal (typed: a Set of
// addresses), or when the terminal is gone or runs another program. Returns the same object when nothing changed.
// ponytail: with no terminals listed at all (the core not connected yet, right after a start) every mark is kept;
// a core that lists only some of its terminals would drop the others' marks.
export function settleOwed(marks, terminals, agents, typed = new Set()) {
  if (!terminals?.length) return marks;
  const terms = new Map(terminals.map((t) => [t.address, t]));
  const status = new Map((agents ?? []).map((a) => [a.address, a.status]));
  const keep = Object.entries(marks).filter(([addr, m]) =>
    identity(terms.get(addr)) === m.id && status.get(addr) !== "working" && !typed.has(addr));
  return keep.length === Object.keys(marks).length ? marks : Object.fromEntries(keep);
}

// What other mods read as "chatbar.owed" (PROVIDERS.md): {address: {at}}.
export const owedShared = (marks) => Object.fromEntries(Object.entries(marks).map(([addr, m]) => [addr, { at: m.at }]));

// Typing in an owed terminal you focused: its screen changed since the first read after the focus.
// ponytail: any change counts, so a program that redraws by itself while it waits clears the mark early.
export function watchTyping(base, address, text) {
  if (!base || base.address !== address) return { base: { address, text }, typed: false };
  return { base, typed: text !== base.text };
}

// Marks from storage (localStorage "owed"); junk reads as none.
export function readOwed(raw) {
  try {
    const m = JSON.parse(raw ?? "{}");
    if (!m || typeof m !== "object" || Array.isArray(m)) return {};
    return Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v?.id === "string" && typeof v.at === "number"));
  } catch {
    return {};
  }
}
