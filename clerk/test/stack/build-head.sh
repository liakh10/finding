#!/bin/zsh
# A quick build of the COMMITTED finding program (never the program part's working tree, which may be mid-change): `git archive` of
# program/ and vendor/ at a revision (default HEAD) into the clerk's scratch, `cargo-build-sbf --features quick` for finding and the
# example consumer, and the committed IDLs next to them. Nothing is written into program/.
#   zsh clerk/test/stack/build-head.sh [rev]      then: source <out>/env before stack.sh / e2e/run.sh
set -e
here=${0:A:h}
repo=${here:h:h:h}
rev=${1:-HEAD}
out=/Users/artem/Desktop/sol/scratchpad/finding-clerk/build/head
free=$(df -k / | awk 'NR==2{print $4}')
(( free >= 15000000 )) || { echo "under 15 GB free on the disk: not building"; exit 1; }
[[ -n "$out" && "$out" == /Users/artem/Desktop/sol/scratchpad/finding-clerk/build/head ]] || exit 1
rm -rf "$out/src" "$out/quick"; mkdir -p "$out/src" "$out/quick"
git -C $repo archive $rev program vendor | tar -x -C "$out/src"
git -C $repo rev-parse --short $rev > "$out/rev.txt"
for p in finding finding-consumer; do
  feat=(); [[ $p == finding ]] && feat=(--features quick)
  CARGO_TARGET_DIR=${out:h}/target cargo-build-sbf --manifest-path "$out/src/program/programs/$p/Cargo.toml" $feat --sbf-out-dir "$out/quick" -- --locked 2>&1 | tail -1
done
[[ -f $out/quick/finding.so && -f $out/quick/finding_consumer.so ]] || { echo "build failed"; exit 1; }
rm -f "$out"/quick/*-keypair.json
git -C $repo show $rev:program/idl/finding.json > "$out/finding.json"
git -C $repo show $rev:program/idl/finding_consumer.json > "$out/finding_consumer.json"
cat > "$out/env" <<ENV
export FOF_FINDING_SO=$out/quick/finding.so FOF_FINDING_IDL=$out/finding.json FOF_CONSUMER_IDL=$out/finding_consumer.json
ENV
echo "built $(cat $out/rev.txt): finding.so $(shasum -a 256 $out/quick/finding.so | cut -c1-16)…; source $out/env"
