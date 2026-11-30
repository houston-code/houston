# Developing Houston

Back to the [README](../README.md).

## Develop

```bash
npm install
npm run dev      # hot-reloading dev build
```

Useful scripts:

```bash
npm run build    # typecheck + bundle to out/
npm test         # unit tests (vitest: node + jsdom projects)
npm run test:e2e # Electron e2e suite (Playwright; builds first)
npm run test:e2e:packaged # same suite against an app already built by `npm run dist*`
npm run test:soak # memory soak: long desktop and CLI sessions checked against e2e/soak/budgets.ts
npm run icon     # regenerate the app icon (build/icon.png + icon.icns)
```

## Build a release

Each OS+arch builds its own artifacts: native modules (`node-pty`) and the per-platform
`rg`/`ast-grep` binaries can't be cross-compiled, so you build on the target OS (and, for
mac, on the target arch, arm64 on Apple Silicon, x64 on an Intel mac):

```bash
npm run dist:mac      # macOS arm64 → .dmg + .zip (+ latest-mac.yml); run on Apple Silicon
npm run dist:mac:x64  # macOS x64   → .dmg + .zip                    ; run on an Intel mac
npm run dist:win      # Windows x64 → -setup.exe (+ latest.yml)       ; run on Windows
npm run dist:linux    # Linux x64   → .AppImage + .deb (+ latest-linux.yml); run on glibc 2.35+ (Ubuntu 22.04)
```

The human download is the `.dmg` / `-setup.exe` / `.AppImage`; the mac `.zip`, the NSIS
installer and the AppImage (+ `latest-*.yml`) are what `electron-updater` uses to
check for (and, on macOS, install) updates (see [Updates](install.md#updates)). A `verify:resources` gate runs first and hard-
fails if a vendored binary is missing, so a build can't silently ship without search.

Every PR runs a dependency license gate (`npm run license-gate`, which fails the PR if
any package in the installed tree carries AGPL or another copyleft/source-available
license, which is incompatible with redistributing Houston under Apache-2.0, and holds
everything that ships to a permissive allowlist), the unit gate (lint + typecheck +
vitest), the real bubblewrap sandbox exercise, and Linux x64 packaging. The merge queue
adds macOS arm64 and Windows x64 before anything lands, and a nightly run (or the `full-ci`
label on a PR) adds macOS x64 (Intel), each packaging on its own runner
([CONTRIBUTING.md](../CONTRIBUTING.md#what-runs) has the details). The macOS legs also
smoke-test the packaged app with Playwright. Each leg uploads its build as an
inspection-only artifact (`houston-linux-x64` / `houston-mac-arm64` / `houston-mac-x64`
/ `houston-win-x64`, 3-day retention), so you can grab a build from the **Actions** tab
without building locally. A release is checked the same way before its release PR opens
(`release-prepare.yml`) and then built, signed and published (`release-publish.yml`);
[docs/RELEASING.md](RELEASING.md) describes the process.
Once the Release is public, its `distribute` job sends the standalone CLI to npm, the
Homebrew tap and the AUR; each channel stays off until it is set up, as
[`packaging/README.md`](../packaging/README.md) describes.
