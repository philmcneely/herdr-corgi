# PR review: the plug-in contract (version 1)

The rules every mod in the herdr-corgi set shares (announcing, requests, providers, the context hook,
versions) are in [CONVENTIONS.md](https://github.com/saefty/herdr-corgi/blob/main/CONVENTIONS.md). This page has
what is specific to this mod.

pr-review works on its own. Everything here is optional: other mods add to it through shared state only, and
pr-review never reads another mod's files. Load order doesn't matter: pr-review reads these keys each time it
renders, and a plug-in can write them whether or not pr-review is installed.

## 1. Contexts: `pr-review.contexts`

A context is an opaque grouping of PRs: a client, a profile, a GitHub account, a work/personal split. A plug-in
supplies them; pr-review only uses what the document says. Without the key there is one implicit context,
`"default"`: no tags, no filtering, no extra env, clones in the `cloneRoot` setting.

```js
setShared("pr-review.contexts", {
  default: "blue",                                     // a space or PR nothing else matches
  spaces: { "<space id>": "red" },                     // optional: context per space
  rules: [                                             // optional: first match wins
    { path: "~/code/red", context: "red" },            //   a folder and everything under it (case-insensitive)
    { remote: "github\\.com[:/]red-org/", context: "red" }, // a case-insensitive regex on the repo URL
  ],
  contexts: {
    blue: {
      label: "Blue",                                   // the tag text (tags show only with two or more contexts)
      name: "the Blue profile",                        // optional: for sentences ("This PR belongs to …")
      color: "ansi4",                                  // a theme color name or #hex
      env: { CLAUDE_CONFIG_DIR: null },                // optional: env for claude/gh/git calls; null unsets
      cloneRoot: "~/code/blue",                        // optional: where this context's clones go
      show: { key: "mymod.view", values: ["all", "blue"] }, // optional: shown while shared(key) is one of these
      reveal: { key: "mymod.view", value: "blue" },    // optional: what "Switch to Blue" sets
      tickets: false,                                  // optional: skip the Jira lookup for this context
    },
    red: { label: "Red", color: "ansi5", env: { CLAUDE_CONFIG_DIR: "~/.claude-red" }, cloneRoot: "~/code/red" },
  },
});
```

- **A PR's context**: the one it was listed with, else the rules on its folder and repo URL, else (for a repo's
  PR list) the space's, else `default`. An id the document doesn't know is ignored.
- **A space's context**: `spaces[id]`, else `default`.
- **env** prefixes every program pr-review starts for that context (`env -u X Y=v …`): new Claude tabs,
  `claude --resume`, the analysis, reviewers, triage, fix verification and clones. The Claude config folder
  (`CLAUDE_CONFIG_DIR`, else `~/.claude`) of each context is also where pr-review looks for PRs made in Claude
  sessions ("Mine").
- **show / reveal**: lists and "in progress" show only the contexts the view shows. A picked PR the view hides
  gets a banner with "Switch to <label>" (when `reveal` is set).
- **Clones**: an existing clone is looked for under every context's `cloneRoot`, the `cloneRoot` setting and the
  folder a person chose for that repository with "Choose folder…" (shared `review.cloneRoots`, newest 50 repos). A
  new clone goes into the chosen folder for that repository, else the PR's context's `cloneRoot`, else the setting.
  The configured folders stay as fallbacks.

## 2. What pr-review publishes

| Key | Shape | When |
|---|---|---|
| `review.open` | `[{url, number, repo, title, context, status: "in-progress" \| "sent", startedAt, lastTouched, headSha, progress: {steps, stepsChecked, files, filesViewed, comments, findingsOpen}, triage: {priority, why, chips}, target}]` | reviews not done, newest first; on every change |
| `review.registry` | `{at, touched: url, entries: [same, done ones too]}` | every registry change (1.5 s after the last edit); for plug-ins that mirror reviews elsewhere (a to-do list, a day plan) |
| `review.target` | a PR (`{url, repo, number, title, headSha?, context?, …}`) | the PR the review layout shows |
| `review.meta` | `{url, pending, model, busy, error, shown: {model, cost, exact, mergeRisk, effort}}` | the analysis state and the pending comment count, for the bar |
| `review.layout` | `"review"` or `"pr-review"` | the review layout's name (`"pr-review"` when another layout already had the name `review`) |
| `review.worktree` | `{url, head, path}` | the checkout of the PR head |
| `review.cloneRoots` | `{"<owner>/<repo>": "<parent folder>"}`, newest 50 repositories | a folder picked with "Choose folder…" for that repository's clone; it is the first folder the clone check searches and where the clone goes |
| `review.mini` | `{kind: "review" \| "explore", head, title, repo, url, mark: {glyph, word, color, security, words} \| null, open, run: "running" \| "done" \| "failed" \| null}` or `null` | the minimized entry as data, for a bar that draws it itself (props `headless`); written by the `mini` part when it changes |
| `review.cleanupDay` | `"2026-11-26"`, the local day | when the panel claims the day's clone cleanup, once. `pr-data/cleanup.json` keeps the same day for a restart |
| `pr-review.setup` | `{at, os, found: {program: path \| null}, auth: {gh, claude}}` | after a Setup check |

**A frame that threw** is kept in `pr-data/render-errors.jsonl`: one JSON line per distinct failure, `{at, url, head, tab, page, step, part, props, error, stack}`, the newest 50, and a repeat of the last line with the same `part` is not written again. `part` is the copy that drew the frame (`panel` for the main copy), and `props` is that copy's `props()`, cut to 200 chars. Herdr's banner names no exception, and `herdr-app status` reports files and mods, never frames, so this is where a broken frame says what it was drawing.
**The clones this mod made** are recorded in `pr-data/clones.json`: `{"<owner>/<repo>": {"path": "/abs/clone", "at": 1795000000, "used": 1795600000}}`, epoch seconds, newest 200 repositories. `at` is when the clone was made, `used` when a checkout last used it, and only a clone `worktree.py` reports as `created` is added: a clone of the person's that the review found is never recorded, because only a clone this mod made may be removed. `cleanup.py check` lists what may go, with the reason for each one it keeps. `cleanup.py apply` removes them, and `apply --repo <owner/repo>` narrows to one repository. Both take the clone roots as repeated `--root` and Herdr's worktrees folder as `--worktrees`.

**Draw the minimized entry in your own bar**: keep the `mini` part in the layout with props `{"part": "mini", "headless": true}`
in a block of 0 px (it draws nothing, but takes Go to's `pr.goto` and writes `review.mini`), draw `review.mini`, and
ask for Resume with `setShared("review.resume", { at: Date.now() })`; `setShared("review.minimized", null)` removes the entry.

**Resume a review from any mod**: `setShared("review.target", entry.target); run("layout.switch", { name: shared("review.layout") ?? "review" })`. The layout is installed into `layouts/` the first time a review is opened from the panel.

## 3. Go to (optional)

When the Go to mod is installed (`goto.api`), PR links there become "Review PR #n" and reviews in progress are
findable: pr-review registers the provider `review`, writes `goto.handlers.review` and `goto.items.review`, and
takes a handed-over PR from `pr.goto` (`{url}`). Without Go to, nothing reads these keys. When pr-review's last copy
closes (removed, quit), it sets both to `null`, so Go to offers no row that nobody would take.

## 4. Chat bar (optional)

"Ask an agent…" drafts a finding for the PR's agent without sending it. When a chat mod sets
`chatbar.api = {version: 1}`, pr-review hands the draft over instead of opening its own window:

```js
setShared("chatbar.request", { action: "draft", terminal: "t7", text: "…", from: "pr-review", at: Date.now() });
```

The chat mod opens that agent's bubble with `text` in the reply field (not sent). Without `chatbar.api`,
pr-review opens the agent's terminal in a window and pastes the text there (via the clipboard).

## 5. Settings: `pr-review.config.json` (in the Herdr app home)

All keys optional.

```json
{
  "language": "English",
  "cloneRoot": "~/code",
  "globalRules": "PR titles follow Conventional Commits: `type(scope): subject`.",
  "ledger": "~/.local/share/llm-usage",
  "sessionTitles": "~/path/to/titles.json",
  "host": "gitlab",
  "harness": { "command": ["opencode", "run", "--model", "{model}"], "timeout": 1800,
               "modelList": [{ "id": "provider/model-a", "price": [3, 15] }, "provider/model-b"], "label": "Gateway" }
}
```

- `language`: what the AI writes in (analysis, reviewer verdicts, fix checks) and asks your agent to answer in.
  Prompts are English either way. Default English.
- `cloneRoot`: where clones go when no context says otherwise. Default `~/code`; for example `"~/Work/Claude"`.
  A folder picked with "Choose folder…" beside "Clone to …" wins for that repository alone and is remembered in
  shared `review.cloneRoots` (`{ "<owner>/<repo>": "<parent folder>" }`, newest 50). The configured roots stay as
  fallbacks. The checkouts made from a clone (the review's, a fix agent's) are not kept there but in Herdr's folder for
  worktrees (`worktrees.directory` in Herdr's `settings.json`, default `~/.herdr/worktrees`).
- `globalRules`: conventions every PR is checked against, next to the repo's own CLAUDE.md, AGENTS.md,
  CONTRIBUTING.md, `.github/*instructions*.md` and ADRs.
- `ledger`: a folder for a usage ledger. Each LLM call appends one line to `usage-YYYY-MM.jsonl` there:
  `{at, feature, account (the context id), model, cost, tokens, ms, ok, tool}`. The newest 24 months are kept.
  Unset: no ledger.
- `host`: `"github"` or `"gitlab"`, for a remote whose name says nothing (a self-hosted GitLab). Known names
  (`github.com`, `gitlab.com`, `gitlab.*`) keep their host.
- `sessionTitles`: a JSON file `{<Claude session id>: {title}}` with better titles for the "Mine" list.
- `harness.command`: your own AI CLI, run instead of `claude -p` for the analysis, the reviewers, triage and fix
  verification. The program and its fixed arguments: a list (`["opencode", "run"]`), or a string split at spaces
  (`"opencode run"`; no shell and no quotes, so use the list for an argument with a space). `{model}` is replaced by
  the picked model; the prompt goes to the command on stdin, and the command prints its answer (one JSON object
  where the mod asks for one). Setup lists it as `harness`, finds it by its first argument, and counts it as the AI
  program, so `claude` need not be installed when it is set. Unset: Claude Code.
- `harness.timeout`: seconds a harness run may take (default: the caller's own limit, 15 minutes for the analysis
  and 25 for a reviewer). A configured harness has no cost cap, so a slow CLI can be given more time.
- `harness.modelList`: the models the pickers offer, each an id or `{"id", "price"}` with the price in USD per
  million input and output tokens (`[3, 15]` or `{"input": 3, "output": 15}`). Without a price the run's cost
  reads "price not reported".
- `harness.models`, `harness.prefix`: instead of a list, a command (argv) that prints one model id per line; only
  ids that start with `prefix` are offered.
- `harness.label`: the description shown under each listed model.

A harness runs without the limits a Claude Code run has: no read-only tool list, no network block and no
cost cap. The reviewers, the analysis and fix verification then read, write and reach whatever your harness
allows, in the PR's checkout. Use one whose own settings keep it read-only if you review code you don't trust.

Feature names in the ledger: `Review analysis`, `Review analysis (since last review)`, `Claude code review` (`Code review` when a harness runs it),
`Security review`, `Codex review`, `PR triage`, `PR fix verification`.

## 6. Programs

Setup (PRs ▾ → Setup) checks each one and offers the install command; nothing is installed without you pressing
Enter in the terminal it opens.

- Required: `git` (2.46 or later for the push lock where a remote has a push URL of its own) and `python3`, plus one
  member of each group: `gh` or `glab` (logged in), and `claude` (logged in) or the harness from `harness.command`.
  A group blocks only when none of its members is usable; the pane names it "gh or glab", "claude or harness". A
  missing member of a satisfied group is listed as not installed, never as required.
- Optional: `codex` (the Codex reviewer is offered only when it is on PATH; it needs a Codex with permission
  profiles), `bwrap` on Linux (the sandbox for probes; macOS has `sandbox-exec` built in), `acli` (the Jira ticket
  a PR names).
- The reviewers run a plain prompt; the `/code-review` and `/security-review` slash commands are not used, so the
  same path works on Claude Code and on a harness.
- Language servers, for go-to-definition and hover in the diff (each one turns on only its own language):
  `typescript-language-server` + `tsc` (TypeScript, JavaScript), `pyright-langserver` (Python), `gopls` (Go),
  `rust-analyzer` (Rust), `jdtls` (Java), `terraform-ls` (Terraform), `clangd` (C, C++). They are found on PATH
  plus `/opt/homebrew/bin`, `/usr/local/bin`, `~/.cargo/bin` and `~/go/bin`; their indexes live under
  `pr-data/` (bounded, oldest removed).
