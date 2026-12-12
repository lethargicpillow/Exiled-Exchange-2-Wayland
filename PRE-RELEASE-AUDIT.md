# Pre-release audit

Scope: fork changes relative to upstream v0.16.5 (ea5ef6e), and related runtime/packaging surfaces. This is not a full upstream security review. Control: 72882f4 (.7), CI 48920616958, user-confirmed usable overlay and normal quit. No stable release yet.

## Evidence

- .7: 536 renderer tests passed, 2 skipped; 7 activation tests passed, AppImage built.
- .8 (563c425, CI 48922980333, artifact 16594602701): renderer 536 passed/2 skipped; main 11 passed. AppImage extracted independently and SHA256SUMS verified. ASAR header and renderer sourcemap inspected.
- .8 npm audit: main 41 (4 critical, 10 high), renderer 30 (1 critical, 11 high). Counts are dependency audit findings, not proof of exploitability.
- .9 first CI 48923585066: TypeScript production build passed, tests failed to load ExclusiveCopy.ts due to Node's strip-only support for TS parameter properties. Changed constructor to explicit fields without altering controls. Rerun required.

## Dependency inventory from the built .8 AppImage

| Finding | Evidence / disposition |
|---|---|
| Electron 40.10.6 | Actual shipped runtime; audit high. Recommended audit candidate 45.7.0 (major, needs native addon and KDE regression tests). Webview and navigation restrictions require review. |
| ws 8.18.0 | Main build dependency, bundled by esbuild into main.js; audit high (memory disclosure and resource exhaustion). Audit affected range through 8.22.2; select a verified fixed version, regenerate lock, retest IPC. |
| Vue / Vue I18n | Renderer sourcemap includes vue, @intlify/core-base, @intlify/message-compiler, @intlify/shared and vue-i18n. Runtime exposure cannot be dismissed because these packages were bundled, not copied under node_modules. Audit recommends Vue 3.5.47 and Vue I18n 11.4.29; migration and tests needed. |
| cross-spawn 7.0.6 | Present in main ASAR; critical advisory is Windows-specific command invocation. Linux-only release does not exercise that Windows branch, but package must be removed from runtime unless needed. |
| form-data, request, tar | Audit critical entries absent at corresponding package paths in .8 ASAR. request/usocket absent. Build/optional dependency exposure remains, absence from ASAR does not alone rule out bundled code. |
| ESLint stack | ASAR has 279 package.json entries, including ESLint, brace-expansion 1.1.12, flatted 3.3.3, js-yaml 4.1.0, minimatch 3.1.2, picomatch 2.3.1. Move tooling from runtime optionalDependencies to devDependencies; inspect rebuilt artifact. |
| dbus-next 0.10.2 | Actually packaged; audit moderate via usocket/xml2js. usocket absent in ASAR, xml2js review remains. |
| electron-updater / builder-util-runtime | Main esbuild bundles updater code, high advisory for redirect credential leakage. AppRun disables updates by default; not a reason to consider dependencies fixed. |

No forced audit fix. Direct npm registry access from the review environment failed; package changes need exact CI-generated lockfiles and regression checks.

## Release blockers

- Real KDE acceptance of .8/.9: verify authenticated KWin sender, tray browser session, overlay routing, capture speed and repeated checks, normal exit, game close, hotkey changes, Alt+Tab, multiple monitors.
- Test hostile IPC/HTTP requests and D-Bus sender rejection in a real running session. Unit checks do not replace integration acceptance.
- Upgrade/classify runtime vulnerabilities, particularly Electron, ws and Vue I18n; remove unnecessary packaged tooling.
- Input and clipboard: prove release-only recovery and no stale synthesis on focus changes. Read/compare/write on Wayland is not atomic; cannot guarantee restoration of all clipboard formats.
- Parent-death guard is intended for native input processes; KWin script cleanup after SIGKILL and background wl-copy lifecycle are not guaranteed. Verify crash/restart manually, implement safe cleanup if necessary.
- Check artifact license notices, test explicit X11 fallback, verify release assets are built from the tagged revision. Upstream master and workflows are not a fork release pipeline yet.

No production security certification or live compositor test is claimed.

## .9 live startup regression
User reported that the renderer fails before KWin is attached: /config returns HTTP 403 because Host.init() is called after initConfig(). Browser also sent overlay-only messages from a common Vue component. .9.1 fixes the bootstrap sequence and browser event gating; tests import the real HostTransport (socket and fetch mocked). The previously green pure validator tests did not cover this startup path.

## .10 final preview acceptance

CI 48930517563 (source 47501a8, artifact 16598226100): renderer 539 PASS, 2 skipped; main 19 PASS; parent-death control PASS. User confirmed the AppImage works normally on their KDE Wayland host. Exact released binary SHA256: `7df0f50d4db1767f55174b8d02b472f25cac3bcd781c0a2faed4519da3b461df`. Independent extraction and checksum verification: ASAR package.json entries 279 -> 24; no ESLint package; dbus-next 0.10.2 and xml2js 0.6.2 shipped; usocket/request/form-data/tar/cross-spawn and high/critical renderer advisory packages not found in the ASAR package inventory or renderer sourcemap. Main is esbuild-bundled, so absence as a package is not proof of absence as bundled code. Full audit counts main 36 (4 critical, 6 high), renderer 23 (1 critical, 4 high), predominantly build and optional dependency findings. Remaining dbus-next moderate chain is via usocket (not found in AppImage). Electron, ws, Vue and i18n upgrades passed build/tests. Release is explicitly a KDE Wayland preview, not a security certification. X11 fallback, wider distributions and crash-time KWin cleanup remain limitations. The exact generated package manifests and lockfiles were hash-verified and committed in afac09c3; candidate resolver removed from the final tree. No further runtime source changes during promotion.
