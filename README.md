# Exiled Exchange 2 — KDE Wayland fork

Unofficial experimental Linux x86_64 port, based on [Kvan7/Exiled-Exchange-2 v1.0.101](https://github.com/Kvan7/Exiled-Exchange-2/tree/dc2a099b925dd3812540d1cf4188a3da0a8f68ea) and the earlier KDE Wayland work by [pns-sh](https://github.com/pns-sh/Exiled-Exchange-2-Wayland/tree/v0.15.8-4).

**Status:** unofficial Linux KDE Wayland preview. Get the tested AppImage and SHA256SUMS from [Releases](https://github.com/lethargicpillow/Exiled-Exchange-2-Wayland/releases). See [preview notes](WAYLAND-PREVIEW.md) and [pre-release audit](PRE-RELEASE-AUDIT.md). This is not the official EE2 release.

This fork uses AI-assisted development to address KDE Wayland compatibility and related maintenance issues. It adds no runtime AI service or LLM requirement. See our [AI policy](AI_POLICY.md). We respect the [upstream contribution policy](https://github.com/Kvan7/Exiled-Exchange-2/blob/v0.16.5/AI_POLICY.md); no endorsement or acceptance of these changes by upstream is implied. Report fork-specific bugs to [this repository's issue tracker](https://github.com/lethargicpillow/Exiled-Exchange-2-Wayland/issues).

## KDE Plasma 6 / Wayland

Target: Linux x86_64 with KDE Plasma 6, KWin data-control support, and PoE2 in borderless mode. The build host is Ubuntu 24.04; compatibility with older glibc releases has not been established. Quit other EE2 instances. Download the AppImage and SHA256SUMS from the same release into one directory and run `sha256sum -c SHA256SUMS`.

Temporary access to the virtual keyboard device (do not run EE2 as root):
```sh
sudo modprobe uinput
sudo setfacl -m "u:$(id -un):rw" /dev/uinput
chmod +x Exiled-Exchange-2-1.0.101-wayland.1-x86_64.AppImage
./Exiled-Exchange-2-1.0.101-wayland.1-x86_64.AppImage
```
After quitting, revoke the temporary ACL if you granted it solely for EE2: `sudo setfacl -x "u:$(id -un)" /dev/uinput`.

Use the tray's Settings/League or Open in Browser commands to establish an authenticated local session. Hotkeys work while PoE2 is active; use Escape to return from the overlay. X11 can be requested explicitly with `--ozone-platform=x11`. The Wayland configuration is separate from upstream EE2. Passive click-through overlay, mouse-area tracking, chat and stash-search input synthesis, hold-Alt visibility and stash scrolling are not supported in this preview. Automatic updates are disabled in this AppImage; download newer fork releases manually.

The application does not guarantee restoration of non-text clipboard formats or compositor state after a crash. If the tracker survives an abnormal exit, restart EE2 to clear stale registrations or unload the named script using:
```sh
busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting unloadScript s exiled-exchange-2-tracker
```

## Licenses and credit

EE2 and the donor port are MIT-licensed. Bundled ydotool is AGPL-3.0 and patched wl-clipboard is GPL-3.0; corresponding pinned source archives and the clipboard patch are included under `bin/licenses`. This is not a license change to EE2. Consult the included component licenses and the original repositories.


## Development and upstream

The main branch is `master`; build with the committed lockfiles (`npm ci` in `renderer` and `main`). The KDE Wayland build workflow packages pinned native helper sources and runs renderer and main tests. See [development and release instructions](DEVELOPING.md). The inherited [documentation](docs/index.md) is provided as a reference, with Wayland-specific limitations noted. See [the original EE2 README and documentation](https://github.com/Kvan7/Exiled-Exchange-2/tree/v0.16.5) for upstream functionality and credit.
