#!/bin/sh
set -eu
root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
git -C "$root" rev-parse --show-toplevel
git -C "$root" status --short
revision=$(git -C "$root" rev-parse --verify "$1^{commit}")
output=$(realpath -m "$2")
sdk=$(realpath "${LINK:-/tmp/link}")
test ! -e "$output"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
# Keep the canonical Git-based build and pin checks usable after extraction.
# A shallow fetch retains this exact commit, without unrelated branch history.
git init -q "$stage/source"
git -C "$stage/source" fetch --depth=1 --no-tags "$root" "$revision"
git -C "$stage/source" checkout --detach FETCH_HEAD
cp -a "$sdk" "$stage/source/link-sdk"
archive="Timox-Link-sources-$revision.tar.gz"
tar -czf "$stage/$archive" -C "$stage/source" .
rm -rf "$stage/source"
mkdir "$stage/unpacked"
tar -xzf "$stage/$archive" -C "$stage/unpacked"
test "$(git -C "$stage/unpacked" rev-parse --show-toplevel)" = "$stage/unpacked"
module_git=$(git -C "$stage/unpacked/link-sdk/modules/asio-standalone" rev-parse --absolute-git-dir)
case "$module_git" in "$stage/unpacked/link-sdk/"*) ;; *) echo 'SDK metadata points outside the extracted archive' >&2; exit 1;; esac
LINK="$stage/unpacked/link-sdk" "$stage/unpacked/link-audio/package.sh"
"$stage/unpacked/link-audio/timox-link" --help
mkdir -p "$output"
cp "$stage/unpacked"/link-audio/timox-link_*.deb "$output/"
version=$(dpkg-deb -f "$output"/timox-link_*.deb Version)
mv "$stage/$archive" "$output/Timox-Link-sources-$version-$revision.tar.gz"
pin=$(awk '/GIT_TAG/{print $2}' "$stage/unpacked/cmake/MidiLink.cmake")
printf 'TimoxVasio=%s\nAbletonLink=%s\nLinkVersion=%s\nApplicationSync=false\n' "$revision" "$pin" "$version" > "$output/SOURCE.txt"
