#!/bin/zsh
# One full clerk run on a fresh local stack: stack up → e2e (daemon, two sealed seats, tally, claim) → cherry-pick drill → attested
# fallback (two daemons, commit/reveal/settle) → the crank e2e (a review, a program's callback, an attested split with the third clerk;
# every crank sent by the crank daemon) → live key-leak
# test → stack down. Appends one line to <base>/runs.txt. Run it twice for the ×2 rule.
#   FOF_FINDING_SO=<quick finding.so> zsh clerk/test/e2e/run.sh
set -e
here=${0:A:h}
clerk=${here:h:h}
base=/Users/artem/Desktop/sol/scratchpad/finding-clerk
cleanup() { zsh $clerk/test/stack/stack.sh stop >/dev/null 2>&1 || true; }
trap cleanup EXIT
zsh $clerk/test/stack/stack.sh start | tail -3
source $base/run/env
cd $clerk
set +e
node test/e2e/e2e.mjs > $base/run/e2e.log 2>&1; e=$?
node test/e2e/drill.mjs > $base/run/drill.log 2>&1; d=$?
node test/lab/attested.mjs > $base/run/attested.log 2>&1; t=$?
node test/e2e/crank.mjs > $base/run/crank.log 2>&1; c=$?
FOF_LEAK_LIVE=1 node --test test/keyleak.test.mjs > $base/run/keyleak.log 2>&1; k=$?
set -e
tail -1 $base/run/e2e.log; tail -1 $base/run/drill.log; tail -1 $base/run/attested.log | cut -c1-300; tail -1 $base/run/crank.log; grep -E "^# (pass|fail)" $base/run/keyleak.log | tr '\n' ' '; echo
mkdir -p $base/reports; stamp=$(date +%Y%m%d-%H%M%S)
cp $base/run/e2e-report.json $base/reports/e2e-$stamp.json 2>/dev/null || true; cp $base/run/drill-report.json $base/reports/drill-$stamp.json 2>/dev/null || true; cp $base/run/crank-report.json $base/reports/crank-$stamp.json 2>/dev/null || true
echo "$(date '+%Y-%m-%d %H:%M:%S') e2e=$([[ $e == 0 ]] && echo green || echo red) drill=$([[ $d == 0 ]] && echo green || echo red) attested=$([[ $t == 0 ]] && echo green || echo red) crank=$([[ $c == 0 ]] && echo green || echo red) keyleak_live=$([[ $k == 0 ]] && echo green || echo red) $(head -2 $base/run/pins.txt | tr '\n' ' ')" >> $base/runs.txt
tail -1 $base/runs.txt
(( e == 0 && d == 0 && t == 0 && c == 0 && k == 0 ))
