#!/usr/bin/env python3
"""Claude Code token use per session, day, project and context, kept beyond the 30 days of transcripts.

    python3 collect.py [--data DIR] [--contexts '{"blue": "~/.claude-blue", "red": null}'] [--categorize]

Reads every transcript under <config dir>/projects (sessions and their subagents), counts each API response once,
and writes <data>/history.json: per day and session the tokens (input, output, cache write, cache read), the
models and, when `ccusage` is installed, the dollars at API list prices. Days are kept for 60 days, then rolled
into ISO weeks and calendar months that are kept forever. report.json has the last 24 hours by hour and the run's
status. Mods' own headless model calls come from the ledger (ledger.py).

--contexts maps a context id to its CLAUDE_CONFIG_DIR (null: ~/.claude). Without it: "default" for
$CLAUDE_CONFIG_DIR or ~/.claude, and one context per ~/.claude-<name> folder that has projects/.
--categorize asks Claude (a PAID call, logged to the ledger) for the category of uncategorized sessions; only when
"categorizer": {"enabled": true} is set in usage.config.json.
Exit 0: complete. Exit 2: written, but a source could not be read (report["errors"]).
"""
import datetime as dt
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import ledger  # noqa: E402

HOME = pathlib.Path.home()
MOD = pathlib.Path(__file__).resolve().parent
DATA = ledger.app_home() / "usage-data"
HISTORY_DAYS = 60        # days kept as days; older ones roll up into ISO weeks and calendar months
CALENDAR_DAYS = 400      # per-day totals per context for the year calendar
TOP_PARTS = 5            # parts kept per session and day/week, plus one "Other parts" so they add up
SPLIT = ("in", "out", "cw", "cr")
NO_PROJECT = "(no project)"
MOD_PROJECT = "(mod calls)"
MOD_CATEGORY = "Mod calls"
UNCATEGORIZED = "Uncategorized"
TICKET = re.compile(r"\b([A-Z][A-Z0-9]{1,9}-\d{1,6})\b")
GH_REF = re.compile(r"\b([\w.-]+/[\w.-]+)#(\d+)\b")
PREFIX = re.compile(r"^\[([^\]]+)\]\s*")
SECRETISH = re.compile(r"[A-Za-z0-9+/_=-]{32,}")
REMOTE = re.compile(r"^(?:[\w+.-]+://)?(?:[^@/]+@)?[^/:]+[:/](.+?)(?:\.git)?/?$")


# --- Files and settings

def load(name, default):
    try:
        return json.loads((DATA / name).read_text())
    except (FileNotFoundError, ValueError):
        return default


def save(name, value, compact=False):
    tmp = DATA / f".{name}.{os.getpid()}.tmp"  # the dialog and a manual run may write at once
    tmp.write_text(json.dumps(value, ensure_ascii=False, **({"separators": (",", ":")} if compact else {"indent": 1})))
    tmp.replace(DATA / name)


def settings():
    """The mod's config.json with <app home>/usage.config.json on top (top-level keys replace, categorizer merges)."""
    base = json.loads((MOD / "config.json").read_text())
    try:
        mine = json.loads((ledger.app_home() / "usage.config.json").read_text())
    except (FileNotFoundError, ValueError):
        mine = {}
    return {**base, **mine, "categorizer": {**base["categorizer"], **(mine.get("categorizer") or {})}}


def contexts(arg=None):
    """{context id: config dir}. A dir named by two contexts counts for the first."""
    if arg:
        out = {}
        for cid, d in json.loads(arg).items():
            p = pathlib.Path(d).expanduser() if d else HOME / ".claude"
            if p not in out.values():
                out[cid] = p
        return out
    out = {"default": pathlib.Path(os.environ.get("CLAUDE_CONFIG_DIR") or HOME / ".claude").expanduser()}
    for p in sorted(HOME.glob(".claude-*")):
        if (p / "projects").is_dir() and p not in out.values():
            out[p.name.removeprefix(".claude-")] = p
    return out


# --- One transcript

def first_prompt(entry):
    if entry.get("type") != "user" or entry.get("isMeta"):
        return None
    content = (entry.get("message") or {}).get("content")
    texts = [content] if isinstance(content, str) else [
        c.get("text", "") for c in content or [] if isinstance(c, dict) and c.get("type") == "text"]
    for text in texts:
        text = text.strip()
        if text and not text.startswith("<"):
            return text
    return None


def local_hour(ts):
    return dt.datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone().strftime("%Y-%m-%dT%H")


def scan(path):
    """Messages of one transcript, each API response once: [[key, local hour, model, in, out, cw, cr]], and the
    session's title, folder, branch and first prompt."""
    msgs, seen, branches = [], set(), {}
    meta = {"custom": None, "ai": None, "cwd": None, "branch": None, "prompt": None}
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            usage = '"usage"' in line and '"assistant"' in line
            if not (usage or '"customTitle"' in line or '"aiTitle"' in line or '"type":"user"' in line
                    or meta["cwd"] is None):
                continue
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if not isinstance(e, dict):
                continue
            meta["cwd"] = meta["cwd"] or e.get("cwd")
            if e.get("gitBranch"):
                branches[e["gitBranch"]] = branches.get(e["gitBranch"], 0) + 1
            if e.get("type") == "custom-title":
                meta["custom"] = e.get("customTitle")
            elif e.get("type") == "ai-title":
                meta["ai"] = e.get("aiTitle")
            elif e.get("type") == "user" and not meta["prompt"]:
                meta["prompt"] = (first_prompt(e) or "")[:500] or None
            elif e.get("type") == "assistant":
                msg = e.get("message") or {}
                u, model = msg.get("usage"), msg.get("model") or "?"
                if not u or not e.get("timestamp") or model == "<synthetic>":
                    continue
                key = hashlib.sha1(f"{msg.get('id')}:{e.get('requestId')}".encode()).hexdigest()[:12] \
                    if msg.get("id") else hashlib.sha1(line.encode()).hexdigest()[:12]
                if key in seen:
                    continue
                seen.add(key)
                msgs.append([key, local_hour(e["timestamp"]), model, u.get("input_tokens") or 0,
                             u.get("output_tokens") or 0, u.get("cache_creation_input_tokens") or 0,
                             u.get("cache_read_input_tokens") or 0])
    meta["branch"] = max(branches, key=branches.get) if branches else None
    return msgs, meta


def agent_name(path):
    """(name, kind) of a subagent transcript: its description, else its brief; the kind is its type."""
    try:
        m = json.loads(path.with_name(path.name.removesuffix(".jsonl") + ".meta.json").read_text())
    except (OSError, ValueError):
        m = {}
    desc = (m.get("description") or "").strip()
    if " " not in desc:
        try:
            with open(path, encoding="utf-8", errors="replace") as f:
                desc = next((" ".join(t.split()) for t in (first_prompt(json.loads(x)) for x in f if '"type":"user"' in x)
                             if t), None) or desc
        except (OSError, ValueError):
            pass
    kind = "Workflow" if "workflows" in path.parts else m.get("agentType") or "Agent"
    return SECRETISH.sub("[…]", desc[:120]) or path.stem, kind


def read_dir(cfg_dir, cache):
    """Every transcript under cfg_dir/projects, from the cache when unchanged: [(path, sid, enc, part, entry)]."""
    out = []
    root = cfg_dir / "projects"
    for path in sorted(root.rglob("*.jsonl")) if root.is_dir() else []:
        rel = path.relative_to(root).parts
        if len(rel) == 2:
            sid, part = path.stem, None
        elif len(rel) > 3 and rel[2] == "subagents":
            sid, part = rel[1], True
        else:
            continue
        st = path.stat()
        stamp = f"v1:{st.st_mtime_ns}:{st.st_size}"
        hit = cache.get(str(path))
        if not hit or hit["stamp"] != stamp:
            msgs, meta = scan(path)
            hit = {"stamp": stamp, "msgs": msgs}
            if part:
                hit["part"] = list(agent_name(path))
            else:
                hit["meta"] = meta
            cache[str(path)] = hit
        out.append((str(path), sid, rel[0], hit))
    return out


# --- Dollars (optional): ccusage's exact per-day, per-model cost, shared out by weighted tokens

def weight(t):
    """Input-token equivalents at list-price ratios: output 5x, cache write 1.25x, cache read 0.1x."""
    i, o, cw, cr = t
    return i + 5 * o + 1.25 * cw + 0.1 * cr


def ccusage(cfg_dir, since, until):
    """{(day, model): dollars per weighted token}, None when ccusage is not installed. Raises on any other problem."""
    try:
        out = subprocess.run(["ccusage", "claude", "daily", "--since", since.strftime("%Y%m%d"), "--until",
                              until.strftime("%Y%m%d"), "--json", "--breakdown", "--offline"],
                             env={**os.environ, "CLAUDE_CONFIG_DIR": str(cfg_dir)}, capture_output=True, text=True,
                             timeout=300)
    except FileNotFoundError:
        return None
    if out.returncode != 0:
        raise RuntimeError(f"ccusage: {out.stderr.strip()[:300]}")
    rates = {}
    for day in json.loads(out.stdout).get("daily", []):
        for mb in day.get("modelBreakdowns", []):
            w = weight([mb.get("inputTokens", 0), mb.get("outputTokens", 0), mb.get("cacheCreationTokens", 0),
                        mb.get("cacheReadTokens", 0)])
            if w:
                rates[(day["date"], mb["modelName"])] = mb.get("cost", 0) / w
    return rates


# --- Entries: one per session and day (or hour, week, month)

def blank(ctx):
    return {"context": ctx, "tokens": 0, "in": 0, "out": 0, "cw": 0, "cr": 0, "cost": None, "models": {}}


def add(e, model, t, cost):
    """t = [in, out, cw, cr]; cost None means unknown and keeps a known cost as it is."""
    n = sum(t)
    e["tokens"] += n
    for k, v in zip(SPLIT, t):
        e[k] += v
    m = e["models"].setdefault(model, [0, None])
    m[0] += n
    if cost is not None:
        e["cost"] = round((e["cost"] or 0) + cost, 6)
        m[1] = round((m[1] or 0) + cost, 6)


def top_parts(parts):
    """Parts merged by (name, kind), the TOP_PARTS biggest kept, the rest summed, so they still add up."""
    by = {}
    for p in parts:
        x = by.setdefault((p["name"], p.get("kind", "")), {"name": p["name"], "kind": p.get("kind", ""), "tokens": 0,
                                                             "cost": None})
        x["tokens"] += p["tokens"]
        if p.get("cost") is not None:
            x["cost"] = round((x["cost"] or 0) + p["cost"], 6)
        if p.get("calls"):
            x["calls"] = x.get("calls", 0) + p["calls"]
    out = sorted(by.values(), key=lambda x: -x["tokens"])
    if len(out) > TOP_PARTS + 1:
        rest = out[TOP_PARTS:]
        costs = [r["cost"] for r in rest if r["cost"] is not None]
        out = out[:TOP_PARTS] + [{"name": "Other parts", "kind": "", "tokens": sum(r["tokens"] for r in rest),
                                  "cost": round(sum(costs), 6) if costs else None}]
    return out


def aggregate(ctx, files, rates, since_hour):
    """Days {day: {sid: entry}} and hours since since_hour {hour: {sid: entry}} of one context's transcripts.
    A response copied into another file (a forked session) counts once, for the file whose first response is older."""
    days, hours, parts, seen = {}, {}, {}, set()
    for _, sid, _, hit in sorted(files, key=lambda f: min((m[1] for m in f[3]["msgs"]), default="")):
        name, kind = hit.get("part") or ("Main session", "main")
        for key, hour, model, *t in hit["msgs"]:
            if key in seen:
                continue
            seen.add(key)
            day = hour[:10]
            cost = None if rates is None else weight(t) * rates.get((day, model), 0)
            add(days.setdefault(day, {}).setdefault(sid, blank(ctx)), model, t, cost)
            if hour >= since_hour:
                add(hours.setdefault(hour, {}).setdefault(sid, blank(ctx)), model, t, cost)
            p = parts.setdefault((day, sid), {}).setdefault((name, kind), {"name": name, "kind": kind, "tokens": 0,
                                                                          "cost": None})
            p["tokens"] += sum(t)
            if cost is not None:
                p["cost"] = round((p["cost"] or 0) + cost, 6)
    for (day, sid), ps in parts.items():
        if any(k != "main" for _, k in ps):  # no subagent that day: nothing to split
            days[day][sid]["parts"] = top_parts(list(ps.values()))
    return days, hours


def put(x, model, tokens, cost):
    """A ledger call into an entry: its tokens have no split."""
    x["tokens"] += tokens
    x["cost"] = round((x["cost"] or 0) + cost, 6)
    m = x["models"].setdefault(model, [0, 0])
    m[0] += tokens
    m[1] = round((m[1] or 0) + cost, 6)


def ledger_entries(since, since_hour):
    """The ledger as entries: one session per context ("mods-<context>"), its features as parts (exact)."""
    days, hours, feats = {}, {}, {}
    for e in ledger.entries(since):
        at = dt.datetime.fromisoformat(e["at"]).astimezone()
        day, hour, ctx = at.date().isoformat(), at.strftime("%Y-%m-%dT%H"), e.get("context") or "default"
        tid, cost, tokens = f"mods-{ctx}", float(e.get("cost") or 0), int(e.get("tokens") or 0)
        put(days.setdefault(day, {}).setdefault(tid, blank(ctx)), e.get("model") or "?", tokens, cost)
        if hour >= since_hour:
            put(hours.setdefault(hour, {}).setdefault(tid, blank(ctx)), e.get("model") or "?", tokens, cost)
        f = feats.setdefault((day, tid), {}).setdefault(e.get("feature") or "?", {"name": e.get("feature") or "?",
                                                                                  "kind": e.get("model") or "",
                                                                                  "tokens": 0, "cost": 0.0, "calls": 0})
        f["tokens"] += tokens
        f["cost"] = round(f["cost"] + cost, 6)
        f["calls"] += 1
    for (day, tid), fs in feats.items():
        days[day][tid]["parts"] = top_parts(list(fs.values()))
    return days, hours


# --- History: exact per-day numbers per session, kept forever (days -> weeks + months after HISTORY_DAYS)

def iso_week(day):
    y, w, _ = dt.date.fromisoformat(day).isocalendar()
    return f"{y}-W{w:02d}"


def merge_day(stored, fresh):
    """Monotonic: a recount that sees less (transcripts deleted after 30 days) never lowers a session's day."""
    for tid, e in fresh.items():
        old = stored.get(tid)
        if old is None or e["tokens"] >= old["tokens"]:
            if old is not None and e["cost"] is None and e["tokens"] == old["tokens"]:
                e = {**e, "cost": old.get("cost")}
            stored[tid] = e


def add_into(bucket, tid, e, parts):
    """Sums a day entry into a week (with parts) or a month."""
    b = bucket.setdefault(tid, blank(e["context"]))
    b["tokens"] += e["tokens"]
    for k in SPLIT:
        b[k] += e.get(k, 0)
    if e.get("cost") is not None:
        b["cost"] = round((b["cost"] or 0) + e["cost"], 6)
    for model, (n, c) in e.get("models", {}).items():
        m = b["models"].setdefault(model, [0, None])
        m[0] += n
        if c is not None:
            m[1] = round((m[1] or 0) + c, 6)
    if parts and e.get("parts"):
        b["parts"] = top_parts(b.get("parts", []) + e["parts"])


def roll_up(hist, today):
    """Days older than HISTORY_DAYS move into their ISO week (with parts) and calendar month, once each: months
    come only from days, so a week across a month boundary never bends a month."""
    cutoff = (today - dt.timedelta(days=HISTORY_DAYS)).isoformat()
    for day in sorted(d for d in hist["days"] if d < cutoff):
        for tid, e in hist["days"].pop(day).items():
            add_into(hist["weeks"].setdefault(iso_week(day), {}), tid, e, True)
            add_into(hist["months"].setdefault(day[:7], {}), tid, e, False)
        hist["rolled"].append(day)


def calendar(hist, today):
    """Per-day tokens per context for the year calendar, kept CALENDAR_DAYS (days outlive their entries)."""
    for day, tasks in hist["days"].items():
        by = {}
        for e in tasks.values():
            by[e["context"]] = by.get(e["context"], 0) + e["tokens"]
        hist["daily"][day] = by
    keep = (today - dt.timedelta(days=CALENDAR_DAYS)).isoformat()
    hist["daily"] = {d: v for d, v in sorted(hist["daily"].items()) if d >= keep}


# --- Projects: a session's folder -> its repo's origin remote, the same for every clone and worktree

def remote_key(url):
    m = REMOTE.match((url or "").strip())
    parts = m.group(1).strip("/").split("/") if m else []
    return "/".join(parts[-2:]) if len(parts) >= 2 else None


def git_project(path):
    run = lambda *a: subprocess.run(["git", "-C", str(path), *a], capture_output=True, text=True, timeout=20)
    r = run("config", "--get", "remote.origin.url")
    if r.returncode == 0 and remote_key(r.stdout):
        return remote_key(r.stdout)
    r = run("rev-parse", "--show-toplevel")
    return f"local:{pathlib.Path(r.stdout.strip()).name}" if r.returncode == 0 else None


def encoded(path):
    return re.sub(r"[^A-Za-z0-9]", "-", path)  # how Claude Code names a folder's project dir


def project_key(cwd, known, git=None):
    """owner/repo of the origin remote; local:<name> for a repo without one; dir:<name> without a repo; NO_PROJECT
    for home and temp folders. Cached in known ({cwd: key}): one git call per new folder."""
    git = git or git_project
    if not cwd:
        return NO_PROJECT
    if cwd in known:
        return known[cwd]
    p = pathlib.Path(cwd)
    if p == HOME or cwd.startswith(("/tmp/", "/private/", "/var/folders/")):
        key = NO_PROJECT
    elif p.is_dir():
        key = git(p) or f"dir:{p.name}"
    elif ".worktrees" in p.parts or ".claude" in p.parts:  # a removed <clone>/.worktrees/x or <clone>/.claude/worktrees/x
        mark = ".worktrees" if ".worktrees" in p.parts else ".claude"
        key = project_key(str(pathlib.Path(*p.parts[:p.parts.index(mark)])), known, git)
    else:  # gone: a removed ~/.herdr/worktrees/<repo>/<branch> or clone, the repo of that name seen before
        parts = p.parts
        name = parts[parts.index("worktrees") + 1] if "worktrees" in parts[:-1] and ".herdr" in parts else p.name
        key = next((k for k in known.values() if "/" in k and k.split("/")[-1] == name), f"dir:{p.name}")
    known[cwd] = key
    return key


# --- Categories: override > [prefix] in the title > the categorizer's verdict > Uncategorized

def prefix_category(title, cfg):
    m = PREFIX.match(title or "")
    if not m:
        return None
    label = m.group(1).strip().lower()
    return cfg["aliases"].get(label) or next((c for c in cfg["categories"] if c.lower() == label), None)


def category(tid, meta, cfg, overrides, verdicts):
    """(category, source, reason) in the order: your override, a [prefix] in the /rename title, the categorizer."""
    if overrides.get(tid):
        return overrides[tid], "user", "set by you"
    c = prefix_category(meta.get("custom"), cfg)
    if c:
        return c, "prefix", f"title prefix in \"{meta['custom']}\""
    v = verdicts.get(tid) or {}
    if v.get("category") in cfg["categories"]:
        return v["category"], "categorizer", v.get("reason") or "no reason given"
    return UNCATEGORIZED, "none", "no override, no title prefix"


def find_ticket(meta):
    """A ticket key or GitHub ref named in the title or the branch, as written (nothing is looked up)."""
    for text in (meta.get("custom"), meta.get("ai"), meta.get("branch")):
        m = TICKET.search(text or "")
        if m:
            return m.group(1)
    for text in (meta.get("custom"), meta.get("ai")):
        m = GH_REF.search(text or "")
        if m:
            return f"{m.group(1)}#{m.group(2)}"
    return None


def to_categorize(tasks, metas, cfg, overrides, verdicts):
    return [tid for tid in tasks if tid in metas and not tid.startswith("mods-") and
            category(tid, metas[tid], cfg, overrides, verdicts)[1] == "none" and tid not in verdicts
            and (metas[tid].get("custom") or metas[tid].get("ai") or metas[tid].get("prompt"))]


def ask(items, cfg, ctx, cfg_dir):
    """PAID: one Claude call for up to 25 sessions, logged to the ledger. [{id, category, reason, title, project}]."""
    listing = "\n".join(f"- {n}: {d}" for n, d in cfg["categories"].items())
    prompt = ("Put each coding session into exactly one category and give it a short title.\n\nCategories:\n" + listing +
              "\n\nRules:\n- Use only the categories above. If none fits or the information is too thin, answer "
              f"\"{UNCATEGORIZED}\".\n- title: one short sentence (at most 8 words) saying what the session does.\n"
              "- project: the repo, product or feature worked on, short; leave it out when unclear.\n"
              "- reason: one short sentence with the evidence.\n\nSessions (JSON):\n" + json.dumps(items, ensure_ascii=False))
    schema = {"type": "object", "required": ["items"], "properties": {"items": {"type": "array", "items": {
        "type": "object", "required": ["id", "category"],
        "properties": {k: {"type": "string"} for k in ("id", "category", "reason", "title", "project")}}}}}
    c = cfg["categorizer"]
    out = ledger.claude("usage: categorize sessions", prompt, context=ctx, config_dir=cfg_dir, model=c["model"],
                        schema=schema, budget=c["budget"], system="You sort coding sessions into categories. "
                        "Answer only with the requested JSON.")
    return (out or {}).get("items", [])


def categorize(todo, metas, ctx_of, dirs, cfg, verdicts, errors):
    for ctx in sorted({ctx_of[t] for t in todo}):
        mine = [t for t in todo if ctx_of[t] == ctx]
        for i in range(0, len(mine), 25):
            batch = [{"id": t, "title": metas[t].get("custom") or metas[t].get("ai") or "",
                      "folder": os.path.basename(metas[t].get("cwd") or ""), "branch": metas[t].get("branch"),
                      "prompt": SECRETISH.sub("[…]", metas[t].get("prompt") or "")} for t in mine[i:i + 25]]
            try:
                answers = {a["id"]: a for a in ask(batch, cfg, ctx, dirs[ctx])}
            except Exception as e:  # noqa: BLE001 -- reported, never a verdict
                errors.append(f"categorizer ({ctx}): {e}")
                break
            for item in batch:
                a = answers.get(item["id"]) or {}
                verdicts[item["id"]] = {k: SECRETISH.sub("[…]", (a.get(k) or "").strip()[:120]) or None
                                        for k in ("category", "reason", "title", "project")}


# --- The run

def build(ctx_dirs, today=None, now=None, do_categorize=False, git=None):
    DATA.mkdir(parents=True, exist_ok=True)
    now = now or dt.datetime.now().astimezone()
    today = today or now.date()
    since_hour = (now - dt.timedelta(hours=23)).strftime("%Y-%m-%dT%H")
    keep_from = (today - dt.timedelta(days=HISTORY_DAYS)).isoformat()
    cfg = settings()
    errors, status = [], {}
    hist = load("history.json", {})
    for k, v in (("v", 1), ("days", {}), ("weeks", {}), ("months", {}), ("rolled", []), ("daily", {}), ("tasks", {})):
        hist.setdefault(k, v)
    cache = load("files.json", {})
    fresh, recent, metas, encs, ctx_of, alive, priced = {}, {}, {}, {}, {}, set(), False
    for ctx, cfg_dir in ctx_dirs.items():
        if not (cfg_dir / "projects").is_dir():
            status[ctx] = "no transcripts"
            continue
        files = read_dir(cfg_dir, cache)
        alive.update(f[0] for f in files)
        days = sorted({m[1][:10] for f in files for m in f[3]["msgs"]})
        rates = None
        if days:
            try:
                rates = ccusage(cfg_dir, dt.date.fromisoformat(days[0]), today)
            except Exception as e:  # noqa: BLE001 -- tokens still count; the dollars are missing for this run
                errors.append(f"{ctx}: {e}")
        priced = priced or rates is not None
        d, h = aggregate(ctx, files, rates, since_hour)
        for day, tasks in d.items():
            fresh.setdefault(day, {}).update(tasks)
        for hour, tasks in h.items():
            recent.setdefault(hour, {}).update(tasks)
        for _, sid, enc, hit in files:
            ctx_of.setdefault(sid, ctx)
            encs.setdefault(sid, enc)
            if "meta" in hit:
                metas[sid] = hit["meta"]
        status[ctx] = "ok"
    save("files.json", {k: v for k, v in cache.items() if k in alive}, compact=True)

    ld, lh = ledger_entries(today - dt.timedelta(days=ledger.KEEP_MONTHS * 31), since_hour)
    for src, dst in ((ld, fresh), (lh, recent)):
        for k, tasks in src.items():
            dst.setdefault(k, {}).update(tasks)
    rolled = set(hist["rolled"])
    for day, tasks in fresh.items():
        if day not in rolled:  # an old day seen for the first time lands in days and rolls up below, once
            merge_day(hist["days"].setdefault(day, {}), tasks)
    calendar(hist, today)
    roll_up(hist, today)

    overrides, verdicts, known = load("overrides.json", {}), load("verdicts.json", {}), load("project-paths.json", {})
    seen = {tid for tasks in fresh.values() for tid in tasks}
    todo = to_categorize(seen, metas, cfg, overrides, verdicts)
    if do_categorize and cfg["categorizer"]["enabled"] and todo:
        categorize(todo, metas, ctx_of, ctx_dirs, cfg, verdicts, errors)
        save("verdicts.json", verdicts)
        todo = to_categorize(seen, metas, cfg, overrides, verdicts)
    for tid in seen:
        if tid.startswith("mods-"):
            hist["tasks"][tid] = {"title": "Mod model calls", "context": tid.removeprefix("mods-"), "folder": "",
                                  "project": MOD_PROJECT, "category": MOD_CATEGORY, "category_source": "ledger",
                                  "category_reason": "headless calls of Herdr mods (ledger)", "ticket": None,
                                  "feature": None}
            continue
        meta = metas.get(tid) or {}
        cwd = meta.get("cwd") or next((c for c in known if encoded(c) == encs.get(tid)), None)
        v = verdicts.get(tid) or {}
        cat, source, reason = category(tid, meta, cfg, overrides, verdicts)
        ticket = find_ticket(meta)
        hist["tasks"][tid] = {
            "title": PREFIX.sub("", meta.get("custom") or "") or v.get("title") or meta.get("ai")
            or " ".join((meta.get("prompt") or "").split())[:80] or tid[:8],
            "context": ctx_of.get(tid), "folder": os.path.basename(cwd or ""), "project": project_key(cwd, known, git),
            "category": cat, "category_source": source, "category_reason": reason, "ticket": ticket,
            "feature": ticket or v.get("project")}
    save("project-paths.json", known)
    used = {tid for b in ("days", "weeks", "months") for d in hist[b].values() for tid in d}
    hist["tasks"] = {tid: m for tid, m in hist["tasks"].items() if tid in used or tid in seen}
    for tid, m in hist["tasks"].items():  # an override set or removed in the dialog applies to old sessions too
        if m["category_source"] in ("user", "none") or tid in overrides:
            if overrides.get(tid):
                m.update(category=overrides[tid], category_source="user", category_reason="set by you")
            elif m["category_source"] == "user":
                m.update(category=UNCATEGORIZED, category_source="none", category_reason="override removed")
    hist["generated_at"] = now.isoformat(timespec="seconds")
    save("history.json", hist, compact=True)
    report = {
        "generated_at": hist["generated_at"], "today": today.isoformat(), "priced": priced,
        "contexts": {c: {"dir": "~/" + str(p.relative_to(HOME)) if p.is_relative_to(HOME) else str(p),
                         "status": status.get(c)} for c, p in ctx_dirs.items()},
        "categories": [*cfg["categories"], UNCATEGORIZED],
        "categorizer": {"enabled": bool(cfg["categorizer"]["enabled"]), "model": cfg["categorizer"]["model"],
                        "pending": len(todo)},
        "recent": {h: t for h, t in sorted(recent.items()) if h >= since_hour}, "errors": errors,
    }
    save("report.json", report)
    return report, hist


def main(argv):
    global DATA
    import argparse
    import fcntl
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--data")
    ap.add_argument("--contexts")
    ap.add_argument("--categorize", action="store_true")
    a = ap.parse_args(argv)
    if a.data:
        DATA = pathlib.Path(a.data).expanduser()
    DATA.mkdir(parents=True, exist_ok=True)
    lock = open(DATA / ".collect.lock", "w")
    try:  # one run at a time (two dialogs, a manual run): the others would redo the same work
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print(json.dumps({"busy": True}))
        return 0
    r, h = build(contexts(a.contexts), do_categorize=a.categorize)
    print(json.dumps({"days": len(h["days"]), "weeks": len(h["weeks"]), "months": len(h["months"]),
                      "sessions": len(h["tasks"]), "contexts": r["contexts"], "errors": r["errors"]}))
    return 2 if r["errors"] else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
