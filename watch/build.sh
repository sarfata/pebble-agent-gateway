#!/bin/bash
set -eu
cd "$(dirname "$0")"
umask 077
mkdir -p dist
for kind in face reply; do
node setup.cjs "$kind"
pebble build > "$kind.log" 2>&1 || { tail -25 "$kind.log"; exit 1; }
cp build/watch.pbw "dist/sarf-$kind.pbw"
done
