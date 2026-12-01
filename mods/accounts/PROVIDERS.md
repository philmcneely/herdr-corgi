# Accounts: the plug-in contract (version 1)

The rules every mod in the herdr-corgi set shares (announcing, requests, providers, the context hook, versions) are in
[CONVENTIONS.md](https://github.com/saefty/herdr-corgi/blob/main/CONVENTIONS.md). This page has what is specific to
this mod.

Accounts owns the contexts. It reads only its own config and the person's clicks, and it writes two keys other mods
already read (`goto.context`, `pr-review.contexts`) plus two of its own. It never reads another mod's files. A mod that
wants accounts reads these keys on every render and falls back to "everything, untagged" when they are missing.

## 1. `accounts.api`

`{version: 1}`, set when a copy starts. Test that it is there, not for an exact version.

## 2. `accounts.view`

`"all"` or a context id: what the person chose to see. Missing means `"all"`. Only accounts writes it (a mod that wants
to change it sends a request, section 5).

## 3. `goto.context`

The context hook from [goto's PROVIDERS.md, section 3](https://github.com/saefty/herdr-corgi-goto/blob/main/mods/goto/PROVIDERS.md#3-context-hook-gotocontext):

```js
{
  request: "accounts.request",
  layouts: ["mine"],                       // the layouts a copy of accounts was shown in
  current: "red",                          // the view; null for All
  spaces: { "<space id>": "blue" },        // every space, with its effective context
  folders: [["~/code/red", "red"]],        // the path rules, in config order
  remotes: [["github\\.com[:/]red-org/", "red"]], // the remote rules, in config order
  labels: { blue: "Blue", red: "Red" },
  colors: { blue: "ansi4", red: "ansi5" },
  env: { blue: { CLAUDE_CONFIG_DIR: null }, red: { CLAUDE_CONFIG_DIR: "<home>/.claude-red" } },
}
```

- `spaces` has an entry for every space: a pin, else the first matching rule, else the view the space was created in,
  else `default`. A reader that filters on `current` should show a space that has no entry yet (it is a frame old).
- `env` paths are absolute (`~` expanded). `null` unsets the variable.
- No `terminals`: an agent's context is its space's.

## 4. `pr-review.contexts`

[pr-review's PROVIDERS.md, section 1](https://github.com/saefty/herdr-corgi-pr-review/blob/main/mods/pr-review/PROVIDERS.md#1-contexts-pr-reviewcontexts),
built from the same data as `goto.context`, so the two always agree on spaces, labels, colors and env:

```js
{
  default: "blue",
  spaces: { "<space id>": "blue" },
  rules: [{ path: "~/code/red", context: "red" }, { remote: "github\\.com[:/]red-org/", context: "red" }],
  contexts: {
    red: { label: "Red", name: "the Red account", color: "ansi5", env: { CLAUDE_CONFIG_DIR: "<home>/.claude-red" },
      cloneRoot: "<home>/code/red",
      show: { key: "accounts.view", values: ["all", "red"] }, reveal: { key: "accounts.view", value: "red" } },
  },
}
```

`cloneRoot` is left out when the config has none.

When the config has no contexts, accounts sets both keys to `null`, but only if the document there is its own
(`goto.context.request === "accounts.request"`, a `pr-review.contexts` context whose `show.key` is `accounts.view`).
Another hook mod's document is never touched.

## 5. Requests: `accounts.request`

Taken by a shown copy on its next render, then set back to `null`. Requests older than 5 seconds when a copy first
renders are dropped (shared state outlives a restart).

| Shape | Who sends it | What happens |
|---|---|---|
| `{context, run: [[command, args], …], at}` | Go to, the chat bar (through `goto.context.request`) | If the view hides `context`, or `run` has a `space.new` and the view is not `context`, switch the view to `context`; then run the commands in order. |
| `{action: "assign", space, context, at}` | accounts' own space list, or any mod | Pin `space` to `context`; `context: null` or an unknown id drops the pin. |

`from` is allowed and ignored.

## Versioning

- This page is version 1, `"provides": {"accounts-api": 1}` in `corgi.json`, and `accounts.api.version`.
- Adding a field, a request action or a key is a minor change. Changing or removing one is a new major; for one
  release accounts then publishes both shapes.
- `goto.context` and `pr-review.contexts` follow their owners' contracts. If goto or pr-review change theirs, accounts
  publishes the old and the new shape for one release.
- Planned, not in 1: a key that narrows Herdr's own Spaces, Agents and Tabs lists, once Herdr has one
  ([herdrdev/herdr-app#1666](https://github.com/herdrdev/herdr-app/issues/1666)).
