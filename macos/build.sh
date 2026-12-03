#!/bin/bash
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
    printf '%s\n' 'DesktopPicker.app must be built on macOS with Xcode Command Line Tools.' >&2
    exit 1
fi

script_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
output="${1:-$script_dir/../DesktopPicker.app}"
version="$(python3 -I "$script_dir/ci.py" version)"
sdk="$(xcrun --sdk macosx --show-sdk-path)"
identity="${CODESIGN_IDENTITY:--}"
work_dir="$(mktemp -d "${TMPDIR:-/tmp}/cocos-color-dropper.XXXXXX")"
cleanup() {
    rm -f -- "$work_dir/DesktopPicker-arm64" "$work_dir/DesktopPicker-x86_64" "$work_dir/DesktopPicker"
    rmdir -- "$work_dir"
}
trap cleanup EXIT

for architecture in arm64 x86_64; do
    xcrun swiftc -swift-version 5 -parse-as-library -O \
        -sdk "$sdk" -target "$architecture-apple-macosx12.3" \
        -framework AppKit -framework CoreGraphics -framework CoreMedia \
        -framework CoreVideo -framework ScreenCaptureKit \
        "$script_dir/DesktopPicker.swift" -o "$work_dir/DesktopPicker-$architecture"
done

xcrun lipo -create "$work_dir/DesktopPicker-arm64" "$work_dir/DesktopPicker-x86_64" \
    -output "$work_dir/DesktopPicker"
xcrun lipo "$work_dir/DesktopPicker" -verify_arch arm64 x86_64
mkdir -p -- "$output/Contents/MacOS"
install -m 644 "$script_dir/Info.plist" "$output/Contents/Info.plist"
python3 -I "$script_dir/ci.py" stamp "$output/Contents/Info.plist" --version "$version"
install -m 755 "$work_dir/DesktopPicker" "$output/Contents/MacOS/DesktopPicker"
codesign --force --sign "$identity" --identifier com.boycelig.color-dropper.desktop-picker "$output"
codesign --verify --strict "$output"
python3 -I "$script_dir/ci.py" verify "$output" --version "$version"
xcrun lipo -info "$output/Contents/MacOS/DesktopPicker"
printf 'Built Mac %s: %s\n' "$version" "$output"
