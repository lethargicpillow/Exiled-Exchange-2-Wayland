# KDE Wayland preview
Base: Kvan7 Exiled Exchange 2 v0.16.5 (ea5ef6ea9db83d4248b4e77a8c8f4f6b91f505b5).
Ported from pns-sh/Exiled-Exchange-2-Wayland v0.15.8-4. The renderer and trade/item data stay at 0.16.5; donor auto-search modification is intentionally excluded.
## Test
Experimental Linux x64 build, not a released or runtime-validated package. KDE Plasma 6 Wayland and native Wayland PoE2 in borderless mode are the target. Quit stock EE2 first. A separate preview userData directory is used under KDE Wayland. Updates from upstream are disabled by the AppRun launcher.
Use temporary access to /dev/uinput (no input-group membership):
```sh
sudo modprobe uinput
sudo setfacl -m u:$USER:rw /dev/uinput
chmod +x Exiled-Exchange-2-0.16.5-wayland.1-x64.AppImage
./Exiled-Exchange-2-0.16.5-wayland.1-x64.AppImage
```
Revoke temporary permission after testing: `sudo setfacl -x u:$USER /dev/uinput`.
Check Ctrl+D, Shift+Space, Esc, hotkey rebinding, Alt+Tab, multiple monitors, app/game exit and crash recovery. Wayland global mouse-area tracking, hold-Alt visibility, stash scroll, chat and stash-search input synthesis are not acceptance-tested; chat/stash-search synthesis is deliberately disabled in the preview to avoid stale focus and clipboard restore races. X11 retains its original path. KWin DBus callback authentication, script/daemon crash cleanup, clipboard race handling, and custom title support require further review before production release.
Third-party sources: https://github.com/pns-sh/Exiled-Exchange-2-Wayland/tree/v0.15.8-4 ; https://github.com/ReimuNotMoe/ydotool/tree/57ba7d0af525e82da2de0e275d169477f293b197 ; https://launchpad.net/ubuntu/+source/wl-clipboard (Ubuntu 24.04 package; exact version recorded in artifact).

## Preview 2
Experimental focusable overlay with a unique title; hidden outside interaction, no InputProxy. Settings tray opens the browser rather than a modal dialog. A single delayed Ctrl+C attempt replaces retries. EE2_DEBUG=1 enables logs; EE2_COPY_DELAY_MS can vary the delay (default 350). Timing changes are hypotheses, not runtime-confirmed fixes. This preview intentionally sacrifices passive overlay visibility pending a reliable input region implementation.

## Preview 3
Build wl-clipboard 2.3.0 from pinned source with ext-data-control and remove the regular clipboard popup fallback. Require generated ext-data-control support at build time. Debounce temporary game focus loss, skip identical shortcut sets, stop blind clipboard nudges, log clipboard command failures, and synthesize only after clipboard preparation. Runtime validation still required; no assertion that Ctrl delivery has been fixed. Patched wl-clipboard and protocol sources are included in the AppImage.

## Preview 4
Do not dismiss an opening Wayland overlay on the KWin inventory game-focus snapshot. Track compositor active-window role separately from raw game focus; wait for overlay role acknowledgment, and bound opening to two seconds. Actual return to game or switch to another application dismisses it; only explicit dismissal asks KWin to refocus the game. Add seven pure activation reducer tests. Copy timings and clipboard implementation are unchanged from preview 3. Reducer tests are not live KWin tests.

## Preview 5
Default Wayland copy delay 10 ms and ydotool event delay 20 ms (override via EE2_COPY_DELAY_MS and EE2_KEY_DELAY_MS, respectively). Keep modifier cleanup and serial batches. Add contextual HTTP status, content type and body length diagnostics for Prices data loader; do not log response content. No claim that this identifies the runtime JSON error until reproduced. Overlay activation state machine unchanged.

## Preview 6
Native Wayland clipboard polling uses asynchronous wl-paste invocations, serialized by completion, at 12 ms intervals. Upstream default first poll delay 48 ms maps to 12 ms on Wayland; non-default settings are preserved. Clipboard preparation, 10/20 ms key timings, restoration policy and KWin activation are unchanged. Disable hidden overlay renderer background throttling by default on Wayland (set EE2_BACKGROUND_THROTTLING=1 to compare); may increase background resource usage. EE2_DEBUG now includes monotonic main-process timestamps, clipboard preparation and poll timing, overlay show/focus events and renderer handler/two-animation-frame timing. Two animation frames are not proof of actual presentation by the compositor. Market data 404 not changed.

## Preview 7
Wayland-only shutdown: one cleanup sequence, immediately remove the tray and hide the overlay, ignore new hotkeys and focus messages, cancel queued KWin reloads and stop before sending new load/run calls once disposing. Preserve unload-by-name and global shortcut cleanup with the existing 1500 ms outer deadline. Add monotonic shutdown-stage logs. Normal copy/overlay behavior unchanged. No live shutdown verification yet; a deadline is not proof of compositor cleanup.

## Preview 8 — IPC hardening
Pin callbacks to the D-Bus unique owner of org.kde.KWin; invalidate on owner change. Local HTTP data routes and WebSocket use separate random process-lifetime capabilities for browser and overlay; open browser from tray. Reject foreign Host/Origin and invalid client messages. Game item events target the authenticated overlay, not the most recently active browser. Protect uploaded image reads and path validation. This is a same-user desktop application, not isolation from hostile processes running as the same UID. Audit JSON included in CI artifact; remaining findings require classification. Runtime acceptance pending.

## Preview 9 — input reliability
Only Ctrl+C synthesis on native Wayland. No stale queued batches; verify focus before starting and while reading. Bound child runtime; after a failed batch, perform release-only recovery and disable input if recovery fails. Verify exact unique clipboard marker before sending Ctrl+C; restore original text on failure only when our marker is still observed, and after success only when the captured item is still observed. This is text-only best-effort restoration, not an atomic Wayland selection transaction. Clipboard text is passed to wl-copy via stdin, not argv. Native parent-death wrapper for packaged input helpers; test with an ordinary child process in CI. KWin script cleanup after SIGKILL is still not guaranteed; startup clears stale registrations. Explicit AppRun ozone override honored. Timing defaults unchanged. Runtime acceptance pending.

The first .9 CI run failed in Node strip-only test loading (parameter property syntax). The implementation's TypeScript build succeeded. Use explicit class fields to make the same tests executable without changing their assertions.

## Preview 9.1 — startup regression fix
Real .9 startup log showed HTTP 403 before KWin startup. Renderer requested /config before Host.init() extracted its capability and opened IPC. Start authenticated transport before configuration, report non-2xx as HTTP errors, suppress browser-only attempts to send overlay messages, redact capability tokens in forwarded renderer logs. Add real HostTransport startup regression tests with mocked socket and HTTP response. Existing security checks and copy timing remain unchanged. Live KWin acceptance still required.

## Preview 10 — first public KDE Wayland preview

Electron 45.7.0, ws 8.23.2, electron-updater 6.8.12, Vue 3.5.47, Vue I18n 11.4.29, xml2js 0.6.2. Non-Wayland Electron clipboard API adapted to asynchronous calls; native Wayland helper callbacks preserved. ESLint removed from the packaged runtime. User-tested build 48930517563; 539 renderer and 19 main tests passed, 2 upstream skips, parent-death control passed. Lockfiles imported byte-for-byte from that artifact. Publish the exact accepted AppImage and its audit reports, not the later CI rebuild. Known constraints and audit disposition: PRE-RELEASE-AUDIT.md.

## 1.0.101-wayland development

Upstream master dc2a099b925dd3812540d1cf4188a3da0a8f68ea (six commits from 13 December 2026) merged. All 26 changed renderer data/source files imported byte-for-byte, including ten language datasets, Assassin Coin and TrapTool parser/filter fixes. Retain the fork's AI policy, README, support templates, pinned dependency versions and Wayland configuration. Upstream package version adopted with a fork-specific prerelease suffix. Existing .10 release is unchanged; new candidate needs build and live acceptance.

Clipboard latency: fix inherited wl-copy stderr causing spawnSync to wait for its 500 ms timeout; treat spawn errors independently of exit status. Log launcher duration. Price overview: one in-flight request per renderer/selected league, four-minute retry cooldown after failure, abort superseded requests, retain same-league data and update currency locally. External endpoint remains unchanged. Tests cover launcher lifetime/errors and refresh gate; real KWin and HTTP acceptance pending.

## 1.0.104-wayland

Merged upstream master a025aebee21c7cda8076186806df482bba791204 (18 commits since v1.0.101). Import updated item/modifier datasets, Waystone and Mageblood parsing fixes, unrevealed and eight-mod map filters, item-check integration and trade updates. Preserve the fork's lockfile dependency graph, local support configuration, and Wayland/input/clipboard implementation. Upstream package version adopted with the Wayland suffix. AI-assisted integration reviewed against the three-way tree diff.

Known unresolved issue: the Wayland tracker may stop recognizing the game window during extended sessions; restarting EE2 restores operation in the reported case. The upstream update does not fix that issue; live KDE/PoE2 acceptance of this candidate is pending.

## 1.0.106 Wayland

Merge upstream EE2 1.0.106 (`5b794ed75dd9cc54e4bfa8b3a6db92120626818f`): new counter and item-search widgets, updated trade listings, item/modifier and drop data, Turkish language data, and parser fixes. Preserve the 1.0.104-wayland.1 tracker verification and watchdog recovery, Linux helper packaging, local IPC safeguards, and pinned dependencies. KDE/PoE2 runtime acceptance remains pending.
