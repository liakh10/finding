#!/bin/zsh
# audit2 on-chain proofs: copies the current quick build + IDLs into .run/build (so a rebuild elsewhere cannot change them mid-run),
# starts audit2's own validator (chain.sh: 29899 etc., refuses when 3 validators run), runs a2.mjs, stops the validator by its PID.
set -e
here=${0:A:h}
repo=${here:h:h}
run=$here/.run
mkdir -p $run/build
cp $repo/program/target/quick/finding.so $repo/program/target/quick/finding_consumer.so $run/build/
cp $repo/program/idl/finding.json $repo/program/idl/finding_consumer.json $run/build/
shasum -a 256 $run/build/* > $run/build/SHA256
cd $repo/program
trap 'zsh $here/chain.sh stop' EXIT
A2_SO_DIR=$run/build zsh $here/chain.sh
A2_SO=$run/build/finding.so A2_IDL=$run/build/finding.json A2_CONSUMER_IDL=$run/build/finding_consumer.json node $here/a2.mjs 2>&1 | tee $run/a2.log
