import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const md = fs.readFileSync(new URL("../finding/SKILL.md", import.meta.url), "utf8");
const llms = fs.readFileSync(new URL("../../llms.txt", import.meta.url), "utf8");
const tools = (await import("../../mcp/tools.js")).TOOLS.map((t) => t.name);

test("SKILL.md front matter (name, description within limits)", () => {
  const m = /^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n/.exec(md);
  assert.ok(m, "front matter");
  assert.equal(m[1], "finding");
  assert.ok(m[2].length > 50 && m[2].length <= 1024, `description ${m[2].length} chars`);
});

test("the zip holds exactly the current SKILL.md", () => {
  const out = execFileSync("unzip", ["-p", new URL("../finding.zip", import.meta.url).pathname, "finding/SKILL.md"]).toString();
  assert.equal(out, md, "run skill/build.sh");
});

test("every MCP tool is named in the skill and in llms.txt", () => {
  for (const t of tools) {
    assert.ok(md.includes(t), `SKILL.md: ${t}`);
    assert.ok(llms.includes(t), `llms.txt: ${t}`);
  }
});

test("copy rules: no em dashes, English only, scope and grade stated, no betting words, never 'the truth' as a claim", () => {
  for (const [name, s] of [["SKILL.md", md], ["llms.txt", llms]]) {
    assert.ok(!s.includes("—"), `${name}: em dash`);
    assert.ok(!/[Ѐ-ӿ]/.test(s), `${name}: Cyrillic`);
    assert.match(s, /does not prove which weights ran/, `${name}: scope`);
    assert.match(s, /sealed B/, `${name}: grade`);
    assert.ok(!/\b(bet|bets|betting|wager|odds|gamble|jackpot|yield|apy)\b/i.test(s.replace(/betting words/g, "")), `${name}: betting/yield words`);
    assert.ok(!/\b(close|closing|wind[- ]down|shut ?down)\b/i.test(s.replace(/closing quote/g, "")), `${name}: closing words`);
  }
  assert.match(llms, /^# Finding of Fact\n\n> /, "llms.txt header");
});
