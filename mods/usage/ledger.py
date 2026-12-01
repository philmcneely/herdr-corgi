"""The usage ledger: what Herdr mods spend on their own headless model calls.

Headless calls (`claude -p --no-session-persistence`) leave no transcript, so nothing else sees them. Any mod may
append one JSON line per call to <app home>/usage-data/ledger/usage-YYYY-MM.jsonl, from any language; the usage
dashboard shows them. The format is a public contract (PROVIDERS.md):

    {"at": "2026-12-01T09:30:12+01:00", "feature": "PR walkthrough", "context": "blue", "model": "haiku",
     "cost": 0.0123, "tokens": 4567, "ms": 2300, "ok": true, "tool": "claude"}

From Python:
    import ledger
    ledger.log("PR walkthrough", "blue", "gpt-5-codex", cost=0.0, tokens=12345, tool="codex")
    data = ledger.claude("Session categories", prompt, context="blue", config_dir=None, schema=SCHEMA)  # paid

Self-check without network: python3 ledger.py
"""
import datetime as dt
import json
import os
import pathlib
import subprocess
import time


def app_home():
    return pathlib.Path(os.environ.get("HERDR_APP_HOME") or pathlib.Path.home() / ".config/herdr-app")


LEDGER = app_home() / "usage-data" / "ledger"
KEEP_MONTHS = 24  # about 0.2 KB per call; the only record of these calls
LEAN = ["--no-session-persistence", "--output-format", "json",
        "--settings", '{"disableAllHooks":true}', "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
        "--disable-slash-commands"]


def log(feature, context, model, cost, tokens=0, ms=0, ok=True, tool="claude"):
    """Appends one call. cost in US dollars (0 when unknown), tokens = input + output + cache write + cache read."""
    LEDGER.mkdir(parents=True, exist_ok=True)
    now = dt.datetime.now().astimezone()
    line = json.dumps({"at": now.isoformat(timespec="seconds"), "feature": feature, "context": context, "model": model,
                       "cost": round(float(cost or 0), 6), "tokens": int(tokens or 0), "ms": int(ms), "ok": bool(ok),
                       "tool": tool}, ensure_ascii=False)
    with open(LEDGER / f"usage-{now:%Y-%m}.jsonl", "a", encoding="utf-8") as f:  # one short O_APPEND write per call
        f.write(line + "\n")
    for old in sorted(LEDGER.glob("usage-*.jsonl"))[:-KEEP_MONTHS]:
        old.unlink(missing_ok=True)


def entries(since):
    """Ledger lines from `since` (a date) on, oldest first. A half-written or foreign line is skipped."""
    out = []
    for path in sorted(LEDGER.glob("usage-*.jsonl")):
        if path.stem[6:] < f"{since:%Y-%m}":
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            try:
                e = json.loads(line)
                if dt.datetime.fromisoformat(e["at"]).date() >= since:
                    out.append(e)
            except (ValueError, KeyError, TypeError):
                continue
    return out


def env_for(config_dir):
    """The call is billed to the account of that Claude config dir (None: the default one)."""
    env = {k: v for k, v in os.environ.items() if k != "CLAUDE_CONFIG_DIR"}
    if config_dir:
        env["CLAUDE_CONFIG_DIR"] = str(pathlib.Path(config_dir).expanduser())
    return env


def claude(feature, prompt, *, context=None, config_dir=None, model="haiku", schema=None, system=None, budget=0.2,
           timeout=180):
    """A PAID call: runs `claude -p` without tools, logs it, returns structured_output (with a schema) or the text."""
    args = ["claude", "-p", "--model", model, *LEAN, "--max-budget-usd", str(budget), "--tools", ""]
    if schema is not None:
        args += ["--json-schema", json.dumps(schema)]
    if system:
        args += ["--system-prompt", system]
    started = time.monotonic()
    LEDGER.mkdir(parents=True, exist_ok=True)
    out = subprocess.run(args, input=prompt, capture_output=True, text=True, timeout=timeout,
                         env=env_for(config_dir), cwd=str(LEDGER))
    try:
        data = json.loads(out.stdout)
    except ValueError:
        data = {}
    usage = data.get("usage") or {}
    tokens = sum(usage.get(k) or 0 for k in ("input_tokens", "output_tokens", "cache_creation_input_tokens",
                                             "cache_read_input_tokens"))
    ok = out.returncode == 0 and not data.get("is_error")
    log(feature, context, model, data.get("total_cost_usd") or 0, tokens, (time.monotonic() - started) * 1000, ok)
    if not ok:
        raise RuntimeError(f"{feature}: {(out.stderr or out.stdout).strip()[:300]}")
    return data.get("structured_output") if schema is not None else data.get("result")


def selftest():
    import tempfile
    global LEDGER
    keep, LEDGER = LEDGER, pathlib.Path(tempfile.mkdtemp())
    try:
        log("A", "blue", "haiku", 0.01, 100)
        log("B", "red", "sonnet", 0.2)
        with open(next(LEDGER.glob("usage-*.jsonl")), "a") as f:
            f.write('{"broken\n["not an entry"]\n')
        got = entries(dt.date.today().replace(day=1))
        assert [(e["feature"], e["context"], e["cost"], e["ok"]) for e in got] == [
            ("A", "blue", 0.01, True), ("B", "red", 0.2, True)], got
        assert set(got[0]) == {"at", "feature", "context", "model", "cost", "tokens", "ms", "ok", "tool"}
        for i in range(KEEP_MONTHS + 2):
            (LEDGER / f"usage-{2000 + i // 12}-{i % 12 + 1:02d}.jsonl").write_text("")
        log("C", None, "haiku", 0)
        assert len(list(LEDGER.glob("usage-*.jsonl"))) == KEEP_MONTHS
        assert env_for("~/.claude-red")["CLAUDE_CONFIG_DIR"].endswith(".claude-red")
        assert "CLAUDE_CONFIG_DIR" not in env_for(None)
    finally:
        LEDGER = keep


if __name__ == "__main__":
    selftest()
    print("ok")
