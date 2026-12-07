#!/usr/bin/env bash
# Download the Node tarball that harbor_agent/routed_pi.py installs into every trial,
# and verify it against nodejs.org's published SHA-256 list. Run once per machine.
set -euo pipefail
V=v22.21.0
F=node-$V-linux-x64.tar.gz
cd "$(dirname "$0")/.." && mkdir -p cache && cd cache
curl -sSfLO --retry 3 "https://nodejs.org/dist/$V/$F"
curl -sSfL --retry 3 "https://nodejs.org/dist/$V/SHASUMS256.txt" -o "SHASUMS256-$V.txt"
grep " $F\$" "SHASUMS256-$V.txt" | sha256sum -c -
