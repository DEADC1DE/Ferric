#!/usr/bin/env bash
#
# build-windows.sh
# Builds Ferric for Windows (x64) on Linux: the zip and the setup.exe.
# There is no MSI, because the WiX Toolset runs on Windows only.
#
# Needed once:
#   sudo apt-get install nsis clang lld llvm nasm zip
#   rustup target add x86_64-pc-windows-msvc
#   cargo install --locked cargo-xwin
#
# cargo-xwin downloads the Windows SDK. Using it accepts Microsoft's license:
# https://go.microsoft.com/fwlink/?LinkId=2086102
#
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
TARGET=x86_64-pc-windows-msvc
export XWIN_ARCH=x86_64
# Keep the home folder, and with it the user name, out of the program.
export RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$HOME=/build"
export CFLAGS="${CFLAGS:-} /clang:-ffile-prefix-map=$HOME=/build"
export CXXFLAGS="${CXXFLAGS:-} /clang:-ffile-prefix-map=$HOME=/build"

for cmd in node npm cargo cargo-xwin makensis clang lld-link llvm-rc nasm zip; do
  command -v "$cmd" >/dev/null || { echo "Missing: $cmd (see the top of $0)" >&2; exit 1; }
done

VERSION="$(node -p "require('./crates/ferric-app/tauri.conf.json').version")"
NAME="Ferric-v${VERSION}-windows-x64"
OUT="target/$TARGET/release"

(cd ui && npm ci --workspaces=false && npm run build)
# Drop installers left by earlier builds, so the glob below matches only this build.
rm -rf "$OUT/bundle"
(cd crates/ferric-app && ../../ui/node_modules/.bin/tauri build --runner cargo-xwin --target "$TARGET" --bundles nsis)

# Same content as the zip from package-release in .gitlab-ci.yml. Only tracked files, so nothing private gets in.
DIST="target/windows-dist"
rm -rf "$DIST"
mkdir -p "$DIST/$NAME"
cp "$OUT/ferric-app.exe" "$DIST/$NAME/"
git ls-files -z README.md LICENSE Scripts examples | xargs -0 cp --parents -t "$DIST/$NAME"
(cd "$DIST" && zip -qr "$NAME.zip" "$NAME" && rm -r "$NAME")
cp "$OUT"/bundle/nsis/*-setup.exe "$DIST/$NAME-setup.exe"
ls -l "$DIST"
