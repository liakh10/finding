#!/bin/zsh
# The image's app layer runs on its own: build it, unpack the layer tar into an empty directory (no repository around it) and run
# the clerk from there: `templates` lists every template, both IDLs load, `keygen` writes a key (public key printed only).
set -e
cd "${0:A:h}"
o=$(mktemp -d) x=$(mktemp -d)
node build.mjs --out "$o" >/dev/null
layer=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['app_layer_digest'][7:])" "$o/build.json")
tar -xf "$o/oci/blobs/sha256/$layer" -C "$x"
cd "$x/app/clerk"
n=$(env -i PATH="$PATH" HOME="$x" node --disallow-code-generation-from-strings bin/clerk.mjs templates | grep -c '"id"')
(( n >= 7 )) || { echo "smoke: only $n templates in the layer"; exit 1; }
env -i PATH="$PATH" HOME="$x" node --disallow-code-generation-from-strings -e "
const f = await import('./lib/finding.mjs'), a = await import('./lib/apostille.mjs');
const fi = f.loadFindingIdl(), ai = a.loadApostilleIdl();
if (!fi.instructions.some(i => i.name === 'post_sealed_answer') || !ai.instructions.some(i => i.name === 'verify')) throw new Error('IDL');
await import('./lib/daemon.mjs');
console.log('smoke: IDLs load from the layer (finding ' + fi.instructions.length + ' instructions, program ' + fi.address + ')');" --input-type=module
env -i PATH="$PATH" HOME="$x" FOF_KEYPAIR="$x/keys/clerk.json" node bin/clerk.mjs keygen | grep -q '"clerk"' && echo "smoke: keygen ok"
[[ $(stat -f %Lp "$x/keys/clerk.json") == 600 ]] || { echo "smoke: key file mode"; exit 1; }
echo "smoke: $n templates; the app layer runs without the repository"
[[ -n "$o" && -d "$o" && -n "$x" && -d "$x" ]] && rm -rf "$o" "$x"
