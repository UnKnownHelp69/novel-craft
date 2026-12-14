# Contributing to NovelCraft

Bug reports, translations, documentation and patches are welcome. Read the
[source-available license](LICENSE) before contributing.

## Report a problem

Use the [bug form](https://github.com/UnKnownHelp69/novel-craft/issues/new/choose).
Include the app version, operating system, display scaling and steps starting
from a blank book. For a data-loss issue, keep a separate copy before retrying.
Use a small invented passage in a reproduction. Remove names, file paths and
private text from screenshots. Never upload an unpublished manuscript or keys.

## Run the project

Follow the [development guide](docs/DEVELOPMENT.md#building-from-source) for
system dependencies. Run `npm ci`, then `npm run dev` for the desktop app.
`npm run serve` is useful for layout work. Native file access needs Tauri.

| Change | Where to start | What to check |
| --- | --- | --- |
| Editing and selection | `src/js/editor.js`, `src/js/history.js` | Select across paragraphs, undo, save, reopen |
| Saving and recovery | `src/js/save.js`, `src/js/autosave.js`, `src-tauri/src/lib.rs` | Two windows, stale writes and failed reads |
| Export | `src/js/compile-export.js`, `src/js/lib/` | Open the output and check Latin and Cyrillic text |
| Layout and translation | `src/styles.css`, `src/js/i18n/` | Both languages at minimum size and high DPI |

## Submit a patch

1. Start a branch from `main`. Keep one reviewable change per PR. Separate
   refactors, dependency changes and new features when they can stand alone.
2. Reproduce the issue and add a regression test. Keep older books readable.
   Treat pasted content and imported files as untrusted. Keep native file grants narrow.
3. Run `npm run check`, `npm test` and `npm run test:e2e`. For Rust changes run
   `cargo fmt --all --check`, `cargo clippy --locked --all-targets -- -D warnings`
   and `cargo test --locked` in `src-tauri`. The [test guide](docs/DEVELOPMENT.md#tests) covers desktop checks.
4. Describe user impact, reproduction steps and results, including platforms you
   could not check. Include before and after screenshots for visual changes.
   Leave version bumps and signing to the [release process](RELEASING.md).
