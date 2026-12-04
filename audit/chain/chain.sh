#!/bin/zsh
# The audit's local chain (BUILD.md: audit reuses the clerk part's validator ports through the clerk's lock). Loads Apostille's pinned
# quick build (vendor/apostille/apostille-quick.so, read-only) and the `finding` program's quick build made by audit/chain/build.sh from
# a git archive of HEAD (never the program agent's working tree or target dir). No gateway: the proof world (world.mjs) mints receipts
# with its own local Grade A and Grade B lab notaries, keys made in the run dir (test keys, local only, never printed).
# Ports: RPC 32899 (ws 32900), faucet 33900, gossip 32000, dynamic 32100-32300. Machine rule: at most 3 validators.
#   zsh audit/chain/chain.sh start | stop
set -e
here=${0:A:h}
repo=${here:h:h}
sol=${repo:h}
base=/Users/artem/Desktop/sol/scratchpad/finding-audit
run=${FOF_AUDIT_RUN:-$base/run}
lock=/Users/artem/Desktop/sol/scratchpad/finding-clerk/validator.lock
# FOF_AUDIT_PORTS=29899,29901,29000,29100-29300 moves the chain to another block (world.mjs then reads FOF_AUDIT_RPC)
ports=(${(s:,:)${FOF_AUDIT_PORTS:-32899,33900,32000,32100-32300}})
rpc=$ports[1]; faucet=$ports[2]; gossip=$ports[3]; dyn=$ports[4]
pidfile=$run/validator.pid
mkdir -p $run ${lock:h}
busy() { { lsof -nP -iTCP:$rpc -iTCP:$((rpc+1)) -iTCP:$faucet -sTCP:LISTEN || lsof -nP -iUDP:$gossip; } >/dev/null 2>&1; }
halt() {
  [[ -f $pidfile ]] || return 0
  local pid=$(cat $pidfile)
  if ps -o args= -p $pid 2>/dev/null | grep -q -- "--ledger $run/ledger "; then
    kill $pid 2>/dev/null || true
    for i in {1..40}; do kill -0 $pid 2>/dev/null || break; sleep 0.5; done
    kill -0 $pid 2>/dev/null && kill -9 $pid 2>/dev/null || true
  fi
  rm -f $pidfile
  for i in {1..60}; do busy || break; sleep 1; done
}
if [[ $1 == stop ]]; then halt; [[ "$(cat $lock/owner 2>/dev/null)" == audit ]] && rm -rf $lock; exit 0; fi
[[ -f $sol/_x/flagship4/STOP ]] && { echo "STOP file present: not running"; exit 1; }
until mkdir $lock 2>/dev/null; do
  if [[ -f $lock/pid ]] && ! kill -0 $(cat $lock/pid) 2>/dev/null; then rm -rf $lock; continue; fi
  echo "clerk-port validator lock held by $(cat $lock/owner 2>/dev/null) pid $(cat $lock/pid 2>/dev/null): waiting 5s"; sleep 5
done
echo audit > $lock/owner; echo $$ > $lock/pid
halt
n=0
while (( $(pgrep -x solana-test-validator | wc -l) >= 3 )); do (( n++ % 12 == 0 )) && echo "3 validators run on this machine: waiting"; sleep 5; done
if busy; then echo "ports $rpc/$((rpc+1))/$faucet/$gossip in use: not starting"; rm -rf $lock; exit 1; fi
so=${FOF_AUDIT_SO:-$base/build/quick/finding.so}
[[ -f $so ]] || { echo "no $so (zsh audit/chain/build.sh makes it)"; rm -rf $lock; exit 1; }
cp $so $run/finding.so
cp $repo/vendor/apostille/apostille-quick.so $run/apostille.so
cp $repo/vendor/apostille/apostille.json $run/apostille.json
cp ${FOF_AUDIT_IDL:-$base/build/src/program/idl/finding.json} $run/finding.json
[[ -f $run/authority.json ]] || solana-keygen new --no-bip39-passphrase -s -o $run/authority.json >/dev/null
apid=$(node -e "console.log(require('$run/apostille.json').address)")
fid=$(node -e "console.log(require('$run/finding.json').address)")
nohup solana-test-validator --reset --quiet --ledger $run/ledger --limit-ledger-size 5000000 --rpc-port $rpc --faucet-port $faucet \
  --gossip-port $gossip --dynamic-port-range $dyn --ticks-per-slot 16 \
  --upgradeable-program $apid $run/apostille.so $run/authority.json --upgradeable-program $fid $run/finding.so $run/authority.json \
  > $run/validator.log 2>&1 &
echo $! > $pidfile
echo $(cat $pidfile) > $lock/pid
for i in {1..240}; do
  if solana -u http://127.0.0.1:$rpc cluster-version >/dev/null 2>&1; then echo "validator up on http://127.0.0.1:$rpc (finding $fid, apostille $apid)"; exit 0; fi
  kill -0 $(cat $pidfile) 2>/dev/null || break
  sleep 1
done
rm -f $pidfile; rm -rf $lock
echo "validator did not start"; tail -20 $run/validator.log; exit 1
