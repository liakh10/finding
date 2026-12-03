#!/bin/zsh
# The `finding` program's quick build (feature `quick`: slot floors of a few slots) from a git archive of a commit (default HEAD),
# built in the audit's scratch dir with its own target dir, so the program agent's working tree and target/ are never touched.
#   zsh audit/chain/build.sh [commit]
set -e
here=${0:A:h}
repo=${here:h:h}
B=/Users/artem/Desktop/sol/scratchpad/finding-audit/build
rev=${1:-HEAD}
rm -rf $B/src; mkdir -p $B/src $B/quick
git -C $repo archive $rev program | tar -x -C $B/src
cd $B/src/program
cargo build-sbf --manifest-path programs/finding/Cargo.toml --features quick --sbf-out-dir $B/quick -- --target-dir $B/target 2>&1 | tail -2
echo "$(git -C $repo rev-parse --short $rev) $(shasum -a 256 $B/quick/finding.so | cut -c1-16)" > $B/quick/BUILT_FROM
cat $B/quick/BUILT_FROM
