#!/bin/zsh
# One live e2e run on a fresh local stack: start (waits for a validator slot), run.mjs, stop (always). Exit code = the run's.
#   ANTHROPIC_API_KEY_FILE=~/.config/anthropic/api_key zsh watch/test/e2e/e2e.sh <seed> [cases]
here=${0:A:h}
seed=${1:-1}; n=${2:-5}
base=/Users/artem/Desktop/sol/scratchpad/finding-verifier
zsh $here/stack.sh start > $base/stack-$seed.out 2>&1 || { tail -5 $base/stack-$seed.out; zsh $here/stack.sh stop >/dev/null 2>&1; exit 2; }
source $base/run/env
node $here/run.mjs --run $FOF_VERIFIER_RUN --cases $n --seed $seed > $base/e2e-$seed.log 2>&1
rc=$?
cp $FOF_VERIFIER_RUN/e2e-report.json $base/e2e-report-$seed.json 2>/dev/null
cp $FOF_VERIFIER_RUN/pins.txt $base/pins-$seed.txt 2>/dev/null
zsh $here/stack.sh stop > /dev/null 2>&1
tail -6 $base/e2e-$seed.log
exit $rc
