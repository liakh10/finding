#!/bin/zsh
# The fuzz snapshot build. The program agent keeps editing program/, so the fuzzer never builds in its tree: it copies the program
# workspace (working tree, or a commit with SNAP_REF=<commit>) into the scratchpad, builds `finding` with the QUICK feature (slot floors
# of 2) and the example consumer into the scratchpad's own target/, and records the sha256 of every source and binary in
# fuzz/results/snapshot.json, so each report row names the exact code it ran against.
#   zsh fuzz/chain/build.sh                 snapshot the working tree of program/
#   SNAP_REF=<commit> zsh fuzz/chain/build.sh
set -e
here=${0:A:h}
repo=${here:h:h}
S=${FUZZ_SCRATCH:-/Users/artem/Desktop/sol/scratchpad/finding-fuzz}
ws=$S/ws
mkdir -p $S
free=$(df -k / | awk 'NR==2{print $4}')
(( free >= 8000000 )) || { echo "under 8 GB free on the disk: not building"; exit 1; }
rm -rf $ws && mkdir -p $ws
if [[ -n $SNAP_REF ]]; then
  ( cd $repo && git archive $SNAP_REF program/Cargo.toml program/Cargo.lock program/rust-toolchain.toml program/Anchor.toml program/programs program/idl ) | tar -x -C $ws --strip-components 1
  rm -rf $S/vendor && mkdir -p $S/vendor && ( cd $repo && git archive $SNAP_REF vendor/apostille/apostille-quick.so vendor/apostille/apostille.json ) | tar -x -C $S/vendor --strip-components 2
  ref="$SNAP_REF ($(cd $repo && git rev-parse --short $SNAP_REF))"
else
  cp $repo/program/Cargo.toml $repo/program/Cargo.lock $repo/program/rust-toolchain.toml $repo/program/Anchor.toml $ws/
  cp -R $repo/program/programs $repo/program/idl $ws/
  rm -rf $S/vendor && mkdir -p $S/vendor && cp $repo/vendor/apostille/apostille-quick.so $repo/vendor/apostille/apostille.json $S/vendor/
  ref="working tree at $(cd $repo && git rev-parse --short HEAD)"
fi
find $ws/programs -name "*.rs" -exec touch {} +
export CARGO_TARGET_DIR=$S/target
out=$S/so
rm -rf $out && mkdir -p $out
rm -rf $S/idl && cp -R $ws/idl $S/idl   # the IDL of the same snapshot: the driver codes against it, never against a newer one
cd $ws
sbf() { cargo build-sbf "$@" > $S/sbf.log 2>&1 || { tail -30 $S/sbf.log; exit 1; }; grep -E 'Finished' $S/sbf.log | tail -1; }
sbf --manifest-path programs/finding/Cargo.toml --features quick --sbf-out-dir $out
sbf --manifest-path programs/finding-consumer/Cargo.toml --sbf-out-dir $out
node -e '
const fs=require("fs"),c=require("crypto"),p=require("path");
const [ws,out,ref,dir]=process.argv.slice(1);
const h=f=>c.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(p.join(d,e.name)):[p.join(d,e.name)]);
const files=walk(p.join(ws,"programs")).filter(f=>/\.(rs|toml)$/.test(f)).map(f=>p.relative(ws,f)).concat(["Cargo.lock"]).sort();
const bins=Object.fromEntries(fs.readdirSync(out).filter(f=>f.endsWith(".so")).map(f=>[f,{sha256:h(p.join(out,f)),bytes:fs.statSync(p.join(out,f)).size}]));
const vend=p.join(p.dirname(out),"vendor");
const snap={built:new Date().toISOString(),ref,feature:"quick (finding), default (consumer)",sources:Object.fromEntries(files.map(f=>[f,h(p.join(ws,f))])),binaries:bins,apostille:{"apostille-quick.so":h(p.join(vend,"apostille-quick.so")),"apostille.json":h(p.join(vend,"apostille.json"))}};
fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(p.join(dir,"snapshot.json"),JSON.stringify(snap,null,1));console.log("snapshot",ref,JSON.stringify(bins));
' $ws $out "$ref" $here/../results
