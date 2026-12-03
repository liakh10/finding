// Safety of the published pages and docs: nothing we serve tells a person to run a package from npm or crates.io under our names.
// Nothing of ours is published there; the npm name `finding` belongs to someone else. Allowed forms run our GitHub repository:
// `npx -y github:liakh10/finding <cmd>`, `npm i github:liakh10/finding`, a git clone, `finding-cpi = { git = "...", rev = "..." }`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = new URL("../..", import.meta.url).pathname;
const BANNED = [
  [/\bnpx\s+(?:-y\s+|--yes\s+)?finding\b/, "npx finding (the npm name is someone else's)"],
  [/\bnpx\s+(?:-y\s+|--yes\s+)?@finding\//, "npx @finding/… (not published)"],
  [/\bnpm\s+(?:i|install|add)\s+(?:-g\s+|--global\s+)?(?:@finding\/|finding\b)/, "npm install of an npm name (not ours)"],
  [/\b(?:pnpm|yarn|bun)\s+(?:add|dlx|x)\s+(?:@finding\/|finding\b)/, "package manager add of an npm name"],
  [/\bcargo\s+add\s+finding-cpi\b/, "cargo add finding-cpi (not on crates.io)"],
  [/finding-cpi\s*=\s*"[^"]*"/, "a crates.io version of finding-cpi"],
];
// user-facing files: pages, docs, the skill, llms.txt, the browser scripts that print commands, the CLI and MCP texts, OpenAPI
const SERVED = (f) =>
  !/(^|\/)(test|tests|node_modules|fixtures)\//.test(f) &&
  (/\.(html|md|txt)$/.test(f) || /^(ui|site\/pages|docs|docs-src)\//.test(f) || /^(cli|mcp)\/[^/]+\.js$/.test(f) || f === "api/v1/openapi.json") &&
  !/^(program|fuzz|audit|audit2|vendor|templates|indexer\/test|watch\/test)\//.test(f);

function files() {
  return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT }).toString().split("\n").filter((f) => f && SERVED(f) && fs.existsSync(path.join(ROOT, f)));
}

test("no published file tells anyone to install our names from npm or crates.io", () => {
  const bad = [];
  const list = files();
  assert.ok(list.length > 20, `scanned ${list.length} files`);
  for (const f of list) {
    const text = fs.readFileSync(path.join(ROOT, f), "utf8");
    text.split("\n").forEach((line, i) => {
      for (const [re, why] of BANNED) if (re.test(line)) bad.push(`${f}:${i + 1}: ${why}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(bad, []);
});

test("the skill zip carries the same safe text", () => {
  const md = execFileSync("unzip", ["-p", path.join(ROOT, "skill/finding.zip"), "finding/SKILL.md"]).toString();
  for (const [re, why] of BANNED) assert.ok(!re.test(md), why);
  assert.match(md, /github:liakh10\/finding/);
});

test("the GitHub forms we print are the working ones: the root package exposes the CLI bin; the crate rev exists", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.bin?.finding, "cli/finding.js");
  assert.ok(fs.existsSync(path.join(ROOT, "sdk/dist/index.js")), "sdk/dist is committed: the GitHub install needs no build");
  const llms = fs.readFileSync(path.join(ROOT, "llms.txt"), "utf8");
  const rev = /finding-cpi = \{ git = "https:\/\/github\.com\/liakh10\/finding", rev = "([0-9a-f]{40})" \}/.exec(llms)?.[1];
  assert.ok(rev, "llms.txt pins the crate to a commit");
  const cargo = execFileSync("git", ["show", `${rev}:cpi/Cargo.toml`], { cwd: ROOT }).toString();
  assert.match(cargo, /name = "finding-cpi"/);
});
