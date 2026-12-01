// Hide names: while the shared flag "names.hidden" is true (the key Power Tools' Hide Names sets too), Go to draws
// made-up names for spaces and repos ("project"), tabs, branches, owners and machines. Pure (no Herdr import), node
// tests it (test_alias.mjs). A made-up name is a function of the kind and the real string only: no state, so the
// same name reads the same everywhere and every time. Only what is drawn changes; matching and actions use the real.

const ADJ = "amber brisk calm dusty early fern gilded hollow ivory jolly keen lunar misty noble olive pale quiet rapid sandy tidal umber vivid woolly young".split(" ");
const NOUN = "atlas beacon cedar delta ember fjord garnet harbor iris juniper kestrel lumen maple nimbus onyx pebble quartz raven sierra tundra vesper willow yarrow zephyr".split(" ");
const VERB = "Tidy Polish Trim Sort Patch Shape Tune Merge Draft Sketch Sweep Fold".split(" ");
const KEEP = new Set(["main", "master", "develop", "dev", "staging", "production", "trunk", "head"]); // branches

// FNV-1a, 32 bits.
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

// kind: "project" | "tab" | "branch" | "owner" | "machine". real: the name as drawn.
export function alias(kind, real) {
  const s = String(real ?? "").trim(), k = s.toLowerCase();
  if (!s || s === "~" || /^\d+$/.test(s) || (kind === "branch" && KEEP.has(k))) return s;
  if (kind === "branch") {
    const m = s.match(/^([a-z]+\/)(.+)$/i); // a conventional prefix (feat/, fix/, …) stays
    if (m) return m[1] + alias("branch", m[2]);
  }
  const h = hash(`${kind}\u0000${k}`), a = ADJ[h % ADJ.length], n = NOUN[(h >>> 8) % NOUN.length];
  if (kind === "tab") return `${VERB[(h >>> 16) % VERB.length]} ${n}`;
  if (kind === "machine") return `${n}-${(h >>> 16) % 9 + 1}`;
  if (kind === "owner") return `${a}${n}`;
  return `${a}-${n}`; // project, branch
}

// names: [[kind, real], …], the first kind wins for a name. -> text => text with every whole name (not part of a longer
// word or name: letters, digits, "_" and "-" join a word) replaced by its alias, case ignored. Build it once per list.
// Its .exact(text): the alias when the whole text is a name, else the text (for titles that are content, like a
// session's title, which only a tab's name may stand for).
export function hider(names) {
  const map = new Map();
  for (const [kind, real] of names) {
    const k = String(real ?? "").trim().toLowerCase();
    if (k.length >= 2 && !map.has(k) && alias(kind, real) !== String(real).trim()) map.set(k, alias(kind, real));
  }
  const exact = (text) => map.get(String(text ?? "").trim().toLowerCase()) ?? text;
  if (!map.size) return Object.assign((text) => text, { exact });
  const alts = [...map.keys()].sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"));
  const re = new RegExp(`(^|[^\\w-])(${alts.join("|")})(?=[^\\w-]|$)`, "gi");
  return Object.assign((text) => (text ? String(text).replace(re, (_m, pre, name) => pre + map.get(name.toLowerCase())) : text), { exact });
}

// Names come back when Herdr starts again (as with Power Tools' Hide Names), when Go to owns the toggle. run: an id of
// this app run; boot: the run the names were hidden in (shared "goto.boot", null until a copy of Go to saw them hidden).
// -> what to write: {boot: run} (hidden in this run), {hidden: false, boot: null} (hidden in an earlier run), or null.
export function namesBoot(hidden, boot, run) {
  if (hidden !== true || run == null) return null;
  if (boot == null) return { boot: run };
  return boot === run ? null : { hidden: false, boot: null };
}
