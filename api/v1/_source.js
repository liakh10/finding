// Where /v1 reads from (CONTRACT §8–§9): the verifier's `/state/*` — over HTTP (127.0.0.1:5955 locally, or any URL in
// FINDING_STATE), or in-process through the indexer's own router (indexer/lib/server.mjs `route`) over a state file or an
// in-memory state, so every mode serves the very same shapes. Template bytes come from the clerk's committed `templates/*.json`
// (matched by template hash). Never scans accounts; never holds a key.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { route, stateSource } from "../../indexer/lib/server.mjs";
import { jsonReplacer } from "../../indexer/lib/bytes.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE_DIR = path.resolve(here, "../../templates");

/** The committed template files by template hash (prefix, suffix, locator, stop_ok, close). */
let templateFiles = null;
export function templatesByHash(dir = TEMPLATE_DIR) {
  if (templateFiles) return templateFiles;
  templateFiles = {};
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".json") || f === "specs.json" || f === "vectors.json") continue;
      try {
        const t = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
        if (t.template_hash && t.prefix !== undefined) templateFiles[t.template_hash] = t;
      } catch {
        /* skip a malformed file */
      }
    }
  } catch {
    /* no templates folder */
  }
  return templateFiles;
}

const clean = (x) => JSON.parse(JSON.stringify(x, jsonReplacer));
const qs = (query) => new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== "")).toString();

/** A source answers `get(path, query)` with the /state JSON, or null for a 404. */
export function httpSource(base, f = fetch) {
  const root = base.replace(/\/+$/, "").replace(/\/state$/, "");
  return {
    kind: "http",
    async get(p, query = {}) {
      const q = qs(query);
      const res = await f(`${root}/state/${p}${q ? `?${q}` : ""}`, { headers: { accept: "application/json" } });
      if (res.status === 404) return null;
      if (!res.ok) throw Object.assign(new Error(`state ${p}: HTTP ${res.status}`), { upstream: true });
      return res.json();
    },
  };
}

/** In-process over a state object (`getState()`), with the answers either in a folder or a map {case: {seat: answer}}. */
export function routerSource(getState, { answersDir = null, answers = null, kind = "memory" } = {}) {
  return {
    kind,
    async get(p, query = {}) {
      const m = /^cases\/([1-9A-HJ-NP-Za-km-z]{32,44})\/answers$/.exec(p);
      if (m && answers) {
        const s = getState();
        if (!s?.cases?.[m[1]]) return null;
        return { case: m[1], seats: answers[m[1]] ?? {} };
      }
      const q = qs(query);
      const [code, body] = route(getState(), "GET", `/state/${p}${q ? `?${q}` : ""}`, { answersDir });
      if (code === 404) return null;
      if (code >= 400) throw Object.assign(new Error(`state ${p}: ${code}`), { upstream: code >= 500 });
      return clean(body);
    },
  };
}

export const memorySource = ({ state, answers }) => routerSource(() => state, { answers, kind: "memory" });
export const fileSource = (file) => routerSource(stateSource(file), { answersDir: path.join(path.dirname(file), "answers"), kind: "file" });

/**
 * FINDING_STATE = http(s)://… (the verifier's feed) | a path to the indexer's state.json | "fixture" (sdk/fixtures as an indexer state).
 * Default: the local feed on 127.0.0.1:5955.
 */
export async function sourceFromEnv(env = process.env) {
  const s = env.FINDING_STATE || "http://127.0.0.1:5955";
  if (s === "fixture") return memorySource(await (await import("./_fixture.js")).fixtureState());
  if (/^https?:\/\//.test(s)) return httpSource(s);
  return fileSource(s);
}
