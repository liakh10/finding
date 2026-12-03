#!/bin/zsh
# Build the finding quick build and the five example programs (into the devx scratch), start the devx validator with them, run the
# examples suite against it, stop the validator. Local only; keys are deterministic local test keys (examples/local/stack.mjs).
set -e
ROOT=${0:A:h:h:h}
S=${FINDING_DEVX_SCRATCH:-/Users/artem/Desktop/sol/scratchpad/finding-devx}
mkdir -p $S
# build from the committed tree only (git HEAD), never another part's working copy
rm -rf $S/src && mkdir -p $S/src && (cd $ROOT && git archive HEAD program cpi examples/programs | tar -x -C $S/src)
(cd $S/src/program && CARGO_TARGET_DIR=$S/target cargo-build-sbf --manifest-path programs/finding/Cargo.toml --features quick --sbf-out-dir $S/so >/dev/null)
(cd $S/src/examples/programs && CARGO_TARGET_DIR=$S/ex-target cargo-build-sbf --sbf-out-dir $S/ex-so >/dev/null)
ADMIN=$(cd $ROOT && node -e 'import("./examples/local/stack.mjs").then(async m=>console.log((await m.localKey("admin")).publicKey))')
EX=""
for pair in bounty=CBbAExd8rQyFahr3TtU8TkKD46bbjwsoMGUZoAEPs5NC insurance=HvPT5MRjbLwEKKrxNT5xgiDrm5jd3KTL9oUquQPyXx2K grant_dao=DfDQgf99mLBh3tk2YpCJo3ymiBVGgmMmT7iwcWfqKTV8 referee=3nNnDW7dFnZ4ZgjEPPS3vXiDA3qGpC33VK7WpQi5MgqV treasury=BrfqbcKi1H4RR6qheyqyH34mjhD8kYtCqShLdnfQqNmA; do
  EX+="${pair#*=}=$S/ex-so/example_${pair%%=*}.so "
done
$ROOT/examples/local/validator.sh stop >/dev/null
FINDING_EXAMPLES="$EX" FINDING_SO=$S/so/finding.so FINDING_ADMIN=$ADMIN $ROOT/examples/local/validator.sh start
trap "$ROOT/examples/local/validator.sh stop" EXIT
cd $ROOT && FINDING_LOCAL_RPC=http://127.0.0.1:36899 node --test --test-concurrency=1 examples/test/ sdk/test/tx.test.mjs api/v1/_test/x402.live.test.mjs cli/test/ask.live.test.mjs mcp/test/mcp.live.test.mjs
