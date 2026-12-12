#!/usr/bin/env bash
# Collect Linux binary dependencies for AppImage bundling.
#
# Copies ydotool, ydotoold, wl-copy, and wl-paste (plus their shared
# library deps) into build/linux-bin/ so electron-builder can pack them
# into the AppImage via extraFiles.
#
# Run this BEFORE `npm run package`:
#   cd main && bash build/collect-linux-deps.sh
#
# Requires: ydotool wl-clipboard installed on the build system.
#   sudo pacman -S ydotool wl-clipboard

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="$SCRIPT_DIR/linux-bin"

rm -rf "$DEST"
mkdir -p "$DEST/lib"

cc -O2 -Wall -Wextra -Werror "$SCRIPT_DIR/ee2-child-guard.c" -o "$DEST/ee2-child-guard"
BINARIES=(ydotool ydotoold wl-copy wl-paste)
MISSING=()

for bin in "${BINARIES[@]}"; do
    src="$(command -v "$bin" 2>/dev/null || true)"
    if [ -z "$src" ]; then
        MISSING+=("$bin")
        continue
    fi
    echo "Copying $src"
    cp "$src" "$DEST/"

    # Copy shared library dependencies (skip vdso and ld-linux).
    #
    # IMPORTANT: never bundle glibc (libc.so.6, ld-linux, libpthread, libm,
    # libdl, librt, ...). These binaries are launched via the *host* dynamic
    # loader with LD_LIBRARY_PATH pointing at this dir, and glibc's loader and
    # libc.so.6 are a matched pair -- bundling a build-machine libc that is
    # OLDER than the host (e.g. built on Ubuntu 22.04 = glibc 2.35, run on
    # CachyOS = glibc 2.43) makes the host loader load a mismatched libc and
    # the binary crashes at startup ("ydotoold: No such device"-class breakage).
    # On a rolling Arch/CachyOS target the host glibc is always >= our
    # link-time requirement, so letting the binaries use the host libc is both
    # correct and build-distro-independent. Only bundle the non-glibc deps
    # (libffi, libwayland-client, ...) which have stable ABIs.
    if ldd "$src" | grep -q "not found"; then echo "Missing shared library: $src" >&2; exit 1; fi
    ldd "$src" 2>/dev/null | grep "=> /" | awk '{print $3}' | while read -r lib; do
        basename_lib="$(basename "$lib")"
        case "$basename_lib" in
            libc.so.6 | libc.so | libpthread.so.* | libm.so.* | libdl.so.* | \
            librt.so.* | libresolv.so.* | ld-linux*.so.*)
                echo "  skip (use host glibc): $basename_lib"
                continue
                ;;
        esac
        if [ ! -f "$DEST/lib/$basename_lib" ]; then
            echo "  lib: $basename_lib"
            cp "$lib" "$DEST/lib/"
        fi
    done
done

if [ ${#MISSING[@]} -gt 0 ]; then
    echo ""
    echo "ERROR: The following binaries were not found:"
    for m in "${MISSING[@]}"; do
        echo "  - $m"
    done
    echo ""
    echo "Install them with: sudo pacman -S ydotool wl-clipboard"
    exit 1
fi

# Make all binaries executable
chmod +x "$DEST"/ydotool "$DEST"/ydotoold "$DEST"/wl-copy "$DEST"/wl-paste

echo ""
echo "Done. Binaries collected in $DEST"
ls -lh "$DEST"
echo ""
echo "Libraries:"
ls -lh "$DEST/lib/" | head -20
