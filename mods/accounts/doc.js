// What accounts publishes for the other Corgi mods, built from one config so they always agree:
// goto.context (goto's PROVIDERS.md, section 3) and pr-review.contexts (pr-review's PROVIDERS.md, section 1).

export const VIEW_KEY = "accounts.view";
export const REQUEST_KEY = "accounts.request";
const expand = (p, home) => (p ? p.replace(/^~(?=\/|$)/, home) : null);

// config: normalized (config.js); spaces: {space id: context id}; view: "all" or a context id; layouts: where this
// mod listens. {goto: null, pr: null} when no context is defined.
export function buildDocs({ config, spaces, view, layouts, home }) {
  const ids = Object.keys(config.contexts);
  if (!ids.length) return { goto: null, pr: null };
  const env = (id) => ({ CLAUDE_CONFIG_DIR: expand(config.contexts[id].claudeConfigDir, home) });
  const per = (f) => Object.fromEntries(ids.map((id) => [id, f(config.contexts[id], id)]));
  const goto = {
    request: REQUEST_KEY,
    layouts: [...layouts],
    current: view && view !== "all" && ids.includes(view) ? view : null,
    spaces: { ...spaces },
    folders: config.rules.filter((r) => r.path).map((r) => [r.path, r.context]),
    remotes: config.rules.filter((r) => r.remote).map((r) => [r.remote, r.context]),
    labels: per((c) => c.label),
    colors: per((c) => c.color),
    env: per((_c, id) => env(id)),
  };
  const pr = {
    default: config.default,
    spaces: { ...spaces },
    rules: config.rules.map((r) => ({ ...r })),
    contexts: per((c, id) => ({
      label: c.label, name: `the ${c.label} account`, color: c.color, env: env(id),
      ...(c.cloneRoot ? { cloneRoot: expand(c.cloneRoot, home) } : {}),
      show: { key: VIEW_KEY, values: ["all", id] }, reveal: { key: VIEW_KEY, value: id },
    })),
  };
  return { goto, pr };
}

// Whether a published document came from this mod (so an empty config clears only our own keys).
export const ours = {
  goto: (d) => d?.request === REQUEST_KEY,
  pr: (d) => Object.values(d?.contexts ?? {}).some((c) => c?.show?.key === VIEW_KEY),
};
