# Releasing NovelCraft

The builds are automated by [`.github/workflows/release.yml`](.github/workflows/release.yml),
which only ever produces a **draft** release. This file covers what the workflow doesn't decide
for you, and the parts of it that are easy to get wrong.

## When to release

Not after every merged PR. Release when `main` is noticeably better than the last release, or when
a fix for a bug people are actually hitting should become the official download. Several PRs per
release is the normal case.

## Choosing the version number

[SemVer](https://semver.org/), bumped **once per release, by the largest change in the batch**: one
new feature plus four fixes is a single MINOR bump.

| Bump      | When                                                  | Example         |
| --------- | ----------------------------------------------------- | --------------- |
| **PATCH** | Bug fixes only.                                       | `1.2.0 → 1.2.1` |
| **MINOR** | At least one new feature; everything old still works. | `1.2.1 → 1.3.0` |
| **MAJOR** | Breaking changes.                                     | `1.3.0 → 2.0.0` |

MAJOR should be rare: `migrateNovel()` in `src/js/novel-file.js` keeps older `.novel` files opening in newer
builds, and as long as that holds a release isn't breaking, however large it is.

## Checklist

### 1. Bump the version (in a PR)

- `src-tauri/tauri.conf.json` → `"version"`. **This is the one that counts**: the installers are
  named after it and the workflow refuses to run if it doesn't match the requested version.
- `package.json` → `"version"`. Nothing reads or checks it; keep it in step anyway.
- `src-tauri/Cargo.toml` also has a version. The installers don't use it and nothing checks it.

Merge through the usual PR flow (`main` is protected by a ruleset). The workflow never edits the
version itself, so the bump stays a reviewed commit.

### 2. Trigger the build — exactly one of these

**A. Push a tag** on the merged bump commit:

```bash
git checkout main && git pull
git tag v1.3.1
git push origin v1.3.1
```

The version check runs against `tauri.conf.json` *at the tagged commit*, so tagging a commit from
before the bump fails within a minute.

**B. Actions → Release → Run workflow**, with **Use workflow from: `main`**. The version field is
optional (empty means "whatever `tauri.conf.json` says"). The jobs check out and build the branch
picked there, so starting the run from another branch ships that branch's code.

Use one trigger per release. A shared concurrency group serializes manual and tag runs.
The version check reserves one draft for all platforms. A rerun reuses it only for the same
commit. Duplicate drafts or a different commit stop the workflow for review.

Publishing a draft can also push its tag. The workflow checks for a published release of that
version and skips the installer jobs when it finds one. Release builds rely on CI passing on
the PRs that reached `main`.

### 3. What the workflow does

1. **Verify version** (seconds): checks that the updater key secret is set, resolves the version
   from the tag, the input or `tauri.conf.json`, and fails on a mismatch before any build starts.
2. **Build installers** — three jobs in parallel, with `fail-fast` off:
   - Linux (`ubuntu-22.04`): `.AppImage`, `.deb`, `.rpm`
   - Windows: `.msi`, `-setup.exe` (NSIS)
   - macOS: one universal `.dmg` (Apple Silicon + Intel; the slowest job, since the Rust code is
     compiled for both architectures)

   Each job uploads its packages and signatures to the same draft by release ID.
   Use **Re-run failed jobs** to retry a missing platform.
3. **Finalize updater download URLs** downloads the draft assets and checks their SHA-256
   digests and update signatures against the app's public key. It generates `latest.json`
   once for all 13 updater targets using permanent tag URLs. Draft download URLs contain
   a temporary slug that expires at publication. The job downloads the uploaded manifest
   again and compares it byte for byte.

### 4. Review and publish

On the Releases page, open the draft → **Edit**:

- [ ] Every installer listed in step 3 is attached.
- [ ] Add release notes, installer choices and first-launch warnings for unsigned builds.
- [ ] `latest.json` is attached (installed copies find updates through it).
- [ ] **Set as a pre-release** only if the build may still be rough: installed copies are **not**
      offered a pre-release (they read `releases/latest`, which skips pre-releases and drafts).
      Publishing it as a regular release is what rolls the update out.
- [ ] **Publish release.** Until then only collaborators can see the draft.

## Platform signatures

The release workflow can sign installers independently of updater signatures.
Configure these under **Settings → Secrets and variables → Actions**. Keep
private material in encrypted secrets. Use GitHub-hosted release runners.

| Repository variable | Required Actions secrets |
| --- | --- |
| `SIGN_MACOS=true` | `APPLE_CERTIFICATE` (base64 Developer ID Application .p12 with its private key), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` (app-specific), `APPLE_TEAM_ID` |
| `SIGN_WINDOWS=true` | `WINDOWS_CERTIFICATE` (base64 code-signing PFX with private key), `WINDOWS_CERTIFICATE_PASSWORD` |

For Windows this flow needs an exportable certificate. Hardware or cloud keys need a signing service adapter.
The build checks Authenticode and timestamps for the executable and both installers.
On macOS Tauri submits the application to Apple. The workflow checks the signature,
stapled notarization ticket and Gatekeeper assessment on the universal app.
A failure blocks updater metadata. Discard failed artifacts from the draft before publishing.
Absent flags leave platform signing disabled. PR previews never use release credentials.

## Compatibility

- **Updates start with the first release made after the updater was added.** Copies of 1.1.0 and
  earlier have no updater, so their users download one release by hand; from then on the app
  offers each new regular release itself.

## The updater key

Installed copies only install an update whose signature matches the public key in
`src-tauri/tauri.conf.json` (`plugins.updater.pubkey`). The matching private key lives in the
repository secrets:

- `TAURI_SIGNING_PRIVATE_KEY` — the contents of the private key file;
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — its password (empty if it has none).

**Keep a backup of the private key outside GitHub** (secrets cannot be read back). If it is lost,
releases signed with a new key are rejected by every installed copy: their users would have to
download one release by hand. A new pair is made with `npx tauri signer generate -w <file>`; the
public half (`<file>.pub`) goes into `tauri.conf.json`, the private half into the secrets.
