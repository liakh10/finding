# Apostille, vendored (read-only copy)

Copied from `sol/apostille` at the **frozen interface `bb32e86`** (2026-12-03, "apostille interface frozen @bb32e86" on the board): the
built `.so` files and the IDL (byte-identical to `git show bb32e86:program/idl/apostille.json`), `program/lib/bytes.mjs` and the gateway
canonicaliser at bb32e86, and `interface.json` = its `program/test/vectors.json` → `interface` (VerifyResult v2, 401 B; NotaryStatus v1,
79 B). Earlier copy: c9fa9d5 (VerifyResult v1). Never edit these files; a new copy
replaces them with new hashes here and a line on `_x/flagship4/BOARD.md`.

| file | what | sha256 |
|---|---|---|
| `apostille.so` | the launch build (`program/target/deploy/apostille.so`, floors of 150 / 9,000 slots, 1,024-batch ring) | see `HASHES.txt` |
| `apostille-quick.so` | the quick build (`program/target/quick/apostille.so`, window floors of 2 slots, 16-batch ring): every local suite loads this one | see `HASHES.txt` |
| `apostille.json` | the IDL (`program/idl/apostille.json`) | see `HASHES.txt` |
| `bytes.mjs` | the receipt / leaf / Merkle / head reference encoder (`program/lib/bytes.mjs`) | see `HASHES.txt` |
| `canon/{canon,json,providers,receipt}.mjs` | the gateway canonicaliser (`gateway/src/`): JCS, request and response envelopes | see `HASHES.txt` |
| `interface.json` | the stable external interface: VerifyResult v2 and NotaryStatus v1 offsets (the program reads only these) | see `HASHES.txt` |

Program id `3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym` (local and planned mainnet). A local validator loads it as
`--upgradeable-program 3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym vendor/apostille/apostille-quick.so <authority>` (the suite's
authority runs Apostille's `init_config`). `shasum -a 256 -c HASHES.txt` checks the copy.
