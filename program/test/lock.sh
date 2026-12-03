#!/bin/zsh
# The program part's validator ports (RPC 30899, websocket 30900, faucet 31900, gossip 30000, dynamic 30100-30300) are held by one runner
# at a time: a lock directory made atomically. Machine rule: at most 3 validators on the machine, so take_lock also waits while 3 run.
LOCK=${FF_LOCK:-/Users/artem/Desktop/sol/scratchpad/finding-program/validator.lock}
export FF_LEDGERS=${FF_LEDGERS:-${LOCK:h}}
take_lock() {
  local wait=8
  mkdir -p ${LOCK:h}
  until mkdir $LOCK 2>/dev/null; do
    echo "validator ports held by $(cat $LOCK/owner 2>/dev/null || echo '?'): waiting $wait s"
    sleep $wait
    (( wait < 60 )) && wait=$((wait * 2 > 60 ? 60 : wait * 2))
  done
  echo finding-program > $LOCK/owner
  local n=0
  while (( $(pgrep -x solana-test-validator | wc -l) >= 3 )); do
    (( n++ % 12 == 0 )) && echo "3 validators already run on this machine: waiting (checks every 5 s)"
    sleep 5
  done
}
drop_lock() { rm -rf $LOCK; }
