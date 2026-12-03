#!/bin/zsh
# One fresh fuzz validator per seed: start, drive (the walk ends in a wind-down, so a chain is never reused), stop.
#   zsh fuzz/chain/run.sh <steps> <seed> [<seed> ...]
here=${0:A:h}
steps=${1:-120}; shift
for seed in "$@"; do
  zsh $here/chain.sh || exit 1
  SEED=$seed STEPS=$steps node $here/drive.mjs
  zsh $here/chain.sh stop
done
