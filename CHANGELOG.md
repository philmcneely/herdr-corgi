# Changelog

## 0.3.0 (2026-12-01)

### Features

- bundle: add worktrees; pr-review 0.11.0, goto, chatbar and timetrack 0.3.0
- bundle: pr-review 0.13.0, worktrees 0.1.1
- bundle: pr-review 0.13.1
- bundle: pr-review 0.13.4, worktrees 0.1.2
- bundle: pr-review 0.14.0
- bundle: pr-review 0.15.0, chatbar 0.4.0, goto 0.4.0
- release: release and bundle through a merged pull request
- mods: add accounts and usage to the catalog
- bundle: pr-review 0.16.0, accounts 0.1.0, usage 0.1.0

### Fixes

- bundle: leave out tests that need the mod's repo, and re-bundle pr-review v0.10.0 without its smoke test
- bundle: leave out pr-review tests that read the mod repo's fixtures; pr-review 0.11.1, goto 0.3.1

### Other

- chore(bundle): pr-review v0.10.0
- test(interplay): Discuss sends its preview, and --shots takes only the README's pictures
- docs(readme): the previews of PR review, Go to and Worktrees as their repos have them now
- docs(readme): PR review's preview from its fresh analysis
- docs(readme): the interplay pictures again, with Worktrees in Go to and its PR marks
- docs(readme): show the interplay pictures under Better together
- docs(readme): seven mods
- docs(readme): the review's pages, worktrees and herdr-app 0.1.16 in the intro
- docs(readme): lead with the PR review
- docs: add contributing guide, agent guide and PR template
- docs(github): add issue forms for bugs and ideas
- docs(maintainers): behavior to preserve and a herdr-update skill
- docs(agents): read Behavior to preserve first, keep gh logged out in test windows
- docs(readme): new features of pr-review 0.15, goto 0.4 and chatbar 0.4, Hide names and Power Tools
- docs(corgi): describe the PR-based release and bundle
- docs(readme): release and bundle go through a pull request
- docs(readme): pitch Corgi at the top and move pictures to the framed style
- docs(readme): bring the Corgi logo back above the title card
- docs: plainer wording in README, RECIPE, CONVENTIONS, AGENTS and CONTRIBUTING

## 0.2.0 (2026-11-14)

### Features

- bundle: pr-review v0.3.0
- corgi: hover texts, report when the popup is open
- bundle: pr-review v0.4.0, goto/chatbar/timetrack/dictate v0.2.0
- bundle: add resume v0.1.1
- bundle: pr-review v0.5.0, resume v0.2.0
- bundle: resume v0.3.0 with preview, dictate v0.3.0
- bundle: pr-review v0.6.0
- bundle: pr-review v0.7.0
- bundle: pr-review v0.8.0, chatbar v0.2.1
- bundle: pr-review v0.8.1
- layouts: a place for the minimized review entry
- bundle: pr-review v0.9.0
- corgi: the popup lists the settings rows other mods publish
- bundle: resume v0.4.0

### Fixes

- bundle: resume v0.3.1

### Other

- chore: bundle pr-review v0.2.0
- chore: bundle pr-review v0.2.1
- docs: a fuller gallery card

## 0.1.0

- The Corgi layout: one Herdr window with Go to, PR review, the chat bar, dictation and the time tracker.
- The corgi CLI: enable, disable, status, update, rollback, diff, resolve, dev, save, release, bundle, sync, doctor and config.
- Updates wait a few days after a release before they are offered (minimum release age), with an opt-in for early updates.
- Local edits to a mod survive updates through a three-way merge.
- The updater mod, the shared conventions and the interplay test.
