#!/bin/sh
# Puts the original project's newest published tip model into the built site.
# Needs gh (logged in), jq and sha256sum. Run after `npm run build`.
set -eu
repo=Fre0Grella/treblewise
root=$(cd "$(dirname "$0")/.." && pwd)
tag=$(gh release list -R "$repo" --limit 100 --json tagName,isDraft,isPrerelease,publishedAt \
  --jq '[.[] | select((.tagName | startswith("model-")) and (.isDraft | not) and (.isPrerelease | not))] | sort_by(.publishedAt) | last | .tagName')
name=${tag#model-}
out=$root/apps/web/dist/models
card=$root/ml/models/$name/CARD.md
mkdir -p "$out"
gh release download "$tag" -R "$repo" --pattern "$name.onnx" --output "$out/$name.onnx" --clobber
sha=$(sha256sum "$out/$name.onnx" | cut -d' ' -f1)
if [ -f "$card" ] && ! grep -q "$sha" "$card"; then echo "$tag does not match $card" >&2; rm "$out/$name.onnx"; exit 1; fi
file=$name-$(printf %.12s "$sha").onnx
mv "$out/$name.onnx" "$out/$file"
has() { [ -f "$card" ] && grep -q "$1: yes" "$card" && echo true || echo false; }
jq -n --arg name "$name" --arg file "$file" --arg sha256 "$sha" \
  --argjson deepdarts "$(has DeepDarts)" --argjson dartscribe "$(has dartscribe)" \
  '{name: $name, file: $file, sha256: $sha256, deepdarts: $deepdarts, dartscribe: $dartscribe}' > "$out/manifest.json"
echo "$tag -> models/$file"
