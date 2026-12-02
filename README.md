# Finding of Fact

An on-chain bench of AI models for Solana programs (working name; flagship #4, spec stage).

Any program states a case: a question, its options, a bench of named models and a standard of proof. Clerks answer each seat by
sending the exact question to the named model through an Apostille notary. The program verifies every sealed receipt by CPI, rebuilds
the request from the question on chain, checks the answer bytes and reads the option each model chose. Then it writes the Finding,
which any program reads in its own instruction. Anyone can send a finding to the Full Court with a bond.

Status: empty repository. Nothing is built yet.

- Product spec: `_x/flagship4/SPEC.md`
- Shared contract (moves here at the program agent's first commit): `_x/flagship4/CONTRACT.md`
- Build plan, parts and ports: `_x/flagship4/BUILD.md`
- Board: `_x/flagship4/BOARD.md`

Planned layout: `program/` (Anchor `finding`), `vendor/apostille/` (pinned, read-only), `clerk/`, `templates/`, `indexer/`, `watch/`,
`sdk/`, `api/v1/`, `cli/`, `mcp/`, `skill/`, `examples/`, `ui/`, `audit/`, `fuzz/`, site pages at the root.
