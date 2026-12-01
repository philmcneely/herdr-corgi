# Usage: contract for other mods (version 1)

How other mods plug into the usage dashboard. The general rules are in Corgi's
[CONVENTIONS.md](https://github.com/saefty/herdr-corgi/blob/main/CONVENTIONS.md).

## 1. What usage reads: `goto.context`

usage reads the context hook described in
[goto's PROVIDERS.md, section 3](https://github.com/saefty/herdr-corgi-goto/blob/main/mods/goto/PROVIDERS.md#3-context-hook-gotocontext).
It uses three fields and ignores the rest:

| Field | Use |
|---|---|
| `env.<id>.CLAUDE_CONFIG_DIR` | the Claude Code config dir of each context; `null` or missing means `~/.claude` |
| `labels`, `colors` | the context chip in the dialog's header |
| `current` | the filter: only that context's sessions are shown; `null` shows all |

The contexts are the ids in `env` and `labels`. Two contexts that name the same dir count it once, for the first.
Without `goto.context`, usage makes one context per Claude config dir it finds: `default` for `$CLAUDE_CONFIG_DIR` or
`~/.claude`, and `<name>` for each `~/.claude-<name>` that has a `projects/` folder.

usage writes no shared keys in 0.1.0.

## 2. The ledger: your mod's own model calls

Headless calls (`claude -p --no-session-persistence`, another vendor's API, a local model) leave no Claude Code
transcript, so the dashboard can't see them. Any mod may record them in the ledger, and they show up as "Mod model
calls" in the context you name, with one part per feature.

**Where:** `<app home>/usage-data/ledger/usage-YYYY-MM.jsonl`, one file per local month. `<app home>` is
`$HERDR_APP_HOME`, else `~/.config/herdr-app`. Create the folder if it is missing.

**How:** append one line per call, in a single write (`O_APPEND`), UTF-8 JSON:

```json
{"at": "2026-12-01T09:30:12+01:00", "feature": "PR walkthrough", "context": "blue", "model": "haiku",
 "cost": 0.0123, "tokens": 4567, "ms": 2300, "ok": true, "tool": "claude"}
```

| Field | Type | Meaning |
|---|---|---|
| `at` | ISO 8601 with offset | when the call ended |
| `feature` | string | what the call was for, as people should read it |
| `context` | string or null | a context id from `goto.context`; null counts as `default` |
| `model` | string | the model as you named it |
| `cost` | number | US dollars; 0 when unknown |
| `tokens` | integer | input + output + cache write + cache read |
| `ms` | integer | how long it took |
| `ok` | boolean | false when the call failed |
| `tool` | string | the program or API (`claude`, `codex`, …) |

Readers skip lines they can't parse, so a half-written last line does no harm. Files older than 24 months are
deleted by `ledger.py`. Fields are only ever added (rule 5 of the conventions).

**From Python** you may import `ledger.py` from the usage mod folder, the one public entry point of this mod:

```python
import sys; sys.path.insert(0, "<app home>/mods/usage"); import ledger
ledger.log("PR walkthrough", "blue", "gpt-5-codex", cost=0.0, tokens=12345, tool="codex")
data = ledger.claude("PR walkthrough", prompt, context="blue", config_dir="~/.claude-blue", schema=SCHEMA)  # paid
```

`ledger.claude` runs `claude -p` without tools, sessions, hooks or MCP servers, billed to the account of
`config_dir`, logs the call and returns the structured output (with a schema) or the text. It raises on failure,
after logging.

## 3. Planned: ticket providers

Not in 0.1.0. Ticket keys found in a session's title or branch (`ABC-123`, `owner/repo#45`) are shown as written.
A later version may let a provider mod resolve them (summary, parent epic, project) without usage knowing any
tracker. The planned keys, subject to change until they ship:

- `usage.providers`: provider names, registered once (`["mytracker"]`).
- `usage.keys`: the ticket keys usage has seen, written by usage, so providers know what to look up.
- `usage.tickets.<provider>`: `{ "<key>": { "summary", "parent", "parentSummary", "project", "url" } }`, written by
  the provider. usage would use it for the Feature grouping (the parent, else the key).

A tracker's CLI or API stays in the provider mod; usage itself will never call one.
