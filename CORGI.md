# corgi usage

`corgi.py` installs, updates and develops the herdr-corgi mods. It is one Python 3 file with no dependencies.
Run it from a clone of this repo (`./corgi.py …`) or symlink it into `~/.local/bin/corgi`.
Every command that changes something accepts `--dry-run`.

## Install and remove

```sh
corgi enable goto chatbar      # install mods; asks before adding their shortcuts to keys.json
corgi enable --all             # every default mod in mods.json; shortcuts only with --keys=merge
corgi disable goto             # removes only unchanged files, and keys that still have corgi's value
corgi status [--json]          # versions, available updates (with changelog), files you changed
corgi doctor                   # herdr-app, git, gh, python3, each mod's requires
```

A mod folder that already exists is adopted: corgi compares it with the release, reports the files that differ and
leaves them alone. It never overwrites a file you changed.

## Updates

```sh
corgi update [mod[@X.Y.Z]]     # shows the changelog, applies, runs herdr-app check, rolls back if it fails
corgi rollback goto            # back to the previous version in the lock history
corgi diff goto                # your changes against the installed version
```

On update, each file is either replaced (only upstream changed), kept (only you changed it) or three-way merged
(both changed). If any file conflicts, the mod stays on its old version and corgi offers:

```sh
corgi resolve goto             # opens a Claude tab in Herdr that re-applies your changes to the new version
corgi resolve goto --apply     # afterwards: shows the diff, asks, applies, runs check
corgi update goto --keep-mine lib/x.js
corgi update goto --take-theirs lib/x.js   # your version is saved as a patch under backups/
```

### Minimum release age

```sh
corgi config list                          # min-release-age 3, early-updates off
corgi config set min-release-age 7         # days a release waits before update offers it
corgi config set early-updates on [--yes]  # no wait; prints a security warning and asks first
corgi update goto@1.3.0 [--yes]            # a release still waiting: warns and asks
```

`update` and `status` offer the newest release that is at least `min-release-age` days old (default 3). A release's
date is its annotated tag's tagger date, else its commit date; an untagged head counts by its commit date.
`status --json` lists the mods to update in `updates` (each mod's `next` is the version `update` installs, `latest`
the newest release) and newer releases still waiting in `pending: [{name, version, available_on}]`. Dev checkouts,
`sync` and `rollback` ignore the wait. The settings live in `config.json` in `CORGI_HOME`
(`min_release_age_days`, `early_updates`).

`corgi customizations export` writes your changes to `customizations/<mod>.patch` in the Herdr config folder, and
`corgi sync` re-applies them after a fresh install.

## A new machine

`corgi.lock` in the Herdr config folder records each mod, its version and its dev checkout. `corgi sync` installs
everything in it (and clones missing dev checkouts). Add `--keys=merge` to merge shortcuts too.

## Authors

```sh
corgi dev goto ~/src/herdr-corgi-goto   # the checkout is the mod's source; adds a pre-push leak check
corgi save goto "feat: fuzzy titles"    # copies the live folder into the checkout and commits
corgi release goto minor                # checks, changelog, bump; asks, then PR, merge, tag [--yes] [--dry-run]
```

```sh
corgi bundle                            # copies each released mod into mods/<mod>/, then PR and merge [--yes] [--no-pr]
```

`bundle` takes each mod in `mods.json` (not corgi itself) at its latest `vX.Y.Z` tag, or the default branch with a
warning, writes `mods/<mod>/BUNDLED.md` and `bundle.json` (`{mod: {repo, tag, sha}}`). CI's
`.github/scripts/check_bundle.py` fails when a copy no longer matches its recorded tag. A mod's `corgi.json` can list
files the bundle leaves out (`"bundle_exclude": ["test_smoke.mjs"]`): tests that read the mod's repo outside
`mods/<mod>/`, which the bundle doesn't have. For a release made before the mod listed them, the same key in the
mod's `mods.json` entry does it. Edit the mod repos, then
re-bundle.

`save` refuses a checkout with uncommitted changes and skips generated files (`gpui-kit.d.ts`, `jsconfig.json`)
and anything listed in the mod folder's `.corgi-private`. `release` runs the repo's `.github/scripts/check.py`,
`herdr-app check` on the live folder and the private leak scan (`corgi.leaks` in the Herdr config folder, one
regex per line).

`main` takes no direct pushes, so `release` and `bundle` go through a pull request. Both fetch first and refuse
when the checkout isn't on `main` or its `main` has commits that `origin/main` lacks; a `main` that is only behind is
fast-forwarded. `release` commits `CHANGELOG.md` and `corgi.json` as `chore(release): vX.Y.Z` on
`release/<mod>-vX.Y.Z` and asks; then it pushes the branch, opens a PR titled `chore(release): <mod> X.Y.Z` with
the changelog section as its body, waits for the PR's checks (`gh pr checks --watch`, 30 minutes at most), merges
it with a merge commit (`gh pr merge --merge --delete-branch`, so commit authors stay), tags that merge commit
`vX.Y.Z` (annotated), pushes only the tag, which starts the release workflow, and fast-forwards `main`. `bundle`
into a checkout with an origin does the same from `bundle/<date>` with the title `feat(bundle): <mod> X.Y.Z, …`,
without a tag; with nothing changed it opens no PR. `--yes` skips the question, `--dry-run` prints the steps as
commands. When a step fails, corgi stops, forces nothing, and prints the remaining steps as commands, with the PR's
URL once there is one.

## Files

| File | What |
|---|---|
| `mods.json` (this repo) | `{"mods": {name: {"repo", "path", "default"}}}` |
| `mods/<name>/corgi.json` (mod repo) | `version`, `requires`, `provides`, `keys` (snippet path from the repo root) |
| `~/.config/herdr-app/corgi.lock` | `{name: {version, repo, dev, history}}` |
| `~/.local/share/corgi/installed.json` | `{name: {version, source, files: {path: sha256}, keys}}` |
| `~/.local/share/corgi/pristine/<mod>/<version>/` | each installed version as released, the merge base |
| `~/.local/share/corgi/config.json` | `{clone, min_release_age_days, early_updates}` |

Overrides: `HERDR_APP_HOME`, `CORGI_HOME`, `CORGI_MANIFEST`, `CORGI_CHECK` (check command),
`CORGI_HERDR_APP` (the `herdr-app` binary), `CORGI_HERDR_VERSION`, `CORGI_NOW` (the clock, epoch seconds, for tests).

Tests: `python3 -m unittest discover tests`.
