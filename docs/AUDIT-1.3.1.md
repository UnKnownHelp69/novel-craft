# NovelCraft 1.3.1 technical review

Baseline [v1.3.0](https://github.com/UnKnownHelp69/novel-craft/tree/v1.3.0).
The review covers the shipping desktop app, shared editor modules and release pipeline.

## Findings and checks

| Area | Finding or risk | Change and regression coverage |
| --- | --- | --- |
| Open, save, autosave | Another editor or a sync service could change a book after open. Same-length changes were invisible. | Compare SHA-256 on focus and twice during writes. Rust tests stage a concurrent edit and a deletion. Desktop tests exercise cancel, retry and both resolution paths. |
| Two instances | Atomic rename alone lets stale writers win. A single recovery file also lets one process erase another's work. | Serialize cooperating writers by canonical file key. Reserve independent recovery files with OS locks. Rust tests cover concurrent commits and recovery after releasing a lock. |
| Recovery and backups | A restored snapshot could overwrite more recent work. The ten-minute interval could skip a version at a conflict. | Save the original revision in the recovery payload. Force a backup of the version being replaced and abort resolution on backup failure. Verify both backup contents in the Linux app. |
| Input and migration | A JSON scalar could open as a blank book. Null preset and metadata rows or incomplete graph coordinates could break tools. | Validate the outer document before switching. Filter invalid optional rows and reset incomplete positions. Test malformed data, existing migration rules and the open document after a failed read. |
| Editor and planning | Markdown, rich text, undo during slow operations, chapter moves, notes, map pins and graph layouts share state. | Run the editor, file, board, graph and UI regression suites, including switching books during reads and writes. |
| Export | An export could overwrite a manuscript selected in a native picker. | Reject .novel targets in both text and binary export commands. Run document, compilation and PNG tests. |
| Update installation | Editing could continue while a pending installer prepared to restart the app. | Reuse the native operation shield until installation finishes or fails. Keep the existing save-before-install check. |
| Release | Parallel jobs could create separate drafts or race to update the same manifest. A draft download URL expires on publication. | Reserve one draft. Verify digests and Tauri signatures before generating the 13 permanent platform links once. Test corrupted downloads and incomplete drafts. Replay the 1.3.0 draft against the public manifest. |

## Reproduce the checks

Run the unit, browser, Rust and desktop commands in [DEVELOPMENT.md](DEVELOPMENT.md).
Run actionlint against the release workflow. The release job verifies the actual installers
using the public key in the desktop configuration. See [RELEASING.md](../RELEASING.md).

## Boundaries

- A content check observes changes that have reached the local filesystem. Offline changes
  on a second computer remain invisible until sync. A tool ignoring the local lock can write
  between the last check and rename. This feature offers version selection, with no text merge.
- The desktop interaction suite uses WebKitGTK on Linux. Windows and macOS have build
  coverage. Their native dialogs, first launch and live cloud clients need platform testing.
- Recovery copies use the app configuration directory. Keep an independent backup in case
  of disk failure. The browser preview cannot monitor a desktop file.
