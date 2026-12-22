#!/bin/sh
# Run from the repository root. Keep the expansion out of the published site.
set -eu
name=polyinterior-v$(node -p "require('./package.json').version")
expected=$(node -p "require('./catalog.json').length * 3")
archive="$PWD/$name.tar.zst"
work=$(mktemp -d "${TMPDIR:-/tmp}/polyinterior-release.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir "$work/$name"
cp LICENSE catalog.json "$work/$name/"
for level in 0 1 2; do
    node tools/export.mjs all "$level" "$work/$name/L$level"
done
(
    cd "$work/$name"
    shasum -a 256 L*/*.glb > SHA256SUMS
    test "$(wc -l < SHA256SUMS)" -eq "$expected"
)
# Group the three levels of each model to compress their identical textures together.
(
    cd "$work"
    {
        printf '%s\n' "$name/LICENSE" "$name/catalog.json" "$name/SHA256SUMS"
        for file in "$name"/L0/*.lod0.glb; do
            id=${file##*/}
            id=${id%.lod0.glb}
            for level in 0 1 2; do printf '%s/L%s/%s.lod%s.glb\n' "$name" "$level" "$id" "$level"; done
        done
    } >files
    COPYFILE_DISABLE=1 tar -cf models.tar -T files
    zstd --long=27 -5 models.tar -o "$archive"
)
shasum -a 256 "$name.tar.zst" > "$name.tar.zst.sha256"
