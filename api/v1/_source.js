// Where /v1 reads from (CONTRACT §8–§9): the verifier's `/state/*` feed (HTTP on 127.0.0.1:5955 locally, or any URL in
// FINDING_STATE), a state file, or the fixture state built from sdk/fixtures (tests, site work before the local stack runs).
// Never scans accounts; never holds a key.
import fs from "node:fs";

/** A source answers `get(path, query)` with the /state JSON (or null for 404). */
export function httpSource(base, f = fetch) {
  const root = base.replace(/\/+$/, "").replace(/\/state$/, "");
  return {
    kind: "http",
    async get(path, query = {}) {
      const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== "")).toString();
      const res = await f(`${root}/state/${path}${qs ? `?${qs}` : ""}`, { headers: { accept: "application/json" } });
      if (res.status === 404) return null;
      if (!res.ok) throw Object.assign(new Error(`state ${path}: HTTP ${res.status}`), { upstream: true });
      return res.json();
    },
  };
}

/**
 * A source over an in-memory map `{ "stats": {...}, "cases": {...}, "cases/<case>": {...}, ... }` (the /state paths without the
 * prefix). List routes take the query into account the way the indexer does (status, bench, asker, limit, before).
 */
export function memorySource(map) {
  return {
    kind: "memory",
    async get(path, query = {}) {
      if (path === "cases" && map.cases) {
        let rows = map.cases.cases ?? map.cases;
        if (query.status) rows = rows.filter((r) => r.status === query.status);
        if (query.bench !== undefined && query.bench !== "") rows = rows.filter((r) => String(r.bench_id) === String(query.bench));
        if (query.asker) rows = rows.filter((r) => r.asker === query.asker);
        if (query.before) {
          const i = rows.findIndex((r) => r.case === query.before);
          rows = i >= 0 ? rows.slice(i + 1) : rows;
        }
        return { cases: rows.slice(0, Number(query.limit ?? 25)) };
      }
      if (path === "events" && map.events) {
        const after = Number(query.after ?? 0);
        return { events: (map.events.events ?? map.events).filter((e) => e.n > after).slice(0, Number(query.limit ?? 100)) };
      }
      return map[path] ?? null;
    },
  };
}

export function fileSource(file) {
  let cache = null;
  let mtime = 0;
  const load = () => {
    const st = fs.statSync(file);
    if (!cache || st.mtimeMs !== mtime) {
      cache = memorySource(JSON.parse(fs.readFileSync(file, "utf8")));
      mtime = st.mtimeMs;
    }
    return cache;
  };
  return { kind: "file", get: (p, q) => load().get(p, q) };
}

/**
 * FINDING_STATE = http(s)://… (the verifier's feed) | a path to a JSON map | "fixture" (sdk/fixtures as /state).
 * Default: the local feed on 127.0.0.1:5955.
 */
export async function sourceFromEnv(env = process.env) {
  const s = env.FINDING_STATE || "http://127.0.0.1:5955";
  if (s === "fixture") return memorySource(await (await import("./_fixture.js")).fixtureState());
  if (/^https?:\/\//.test(s)) return httpSource(s);
  return fileSource(s);
}
