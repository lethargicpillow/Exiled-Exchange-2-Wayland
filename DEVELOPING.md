# Developing the KDE Wayland fork

This is an independent Linux x86_64 compatibility port of EE2 v0.16.5. See [AI_POLICY.md](AI_POLICY.md) for contribution rules. Preserve upstream attribution and licenses.

## Architecture

- `renderer/`: Vue UI, item parsing and trade queries.
- `main/`: Electron host, authenticated local IPC, overlay, shortcuts and native helpers.
- `ipc/`: shared protocol types.
- `main/src/windowing/` and `main/src/linux/`: KWin tracking, input and bundled helper integration.

## Build and tests

Use Node.js 24 and the committed lockfiles. The reference build runs on Ubuntu 24.04 x86_64. The [build workflow](.github/workflows/wayland-preview.yml) is the authoritative recipe, including pinned ydotool and patched wl-clipboard sources and corresponding licenses.

From the repository root:

```bash
(cd renderer && npm ci && npm run build && npm run test -- --run)
(cd main && npm ci && npm run build && node --test tests/*.test.mjs)
```

For development, run `npm run dev` in renderer and main in separate terminals after installing dependencies. Development helpers resolve from PATH; use the same compatible ydotool and focus-free wl-clipboard builds as CI, not an arbitrary distro version. The native Wayland path requires KWin and a temporary `/dev/uinput` ACL (see README). Development mode is not a substitute for testing the packaged AppImage; packaged helper lifetime protection and the AppRun backend selection are different.

Run formatting or lint on touched files as appropriate. Do not reformat the whole upstream tree.

## Release procedure

1. Bump the main package version and matching lockfile metadata as needed; commit changes.
2. Run the build workflow from the exact candidate revision. It uses `npm ci`, tests and `--publish never`.
3. Check SHA256SUMS, bundled dependencies/licenses and audit reports. Test the actual candidate AppImage in KDE Wayland and record the results and limitations.
4. Create a GitHub release for the exact accepted revision, with the tested AppImage, SHA256SUMS, provenance and audit reports. Verify uploaded bytes before publication. Use a prerelease for preview-quality builds.
5. Keep master as the main branch; use tags for checkpoints. Never replace an already published binary with untested bytes.

The initial public .10 artifact and its source/lockfile provenance are recorded in [PRE-RELEASE-AUDIT.md](PRE-RELEASE-AUDIT.md). The historical upstream `testUpdate.sh` used unpinned installs and generic packaging; use CI instead for release builds.
