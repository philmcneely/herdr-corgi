---
name: herdr-update
description: Check what a Herdr update means for the Corgi mods. Finds what changed in Herdr between the version the mods were last checked against and the installed one, holds it against each mod's corgi.json requires and the Herdr APIs the mods use, and ends with a report of what breaks, what to port and what's new and useful. Use after Herdr updated itself, or when a maintainer asks whether a new Herdr version affects the mods. Read-only apart from one entry in checks.md.
---

# Check a Herdr update against the Corgi mods

Herdr updates itself. The mods in this set were written and tested against an older version. This skill finds
what changed in between, decides what that means for each mod, and ends with one report to the maintainer.

## Ground rules

- **Read-only.** The only file this skill writes is a new entry in `checks.md` next to this file (step 6). No code
  changes, no commits, no pushes. A proposed change waits until the maintainer names it.
- Keep downloads and comparisons in a scratch folder (the session's scratchpad, else `$TMPDIR/herdr-update`), never
  in the repo.
- `~/.config/herdr-app` is the maintainer's own Herdr. Read files there; never write, move or delete anything in it.
- `herdr-app --version` only prints the version. Any other `herdr-app` or `hc` call that talks to a window or a core
  needs a test home and session (`HERDR_APP_HOME=<test home>`, `HC_SESSION=<name>`), as AGENTS.md describes.
  `herdr-app check <folder>` loads one mod folder and is fine to run on the mods in this repo.
- Read `CONVENTIONS.md` and this repo's `RECIPE.md` first. Each mod's "Behavior to preserve" in its own RECIPE.md
  lists what must keep working; the report names the items an update puts at risk.

## 1. The range

- **Installed:** `herdr-app --version`.
- **Last checked:** the `to` version of the newest entry in `checks.md`. Without any entry, use the highest
  `requires.herdr-app` minimum in `mods/*/corgi.json` (the newest version a mod is known to need) and say in the
  report that the baseline was taken from there.
- **Open items:** every line still under "Open" in an earlier entry of `checks.md`. Carry them into the report as
  they are.
- `~/.config/herdr-app/update-notes.json` has `last_run`. If it differs from the installed version, Herdr has not
  started on the new version yet and has not rewritten its reference files: say so, and give a provisional report
  from the upstream sources only.

If last checked equals installed, report that and the open items, and stop without a new log entry.

Done when: both versions and every version between them are named.

## 2. What changed in Herdr

Use these sources, in this order. Say in the report which ones you had.

1. **The release notes Herdr ships.** `~/.config/herdr-app/update-notes-cache.md` is Herdr's changelog, one
   `## [x.y.z] - date` section per release, with `### New` and `### Fixed`. Take every section after last checked,
   up to and including installed. Nested bullets count ("For mod authors: ..." usually hides the API changes).
2. **The reference Herdr writes on every start.** `~/.config/herdr-app/AGENTS.md` (the guide), `herdr.d.ts` (the
   `herdr` module) and `gpui-kit.d.ts` (the UI kit) in the same folder are the installed version's. Older copies:
   - A mod folder's `gpui-kit.d.ts` (ignored by git) was written by the `herdr-app check` that last ran there, so its
     `declare module "herdr"` block is the API of that older version. Compare the exported names and signatures with
     `herdr.d.ts`; `ls -l` on the file gives the date of that check.
   - The upstream repo is public: `herdrdev/herdr-app`, tagged `v<version>`. The old guide and API are
     `defaults/AGENTS.md` and `defaults/herdr.d.ts` at the old tag:
     `gh api "repos/herdrdev/herdr-app/contents/defaults/AGENTS.md?ref=v<old>" -H "Accept: application/vnd.github.raw"`.
     Its `CHANGELOG.md` at the installed tag is the same changelog, in case the local cache is missing.
3. **Compare the guide by section.** List the `##` and `###` headings of the old and the new AGENTS.md, then diff
   the sections the mods depend on: "Layouts", "Floating blocks", "Keys", "Commands", "Mods" with "A mod", "UI" and
   "The `herdr` module", "herdr-core (`hc`)" and "Keep in mind". A renamed, removed or reworded rule there matters
   even when the changelog says nothing.
4. Optional, when the changelog and the guide leave a question open: the compare between the two tags
   (`gh api repos/herdrdev/herdr-app/compare/v<old>...v<new>`; it lists at most 300 files) for files under
   `defaults/`.

Done when: every release in the range has its items listed, and you know which sources you used.

## 3. What the mods use

The mods in `mods/` are copies of each mod's latest release. If the maintainer has the mod repos checked out (the
`dev` entries in `<Herdr home>/corgi.lock`, or `herdr-corgi-*` clones next to this one), use those too: they may be
ahead of the bundle.

- **Requires:** `requires` in each `mods/*/corgi.json`. Note any mod whose minimum is now too low (it relies on
  something that changed) or could rise (it works around something the new version fixes).
- **API:** the names each mod imports from `"herdr"`, `"gpui-kit"`, `"gpui-base"` and other built-in modules
  (`grep -n 'from "herdr"' mods/*/*.js`), the app commands it runs (`run("...")`, `[["command", args]]` lists,
  `keys.json`), the `mod.json` fields (`place`, `overlay`, `focusable`, ...), and the layout fields in
  `layouts/corgi.json`.
- **Behavior they rely on:** the "Watch out" items in each mod's RECIPE.md name Herdr limits the mods work around
  (the 64-folder watch limit, the ~50 ms script slice, commands reaching only a copy in the shown layout, no handlers
  in virtual-list rows, ...). Check each against the changes.

Done when: you have, per mod, the list of Herdr names and rules it stands on.

## 4. Hold the changes against the mods

File every changelog item and every guide or API difference under the first kind it fits:

1. **Breaks:** a name, field, command or rule a mod uses was removed, renamed or changed meaning. Name the mod, the
   file and line, and the "Behavior to preserve" items to try again.
2. **To port:** Herdr changed something a mod copies or stands beside (a shipped mod's behavior, a default key, a
   layout field), or a requires minimum should move. Say what to change and where.
3. **Lifts a limit:** Herdr now gives what a "Watch out" item says is missing. Name the workaround it could retire.
4. **New and useful:** a feature a mod or the Corgi layout could use. One sentence on what it would give.
5. **No effect:** everything else, one line each, so every item appears once.

Then run `herdr-app check mods/<name>` for each folder in `mods/`, and note every failure or warning with its exact
text. The `gpui-kit.d.ts` and `jsconfig.json` it writes are ignored by git; leave them. Run the check after step 2,
because it overwrites the older `gpui-kit.d.ts` used there.

Done when: every item of every release in the range appears exactly once.

## 5. The report

In the chat, plain English, in this order. An empty section says "None."

1. **Range:** last checked → installed, the versions in between, the sources used.
2. **Open from earlier checks:** with their entry's date.
3. **Checks:** `herdr-app check` per mod, pass or the exact error.
4. **What breaks:** per item the version, what changed, the mods and files it touches, what to do.
5. **What to port:** the same, including requires minimums to change.
6. **Lifts a limit:** the workaround and the RECIPE item it would retire.
7. **New and useful:** one line each.
8. **No effect:** grouped by version, one line each.
9. **Proposed changes:** a numbered list naming the repo and files of each, and the behavior to try again by hand.

## 6. The log

Add an entry at the top of `checks.md`, below its intro:

```markdown
## <YYYY-MM-DD>: <last checked> → <installed>

Findings:
- <one line per finding that matters: what changed, which mod>

Open:
- <the numbered proposed changes, and the open items carried over>
```

The repo is public: an entry holds dates, versions, mod names and Herdr feature names only. No paths outside this
repo, no machine, space, project or person names.

Write no entry for a provisional report (step 1): the next run must still cover this range.

## After the report

The maintainer decides what to change. A change goes into the mod's own repo, with its tests, as AGENTS.md
describes, and reaches this repo through `./corgi.py bundle`. When an item is done or declined, move it from "Open"
to a "Settled" list in its entry, marked `made` or `declined`.
