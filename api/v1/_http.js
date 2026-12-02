// Node http adapter for the /v1 router: used by the Vercel function (index.js) and the local server (serve.mjs).
import fs from "node:fs";
import { handleV1 } from "./_core.js";

const OPENAPI = JSON.parse(fs.readFileSync(new URL("./openapi.json", import.meta.url), "utf8"));
const MAX_BODY = 16 * 1024;

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) return typeof req.body === "string" ? JSON.parse(req.body) : Buffer.isBuffer(req.body) ? JSON.parse(req.body.toString("utf8")) : req.body;
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > MAX_BODY) throw Object.assign(new Error("too large"), { tooLarge: true });
    chunks.push(c);
  }
  const s = Buffer.concat(chunks).toString("utf8");
  return s ? JSON.parse(s) : {};
}

const clientIp = (req) => String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "?").split(",")[0].trim();

/** Serve one request. `pathOverride` lets a rewrite pass the /v1 path in a query param. */
export async function serveV1(req, res, source, pathOverride, env = process.env) {
  const url = new URL(req.url, "http://local");
  const query = Object.fromEntries(url.searchParams);
  const path = pathOverride ?? url.pathname;
  if (pathOverride !== undefined) delete query.p;
  let body;
  if (req.method === "POST") {
    if (Number(req.headers["content-length"] || 0) > MAX_BODY) {
      res.statusCode = 413;
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ error: { code: "too_large", message: "body too large" } }));
    }
    try {
      body = await readBody(req);
    } catch (e) {
      res.statusCode = e?.tooLarge ? 413 : 400;
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ error: { code: e?.tooLarge ? "too_large" : "bad_json", message: e?.tooLarge ? "body too large" : "body is not JSON" } }));
    }
  }
  const out = await handleV1({ method: req.method, path, query, headers: req.headers, body, source, openapi: OPENAPI, env, ip: clientIp(req) });
  res.statusCode = out.status;
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
  res.end(req.method === "HEAD" ? "" : out.body);
}
