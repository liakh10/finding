# Apostille, vendored (read-only copy)

Copied from `sol/apostille` HEAD `b74ec46` (2026-12-02): program `c9fa9d5` (after A2-09 `e50e888`: domain = genesis hash, promise 167 B /
head 172 B / settle 186 B, tags -2, `init_config(domain)`), gateway `8f14951` (canonicaliser files identical to it; byte-compared). Never edit these files; a new copy
replaces them with new hashes here and a line on `_x/flagship4/BOARD.md`.

| file | what | sha256 |
|---|---|---|
| `apostille.so` | the launch build (`program/target/deploy/apostille.so`, floors of 150 / 9,000 slots, 1,024-batch ring) | `ce5d1028d69cfc309db235dae62e3e2d87dcc2415d50e218fbe0875acbc1e934` |
| `apostille-quick.so` | the quick build (`program/target/quick/apostille.so`, window floors of 2 slots, 16-batch ring): every local suite loads this one | `af4ee9e364f72bb4886af365c6ae26ceb78af0b621b49cd157ad470e8f287203` |
| `apostille.json` | the IDL (`program/idl/apostille.json`) | `de8a6b44aa38cced79e81ba3fc92fd2768303602e3271c5fa66b1141a453f2c1` |
| `bytes.mjs` | the receipt / leaf / Merkle / head reference encoder (`program/lib/bytes.mjs`) | `14f8f752f72e56704af11bebfb62dcdce23cf88c3759effc6d919894b431d7de` |
| `canon/{canon,json,providers,receipt}.mjs` | the gateway canonicaliser (`gateway/src/`): JCS, request and response envelopes | see `HASHES.txt` |

Program id `3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym` (local and planned mainnet). A local validator loads it as
`--upgradeable-program 3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym vendor/apostille/apostille-quick.so <authority>` (the suite's
authority runs Apostille's `init_config`). `shasum -a 256 -c HASHES.txt` checks the copy.
