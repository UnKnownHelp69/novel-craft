# NovelCraft — development guide

Everything technical about NovelCraft: how it is built, where it keeps data, the file format,
and how to build, run and test it. The user-facing overview is the [README](../README.md).
Architecture notes and the invariants contributors must not break are in
[CLAUDE.md](../CLAUDE.md); releases are described in [RELEASING.md](../RELEASING.md).

NovelCraft is a desktop app built with **Tauri v2** (Rust backend) and plain HTML/CSS/JS in
native ES modules. Postinstall bundles offline vendor modules with esbuild. One `.novel` file holds one novel.

## Checking a change

After `npm ci`, run `npm run check` and `npm test`. ESLint covers the frontend, scripts and tests.
TypeScript checks JavaScript in `src/js` and the PDF worker without emitting code.
The vendor declarations in `types/vendor` describe the offline bundles. Keep those exports in sync
with `scripts/bundle.mjs`. For Rust, run `cargo fmt --all --check` and
`cargo clippy --locked --all-targets -- -D warnings` in `src-tauri`.

For UI changes, use DOM properties for plain text and static `ui` templates for lists and controls.
The renderer binds values as text or attributes. Only template objects made by the renderer may
supply nested markup. Keep event handlers in JavaScript and validate URL and style values before
binding. The editor parses rich text separately through the scene allowlist. Run `npm run test:e2e`
to check both rendering with the desktop CSP and handling of untrusted project data without it.

## Where data lives

The desktop app keeps everything outside the `.novel` file in two per-user directories named
after the app identifier `com.novelcraft.desktop`:

| | App config dir | App local data dir |
|---|---|---|
| Linux | `~/.config/com.novelcraft.desktop/` | `~/.local/share/com.novelcraft.desktop/` |
| macOS | `~/Library/Application Support/com.novelcraft.desktop/` | same as config |
| Windows | `%APPDATA%\com.novelcraft.desktop\` | `%LOCALAPPDATA%\com.novelcraft.desktop\` |

- **The novel itself** is the `.novel` file the user chose. While there are unsaved changes, the
  app **writes them to that file every 30 seconds** on its own; `Ctrl/Cmd+S` just does it now.
- **File conflicts.** The app fingerprints the exact bytes it opens or saves with SHA-256.
  On focus it checks the file again. During a save it locks a stable file in the local backup
  directory, compares the revision, stages the write, then checks again just before rename.
  Missing files require explicit recreation. A conflict pauses writes to the manuscript.
  Keeping local edits forces a backup of the approved disk revision. Loading the disk version
  with unsaved edits first stores a snapshot of the editor. Both operations stop on backup
  failure. A new copy requires a free filename. Crash recovery carries the original revision.
- **Crash recovery**: every 10 seconds while there are unsaved changes, a copy goes to
  `working.novel` in the config dir. Concurrent processes lock independent numbered copies. If one is left over at the next launch (after a crash, say),
  the app offers to restore it. If the file it came from can no longer be written (see *Security*
  below), it is restored as an unsaved novel and Save asks where to put it. Saving or discarding a draft releases its recovery slot. Declining recovery and opening
  a clean book preserves the previous snapshot until new unsaved work needs that slot.
  Unchanged recovery snapshots skip repeat writes. A failed read protects the slot
  from writes and deletion for the session and shows a warning. A missing slot is normal.
- **Scene history** keeps ten automatic checkpoints per scene within a shared 8 MiB
  UTF-8 budget for serialized automatic entries. A new checkpoint triggers eviction
  in descending timestamp order, fitting the newest entries first. Named checkpoints
  are exempt. Existing files are never trimmed just by opening them. Book saves still
  replace one JSON file. SHA-256 revision checks stream from disk on a worker thread.
- **Backups**: each time a save overwrites a `.novel`, the previous version is first copied to
  `backups/<hash of the file's path>/<unix seconds>.novel` in the local data dir — at most one
  copy per 10 minutes per file, none if an identical copy exists. The newest 20 are kept, plus the
  newest of each day for 30 days. Restore with **File ▸ Restore from Backup…** (or the button in
  Settings); the current file is backed up first, so a restore can itself be undone. Backups are
  keyed by path: after moving or renaming a `.novel` its old backups are no longer listed (they
  are still on disk; `source.txt` in each folder names the original file).
- **Recent files** (the last 5) in `recent.json`, the file to reopen at launch in
  `last_file.txt`, window size and position in `.window-state.json` — all in the config dir.
- **UI preferences** (native title bar, typewriter mode, note display) are stored in the webview's
  local storage, not in the `.novel`. Per-novel settings (font, word goal, note types, compile
  presets, export language) are in the `.novel`.

The desktop library caches card metadata in local storage and reads each manuscript from
its original path. Automatic reopening is opt-in. Crash recovery takes priority.

In browser mode, Save downloads a copy. IndexedDB (`novelcraft-library`) holds the five most
recent opened or downloaded manuscripts so the library can resume them. The × on a card
removes its cached copy. The browser has no desktop backups. Its recovery copy uses
`localStorage`, which can run out of space for novels containing large images.

## User themes

The appearance panel stores pairs in `novelcraft:prefs` under `customThemes`. The app assigns
a local ID on creation. Exported JSON contains `format: "novelcraft-theme"`, `version: 1`,
`name`, `dark` and `light`. The parser in `src/js/lib/theme-file.js` copies only the ten
known RGB colours from each palette and ignores file-supplied IDs. The import limit is 16 KiB.
Both modes must meet a 4.5:1 contrast ratio for body text on the main surfaces and button text
on the accent. Preview colours stay inside the dialog until the pair is saved. The theme,
panel spacing, UI font and paragraph gap never travel with a manuscript.

## Adding a theme

1. Add a stable key to `src/js/lib/themes.js`. Copy the structure of `gold`, including all
   colour tokens for both `dark` and `light`. Use opaque six-digit hex colours. The same
   values drive CSS, map and graph drawing and the paired swatches in Settings.
2. Add the label key to `src/js/i18n/en.js` and `ru.js`. The picker iterates over the
   registry. No template changes or build step are needed.
3. Run `npm test` to check completeness, text contrast and translations. Check both modes
   in Settings and try the system appearance option. Preferences live on this device.

## The `.novel` format

Plain JSON, one novel per file:

```jsonc
{
  "version": "1.0",
  "title": "My Novel",
  "settings": {
    "fontSize": 18, "defaultFont": "Georgia, serif", "wordGoal": 80000,
    "dailyTarget": 500, "deadline": "2027-01-31", "daysOff": [0, 6], "history": { "2026-12-10": 85 },
    "customNoteTypes": [], "noteTypeColors": {}, "language": null,   // null = auto-detect
    "worldMap": { "backgroundImage": "", "locations": {}, "routes": [], "layers": [], "baseLayers": {} },
    "materials": [ { "id": "m", "name": "places.md", "type": "md", "data": "# Places" } ],
    "compilationPresets": []
  },
  "chapters": [ {
    "id": "…", "order": 0, "title": "Chapter 1", "synopsis": "", "wordCount": 0, "collapsed": false,
    "scenes": [ {
      "id": "…", "order": 0, "title": "Scene 1", "synopsis": "", "target": 0,
      "content": "<p>…</p>", "markdownContent": "…",
      "wordCount": 0, "povCharacter": null, "location": null, "timeOfDay": "morning",
      "storyDate": "1897-11-12", "storyTime": "09:15",
      "status": "draft", "notes": [], "createdAt": "…", "modifiedAt": "…"
    } ]
  } ],
  "characters": [ /* …, relationships: [{ targetCharacterId, type, strength, status, … }], graphPosition: { x, y } */ ],
  "locations":  [ /* name, type, description, history, atmosphere, notes */ ],
  "races":      [ /* name, description, appearance, culture, history, traits */ ]
}
```

Scenes store their text twice: `content` (HTML, what the visual editor and the exports use) and
`markdownContent`. The world map's background image is stored inline as a data URL, so it grows
the file by roughly its own size.

**Older files open in newer builds** (`migrateNovel` in `src/js/novel-file.js`). A pre-scenes
chapter with its own `content` becomes a chapter with one scene; a character's old free-text
`relationships` field is kept as `relationshipNotes`. A multi-novel *library* file (top-level
`novels` array) opens its active novel **as unsaved**, so it can't be overwritten with a single
novel, and offers to split the library into one file per novel.

**Security.** A `.novel` from someone else is treated as untrusted: scene HTML is sanitized against
an allowlist on load, the webview runs under a strict CSP, and the backend only reads or writes
paths chosen in a native dialog, opened by the OS or remembered via the recent list / last
file. The single-instance plugin forwards a second launch to the original window. A native drop,
launch argument or macOS open event queues one existing `.novel` file. The renderer receives an
empty notification and consumes the canonical path via `take_requested_book`. Both the requested
name and resolved target must be novels. A restored draft takes precedence over startup files. The details, which contributors must preserve, are in
[CLAUDE.md](../CLAUDE.md#security-invariants-dont-regress-these).

### Embedded reference files

The editor limits new files to 8 MiB before reading. The aggregate 16 MiB limit
counts encoded payloads in `settings.materials`, excluding names and JSON wrappers.
PDF and image data URLs cost their ASCII prefix plus four bytes per three source
bytes rounded up to a complete group. Markdown costs the UTF-8 bytes of its JSON
string contents including escapes. Recheck after asynchronous reads. Existing
materials remain readable and removable above this budget. Saving, hashing,
recovery and backups still operate on the whole book.

The desktop backend checks file metadata before reading, then reads at most
the limit plus one byte to detect growth. The cap for books and backups is
128 MiB, with 1 MiB extra for recovery metadata. Keep `BOOK_BYTES` in sync
with `BOOK_LIMIT` in `src/js/lib/size-limits.js`. An oversized existing file
cannot be replaced through a save or conflict resolution.

## Text analysis

The analyzer runs on demand, locally. It uses text runs with original UTF-16
offsets so inline formatting survives selection. Token keys use lower case and
NFC normalization. Word forms remain distinct. Sentence boundaries use punctuation,
line breaks and a short list of exceptions for initials, titles and decimals.
Scene boundaries reset local patterns. All matches count, with at most 100
excerpts per check. The first occurrence of a frequent word is selectable.

| Group | Tools and conventions |
|---|---|
| Repetition | Immediate duplicates, words of four or more characters with 1 to 11 words between occurrences, repeated three-word sequences, identical first words from the third consecutive sentence, identical first two words in neighboring paragraphs |
| Rhythm | Sentences over 30 words, runs of three sentences of up to five words, four or more commas or semicolons, paragraphs over 120 words, sentence-length distribution |
| Punctuation | Unpaired quotes or brackets within a scene, clusters of question or exclamation marks, ellipses |
| Vocabulary | Top 12 recurring words of four or more characters and moving-average type-token ratio (MATTR) |

For MATTR, count distinct forms in each sliding 50-word window, divide by 50,
then average equally across all complete windows within scenes. Shorter scenes
contribute no windows. The cutoffs are editorial heuristics. Deliberate repetition,
dialogue and unusual punctuation can all trigger suggestions.

- [Benoit et al. (2018), quanteda](https://doi.org/10.21105/joss.00774) describes tokenization, n-grams and keywords in context.
- [Covington and McFall (2010), MATTR](https://doi.org/10.1080/09296171003643098) and the [quanteda implementation](https://github.com/quanteda/quanteda.textstats/blob/master/R/textstat_lexdiv.R) provide the moving-window method.
- [Vajjala and Lucic (2019)](https://aclanthology.org/W19-4437/) examine the relationship between readability and comprehension. NovelCraft shows observable patterns without assigning a quality score.

## Building from source

### Prerequisites

- **Rust** stable (via <https://rustup.rs>).
- **Node.js 20.11 or newer.** The Tauri CLI alone runs on Node 18, but the test suites use
  `import.meta.dirname`. CI uses the current LTS.
- The system packages Tauri v2 needs ([Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)):
  - **Linux (Debian/Ubuntu)** — exactly what CI installs:
    ```bash
    sudo apt-get install -y build-essential libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf xdg-utils
    ```
    Tauri v2 needs **webkit2gtk 4.1** (Ubuntu 22.04 / Debian 12 or newer); the 4.0 package of older
    distributions does not work. These are required even for `cargo check`, because the
    `webkit2gtk-sys` build script probes them with `pkg-config`.
  - **macOS** — Xcode Command Line Tools (`xcode-select --install`).
  - **Windows** — Microsoft C++ Build Tools ("Desktop development with C++") and the WebView2
    runtime (preinstalled on Windows 11). The MSI and NSIS installer tools are downloaded by the
    Tauri CLI on first build.

### Build

```bash
npm install
npm run build        # = tauri build: release binary + installers
```

The bare executable is `src-tauri/target/release/novelcraft` (`.exe` on Windows); the installers
are under `src-tauri/target/release/bundle/`: `msi/` and `nsis/` on Windows, `macos/` (the `.app`)
and `dmg/` on macOS, `deb/`, `rpm/` and `appimage/` on Linux. Tauri cannot cross-compile desktop
bundles, so each platform has to be built on that platform — the [release workflow](../RELEASING.md)
does this on GitHub's runners. To build only one bundle type:
`npm run build -- --bundles appimage` (or `deb`, `nsis`, `msi`, `app`, `dmg`, …).

PR builds are unsigned. Platform signing for releases is documented in [RELEASING.md](../RELEASING.md).

**Editor fonts.** Installing the npm dependencies stages Lora, Merriweather, Inter, Roboto
and Roboto Mono, their Unicode subsets and their licenses in `src/fonts/editor/`. The same
files ship in desktop builds and work offline. Run `npm run fonts` to regenerate them.
**Offline modules.** Run `npm ci` after changing the lockfile. Postinstall runs
`scripts/bundle.mjs` to stage the Tauri API, fflate and the lazy-loaded PDF modules
in `src/vendor/`. Keep the JS API and Rust Tauri minor versions in sync. The
global Tauri object is disabled. The backend still enforces file grants for each command.

**Exports.** Noto Serif TrueType faces and their OFL license live in `src/fonts/pdf/`.
The UI parses scene HTML into text runs. A module worker lays out pages and
embeds fonts without blocking editing during large exports. Older WebViews that
cannot start the worker use the same renderer in the foreground.
The PDF layout measures advances by face and size. pdf-lib and fontkit embed glyph
subsets. Check exported pages with `pdffonts`, `pdftotext` and `pdftoppm`.
DOCX and EPUB share fflate. The uncompressed EPUB mimetype must remain first.

**Icons.** Edit the vector source in `assets/app-icon.svg`. Run `npm run icons` to regenerate
the 1024 px preview in `assets/app-icon.png` and the platform icons in `src-tauri/icons/`.
Commit the source and both outputs together.

## Development

```bash
npm run dev          # = tauri dev: the app with the frontend in src/ served as-is and reloaded on change
npm run serve        # the frontend alone in a browser, at http://127.0.0.1:1420
```

There is no frontend build step: `src/` is what the app loads, `index.html` plus the ES modules in
`src/js/` (one per area of the app; the map is in [CLAUDE.md](../CLAUDE.md#frontend-modules-srcjs)).
For UI work without Rust, `npm run serve` runs the frontend in a browser: the app detects that
Tauri is missing and falls back to file inputs and downloads. `src/index.html` cannot be opened
from disk: browsers refuse to load ES modules (and the `fetch()` of the PDF fonts) from `file://`
URLs. `npm run serve -- --csp` sends the desktop app's Content-Security-Policy as well, and
`PORT=…` picks another port.

### Translations

Interface text lives in `src/js/i18n/`: `index.js` (`t()`, `applyI18n()`, the `LOCALES` list) and one
dictionary per language (`en.js`, the reference, and `ru.js`). Code uses `t('area.key', params)`,
`index.html` uses `data-i18n="key"` (and `data-i18n-title`, `-placeholder`, `-aria-label`). Plurals
are objects of [`Intl.PluralRules`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/PluralRules)
forms (`{ one, few, many, other }`) filled by `t(key, { n })`.

**To add a language:** copy `en.js` to `<code>.js`, translate the values (keys and `{placeholders}`
stay as they are; give every plural form the language uses), import it in `index.js` and add one
line to `LOCALES` with the language's own name. It then appears in *Settings ▸ Interface language*
and in the native menu. `npm test` checks that the new dictionary has every key, the same
placeholders and all plural forms.

### Tests

| Command | What it runs | Needs |
|---|---|---|
| `npm test` | `node:test` unit tests in `test/`, importing the pure modules in `src/js/lib/` | Node only |
| `npm run test:e2e` | `e2e/browser.e2e.mjs` and `e2e/flows.e2e.mjs`: the real `src/` in Chromium via `playwright-core`, under the desktop CSP | a Chromium (below) |
| `npm run test:desktop` | `e2e/desktop.e2e.mjs`: the built app over WebDriver | Linux, a debug build, `tauri-driver`, `WebKitWebDriver`, a display |
| `cd src-tauri && cargo test` | backend unit tests (file-access allowlist, atomic writes, backups) | Rust (+ the system packages above on Linux) |

**Chromium for `test:e2e`.** `playwright-core` never downloads a browser. The harness tries, in order:
`$CHROME_PATH`; Playwright's own Chromium (from `$PLAYWRIGHT_BROWSERS_PATH`, or the default cache
after `npx playwright-core install chromium`); an installed Google Chrome. A Playwright Chromium only
works with the `playwright-core` version it was made for, which is why that dependency is pinned to
an exact version in `package.json`. `flows.e2e.mjs` switches to a UTF-8 locale by itself if yours
isn't one (Chromium on Linux otherwise saves a download named `Роман.novel` as `download`). A test
there marked `{ todo: 'bug: …' }` documents a known bug without failing the run; drop the `todo`
when the bug is fixed.

**Full WebDriver suite (Linux).**

```bash
sudo apt-get install -y webkit2gtk-driver xvfb xdotool   # WebKitWebDriver, a virtual display, dialog driving
cargo install tauri-driver --locked
npx tauri build --debug --no-bundle                      # the suite runs src-tauri/target/debug/novelcraft
dbus-run-session -- xvfb-run -a npm run test:desktop                          # or plain `npm run test:desktop` inside a desktop session
```

If the binary, `tauri-driver` or a `DISPLAY` is missing, the whole suite is **skipped, not failed** —
check the summary for skipped tests. The two native file-dialog tests additionally need `xdotool`.
`NOVELCRAFT_BIN` points the suite at another binary. It runs the app with temporary
`XDG_CONFIG_HOME`/`XDG_DATA_HOME`, so your own recent files and backups are not touched.

**CI** ([`ci.yml`](../.github/workflows/ci.yml)) runs on every pull request to `main`. It runs `npm run check`,
`npm test`, `npm run test:e2e`, rustfmt and Clippy first (the required *Quick check* job), then
`cargo test` plus the desktop suite, and a release build on all three platforms. On Windows and macOS,
`node e2e/native-smoke.mjs` then runs a separate build in WebView2 or WKWebView.
The test-only entry point exercises partial selection, formatting, Markdown, PDF
and IPC. It reports through a unique app identifier. The test binary replaces
the bare release executable on the runner after previews are archived. Run this
in disposable checkouts and rebuild normally before distributing executables.

### Spellcheck and fictional names

NovelCraft enables native spelling for the editor. The pinned Tauri and Wry APIs have no
per-book dictionary. The WebView2 bindings expose no per-document word list. On macOS,
AppKit’s NSSpellChecker can ignore a word for a spell document tag, but
[WKWebView](https://docs.rs/objc2-web-kit/0.3.2/objc2_web_kit/struct.WKWebView.html)
does not expose that tag. On Linux, [WebKitGTK’s WebContext](https://docs.rs/webkit2gtk/2.0.2/webkit2gtk/trait.WebContextExt.html)
provides the spellcheck switch and language list, without a book-specific lexicon.

Do not silently teach a shared OS dictionary every character, race and location name.
Inserting spellcheck-disabled spans into live prose would require rewriting DOM ranges across
formatting boundaries, preserving IME composition, caret and undo, and stripping the markers
before every snapshot and export. It would also leave the Markdown textarea uncovered.
For now, names remain subject to the normal system spellcheck.

### Checking writing behavior

The shared `e2e/writing-probe.mjs` loads 150 scenes of 1,000 words, checks spellcheck settings,
simulates composition and a spelling replacement, and exercises automatic dashes and Russian quotes.
It reports load time and median and 95th percentile latency for 31 edits including synchronous layout.
A p95 of 150 ms or more fails the test. This is a regression budget on CI hardware. It excludes
keyboard latency, paint, disk writes and the cost of images or a populated version history.
The Chromium suite also drives an IME session through the browser input protocol.

Before a release, check the following on each supported OS. Record OS, WebView version, input
method and installed dictionaries alongside results. Synthetic events cannot verify these services.

1. With a Japanese IME, enter 日本 inside a quotation. Confirm with Enter, then start a new
   candidate and cancel it with Escape. Check for duplicate text, lost formatting or a closed panel.
2. Select Russian as the book language, enable the OS spellchecker and use an installed Russian
   dictionary. Correct a typo through the system menu if available. Undo, redo, save and reopen.
   Record unavailable dictionary or WebView support separately.
3. Enable smart typing, type two hyphens and quotes, then switch to Markdown and repeat.
   Check that Markdown keeps the literal input.

## Releasing

See [RELEASING.md](../RELEASING.md).
