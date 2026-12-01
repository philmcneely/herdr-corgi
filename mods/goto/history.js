// Back and forward: the tabs (with the pane last used in each) you came from. Pure (no Herdr import), node tests it
// (test_history.mjs). The history is the shared "goto.history" {back, forward, going}: Go to's box writes a visit when
// it jumps, and the floating copy (which also runs goto.back and goto.forward) when it sees the focused tab change.
// Entries: {space, tab, pane, terminal}. going: the tab a step is going to, so arriving there is no new visit.

export const MAX = 50;
export const EMPTY = { back: [], forward: [], going: null };

// You left `from` for another tab: it goes on the back list and forward is cleared. The same tab as the last entry
// updates that entry (a pane changed in it, or the box and the floating copy both saw the jump).
export function visit(h, from) {
  if (!from?.tab) return h;
  const back = h.back.at(-1)?.tab === from.tab ? h.back.slice(0, -1) : h.back;
  return { back: [...back, from].slice(-MAX), forward: [], going: null };
}

// One step "back" or "forward" from `current`: {h, to} or null when there is nowhere to go. Entries of closed tabs
// (alive(entry) false) and of the tab shown are dropped on the way.
export function step(h, dir, current, alive = () => true) {
  const [from, to] = dir === "back" ? ["back", "forward"] : ["forward", "back"];
  const src = [...h[from]];
  while (src.length) {
    const e = src.pop();
    if (!alive(e) || e.tab === current?.tab) continue;
    const dst = current?.tab ? [...h[to], current].slice(-MAX) : h[to];
    return { h: { [from]: src, [to]: dst, going: e.tab }, to: e };
  }
  return null;
}

// The empty box's rows with "Back" placed second, so Enter keeps going to the first one (the most urgent); first
// only when it is the one row.
export const withBack = (rows, back) => (back ? [...rows.slice(0, 1), back, ...rows.slice(1)] : rows);

// The focused tab changed from `from` to `to`: the history after it, or null when nothing is to be written.
export function arrived(h, from, to) {
  if (!to?.tab || from?.tab === to.tab) return null;
  if (h.going === to.tab) return { ...h, going: null };
  return visit(h, from);
}
