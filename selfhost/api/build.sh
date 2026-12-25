#!/bin/sh
# Bundles apps/api for server.mjs, with its migrations and the runtime beside it.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$here/../..
"$root/node_modules/.bin/esbuild" "$root/apps/api/src/index.ts" --bundle --format=esm --target=es2022 --external:cloudflare:workers --outfile="$here/worker.mjs"
rm -rf "$here/migrations"
cp -r "$root/apps/api/migrations" "$here/migrations"
cd "$here" && npm ci --no-audit --no-fund
