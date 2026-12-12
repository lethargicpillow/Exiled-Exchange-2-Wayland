---
title: Command-line options
---

# Command-line options

- `--no-overlay`: disables the overlay window. Browser-only mode is not part of the validated KDE Wayland acceptance.
- `--listen=[host][:port]`: local IPC listens on loopback only (`127.0.0.1` or `localhost`); the default port is random. Non-loopback addresses, including `0.0.0.0`, are rejected. Open the browser from the tray to obtain an authenticated session.
- `--ozone-platform=x11`: explicitly select X11 instead of the native KDE Wayland backend. This fallback has not been fully regression-tested.
- `--no-updates`: disable update checks and automatic downloading; the AppImage supplies this flag by default.
- `EE2_DEBUG=1` (environment variable): detailed diagnostic output. Do not publish private logs or authentication tokens.

The app also inherits [Electron/Chromium switches](https://www.electronjs.org/docs/latest/api/command-line-switches); arbitrary switches are not validated.
