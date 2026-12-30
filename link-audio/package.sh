#!/bin/sh
set -eu
umask 022
cd "$(dirname "$0")"
git rev-parse --show-toplevel
git status --short --branch
version=$(cat VERSION)
dpkg --validate-version "$version"
make -B timox-link
stage=$(mktemp -d)
chmod 755 "$stage"
trap 'rm -rf "$stage"' EXIT
make check-timing TEST_BIN="$stage/timing-tests"
rm "$stage/timing-tests" "$stage/timing-tests-console"
install -Dm755 timox-link "$stage/usr/bin/timox-link"
install -Dm644 timox-link.service "$stage/usr/lib/systemd/user/timox-link.service"
install -Dm644 timox-link.1 "$stage/usr/share/man/man1/timox-link.1"
gzip -n -9 "$stage/usr/share/man/man1/timox-link.1"
doc=$stage/usr/share/doc/timox-link
install -Dm644 README.md "$doc/README.md"
cat ../LICENSE "${LINK:-/tmp/link}/LICENSE.md" "${LINK:-/tmp/link}/modules/asio-standalone/LICENSE_1_0.txt" ../vendor/nlohmann/LICENSE.MIT > "$doc/copyright"
mkdir "$stage/DEBIAN"
chmod 644 "$doc/copyright"
cat > "$stage/DEBIAN/control" <<META
Package: timox-link
Version: $version
Architecture: $(dpkg --print-architecture)
Maintainer: TimoxVasio contributors <noreply@github.com>
Depends: libpipewire-0.3-0t64 (>= 1.4.2), libstdc++6 (>= 14), libc6 (>= 2.41), libatomic1
Description: Experimental user-session PipeWire relay for Link Audio 5.0b4
META
export SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)
dpkg-deb --root-owner-group --build "$stage" .
