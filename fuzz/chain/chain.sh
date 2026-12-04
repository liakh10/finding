#!/bin/zsh
# The fuzz chain: the snapshot build (fuzz/chain/build.sh) of `finding` (quick feature) as an upgradeable program whose upgrade
# authority is the scratchpad's authority.json, the example consumer, and the Apostille quick build vendored at the same commit
# as the snapshot (upgradeable, same authority). Ports (BUILD.md, part fuzz): RPC 38899 (ws 38900), faucet 39900, gossip 38000, dynamic 38100-38300. Machine rule: at most
# 3 validators; this script waits while 3 run. Only the validator whose PID it wrote is ever stopped.
#   zsh fuzz/chain/chain.sh        start fresh
#   zsh fuzz/chain/chain.sh stop
set -e
here=${0:A:h}
repo=${here:h:h}
S=${FUZZ_SCRATCH:-/Users/artem/Desktop/sol/scratchpad/finding-fuzz}
# FUZZ_PORTS=29899,29901,29000,29100-29300 moves the chain to another block (drive.mjs then reads FUZZ_RPC)
ports=(${(s:,:)${FUZZ_PORTS:-38899,39900,38000,38100-38300}})
base=$ports[1]; faucet=$ports[2]; gossip=$ports[3]; dyn=$ports[4]
mkdir -p $S
pidfile=$S/validator.pid
lock=$S/validator.lock
busy() { { lsof -nP -iTCP:$base -iTCP:$((base+1)) -iTCP:$faucet -sTCP:LISTEN || lsof -nP -iUDP:$gossip; } >/dev/null 2>&1; }
halt() {
  if [[ -f $pidfile ]]; then
    local pid=$(cat $pidfile)
    if ps -o args= -p $pid 2>/dev/null | grep -q -- "--ledger $S/ledger "; then
      kill $pid 2>/dev/null || true
      for i in {1..40}; do kill -0 $pid 2>/dev/null || break; sleep 0.5; done
      kill -0 $pid 2>/dev/null && kill -9 $pid 2>/dev/null || true
    fi
    rm -f $pidfile
  fi
  rm -rf $S/ledger
  for i in {1..60}; do busy || break; sleep 1; done
}
if [[ $1 == stop ]]; then halt; rm -rf $lock; echo "fuzz validator stopped"; exit 0; fi
[[ -f /Users/artem/Desktop/sol/_x/flagship4/STOP ]] && { echo "STOP file present: not starting"; exit 1; }
# a lock held by this script's own validator (a previous start without stop) is ours: halt it below
[[ -f $lock/pid && -f $pidfile && $(cat $lock/pid) == $(cat $pidfile) ]] && rm -rf $lock
until mkdir $lock 2>/dev/null; do
  if [[ -f $lock/pid ]] && ! kill -0 $(cat $lock/pid) 2>/dev/null; then rm -rf $lock; continue; fi
  echo "fuzz validator lock held: waiting 5 s"; sleep 5
done
echo $$ > $lock/pid
halt
if busy; then echo "fuzz ports in use by something else: not starting"; rm -rf $lock; exit 1; fi
n=0; while (( $(pgrep -x solana-test-validator | wc -l) >= 3 )); do (( n++ % 12 == 0 )) && echo "3 validators run: waiting"; sleep 5; done
[[ -f $S/authority.json ]] || solana-keygen new --no-bip39-passphrase -s -o $S/authority.json >/dev/null
[[ -f $S/so/finding.so ]] || { echo "no snapshot build: zsh fuzz/chain/build.sh"; rm -rf $lock; exit 1; }
fid=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).address)' $S/idl/finding.json)
cid=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).address)' $S/idl/finding_consumer.json)
aid=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).address)' $S/vendor/apostille.json)
nohup solana-test-validator --reset --quiet --ledger $S/ledger --limit-ledger-size ${FUZZ_LEDGER_LIMIT:-20000000} --rpc-port $base --faucet-port $faucet \
  --gossip-port $gossip --dynamic-port-range $dyn --ticks-per-slot 16 \
  --upgradeable-program $fid $S/so/finding.so $S/authority.json \
  --upgradeable-program $aid $S/vendor/apostille-quick.so $S/authority.json \
  --bpf-program $cid $S/so/finding_consumer.so > $S/validator.log 2>&1 &
echo $! > $pidfile
echo $(cat $pidfile) > $lock/pid
for i in {1..240}; do
  if solana -u http://127.0.0.1:$base cluster-version >/dev/null 2>&1; then echo "fuzz validator up on http://127.0.0.1:$base (pid $(cat $pidfile))"; exit 0; fi
  kill -0 $(cat $pidfile) 2>/dev/null || break
  sleep 1
done
rm -f $pidfile; rm -rf $lock; echo "validator did not start"; tail -20 $S/validator.log; exit 1
