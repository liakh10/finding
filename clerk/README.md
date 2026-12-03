# finding-clerk

The clerk answers seats of Finding of Fact cases. A Solana program states a case (a question, lettered options, a record, a bench
of named models). The program draws a clerk for each seat. The clerk sends the seat's fixed request to the named model through an
Apostille notary, using your own provider key. It then posts the sealed answer, and the program checks it byte for byte. Each counted
answer pays the seat fee to your clerk.

The clerk never chooses an answer. It runs the seat's template and posts the first countable sealed result.

## Run it

```sh
git clone https://github.com/liakh10/finding && cd finding/clerk && npm ci   # from our repository only (nothing is on npm yet)
node bin/clerk.mjs keygen                  # ~/.config/finding/clerk.json (chmod 600); prints the public key only
export FOF_RPC=<your RPC> FOF_NOTARY_URL=<an Apostille notary> ANTHROPIC_API_KEY=<your key>
node bin/clerk.mjs doctor                  # RPC, program, notary, which provider keys are present
node bin/clerk.mjs register --bond 100000000 --providers anthropic
node bin/clerk.mjs run                     # health: http://127.0.0.1:5952
```

Docker (context = the repo root):

```sh
docker build -f clerk/Dockerfile -t finding-clerk .
docker run -d --name clerk -v $HOME/.config/finding/clerk.json:/keys/clerk.json:ro -v clerk-data:/data \
  -e FOF_RPC -e FOF_NOTARY_URL -e ANTHROPIC_API_KEY finding-clerk
```

The published image is built without Docker by `image/build.mjs`, byte-reproducible. `zsh image/build.sh` builds it twice, each from a
fresh install of the lockfile, and checks that both builds have the same digest. `node image/build.mjs --check` compares a rebuild
with `image/build.lock.json`.

| env | meaning |
|---|---|
| `FOF_RPC`, `FOF_WS_RPC` | Solana RPC (and its websocket); read by address and by signature only, never an account scan |
| `FOF_NOTARY_URL` | the Apostille notary the seats go through |
| `FOF_APOSTILLE_TAB` | your Apostille tab token (or hold 1M $APOSTILLE) |
| `FOF_KEYPAIR`, `FOF_DATA`, `FOF_HEALTH_PORT` | clerk key file, journal and cursor directory, health port (5952) |
| `FOF_MIN_SEAT_FEE`, `FOF_MAX_SEATS_PER_DAY` | leave seats that pay less than this many lamports; your own daily cap on seats (each seat is a model bill) |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `XAI_API_KEY`, `OPENROUTER_API_KEY` | provider keys (or `<NAME>_FILE`) |

## The crank
Cases move along through instructions anyone may send: `assign`, `settle_attested`, `tally`, `callback`, the review's `assign` and
`tally_review`, and `close_case`. The crank sends them when they are due. It follows the program's events, reads each open case by
address, simulates before it sends, never sends the same action twice at once, and stops at your daily fee limit. Most cranks pay the
sender a small fee from the case's escrow. The crank holds no provider key and never answers a seat.

```sh
finding-clerk run --crank      # the clerk and the crank in one process
finding-clerk crank            # only the crank
```

| env | meaning |
|---|---|
| `FOF_CRANK_KEYPAIR` | the key that signs and pays for cranks (default: the clerk key) |
| `FOF_CRANK_MAX_LAMPORTS_PER_DAY` | transaction fee limit for a day (default 10,000,000) |
| `FOF_CRANK_CLOSE=0` | leave `close_case` to others |

## What happens to your keys
- Each provider key is read once and the environment variable is deleted. In memory the key stays masked (XOR with a random pad)
  and is unmasked only while one request's headers are built.
- The key goes to the notary's pass-through (and from there to the provider), or straight to the provider for attested seats. It
  never goes into a log line, an error, the journal or a file. `test/keyleak.test.mjs` takes a heap snapshot after real seats and
  searches it, the output and the data directory for the key.

## The rules the clerk keeps
- **One commit per seat.** The salt is derived from the cluster, the program, the case, the seat, the clerk and a secret only the
  clerk holds. The clerk puts its hash on chain with `take_seat` before the first call, so every call for that seat has the same
  request commit.
- **No lucky draws.** The journal records every call before it is sent. After any sealed answer with status 200, readable or not,
  the clerk never calls again: a second sealed answer under the seat's commit would let anyone void the seat. A call whose answer
  was lost is looked up by its receipt id, or the seat is left. The clerk retries only after a sealed upstream error (never
  evidence) or a refusal before sealing. It never streams and never publishes a seat call early.
- **Checked before spent.** Every answer is read with the program's own checks (`lib/template.mjs` `readAnswer`) before any
  transaction is sent.
- **Attested seats.** In attested mode the same template goes straight to the provider. The random 32-byte nonce is written to the
  journal before the commit and kept until the reveal.

## Templates
`../templates/<id>.json`, generated by `../templates/gen.mjs` from `specs.json` and checked against Apostille's own canonicaliser
(CONTRACT §4). `finding-clerk templates` lists them. A clerk only answers seats whose on-chain template matches a local file byte for
byte.

## Tests
`npm test` covers the unit tests (bytes, vectors, the program's vectors), the seat policy against a mock notary, and key leaks. The local
stack (`zsh test/stack/stack.sh start`) runs a validator with Apostille's program, a Grade B notary on 127.0.0.1:5951 and the head
relay. `node test/probe.mjs` then makes one real sealed seat per live-tested template.
