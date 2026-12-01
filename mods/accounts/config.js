// accounts.config.json in the app home. Every key is optional; without contexts the mod publishes nothing.
//   {"default": "blue",
//    "contexts": {"blue": {"label": "Blue", "color": "ansi4", "claudeConfigDir": null, "cloneRoot": "~/code"}},
//    "rules": [{"path": "~/code/red", "context": "red"}, {"remote": "github\\.com[:/]red-org/", "context": "red"}]}

export const DEFAULTS = { default: null, contexts: {}, rules: [] };
export const COLORS = ["ansi4", "ansi5", "ansi2", "ansi3", "ansi6", "ansi1"];
const str = (v) => (typeof v === "string" && v ? v : null);

// The config with defaults filled in. Unknown keys are ignored; "all" is the view that shows everything, so it can't
// be a context id; a rule for a context that isn't defined is dropped.
export function normalize(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const contexts = {};
  const entries = Object.entries(src.contexts && typeof src.contexts === "object" ? src.contexts : {}).filter(([id]) => id && id !== "all");
  entries.forEach(([id, c], i) => {
    const o = c && typeof c === "object" ? c : {};
    contexts[id] = { label: str(o.label) ?? id, color: str(o.color) ?? COLORS[i % COLORS.length],
      claudeConfigDir: str(o.claudeConfigDir), cloneRoot: str(o.cloneRoot) };
  });
  const rules = (Array.isArray(src.rules) ? src.rules : [])
    .filter((r) => r && r.context in contexts && (str(r.path) || str(r.remote)))
    .map((r) => (str(r.path) ? { path: r.path, context: r.context } : { remote: r.remote, context: r.context }));
  const ids = Object.keys(contexts);
  return { default: src.default in contexts ? src.default : ids[0] ?? null, contexts, rules };
}

// The file's text (null: no file) to {config, error}. A broken file keeps the defaults and says why.
export function parseConfig(text) {
  if (text === null || text === undefined || !text.trim()) return { config: normalize(DEFAULTS), error: null };
  try { return { config: normalize(JSON.parse(text)), error: null }; }
  catch (e) { return { config: normalize(DEFAULTS), error: `accounts.config.json is not valid JSON: ${e.message}` }; }
}
