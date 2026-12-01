// "Hide names" (shared names.hidden: true, the flag Power Tools' Hide Names and the goto mod read and set): for a
// screenshot or a screen share, the names around the content are made up. A made-up name is a pure function of its
// kind and the real string as drawn (trimmed, lower case): no state, nothing written, so a repo reads the same in the
// panel and in the review's bar. Only what is drawn changes; every action, link and comparison uses the real value.
// The diff, the comments and the analysis stay real: they are the content shown. Pure (test_names.mjs).
import { hash } from "./pr.js";

const ORGS = ["northwind", "bluefin", "lantern", "harbor", "meridian", "foxglove", "cobalt", "juniper", "orbit", "tidewater"];
const WORDS = ["atlas", "ledger", "beacon", "compass", "quarry", "willow", "summit", "pebble", "canvas", "cascade", "ember", "falcon",
  "garnet", "heron", "island", "kestrel", "lumen", "maple", "nimbus", "otter", "prism", "raven", "sierra", "thistle"];
const TOPICS = ["search index", "billing export", "login flow", "cache layer", "upload limits", "audit log", "retry policy", "report view"];
const VERBS = ["Refactor", "Fix", "Add", "Tidy", "Speed up", "Rework"];
const PEOPLE = ["river", "sky", "jules", "morgan", "quinn", "sasha", "robin", "kai", "noa", "eli", "remy", "tove"];
// Branches whose name says nothing about the work, and a branch's conventional prefix, stay.
export const PLAIN_BRANCHES = ["main", "master", "develop", "dev", "staging", "production", "trunk", "head"];

const pickOf = (list, key, salt) => list[parseInt(hash(`${salt}\n${key}`), 16) % list.length];

// kind: "repo" (owner/name, or a bare name), "branch" (a remote's "origin/" and a "feat/" kept), "space", "title" (a
// session's or a space's title), "author" (a login).
export function alias(kind, real) {
  const s = String(real ?? "").trim(), k = s.toLowerCase();
  if (!s) return s;
  if (kind === "repo") {
    const [owner, name] = k.includes("/") ? [k.slice(0, k.lastIndexOf("/")), k.slice(k.lastIndexOf("/") + 1)] : [null, k];
    const made = `${pickOf(WORDS, name, "repo")}-${pickOf(WORDS, name, "repo2")}`;
    return owner ? `${pickOf(ORGS, owner, "org")}/${made}` : made;
  }
  if (kind === "branch") {
    const remote = /^(origin|upstream)\/(.+)$/.exec(k);
    if (remote) return `${remote[1]}/${alias("branch", remote[2])}`;
    if (PLAIN_BRANCHES.includes(k)) return s;
    const pre = /^([a-z]+\/)(.+)$/.exec(k);
    return `${pre ? pre[1] : ""}${pickOf(WORDS, k, "br")}-${pickOf(TOPICS, k, "br2").replace(/ /g, "-")}`;
  }
  if (kind === "space") return pickOf(WORDS, k, "space");
  if (kind === "title") { const t = pickOf(TOPICS, k, "title"); return `${pickOf(VERBS, k, "verb")} ${t}`; }
  if (kind === "author") return `${pickOf(PEOPLE, k, "who")}-${pickOf(WORDS, k, "who2")}`;
  return s;
}

// What to draw: the alias while names are hidden, else the real string.
export const shownName = (hidden, kind, real) => (hidden ? alias(kind, real) : real);
