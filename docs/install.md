# Installing and updating Houston

Back to the [README](../README.md).

## Install (prebuilt binaries)

Grab the artifact for your platform:

| Platform | Minimum OS | Download | Update notifications? |
|----------|------------|----------|-----------------------|
| macOS (Apple Silicon) | macOS 13 Ventura | `Houston-<version>-arm64.dmg`: open it, drag **Houston** to Applications | Yes (via the `.zip` feed) |
| macOS (Intel) | macOS 13 Ventura | `Houston-<version>-x64.dmg`: open it, drag **Houston** to Applications | Yes (via the `.zip` feed) |
| Windows (x64) | Windows 10 | `Houston-<version>-x64-setup.exe`: run the installer (per-user, no admin) | Yes |
| Linux (x64) | glibc 2.35+ (Ubuntu 22.04+ / Debian 12+ / Fedora 36+) | `Houston-<version>-x86_64.AppImage`: `chmod +x` and run | Yes (AppImage only) |
| Linux (x64) | glibc 2.35+ (Ubuntu 22.04+ / Debian 12+ / Fedora 36+) | `Houston-<version>-amd64.deb`: `sudo apt install ./…deb` | **No**, update via your package manager or re-download |
| macOS, Windows, Linux (x64 or Arm), terminal only | Node ≥ 22 | `houston-cli.cjs`, the [standalone CLI](cli.md#standalone-cli-no-desktop-app): `node houston-cli.cjs -i`, or put it on your PATH as `houston` | **No**: re-download to update |

> **macOS builds are signed and notarized**, so they open with no Gatekeeper warning
> and update in place. **Windows and Linux builds are not OS-code-signed** for now:
> - **Windows**: SmartScreen warns until the installer is signed with an Authenticode
>   cert. Click **More info** → **Run anyway**.
> - **Linux**: there is no OS-level signing to apply, but the AppImage and deb ship with
>   GPG signatures (`.asc`), and every release's signed `SHA256SUMS` covers every
>   platform. See [Verifying downloads](verifying-downloads.md#verifying-downloads).
>
> **Only macOS auto-downloads and installs updates** (its signature is verifiable). On
> Windows and Linux, "Yes" above means the app checks the update feed and shows a banner
> linking to **Releases** for a manual download, until those platforms are signed too.
> See [Updates](#updates).
>
> **Linux needs glibc 2.35 or newer** (Ubuntu 22.04+, Debian 12+, Fedora 36+), **for the
> desktop app.** The floor is set by the build toolchain: the native `node-pty` addon is
> compiled on Ubuntu 22.04 (glibc 2.35), and the bundled `ast-grep`/`ripgrep` are glibc
> builds, so musl distros (Alpine) can't run the desktop packages. The runner is pinned so
> this floor stays put rather than creeping up with newer CI images. **The standalone CLI is
> exempt:** it's a pure-JS bundle with no native addon and no bundled binaries, so it runs
> on any platform with Node ≥ 22, Alpine/musl included.
>
> **Linux: the shell sandbox needs bubblewrap and user namespaces.** Install `bubblewrap`
> (`sudo apt install bubblewrap`). On **Ubuntu 24.04 and later** that is not enough:
> AppArmor's default `kernel.apparmor_restrict_unprivileged_userns=1` stops bubblewrap
> from building its sandbox, so shell commands run **unconfined** (the app then asks
> before each one). Run `houston doctor` after installing: if the shell sandbox says
> `NOT enforced`, it names the cause and the fix. The two fixes (an AppArmor profile for
> `/usr/bin/bwrap`, or relaxing the sysctl) and what each costs are in
> [Sandboxing: Linux](sandboxing.md#linux-bubblewrap-and-apparmors-user-namespace-restriction).
> Inside a Docker container bubblewrap can't confine either.
>
> **Both mac arches update from one feed.** arm64 and Intel build on separate
> runners, and electron-builder emits one `latest-mac.yml` per build, and naively publishing
> both would clobber one another ([electron-builder#5592](https://github.com/electron-userland/electron-builder/issues/5592)).
> So the release pipeline merges the x64 files into the arm64 feed
> ([`scripts/merge-mac-update-yml.mjs`](../scripts/merge-mac-update-yml.mjs)) and publishes a
> single `latest-mac.yml`; the updater picks the entry matching each Mac's architecture.
>
> For how the macOS signing + notarization pipeline works, see [Signing & notarization](verifying-downloads.md#signing--notarization).

## First run

1. Open Houston. There is no account, no sign-up, and nothing to accept: it is
   [Apache-2.0](../LICENSE) software that runs on your machine.
2. Follow the **Get started** checklist on the welcome screen: connect a model
   (paste an API key for Anthropic, OpenAI, or Gemini, which is tested before it is
   saved, or point at a local Ollama or LM Studio server, no key needed). Other
   providers and hosts are in **Settings**.
3. Open a **project folder** (control bar, above the composer, which also lists recent
   folders), or drag a folder onto the window.
4. Choose a **model** and an **approval policy** (same control bar).
5. Ask it to build or change something. **Take the tour** in the command palette
   (⌘K) or the Help menu replays the tips any time.

## Updates

Packaged builds check for updates via `electron-updater`, against the GitHub
Releases feed configured in [`electron-builder.yml`](../electron-builder.yml)
(`publish:`). The check runs on launch, again every 6 hours while the app stays open,
and on demand from **Settings → About → Updates** ("Check for updates") or the
**Check for Updates…** menu item (the app menu on macOS, **Help** on Windows and Linux); when a newer version exists, a persistent banner
appears at the top of the window until you dismiss it or update. (No-op in
dev; set `HOUSTON_DISABLE_UPDATER=1` to turn it off.)

After you install a newer build and relaunch, a small **What's new** card in the
bottom-right corner shows the
one-sentence summary that opens that version's section in [CHANGELOG.md](../CHANGELOG.md).
It is bundled at build time
([`scripts/gen-release-highlights.mjs`](../scripts/gen-release-highlights.mjs)), so the
popup always matches the release notes and needs no separate entry. The summary is drafted
in **Release - prepare** and reviewed in the release PR.

**macOS** builds are [signed + notarized](verifying-downloads.md#signing--notarization), so
`electron-updater` can verify a downloaded package's signature against the running
app. There the updater auto-downloads an update in the background (a banner shows
download progress and, once ready, a **Restart to install** button), and the menu
dialog's **Update** button installs it directly. Restarting to install asks first if
chats or background tasks (terminals, backgrounded commands) are still running. If you
don't restart, it installs on the next quit (`autoDownload` / `autoInstallOnAppQuit` in
[`src/main/updater.ts`](../src/main/updater.ts), gated per-platform by
`shouldAutoInstallUpdates`). **Restart to install** appears only after macOS (Squirrel.Mac)
has checked the download's code signature against the installed app. If macOS refuses it,
for example because the release was signed by a different Apple team, the banner switches
to a **Download** link for a manual install, and later checks offer that version the same
way.

**Windows and Linux** builds are not OS-code-signed, so `electron-updater` has no
package signature it can verify and auto-installing a remote package would make the
release pipeline an RCE boundary. On those platforms the banner and the menu dialog's
**Update** button link to the [website's download section](https://houstoncode.ai/#download)
for a manual download, until they are signed too. (Linux downloads can still be verified
by hand, they're GPG-signed: see [Verifying downloads](verifying-downloads.md#verifying-downloads).)

Releases, update metadata included, are published only by the **Release - publish**
workflow ([docs/RELEASING.md](RELEASING.md)). On macOS the updater pulls the
**`.zip`** (the `.dmg` is the human first-install), so a release needs the `.zip`, its
`.blockmap`, and the merged `latest-mac.yml`, all of which that workflow attaches.
