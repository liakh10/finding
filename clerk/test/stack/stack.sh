#!/bin/zsh
# The clerk part's local stack (BUILD.md, clerk row): a validator on this part's ports with Apostille's program (its quick build, a
# read-only copy) and, when built, the `finding` program; a Grade B lab notary set up on chain; Apostille's gateway (read-only code, run
# from apostille/gateway) on 127.0.0.1:5951 in lab mode with the budget guard on _x/flagship4/MODEL_LEDGER.tsv; the head relay.
# Ports: RPC 32899 (ws 32900), faucet 33900, gossip 32000, dynamic 32100-32300; gateway 5951. Machine rule: at most 3 validators.
#   zsh clerk/test/stack/stack.sh start     (prints `run=<dir>`; env for clients in <dir>/env)
#   zsh clerk/test/stack/stack.sh stop      stops only what this script started, drops the lock
set -e
here=${0:A:h}
clerk=${here:h:h}
repo=${clerk:h}
sol=${repo:h}
ap=${FOF_APOSTILLE_DIR:-$sol/apostille}
base=/Users/artem/Desktop/sol/scratchpad/finding-clerk
run=${FOF_CLERK_RUN:-$base/run}
lock=$base/validator.lock
rpc=32899; faucet=33900; gossip=32000; gwport=${FOF_GATEWAY_PORT:-5951}
mkdir -p $base
busy() { { lsof -nP -iTCP:$rpc -iTCP:$((rpc+1)) -iTCP:$faucet -sTCP:LISTEN || lsof -nP -iUDP:$gossip; } >/dev/null 2>&1; }
stopproc() { local f=$1; [[ -f $f ]] || return 0; local pid=$(cat $f); kill $pid 2>/dev/null || true; for i in {1..40}; do kill -0 $pid 2>/dev/null || break; sleep 0.25; done; kill -9 $pid 2>/dev/null || true; rm -f $f; }
halt() {
  stopproc $run/relay.pid; stopproc $run/gateway.pid
  if [[ -f $run/validator.pid ]]; then
    local pid=$(cat $run/validator.pid)
    if ps -o args= -p $pid 2>/dev/null | grep -q -- "--ledger $run/ledger "; then stopproc $run/validator.pid; else rm -f $run/validator.pid; fi
  fi
  for i in {1..60}; do busy || break; sleep 1; done
}
# the lock is shared with the audit part (audit/chain/chain.sh, same ports): only its owner removes it
mine() { [[ "$(cat $lock/owner 2>/dev/null)" == clerk ]]; }
unlock() { mine && rm -rf $lock || true; }
if [[ $1 == stop ]]; then halt; unlock; echo "stack stopped"; exit 0; fi
[[ -f $sol/_x/flagship4/STOP ]] && { echo "STOP file present: not running"; exit 1; }

# the lock (this part's ports), then the machine-wide limit
until mkdir $lock 2>/dev/null; do
  if [[ -f $lock/pid ]] && ! kill -0 $(cat $lock/pid) 2>/dev/null; then rm -rf $lock; continue; fi
  echo "clerk-port validator lock held by $(cat $lock/owner 2>/dev/null) pid $(cat $lock/pid 2>/dev/null): waiting 5s"; sleep 5
done
echo clerk > $lock/owner; echo $$ > $lock/pid
mkdir -p $run
halt
n=0
while (( $(pgrep -x solana-test-validator | wc -l) >= 3 )); do (( n++ % 12 == 0 )) && echo "3 validators run on this machine: waiting"; sleep 5; done
if busy; then echo "ports $rpc/$((rpc+1))/$faucet/$gossip in use by something else: not starting"; unlock; exit 1; fi
if lsof -nP -iTCP:$gwport -sTCP:LISTEN >/dev/null 2>&1; then echo "port $gwport in use: not starting"; unlock; exit 1; fi

# Apostille: the pinned quick build when vendored, else Apostille's own target/quick (read-only copy into the run dir)
so=${FOF_APOSTILLE_SO:-}
[[ -z $so && -f $repo/vendor/apostille/apostille-quick.so ]] && so=$repo/vendor/apostille/apostille-quick.so
[[ -z $so ]] && so=$ap/program/target/quick/apostille.so
[[ -f $so ]] || { echo "no Apostille quick build ($so)"; unlock; exit 1; }
idl=${FOF_APOSTILLE_IDL:-}
[[ -z $idl && -f $repo/vendor/apostille/apostille.json ]] && idl=$repo/vendor/apostille/apostille.json
[[ -z $idl ]] && idl=$ap/program/idl/apostille.json
rm -rf $run/data $run/ledger $run/lab.json $run/relay.json
mkdir -p $run/data
[[ $so -ef $run/apostille.so ]] || cp $so $run/apostille.so; [[ $idl -ef $run/apostille.json ]] || cp $idl $run/apostille.json
echo "apostille.so sha256 $(shasum -a 256 $run/apostille.so | cut -c1-16)… from $so" > $run/pins.txt
[[ -f $run/authority.json ]] || solana-keygen new --no-bip39-passphrase -s -o $run/authority.json >/dev/null
apid=$(node -e "console.log(JSON.parse(require('fs').readFileSync('$run/apostille.json','utf8')).address)")
progs=(--upgradeable-program $apid $run/apostille.so $run/authority.json)
# the finding program, when built (its program id from its keypair or IDL)
# the quick build (slot floors of 2) so every window runs in seconds; never the launch build here. Default: the program part's own
# target/quick; `zsh clerk/test/stack/build-head.sh` builds the committed source instead (its env sets FOF_FINDING_SO / _IDL)
fso=${FOF_FINDING_SO:-$repo/program/target/quick/finding.so}
if [[ -f $fso ]]; then
  fidl=${FOF_FINDING_IDL:-$repo/program/idl/finding.json}
  fid=$(node -e "try{console.log(JSON.parse(require('fs').readFileSync('$fidl','utf8')).address)}catch{}")
  [[ -z $fid && -f $repo/program/target/deploy/finding-keypair.json ]] && fid=$(solana-keygen pubkey $repo/program/target/deploy/finding-keypair.json)
  if [[ -n $fid ]]; then
    [[ $fso -ef $run/finding.so ]] || cp $fso $run/finding.so; [[ -f $fidl && ! $fidl -ef $run/finding.json ]] && cp $fidl $run/finding.json
    progs+=(--upgradeable-program $fid $run/finding.so $run/authority.json)
    echo "finding.so sha256 $(shasum -a 256 $run/finding.so | cut -c1-16)… id $fid" >> $run/pins.txt
    # the example consumer, when built
    for ex in ${fso:h}/*.so; do
      nm=${${ex:t}%.so}; [[ $nm == finding ]] && continue
      kp=$repo/program/target/deploy/$nm-keypair.json; [[ -f $kp ]] || continue
      cp $ex $run/$nm.so; progs+=(--bpf-program $(solana-keygen pubkey $kp) $run/$nm.so)
      echo "$nm.so id $(solana-keygen pubkey $kp)" >> $run/pins.txt
    done
  fi
fi
nohup solana-test-validator --reset --quiet --ledger $run/ledger --limit-ledger-size 5000000 --rpc-port $rpc --faucet-port $faucet \
  --gossip-port $gossip --dynamic-port-range 32100-32300 --ticks-per-slot 16 $progs > $run/validator.log 2>&1 &
echo $! > $run/validator.pid
echo $(cat $run/validator.pid) > $lock/pid
up=0
for i in {1..240}; do
  if solana -u http://127.0.0.1:$rpc cluster-version >/dev/null 2>&1; then up=1; break; fi
  kill -0 $(cat $run/validator.pid) 2>/dev/null || break
  sleep 1
done
(( up )) || { echo "validator did not start"; tail -20 $run/validator.log; halt; unlock; exit 1; }
echo "validator up on http://127.0.0.1:$rpc (pid $(cat $run/validator.pid))"

cd $clerk
FOF_APOSTILLE_IDL=$run/apostille.json node test/stack/lab.mjs setup --run $run --rpc http://127.0.0.1:$rpc
notary=$(node -e "console.log(JSON.parse(require('fs').readFileSync('$run/lab.json','utf8')).notary_key_file)")

APOSTILLE_LAB=1 APOSTILLE_OPEN=1 APOSTILLE_GRADE=B APOSTILLE_PORT=$gwport APOSTILLE_PROGRAM_ID=$apid APOSTILLE_NOTARY_KEY=$notary \
APOSTILLE_DATA=$run/data APOSTILLE_RPCS=http://127.0.0.1:$rpc APOSTILLE_MIN_RPCS=1 APOSTILLE_BATCH_SLOTS=${FOF_BATCH_SLOTS:-20} \
APOSTILLE_BUDGET_USD=${FOF_BUDGET_USD:-2} APOSTILLE_LEDGER=$sol/_x/flagship4/MODEL_LEDGER.tsv APOSTILLE_BUDGET_AGENT=finding-clerk \
APOSTILLE_BUDGET_PURPOSE="finding clerk e2e (local Grade B notary)" \
  nohup node $ap/gateway/bin/gateway.mjs > $run/gateway.out 2>&1 &
echo $! > $run/gateway.pid
for i in {1..100}; do
  curl -sf http://127.0.0.1:$gwport/healthz 2>/dev/null | grep -q '"slot":[1-9]' && break
  kill -0 $(cat $run/gateway.pid) 2>/dev/null || { echo "gateway exited"; tail -20 $run/gateway.out; halt; unlock; exit 1; }
  sleep 0.3
done
echo "gateway up on http://127.0.0.1:$gwport"

FOF_APOSTILLE_IDL=$run/apostille.json nohup node test/stack/lab.mjs relay --run $run --rpc http://127.0.0.1:$rpc > $run/relay.out 2>&1 &
echo $! > $run/relay.pid
cat > $run/env <<EOF
export FOF_RPC=http://127.0.0.1:$rpc FOF_NOTARY_URL=http://127.0.0.1:$gwport FOF_APOSTILLE_IDL=$run/apostille.json FOF_CLERK_RUN=$run
# the IDL copied next to the loaded .so (a run stays on one pair even when the program part rebuilds meanwhile)
[[ -f $run/finding.json ]] && export FOF_FINDING_IDL=$run/finding.json
EOF
echo "run=$run"
