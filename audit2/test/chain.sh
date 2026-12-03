#!/bin/zsh
# audit2's own local chain (second audit): RPC 29899 (ws 29900), faucet 29901, gossip 29000, dynamic 29100-29300.
# Loads Apostille's vendored quick build and the finding quick build + example consumer (A2_SO_DIR, default program/target/quick),
# both upgradeable by a throwaway authority made here (audit2/test/.run/authority.json, never ~/keys).
# Refuses to start when 3 validators already run on the machine or the ports are taken. Stops only the PID it wrote.
#   zsh audit2/test/chain.sh        start fresh
#   zsh audit2/test/chain.sh stop
set -e
here=${0:A:h}
run=$here/.run
repo=${here:h:h}
vendor=$repo/vendor/apostille
so_dir=${A2_SO_DIR:-$repo/program/target/quick}
led=${A2_LEDGER:-/private/tmp/finding-audit2-ledger}
base=29899; faucet=29901; gossip=29000
mkdir -p $run
pidfile=$run/validator.pid
busy() { { lsof -nP -iTCP:$base -iTCP:$((base+1)) -iTCP:$faucet -sTCP:LISTEN || lsof -nP -iUDP:$gossip; } >/dev/null 2>&1; }
if [[ $1 == stop ]]; then
  if [[ -f $pidfile ]]; then
    pid=$(cat $pidfile)
    if ps -o args= -p $pid 2>/dev/null | grep -q -- "--ledger $led "; then
      kill $pid 2>/dev/null || true
      for i in {1..40}; do kill -0 $pid 2>/dev/null || break; sleep 0.5; done
      kill -0 $pid 2>/dev/null && kill -9 $pid 2>/dev/null || true
    fi
    rm -f $pidfile
  fi
  rm -rf $led
  exit 0
fi
(( $(pgrep -x solana-test-validator | wc -l) < 3 )) || { echo "3 validators already run on this machine: not starting"; exit 1; }
if busy; then echo "ports $base/$faucet/$gossip in use: not starting"; exit 1; fi
[[ -f $run/authority.json ]] || solana-keygen new --no-bip39-passphrase -s -o $run/authority.json >/dev/null
args=(--reset --quiet --ledger $led --limit-ledger-size 5000000 --rpc-port $base --faucet-port $faucet --gossip-port $gossip --dynamic-port-range 29100-29300
  --upgradeable-program 3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym $vendor/apostille-quick.so $run/authority.json
  --upgradeable-program spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p $so_dir/finding.so $run/authority.json
  --bpf-program 2YHxtAjpXya7B6qrie3Sq8JcMJYESKihLPzZRssHeUaU $so_dir/finding_consumer.so)
nohup solana-test-validator $args > $run/validator.log 2>&1 &
echo $! > $pidfile
for i in {1..120}; do
  if solana -u http://127.0.0.1:$base cluster-version >/dev/null 2>&1; then echo "validator up on http://127.0.0.1:$base (pid $(cat $pidfile))"; exit 0; fi
  kill -0 $(cat $pidfile) 2>/dev/null || break
  sleep 1
done
echo "validator did not start"; tail -20 $run/validator.log; exit 1
