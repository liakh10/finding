#!/bin/zsh
# Builds skill/finding.zip (the Claude skill: one folder with SKILL.md). Deterministic: fixed mtime, sorted entries, no extra attrs.
set -e
cd ${0:A:h}
rm -f finding.zip
TZ=UTC touch -t 202612020000 finding/SKILL.md
TZ=UTC touch -t 202612020000 finding
zip -X -q -r finding.zip finding
echo "skill/finding.zip $(shasum -a 256 finding.zip | cut -c1-16)"
