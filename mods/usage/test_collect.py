"""Run: python3 test_collect.py  (offline: no ccusage, no model, no network). Prints "all passed"."""
import datetime as dt
import json
import os
import pathlib
import tempfile

TMP = pathlib.Path(tempfile.mkdtemp())
os.environ["HERDR_APP_HOME"] = str(TMP / "app")  # before the import: the ledger and settings live there
import collect  # noqa: E402
import ledger  # noqa: E402

ledger.selftest()
collect.DATA = TMP / "app" / "usage-data"
ledger.LEDGER = collect.DATA / "ledger"
collect.ccusage = lambda cfg_dir, since, until: None  # not installed: tokens only, dollars unknown

NOW = dt.datetime(2026, 11, 20, 15, 30).astimezone()
TODAY = NOW.date()
UTC = lambda d, h: dt.datetime.combine(d, dt.time(h)).astimezone().astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
import atexit, shutil  # noqa: E401,E402
(pathlib.Path.home() / ".cache").mkdir(exist_ok=True)
CODE = pathlib.Path(tempfile.mkdtemp(dir=pathlib.Path.home() / ".cache"))  # temp folders themselves are "no project"
atexit.register(shutil.rmtree, CODE)
atexit.register(shutil.rmtree, TMP)
REPO = CODE / "bookshelf"
REPO.mkdir(parents=True)


def line(**e):
    return json.dumps(e, separators=(",", ":")) + "\n"


def reply(mid, day, hour, model="claude-sonnet-4-5", i=100, o=20, cw=0, cr=0):
    return line(type="assistant", timestamp=UTC(day, hour), requestId="r" + mid, cwd=str(REPO), gitBranch="feat/ABC-12-x",
                message={"id": mid, "model": model, "usage": {"input_tokens": i, "output_tokens": o,
                                                              "cache_creation_input_tokens": cw,
                                                              "cache_read_input_tokens": cr}})


def session(cfg, sid, lines, enc="-tmp-code-bookshelf"):
    p = cfg / "projects" / enc / f"{sid}.jsonl"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text("".join(lines))
    return p


# Two contexts, each its own Claude config dir.
blue, red = TMP / ".claude-blue", TMP / ".claude-red"
d1, d2 = TODAY - dt.timedelta(days=1), TODAY
main = session(blue, "s-blue", [
    line(type="user", cwd=str(REPO), message={"content": "Add the shelf view"}),
    line(type="custom-title", customTitle="[fix] Shelf crash ABC-12"),
    reply("m1", d1, 10, i=100, o=20, cw=50, cr=1000),
    reply("m1", d1, 10, i=100, o=20, cw=50, cr=1000),  # the same response logged twice counts once
    reply("m2", d2, 14, model="claude-opus-4-1", i=10, o=5),
    line(type="assistant", timestamp=UTC(d2, 14), message={"id": "m3", "model": "<synthetic>", "usage": {"input_tokens": 9}}),
])
sub = main.with_suffix("") / "subagents"
sub.mkdir(parents=True)
(sub / "agent-a.meta.json").write_text(json.dumps({"description": "Write the shelf tests", "agentType": "general-purpose"}))
(sub / "agent-a.jsonl").write_text(reply("a1", d2, 14, i=40, o=10))
session(red, "s-red", [line(type="user", cwd="/tmp/x", message={"content": "hello"}), reply("r0", d2, 8, i=1, o=1),
                            reply("r1", d2, 9, i=7, o=3)])
# A forked session copies the history of its parent: those responses count once.
session(red, "s-fork", [reply("r1", d2, 9, i=7, o=3), reply("r2", d2, 15, i=1, o=1)])

git = lambda p: "acme/bookshelf" if p == REPO else None
ctxs = collect.contexts(json.dumps({"blue": str(blue), "red": str(red), "same": str(red)}))
assert list(ctxs) == ["blue", "red"], ctxs  # a dir named twice counts for the first context
r, h = collect.build(ctxs, today=TODAY, now=NOW, git=git)
assert r["errors"] == [] and r["priced"] is False and r["contexts"]["blue"]["status"] == "ok", r

day1, day2 = h["days"][d1.isoformat()], h["days"][d2.isoformat()]
e = day1["s-blue"]
assert (e["context"], e["tokens"], e["in"], e["out"], e["cw"], e["cr"], e["cost"]) == ("blue", 1170, 100, 20, 50, 1000, None), e
e = day2["s-blue"]
assert e["tokens"] == 15 + 50 and e["models"] == {"claude-opus-4-1": [15, None], "claude-sonnet-4-5": [50, None]}, e
assert [(p["name"], p["kind"], p["tokens"]) for p in e["parts"]] == [
    ("Write the shelf tests", "general-purpose", 50), ("Main session", "main", 15)], e["parts"]
assert "parts" not in day1["s-blue"]  # no subagent that day: nothing to split
assert day2["s-red"]["tokens"] == 12 and day2["s-fork"]["tokens"] == 2 and day2["s-fork"]["context"] == "red"

t = h["tasks"]["s-blue"]
assert t["title"] == "Shelf crash ABC-12" and t["project"] == "acme/bookshelf" and t["folder"] == "bookshelf", t
assert (t["category"], t["category_source"]) == ("Bug fixing", "prefix") and t["ticket"] == "ABC-12" == t["feature"], t
assert h["tasks"]["s-red"]["project"] == collect.NO_PROJECT and h["tasks"]["s-red"]["title"] == "hello"
assert h["daily"][d2.isoformat()] == {"blue": 65, "red": 14}

# The last 24 hours by hour, for the 24-hour range.
hours = r["recent"]
assert sum(e["tokens"] for t in hours.values() for e in t.values()) == 65 + 14, hours  # yesterday 10:00 is more than 24 hours ago
assert f"{d2.isoformat()}T14" in hours

# A second run reads unchanged files from the cache and gives the same; a deleted transcript never lowers a day.
r2, h2 = collect.build(ctxs, today=TODAY, now=NOW, git=git)
assert h2["days"] == h["days"]
main.unlink()
_, h3 = collect.build(ctxs, today=TODAY, now=NOW, git=git)
assert h3["days"][d1.isoformat()]["s-blue"]["tokens"] == 1170 and "s-blue" in h3["tasks"]

# Dollars when ccusage answers: its exact per-day model cost shared out by weighted tokens.
collect.ccusage = lambda cfg_dir, since, until: {(d2.isoformat(), "claude-sonnet-4-5"): 0.001}
_, h4 = collect.build({"red": red}, today=TODAY, now=NOW, git=git)
assert abs(h4["days"][d2.isoformat()]["s-red"]["cost"] - (1 + 5 + 7 + 5 * 3) * 0.001) < 1e-9
def broken(cfg_dir, since, until):
    raise RuntimeError("ccusage: boom")
collect.ccusage = broken
r5, h5 = collect.build({"red": red}, today=TODAY, now=NOW, git=git)
assert r5["errors"] == ["red: ccusage: boom"] and h5["days"][d2.isoformat()]["s-fork"]["cost"] is not None  # kept
collect.ccusage = lambda cfg_dir, since, until: None

# Mods' own calls come from the ledger: one session per context, features as parts, exact dollars.
ledger.log("PR walkthrough", "blue", "haiku", 0.02, 300)
ledger.log("PR walkthrough", "blue", "sonnet", 0.10, 700)
r6, h6 = collect.build(ctxs, today=dt.date.today(), git=git)
m = h6["days"][dt.date.today().isoformat()]["mods-blue"]
assert m["tokens"] == 1000 and abs(m["cost"] - 0.12) < 1e-9 and m["parts"][0]["calls"] == 2, m
assert h6["tasks"]["mods-blue"]["project"] == collect.MOD_PROJECT

# History: days -> ISO weeks (with parts) and months after HISTORY_DAYS, each day once; a week across two months
# never bends a month.
blank = lambda tok, cost, parts=None: {**collect.blank("blue"), "tokens": tok, "in": tok, "cost": cost,
                                      "models": {"m": [tok, cost]}, **({"parts": parts} if parts else {})}
hist = {"days": {"2026-08-31": {"t": blank(10, 1.0, [{"name": "Main session", "kind": "main", "tokens": 10, "cost": 1.0}])},
                 "2026-09-01": {"t": blank(20, None, [{"name": "Main session", "kind": "main", "tokens": 20, "cost": None}])},
                 "2026-11-01": {"t": blank(90, 9.0)}}, "weeks": {}, "months": {}, "rolled": []}
collect.roll_up(hist, dt.date(2026, 11, 9))
assert list(hist["days"]) == ["2026-11-01"] and hist["rolled"] == ["2026-08-31", "2026-09-01"]
w = hist["weeks"]["2026-W36"]["t"]
assert (w["tokens"], w["cost"], w["parts"][0]["tokens"], w["models"]["m"]) == (30, 1.0, 30, [30, 1.0]), w
assert hist["months"]["2026-08"]["t"]["tokens"] == 10 and hist["months"]["2026-09"]["t"]["tokens"] == 20
assert hist["months"]["2026-09"]["t"]["cost"] is None and "parts" not in hist["months"]["2026-09"]["t"]
collect.roll_up(hist, dt.date(2026, 11, 9))  # idempotent
assert hist["weeks"]["2026-W36"]["t"]["tokens"] == 30
assert collect.iso_week("2024-12-30") == "2025-W01" and collect.iso_week("2027-01-03") == "2026-W53"
# A rolled day seen again (a transcript kept longer) is not counted twice.
collect.save("history.json", {**h6, "days": {}, "rolled": [d1.isoformat(), d2.isoformat()]})
_, h7 = collect.build(ctxs, today=TODAY, now=NOW, git=git)
assert d1.isoformat() not in h7["days"]
days = {"t1": {"tokens": 5, "cost": 1.0}}
collect.merge_day(days, {"t1": {"tokens": 2, "cost": 0.5}, "t2": {"tokens": 1, "cost": None}})
assert days["t1"]["tokens"] == 5 and days["t2"]["tokens"] == 1
collect.merge_day(days, {"t1": {"tokens": 5, "cost": None}})
assert days["t1"]["cost"] == 1.0  # same count without ccusage keeps the known dollars

# Categories: your override > a [prefix] in the /rename title > the categorizer's verdict > Uncategorized.
cfg = collect.settings()
assert "Feature work" in cfg["categories"] and cfg["categorizer"]["enabled"] is False
meta = {"custom": "[review] Shelf PR"}
assert collect.category("x", meta, cfg, {"x": "Research"}, {"x": {"category": "Bug fixing"}})[:2] == ("Research", "user")
assert collect.category("x", meta, cfg, {}, {"x": {"category": "Bug fixing"}})[:2] == ("Review", "prefix")
assert collect.category("x", {"custom": "[Research] docs"}, cfg, {}, {})[0] == "Research"  # a category's own name
assert collect.category("x", {"custom": "[zzz] t"}, cfg, {}, {"x": {"category": "Bug fixing", "reason": "r"}}) == (
    "Bug fixing", "categorizer", "r")
assert collect.category("x", {"custom": "t"}, cfg, {}, {"x": {"category": "Made up"}})[:2] == (collect.UNCATEGORIZED, "none")
(TMP / "app" / "usage.config.json").write_text(json.dumps({"aliases": {"zzz": "Research"}, "categorizer": {"enabled": True}}))
cfg = collect.settings()
assert collect.prefix_category("[ZZZ] t", cfg) == "Research" and cfg["categorizer"] == {"enabled": True, "model": "haiku", "budget": 0.2}

# The categorizer is paid: only with --categorize and enabled, per context, and a failed call is no verdict.
asked = []
collect.ask = lambda items, cfg, ctx, cfg_dir: asked.append((ctx, [i["id"] for i in items])) or [
    {"id": i["id"], "category": "Research", "reason": "docs in the prompt", "title": "Read the shelf docs"} for i in items]
r8, h8 = collect.build(ctxs, today=TODAY, now=NOW, git=git)
assert asked == [] and r8["categorizer"]["pending"] >= 1
r8, h8 = collect.build(ctxs, today=TODAY, now=NOW, git=git, do_categorize=True)
assert ("red", ["s-fork", "s-red"]) in [(c, sorted(i)) for c, i in asked] or ("red", ["s-red"]) in asked, asked
assert h8["tasks"]["s-red"]["category_source"] == "categorizer" and r8["categorizer"]["pending"] == 0
def down(items, cfg, ctx, cfg_dir):
    raise RuntimeError("down")
collect.ask = down
collect.save("verdicts.json", {})
r9, _ = collect.build(ctxs, today=TODAY, now=NOW, git=git, do_categorize=True)
assert r9["errors"] and collect.load("verdicts.json", None) == {}
# An override from the dialog applies to old sessions too, and removing it goes back.
collect.save("overrides.json", {"s-blue": "Research"})
_, h10 = collect.build(ctxs, today=TODAY, now=NOW, git=git)
assert (h10["tasks"]["s-blue"]["category"], h10["tasks"]["s-blue"]["category_source"]) == ("Research", "user")
collect.save("overrides.json", {})
_, h11 = collect.build(ctxs, today=TODAY, now=NOW, git=git)
assert h11["tasks"]["s-blue"]["category"] == collect.UNCATEGORIZED

# Projects: origin remote as owner/repo, however it is spelled; one git call per folder; gone worktrees keep theirs.
for url in ("git@github.com:acme/shelf.git", "https://github.com/acme/shelf", "ssh://git@host/acme/shelf.git",
            "https://user@host:443/acme/shelf/", "git@gitlab.example:grp/acme/shelf.git"):
    assert collect.remote_key(url + "\n") == "acme/shelf", url
calls, known = [], {}
g = lambda p: calls.append(p) or ("acme/bookshelf" if p == REPO else None)
assert collect.project_key(str(REPO), known, g) == collect.project_key(str(REPO), known, g) == "acme/bookshelf"
assert len(calls) == 1
assert collect.project_key(str(REPO / ".worktrees" / "gone"), known, g) == "acme/bookshelf"
assert collect.project_key(str(collect.HOME / ".herdr" / "worktrees" / "bookshelf" / "old-branch"), known, g) == "acme/bookshelf"
assert collect.project_key("/tmp/scratch", known, g) == collect.NO_PROJECT
assert collect.project_key(str(collect.HOME), known, g) == collect.NO_PROJECT
assert collect.project_key(str(CODE), known, g) == f"dir:{CODE.name}"

print("all passed")
