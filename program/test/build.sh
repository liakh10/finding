#!/bin/zsh
# Two builds: target/quick/finding.so (slot floors of 2: the suite runs every window in seconds; test/all.sh loads it) and the launch
# build target/deploy/finding.so (floors 750 / 1,500 / 600 / 216,000 / 9,000), made last so target/deploy and idl/ hold the launch build.
set -e
cd ${0:A:h}/..
free=$(df -k / | awk 'NR==2{print $4}')
need=${FF_MIN_FREE_KB:-15000000}
(( free >= need )) || { echo "under $((need / 1000000)) GB free on the disk: not building"; exit 1; }
[[ -f target/deploy/finding-keypair.json ]] || cp ~/.config/finding/finding-program-keypair.json target/deploy/finding-keypair.json
[[ -f target/deploy/finding_consumer-keypair.json ]] || cp ~/.config/finding/finding-consumer-program-keypair.json target/deploy/finding_consumer-keypair.json
anchor build -- --features quick
mkdir -p target/quick
cp target/deploy/finding.so target/deploy/finding_consumer.so target/quick/
anchor build
cmp -s target/quick/finding.so target/deploy/finding.so && { echo "the two builds are identical: the quick feature did not apply"; exit 1; }
mkdir -p idl/types target/idl
[[ -s target/idl/finding.json ]] || anchor idl build -p finding -o target/idl/finding.json
[[ -s target/idl/finding_consumer.json ]] || anchor idl build -p finding-consumer -o target/idl/finding_consumer.json
cp target/idl/finding.json target/idl/finding_consumer.json idl/
anchor idl type idl/finding.json -o idl/types/finding.ts >/dev/null
anchor idl type idl/finding_consumer.json -o idl/types/finding_consumer.ts >/dev/null
echo "built: target/quick (suite) and target/deploy (launch, $(stat -f %z target/deploy/finding.so) bytes); idl/ refreshed"
