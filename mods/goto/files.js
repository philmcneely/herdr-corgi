// Go to's file results: the files of the shown space's repo, matched by parts of their path. Pure (no Herdr import),
// node tests it (test_files.mjs). main.js lists the files (one `git ls-files` per repo, cached) and opens them.

import { isFolder } from "./match.js";

export const FILES_MAX = 20000, RECENT_MAX = 20;

// "gp main:12:5" -> {words: ["gp", "main"], line: 12, col: 5}. Words are lower case.
export function fileQuery(q) {
  const s = (q ?? "").trim(), m = s.match(/^(.*?):(\d+)(?::(\d+))?$/);
  const words = (m ? m[1] : s).toLowerCase().split(/\s+/).filter(Boolean);
  return { words, line: m ? +m[2] : null, col: m?.[3] ? +m[3] : null };
}

// Typed like a file (a line suffix, a slash, a name with an extension): its rows come right after what is open.
export const looksLikeFile = (q) => /\S:\d+(:\d+)?$/.test(q) || /\S\/\S/.test(q) || /\w\.[a-z0-9]{1,5}(\s|:|$)/i.test(q);

// paths -> [{path, lower, name}]: what rankFiles looks at, made once per listing.
export const prepareFiles = (paths) => paths.map((path) => { const lower = path.toLowerCase(); return { path, lower, name: lower.lastIndexOf("/") + 1 }; });

// The letters of w in order in s from `from`: their places, or null.
function letters(s, w, from = 0) {
  const at = [];
  for (const ch of w) { const i = s.indexOf(ch, from); if (i < 0) return null; at.push(i); from = i + 1; }
  return at;
}
const span = (i, n) => Array.from({ length: n }, (_, k) => i + k);
const starts = (s, at) => at.filter((i) => i === 0 || "/-_. ".includes(s[i - 1])).length;

// One word against one file: [points, places] or null. In the name in one piece counts most, then in the folders,
// then as letters in order in the name, then in the path. A word with a slash is looked for in the whole path.
function score(f, w) {
  const { lower: s, name } = f;
  if (w.includes("/")) {
    const i = s.indexOf(w);
    if (i >= 0) return [80, span(i, w.length)];
  } else {
    const i = s.indexOf(w, name);
    if (i >= 0) return [100 + (i === name ? 20 : 0), span(i, w.length)];
    const j = s.indexOf(w);
    if (j >= 0 && j < name) return [60, span(j, w.length)];
    const inName = letters(s, w, name);
    if (inName) return [30 + starts(s, inName) * 2, inName];
  }
  const any = letters(s, w);
  return any ? [10 + starts(s, any) * 2, any] : null;
}

// words (fileQuery's) against prepared files -> [{path, score, hits}], best first, at most `max`. Every word must
// match. Among equal results a shorter path and a file opened lately (recent: newest first) win.
// ponytail: one pass over every file per keystroke (FILES_MAX caps it); index the paths if big repos feel slow.
export function rankFiles(words, files, recent = [], max = 8) {
  if (!words.length) return [];
  const lately = new Map(recent.map((p, i) => [p, i]));
  const out = [];
  for (const f of files) {
    let total = 0, hits = [];
    for (const w of words) {
      const r = score(f, w);
      if (!r) { total = -1; break; }
      total += r[0]; hits = hits.concat(r[1]);
    }
    if (total < 0) continue;
    const l = lately.get(f.path);
    out.push({ path: f.path, score: total - f.path.length * 0.1 + (l == null ? 0 : 5 - l * 0.1), hits });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, max).map((r) => ({ ...r, hits: [...new Set(r.hits)].sort((a, b) => a - b) }));
}

// The files opened lately with one more: newest first, once each, at most RECENT_MAX.
export const remember = (list, path) => [path, ...(list ?? []).filter((p) => p !== path)].slice(0, RECENT_MAX);

// The checkout a folder is in: the nearest folder upward with a `.git` (a folder, or a worktree's file), or null.
// Read as files, no process. read(path) -> text | null, and rejects for a folder (isFolder).
export async function repoRoot(dir, read) {
  for (let d = (dir ?? "").replace(/\/+$/, ""); d; d = d.slice(0, d.lastIndexOf("/"))) {
    const git = await read(`${d}/.git`).then((t) => t !== null, (e) => isFolder(e));
    if (git) return d;
  }
  return null;
}
