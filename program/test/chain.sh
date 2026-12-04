#!/bin/zsh
# The suite's local chain: the quick builds of `finding` (upgradeable, authority test/.run/authority.json, so init_config's ProgramData
# check runs as on mainnet) and of the example consumer, and Apostille's vendored quick build (upgradeable, same authority: the suite
# runs Apostille's init_config and its Grade A / Grade B notaries). Ports: RPC 30899 (ws 30900), faucet 31900, gossip 30000, dynamic
# 30100-30300. Only the validator whose PID this script wrote, on this ledger, is ever stopped. Callers take the lock first (lock.sh).
#   zsh test/chain.sh         start fresh
#   zsh test/chain.sh stop
# FF_CHAIN=site starts the launch rehearsal's chain: pump.fun cloned (test/prep.mjs saved it in .run/), Apostille quick loaded, no
# `finding` (launch.mjs deploys the launch build through sol-ops). FF_TICKS sets ticks per slot.
set -e
here=${0:A:h}
run=$here/.run
vendor=$here/../../vendor/apostille
# FF_PORTS=29899,29901,29000,29100-29300 moves the chain to another block (RPC,faucet,gossip,dynamic range); test.mjs then reads FF_RPC
ports=(${(s:,:)${FF_PORTS:-30899,31900,30000,30100-30300}})
base=$ports[1]; faucet=$ports[2]; gossip=$ports[3]; dyn=$ports[4]
mkdir -p $run
led=${FF_LEDGERS:-$run}
mkdir -p $led
sfx=${FF_CHAIN:+-$FF_CHAIN}
pidfile=$run/validator$sfx.pid
busy() { { lsof -nP -iTCP:$base -iTCP:$((base+1)) -iTCP:$faucet -sTCP:LISTEN || lsof -nP -iUDP:$gossip; } >/dev/null 2>&1; }
halt() {
  [[ -f $pidfile ]] || return 0
  local pid=$(cat $pidfile)
  if ps -o args= -p $pid 2>/dev/null | grep -q -- "--ledger $led/ledger$sfx "; then
    kill $pid 2>/dev/null || true
    for i in {1..40}; do kill -0 $pid 2>/dev/null || break; sleep 0.5; done
    kill -0 $pid 2>/dev/null && kill -9 $pid 2>/dev/null || true
  fi
  rm -f $pidfile
  for i in {1..60}; do busy || break; sleep 1; done
}
halt
[[ $1 == stop ]] && exit 0
if busy; then echo "ports $base, $((base+1)), $faucet, $gossip are in use by something else: not starting"; exit 1; fi
free=$(df -k / | awk 'NR==2{print $4}')
need=${FF_MIN_FREE_KB:-15000000}
(( free >= need )) || { echo "under $((need / 1000000)) GB free on the disk: not starting"; exit 1; }
[[ -f $run/authority.json ]] || solana-keygen new --no-bip39-passphrase -s -o $run/authority.json >/dev/null
args=(--reset --quiet --ledger $led/ledger$sfx --limit-ledger-size ${FF_LEDGER_LIMIT:-20000000} --rpc-port $base --faucet-port $faucet --gossip-port $gossip
      --dynamic-port-range $dyn)
[[ -n $FF_TICKS ]] && args+=(--ticks-per-slot $FF_TICKS)
args+=(--upgradeable-program 3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym $vendor/apostille-quick.so $run/authority.json)
if [[ $FF_CHAIN == site ]]; then
  [[ -f $run/programs.txt ]] || { echo "no clones saved: run node test/prep.mjs first"; exit 1; }
  for p in $(cat $run/programs.txt); do [[ -s $run/programs/$p.so ]] && args+=(--upgradeable-program $p $run/programs/$p.so none); done
  for f in $run/accounts/*.json(N); do args+=(--account ${f:t:r} $f); done
else
  so=$here/../target/${FF_SO:-quick}/finding.so
  [[ -f $so ]] || { echo "no $so: run zsh test/build.sh"; exit 1; }
  args+=(--upgradeable-program spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p $so $run/authority.json --bpf-program 2YHxtAjpXya7B6qrie3Sq8JcMJYESKihLPzZRssHeUaU $here/../target/${FF_SO:-quick}/finding_consumer.so)
fi
nohup solana-test-validator $args > $run/validator.log 2>&1 &
echo $! > $pidfile
for i in {1..240}; do
  if solana -u http://127.0.0.1:$base cluster-version >/dev/null 2>&1; then echo "validator up on http://127.0.0.1:$base (pid $(cat $pidfile))"; exit 0; fi
  kill -0 $(cat $pidfile) 2>/dev/null || break
  sleep 1
done
rm -f $pidfile
echo "validator did not start"; tail -20 $run/validator.log; exit 1
