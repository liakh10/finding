#!/bin/zsh
# One full clerk run: every script on its OWN fresh local stack (rolls are append-only since FF-36: a clerk that a script adds stays on
# the roll as a tombstone after it leaves, and a draw that lands on a tombstone names nobody for that phase; a fresh chain per script
# keeps each roll exactly as the script builds it). The scripts:
#   e2e       the clerk daemon answers two sealed seats; tally; claim
#   release   an unreadable sealed 200 is handed back with release_seat (R2-02); no penalty; the crank tallies
#   crank     every permissionless crank sent by the crank daemon (a review, a program's callback, an attested split, closes)
#   drill     a cherry pick proven (the slash)
#   attested  the attested hook (two daemons, commit/reveal, settle, tally)
#   keyleak   the owner's real key never stays in the clerk's heap, output or files (live, through the local gateway)
# Appends one line to <base>/runs.txt. Run it twice for the ×2 rule. The finding program must be the build of a committed revision:
#   zsh clerk/test/stack/build-head.sh && source <its env> && zsh clerk/test/e2e/run.sh   (refuses a missing or stale build)
set -e
here=${0:A:h}
clerk=${here:h:h}
base=/Users/artem/Desktop/sol/scratchpad/finding-clerk
cleanup() { zsh $clerk/test/stack/stack.sh stop >/dev/null 2>&1 || true; }
# the program under test: a build-head.sh build of the committed program; refuse one older than the program's last commit
hb=$base/build/head
if [[ $FOF_FINDING_SO == $hb/quick/finding.so ]]; then
  built=$(cat $hb/rev.txt); last=$(git -C ${clerk:h} log -1 --format=%h -- program/programs program/idl vendor) # the bytes that matter, not the program's tests
  git -C ${clerk:h} merge-base --is-ancestor $last $built || { echo "the build ($built) predates the program's last commit ($last): run clerk/test/stack/build-head.sh"; exit 1; }
fi
trap cleanup EXIT
typeset -A rc
step() { # name, command...
  local name=$1; shift
  zsh $clerk/test/stack/stack.sh start > $base/stack-$name.log 2>&1 || { rc[$name]=99; echo "$name: the stack did not start"; tail -3 $base/stack-$name.log; return; }
  # the stack's env only inside this script's subshell: the next stack start must see the caller's FOF_* (the build-head pins)
  (source $base/run/env && cd $clerk && "$@" > $base/run/$name.log 2>&1); rc[$name]=$?
  cp $base/run/$name.log $base/$name.last.log 2>/dev/null || true
  for f in $base/run/*-report.json; do [[ -f $f ]] && cp $f $base/reports/${${f:t}%.json}-$stamp.json; done
  cp $base/run/pins.txt $base/pins.last.txt
  zsh $clerk/test/stack/stack.sh stop > /dev/null 2>&1 || true
}
mkdir -p $base/reports; stamp=$(date +%Y%m%d-%H%M%S)
set +e
step e2e node test/e2e/e2e.mjs
step release node test/e2e/release.mjs
step crank node test/e2e/crank.mjs
step drill node test/e2e/drill.mjs
step attested node test/lab/attested.mjs
step keyleak env FOF_LEAK_LIVE=1 node --test test/keyleak.test.mjs
set -e
for n in e2e release crank drill attested; do echo "$n: $(tail -1 $base/$n.last.log | cut -c1-200)"; done
echo "keyleak: $(grep -E '^# (pass|fail)' $base/keyleak.last.log | tr '\n' ' ')"
g() { [[ ${rc[$1]} == 0 ]] && echo green || echo red; }
echo "$(date '+%Y-%m-%d %H:%M:%S') e2e=$(g e2e) release=$(g release) crank=$(g crank) drill=$(g drill) attested=$(g attested) keyleak_live=$(g keyleak) $(head -2 $base/pins.last.txt | tr '\n' ' ')" >> $base/runs.txt
tail -1 $base/runs.txt
(( rc[e2e] == 0 && rc[release] == 0 && rc[crank] == 0 && rc[drill] == 0 && rc[attested] == 0 && rc[keyleak] == 0 ))
