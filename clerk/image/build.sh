#!/bin/zsh
# Build the clerk image twice, each with its own fresh `npm ci` into an empty directory, and require the same digests.
set -e
cd "${0:A:h}"
a=$(mktemp -d) b=$(mktemp -d)
node build.mjs --out "$a" >/dev/null
node build.mjs --out "$b" >/dev/null
for f in build.json oci/index.json; do cmp -s "$a/$f" "$b/$f" || { echo "NOT reproducible: $f differs"; exit 1; }; done
diff -r "$a/oci" "$b/oci" >/dev/null || { echo "NOT reproducible: OCI blobs differ"; exit 1; }
echo "reproducible: two builds, two npm installs, same bytes"
python3 -c "import json,sys; s=json.load(open(sys.argv[1])); [print(f'{k:18} {s[k]}') for k in ('image','image_digest','app_layer_digest','app_layer_bytes','files')]" "$a/build.json"
rm -rf "$a" "$b"
[[ "$1" == "--lock" ]] && node build.mjs --lock >/dev/null && echo "build.lock.json written" || true
