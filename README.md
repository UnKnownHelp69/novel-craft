# NovelCraft

**A distraction-free studio for writing novels**, for Windows, macOS and Linux. Write in scenes,
keep your characters, places and notes next to the text, and turn the finished manuscript into a
PDF, EPUB or Word file in one click. Everything about a novel lives in a single `.novel` file on
your computer — no account, no cloud.

[![CI](https://github.com/UnKnownHelp69/novel-craft/actions/workflows/ci.yml/badge.svg)](https://github.com/UnKnownHelp69/novel-craft/actions/workflows/ci.yml)
![built with AI](https://img.shields.io/badge/built%20with-AI%20agent-8a7549)

![The editor: chapters and scenes on the left, margin notes on the text, characters and notes on the right](docs/screenshots/editor.png)

## Download

Get the installer for your system from the
**[Releases page](https://github.com/UnKnownHelp69/novel-craft/releases)** (open the newest
release and look under *Assets*):

| System | File to download |
|---|---|
| **Windows** 10 / 11 | `NovelCraft_…_x64-setup.exe` (or the `.msi`) |
| **macOS** (Apple Silicon and Intel) | `NovelCraft_…_universal.dmg` |
| **Linux** | `.AppImage` (runs anywhere), `.deb` (Debian, Ubuntu, Mint) or `.rpm` (Fedora, openSUSE) |

From version 1.2 on, NovelCraft keeps itself up to date: it checks for a new version at startup
and offers to install it (*Settings* has the switch, and *Help ▸ Check for Updates…* checks now).
Updates are signed, and the app installs only an update signed by NovelCraft's own key. If you
have 1.1 or older, install 1.2 by hand once.

The builds are not code-signed, so the system warns the first time you install the app:

- **Windows** — SmartScreen says "Windows protected your PC": click **More info**, then **Run anyway**.
- **macOS** — "cannot be opened because the developer cannot be verified": right-click the app in
  *Applications*, choose **Open**, then **Open** again. This is needed only once.
- **Linux (AppImage)** — make the file executable first (`chmod +x NovelCraft_*.AppImage`, or
  *Properties ▸ Permissions ▸ Allow executing* in your file manager).

## What it does

**Start and resume.** Open a recent novel at the scene you last visited, drop a single
`.novel` file on the window, or start a new manuscript. Click the feather to return to the
library or save a copy. Settings can reopen the last file automatically on desktop.

**Import a manuscript.** Choose **Import manuscript** in the library or File menu. Preview
the chapter and scene boundaries before creating a novel or appending to the current one.
Undo an append in one step. The original file stays untouched.

- In DOCX, use Heading 1 for chapters and Heading 2 for scenes. Paragraphs, basic emphasis
  and supported embedded pictures carry over. Check complex layouts and tables after import.
- In Markdown or TXT, use `#` and `##` for the same structure. The automatic rule also
  recognises numbered titles such as *Chapter 1* and *Глава II*. A line containing `***`,
  `# # #` or `---` starts another scene.
- The import limit is 32 MiB for the file and for the expanded Word parts read by the app.
  Text files can contain up to 150,000 lines.

**Chapters and scenes.** A chapter is a folder of scenes; a scene is what you write in. Each scene
has a status (draft / review / done), a point-of-view character, a location and a time of day.
Drag scenes and chapters to reorder them. Deleting is instant and can be undone from the message
that pops up.

**A calm editor.** A clean page with headings, bold and italic, a per-selection font and an
optional Markdown mode. Focus mode hides everything but the page. Text pasted from Word or a web
page keeps its formatting. Select text to show the floating toolbar. Enable typewriter mode
in Settings to centre the caret and dim surrounding paragraphs in the visual editor.
New installations start in dark Graphite. Graphite, Gold, Forest, Tide and Rose each have
light, dark and system modes. The button above Settings
switches between light and dark. Column width, line spacing and indents are local preferences.

Press **Enter** to leave a quotation or **Shift+Enter** to continue it. Select any part
of a quoted line and click the quote button again to remove quoting from the touched lines.
To hide a side panel, drag its divider toward the nearest window edge past the minimum width and hold for 225 ms.
Use the top bar button to bring it back.

**Timeline.** Set a story date and optional time in the Scene tab, or use the pencil in
Timeline. Filter by point of view and location. Switch between story and manuscript order
without moving a single scene. On the same day, scenes without clock times use their time
of day. Undated scenes stay together at the end in chronological view.

![Timeline in Graphite](docs/screenshots/timeline.png)

**Text analysis.** Check one scene, a chapter or the full novel for consecutive repetitions,
frequent words and sentences over 30 words. Select a result to jump to the passage.
Counts ignore case. Sentence boundaries use punctuation and paragraph breaks, so
abbreviations and dialogue can affect the totals.

**Reading mode.** Open the book icon to read the current scene without editing it.
Use the contents menu or the left and right arrow keys to change scenes. Adjust the
reading size independently of the editor. Press Esc to return to your original position
or **Edit scene** to work on the page you are reading.

![Reading mode in Graphite](docs/screenshots/reader.png)

**Scene history.** Open the Scene tab to name a version or restore a changed passage.
NovelCraft keeps up to ten automatic versions per scene in the `.novel` file, capturing
previously saved text when you edit it. Named versions stay until you delete them.
Restoring text keeps current scene metadata and supports Undo.

**Typography.** Turn on smart typography for the current novel in Settings, or choose
**Review typography** to preview a one-time pass. Live corrections have their own undo
step and skip Markdown, paste and text composition. Typing two hyphens in the visual editor
inserts an em dash even with smart typography off. Undo once to keep the two hyphens.

**Search and commands.** Find commands, scenes, people, places or manuscript text with
`Ctrl+K`. Use Find to match case or whole words in one scene or the entire novel.
Replace All can be undone in one step.

**Writing goals.** Click the progress card under the manuscript tree to set a target in words,
characters or author’s sheets (40,000 characters including spaces per sheet). Set a deadline
and days off to see the required daily pace. The two-week chart tracks the net word change from text edits by
local date. Deletions can make a day negative. The scene inspector has a separate target.
You can hide the progress card in Settings and still open statistics from the status bar.

**Margin notes.** Select a phrase and attach a note to it — *fix*, *fact-check*, *expand*,
*move*, *idea* or your own types. Notes stay attached to their words while you edit, show up as
coloured dots in the margin, and can be exported as a list (text or Markdown).

**Corkboard.** All scenes as index cards, chapter by chapter. Filter them by status or
point-of-view character. Drag a card by its title or synopsis to move it. Click once to select,
double-click a synopsis to edit it or double-click a title to open the scene. Esc finishes
editing or cancels an active drag.
Switch to Outline for a table with editable metadata, chapter summaries and a Markdown download.

![Corkboard in Rose](docs/screenshots/corkboard.png)

**Characters, places and peoples.** Keep a profile for every character, location and race. The
**character graph** shows who is related to whom — family, friends, rivals, love — and the
**world map** puts your locations on a map image of your own, with travel routes and drawing
layers. Double-click a location in the list to rename it or set its color, even before
placing it. Click a placed pin once to see its details and route actions. Choose **Use location type** to restore automatic coloring. Both the map and the
graph export to PNG. Desktop builds use a system Save dialog. Browsers without a system
file picker ask before downloading.

![Character graph](docs/screenshots/graph.png)

![World map in Forest](docs/screenshots/map.png)

**Compile the book.** Choose the scenes and their order, add part titles and section breaks, a
title page and a table of contents, then export **PDF, EPUB (e-readers), DOCX (Word), FB2, HTML or
TXT**. FB2 supports an annotation and an optional JPEG or PNG cover up to 5 MiB. The app builds these files itself — nothing else needs to be installed. Your settings can
be saved as presets for the next time.

![Compile](docs/screenshots/compile.png)

**English and Russian interface — and any language in your books.** The interface follows your
system language, or pick it in *Settings*. Word counts, keyboard shortcuts and every export work
with Cyrillic and any other script. Chapter headings and the table of contents in exported books
are in English or Russian, detected from the text or chosen by hand, whatever the interface
language.

## Your work is safe

- A novel is **one `.novel` file**, saved wherever you choose. It is plain text (JSON), so it can
  be backed up, synced or put under version control like any other document.
- While you have unsaved changes, NovelCraft **saves to that file on its own every 30 seconds**.
  `Ctrl+S` saves right away.
- If another window or a sync service changes the file, the desktop app pauses autosave.
  Reload the disk version, keep your edits or save a separate copy under a new name.
  Cancel leaves autosave paused. Click the conflict indicator or press `Ctrl+S` to decide later.
  When you replace a version, you can recover it from **File ▸ Restore from Backup…**.
- If the computer crashes, the next launch **offers to restore** what you were writing.
- Saving also keeps **earlier versions** of the file (up to one every 10 minutes, for 30 days).
  **File ▸ Restore from Backup…** brings one back — and that can be undone too.
- A `.novel` from someone else is safe to open: anything in it that could run code is removed.

Details — where these files live on each system and what the format looks like — are in the
[development guide](docs/DEVELOPMENT.md#where-data-lives).

## Keyboard shortcuts

`Ctrl` on Windows/Linux, `Cmd` on macOS.

| Action | Shortcut |
|--------|----------|
| Save / Save As | `Ctrl+S` / `Ctrl+Shift+S` |
| New / Open | `Ctrl+N` / `Ctrl+O` |
| Search and commands | `Ctrl+K` |
| Find / Replace | `Ctrl+F` / `Ctrl+H` |
| Previous / next scene | `Ctrl+PageUp` / `Ctrl+PageDown` |
| Rename / delete the focused tree item | `F2` / `Delete` |
| Move a tree item up / down | `Alt+↑` / `Alt+↓` |
| Bold / Italic | `Ctrl+B` / `Ctrl+I` |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Shift+Z` |
| Focus mode | `Ctrl+Shift+F` (`Esc` to leave) |
| Add a margin note to the selection | `Ctrl+Shift+M` |
| Previous / next note (while a note is open) | `Ctrl+↑` / `Ctrl+↓` |
| Character graph | `Ctrl+G` |
| Hide / show the left or right panel | `Ctrl+\` / `Ctrl+/` |
| Close the open window (graph, map, corkboard, compile, note) | `Esc` |

Shortcuts work on any keyboard layout: on a Russian layout `Ctrl+S` is the same key as `Ctrl+Ы`.

## Building it yourself

You need [Rust](https://rustup.rs) 1.89 or newer, [Node.js](https://nodejs.org) 20.11 or newer, and the
[system packages Tauri needs](https://v2.tauri.app/start/prerequisites/). Then:

```bash
npm install
npm run build
```

The installers appear under `src-tauri/target/release/bundle/`. Running from source, the tests,
the file format and everything else technical are in the **[development guide](docs/DEVELOPMENT.md)**.

## License

[MIT License with the Commons Clause](LICENSE). © 2026 UnKnownHelp69.

- **Free to use** — personally or professionally — and free to copy, modify and share, as long
  as nothing is charged for it.
- **Not for sale:** you may not sell NovelCraft, a modified version of it, or a paid service or
  support whose value comes mainly from it. Copies and modified versions must keep the license,
  Commons Clause included.
- **Your writing is yours.** The license covers the program only. What you write and export with
  it — texts, books, PDF/EPUB/DOCX files — belongs to you, and you may publish and sell it freely.

Because of the selling restriction this is a *source-available* license, not an OSI open-source
one. Versions published before this change remain available under the plain MIT License.

---

NovelCraft was built together with AI coding agents.
