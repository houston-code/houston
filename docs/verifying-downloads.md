# Signing and verifying downloads

Back to the [README](../README.md).

## Signing & notarization

macOS release builds are code-signed with a **Developer ID Application** certificate
and notarized by Apple. Windows and Linux installers are not OS-code-signed yet, though
Linux downloads are GPG-signed for verification (see
[Verifying downloads](#verifying-downloads)). Signing and
notarization are driven entirely by CI environment variables (see
[`release-build.yml`](../.github/workflows/release-build.yml), called by
[`release-publish.yml`](../.github/workflows/release-publish.yml)), so no certificate or
credential is committed to the repo. The cosign and GPG signatures are made afterwards by
a separate job that installs no dependencies.

The macOS build reads five secrets of the `release` environment, set under **Settings →
Environments → release** on the source repo:

| Secret | Purpose |
|--------|---------|
| `CSC_LINK` | base64 of the Developer ID Application `.p12` (certificate + private key) |
| `CSC_KEY_PASSWORD` | password for that `.p12` |
| `APPLE_ID` | Apple ID used for notarization |
| `APPLE_APP_SPECIFIC_PASSWORD` | app-specific password for that Apple ID |
| `APPLE_TEAM_ID` | Apple Developer Team ID |

With those present, [`electron-builder.yml`](../electron-builder.yml) signs with the
imported identity (it leaves `mac.identity` unset so the cert is auto-selected) and
electron-builder v26 notarizes automatically. Builds without the secrets
(PR CI, release-prepare, and a local `npm run dist`) skip signing and
produce an unsigned app. To sign a build locally, import the Developer ID cert into
your login keychain and export the same variables in your shell before
`npm run dist:mac`.

## Verifying downloads

Every release carries a `SHA256SUMS` file listing the SHA-256 of every download, for
every platform. It is signed two ways: with the project GPG key (`SHA256SUMS.asc`) and
keylessly with [cosign](https://docs.sigstore.dev/) (`SHA256SUMS.cosign.bundle`).
Verifying the signature on `SHA256SUMS`, then checking your download against it, proves
the file came from this project's release workflow and wasn't altered. Pick whichever
signature tool you have; either one is enough.

**1. Check your download against `SHA256SUMS`.** Download `SHA256SUMS` into the same
folder as the file you downloaded, then:

```bash
sha256sum -c --ignore-missing SHA256SUMS          # Linux
shasum -a 256 -c --ignore-missing SHA256SUMS      # macOS
```

On Windows, compare the output of `Get-FileHash .\Houston-<version>-x64-setup.exe` (in
PowerShell) with that file's line in `SHA256SUMS`. An `OK` (or matching hash) means the
download is intact. On its own this doesn't prove who published the list, so also
verify its signature with step 2 or 3.

**2. Verify `SHA256SUMS` with GPG.** The signing key is published as
`houston-signing-key.asc` on each release. Import it once and pin the fingerprint:

```bash
gpg --import houston-signing-key.asc
# fingerprint: A11D D282 4C1E F838 D441  452F 5DD4 F607 9F8B A5DB
gpg --verify SHA256SUMS.asc SHA256SUMS
```

A `Good signature` line carrying that fingerprint confirms it. The Linux AppImage and
deb also have their own detached signature, so you can check one directly:
`gpg --verify Houston-<version>-x86_64.AppImage.asc Houston-<version>-x86_64.AppImage`.

**3. Verify `SHA256SUMS` with cosign (no key to import).** The bundle holds the signature,
a short-lived certificate naming the release workflow, and a
[Rekor](https://docs.sigstore.dev/logging/overview/) transparency-log proof, so no
account, key, or repo access is needed:

```bash
cosign verify-blob SHA256SUMS \
  --bundle SHA256SUMS.cosign.bundle \
  --certificate-identity 'https://github.com/houston-code/houston/.github/workflows/release-publish.yml@refs/heads/main' \
  --certificate-oidc-issuer 'https://token.actions.githubusercontent.com'
```

`Verified OK` confirms it. Each installer, the standalone CLI, and each SBOM also ships
with its own `<file>.cosign.bundle`, which the same command verifies with the file's
name and bundle substituted.

**Build provenance.** Each release also carries one `provenance.slsa.bundle`: a signed
[SLSA](https://slsa.dev/) provenance statement recording the workflow, source repository,
and commit that built the release. It lists every file in `SHA256SUMS`, so the same bundle
checks any of them. cosign 3 refuses to check a file over 128 MiB here unless
`COSIGN_MAX_ATTACHMENT_SIZE` is raised, and the installers are bigger than that:

```bash
COSIGN_MAX_ATTACHMENT_SIZE=512MiB cosign verify-blob-attestation Houston-<version>-arm64.dmg \
  --bundle provenance.slsa.bundle \
  --type slsaprovenance1 \
  --certificate-identity 'https://github.com/houston-code/houston/.github/workflows/release-publish.yml@refs/heads/main' \
  --certificate-oidc-issuer 'https://token.actions.githubusercontent.com'
```

(Releases up to v0.3.0 carry a separate `<file>.slsa.bundle` per file instead.)

None of this gates the in-app updater: it verifies each update against the checksum in
its update feed, fetched over HTTPS, and on macOS also checks the code signature. A
failed check here means re-download, not a blocked update.
