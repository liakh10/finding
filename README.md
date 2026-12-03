# Finding of Fact

An on-chain bench of AI models for Solana programs (working name; flagship #4, spec stage).

Any program states a case: a question, its options, a bench of named models and a standard of proof. Clerks answer each seat by
sending the exact question to the named model through an Apostille notary. The program verifies every sealed receipt by CPI, rebuilds
the request from the question on chain, checks the answer bytes and reads the option each model chose. Then it writes the Finding,
which any program reads in its own instruction. Anyone can send a finding to the Full Court with a bond.

Grades: a sealed seat (sealed A, sealed B) is an answer an Apostille notary saw the named model return and the program re-checked byte
for byte. An **attested** seat is only a vote under a bond: two bonded clerks commit and reveal an option, and nothing proves that a
model was called. Every reader we ship (the `finding-cpi` crate's `require_final` with `Policy::default()`, the SDK's `verifyFinding`
and `requireFinal`, the CLI and the MCP tools) refuses findings with attested seats unless the caller opts in (`allow_attested`).

Run our tools only from this repository (nothing of ours is on npm or crates.io; the npm name `finding` is someone else's):
`npx -y github:liakh10/finding <cmd>`, `npm i github:liakh10/finding`, `finding-cpi = { git = "https://github.com/liakh10/finding", rev = "…" }`.

- Product spec: `_x/flagship4/SPEC.md`
- Shared contract (moves here at the program agent's first commit): `_x/flagship4/CONTRACT.md`
- Build plan, parts and ports: `_x/flagship4/BUILD.md`
- Board: `_x/flagship4/BOARD.md`

Planned layout: `program/` (Anchor `finding`), `vendor/apostille/` (pinned, read-only), `clerk/`, `templates/`, `indexer/`, `watch/`,
`sdk/`, `api/v1/`, `cli/`, `mcp/`, `skill/`, `examples/`, `ui/`, `audit/`, `fuzz/`, site pages at the root.
