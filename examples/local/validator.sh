#!/bin/zsh
# The devx local validator (BUILD ports: RPC 36899, ws 36900, faucet 37900, gossip 36000, dynamic 36100-36300) with Apostille's
# pinned quick build and, once committed, the finding program. One holder at a time (a lock directory made atomically) and at most
# 3 validators on the machine. Usage: validator.sh start|stop|status. Ledger under the devx scratch folder.
set -e
ROOT=${0:A:h:h:h}
SCRATCH=${FINDING_DEVX_SCRATCH:-/Users/artem/Desktop/sol/scratchpad/finding-devx}
LOCK=$SCRATCH/validator.lock
LEDGER=$SCRATCH/ledger
APOSTILLE_ID=3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym
mkdir -p $SCRATCH

take_lock() {
  local wait=8
  until mkdir $LOCK 2>/dev/null; do
    echo "devx validator ports held by $(cat $LOCK/owner 2>/dev/null || echo '?'): waiting $wait s"
    sleep $wait
    (( wait < 60 )) && wait=$((wait * 2 > 60 ? 60 : wait * 2))
  done
  echo "devx $$" > $LOCK/owner
  local n=0
  while (( $(pgrep -x solana-test-validator | wc -l) >= 3 )); do
    (( n++ % 12 == 0 )) && echo "3 validators already run on this machine: waiting"
    sleep 5
  done
}

case "$1" in
  start)
    take_lock
    args=(--rpc-port 36899 --faucet-port 37900 --gossip-port 36000 --dynamic-port-range 36100-36300 --ledger $LEDGER --reset --quiet
          --bpf-program $APOSTILLE_ID $ROOT/vendor/apostille/apostille-quick.so)
    # the finding program (quick build) as upgradeable with the local admin as authority, so init_config can check it
    if [[ -n "$FINDING_SO" && -n "$FINDING_ADMIN" ]]; then args+=(--upgradeable-program ${FINDING_PROGRAM_ID:-spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p} $FINDING_SO $FINDING_ADMIN); fi
    # example programs: FINDING_EXAMPLES="ID1=path1.so ID2=path2.so"
    for e in ${=FINDING_EXAMPLES}; do args+=(--bpf-program ${e%%=*} ${e#*=}); done
    solana-test-validator "${args[@]}" > $SCRATCH/validator.log 2>&1 &
    echo $! > $LOCK/pid
    for i in {1..60}; do
      curl -s -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' http://127.0.0.1:36899 | grep -q '"ok"' && { echo "devx validator up on 36899 (pid $(cat $LOCK/pid))"; exit 0; }
      sleep 1
    done
    echo "validator did not come up; see $SCRATCH/validator.log"; kill $(cat $LOCK/pid) 2>/dev/null; rm -rf $LOCK; exit 1 ;;
  stop)
    [[ -f $LOCK/pid ]] && kill $(cat $LOCK/pid) 2>/dev/null || true
    sleep 1; rm -rf $LOCK; echo "devx validator stopped" ;;
  status)
    [[ -d $LOCK ]] && echo "held by $(cat $LOCK/owner), pid $(cat $LOCK/pid 2>/dev/null)" || echo "free" ;;
  *) echo "usage: $0 start|stop|status"; exit 2 ;;
esac
