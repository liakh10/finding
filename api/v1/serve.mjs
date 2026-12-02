// Local API on 127.0.0.1:5953 (BUILD ports). FINDING_STATE=http://127.0.0.1:5955 (the verifier's feed, default) | <state.json> | fixture.
//   node api/v1/serve.mjs [--port 5953]
import http from "node:http";
import { serveV1 } from "./_http.js";
import { sourceFromEnv } from "./_source.js";

const i = process.argv.indexOf("--port");
const port = Number(i > 0 ? process.argv[i + 1] : process.env.FINDING_API_PORT || 5953);
const source = await sourceFromEnv(process.env);
http
  .createServer((req, res) => {
    const u = new URL(req.url, "http://local");
    if (u.pathname === "/v1" || u.pathname.startsWith("/v1/")) return serveV1(req, res, source);
    res.statusCode = 404;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: { code: "not_found", message: "the API lives under /v1" } }));
  })
  .listen(port, "127.0.0.1", () => process.stderr.write(`finding api on http://127.0.0.1:${port}/v1 (state: ${source.kind})\n`));
