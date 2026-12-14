# NovelCraft

Write your novel one scene at a time. Keep the manuscript, notes, character profiles and maps together in a single `.novel` file on your computer. You can write offline without an account.

**Writing scenes out of order?** Draft the last chapter first. Give each scene a story date and compare the timeline with the order your reader sees. Move a scene on the board and its notes and version history move with it. When you need feedback, compile just the chapters you want to share.

**[Download NovelCraft](https://github.com/UnKnownHelp69/novel-craft/releases/latest)** · [Get started](#start-your-book) · [Make it yours](#make-it-yours) · [Recover your work](#save-and-recover-your-work) · [Export](#export-your-book)

![The manuscript tree, a scene in the editor and notes linked to selected phrases](docs/screenshots/editor.png)

## Install NovelCraft

Open the [latest release](https://github.com/UnKnownHelp69/novel-craft/releases/latest) and expand **Assets**. Choose one file for your computer.

| Your computer | What to download |
| --- | --- |
| Windows 10 or 11, 64-bit | The file ending in `-setup.exe`. Use `.msi` if you prefer Windows Installer. |
| Mac with Apple silicon or Intel | Open the `.dmg` and drag NovelCraft to Applications. |
| Ubuntu, Debian or Mint | Open the `.deb` with your software installer. |
| Fedora or openSUSE | Choose the `.rpm` package. |
| Other 64-bit Linux distributions | Download the `.AppImage` and allow it to run in the file’s permissions. |

Windows or macOS may warn that the publisher is unverified. Only install a file you trust from the official release page. Once installed, NovelCraft can check for updates at startup. You can also check manually in **Settings**.

## Start your book

1. Choose **New Novel** and pick a name and location for the `.novel` file. You’ll see one empty scene.
2. Double-click the title in the top bar to name your book. Start writing in the centre of the page.
3. Select a phrase to format it or attach a note. Click **+** beside a chapter to add another scene.
4. Save with **Ctrl+S** (**Cmd+S** on Mac). Next time, pick the book from your recent files or drag it into NovelCraft.

**Already writing in Word?** Choose **Import manuscript** on the start screen. Preview the chapter breaks, then create a book or append to an open one. Your original stays untouched.

| Source | Chapter headings | Scene headings |
| --- | --- | --- |
| Word (`.docx`) | Heading 1 | Heading 2 |
| Markdown or plain text | `# Chapter title` | `## Scene title` |

Press **Ctrl+K** (**Cmd+K** on Mac) to open **Search and commands**. Type a command, a scene title, a character’s name or a phrase from your manuscript.

## Make it yours

Open **Settings → Appearance** from the start screen or the gear at the bottom of the left sidebar. Choose Graphite, Gold, Forest, Tide or Rose. Each theme has light and dark colours and can follow your system.

**Create your own theme**

1. Select the theme closest to what you want and click **Create theme**.
2. Give it a name. Click a swatch or type a hex colour. Use **Dark** and **Light** to edit each version independently.
3. Check the preview and contrast readings. Choose **Save and apply** to keep both versions.

Use the pencil to edit a custom theme. The folder and download buttons import and export a theme as a JSON file. **Reset appearance** returns to dark Graphite and keeps your saved themes.

![The theme editor with a live preview, colour swatches and contrast readings](docs/screenshots/themes.png)

You can also change the interface language (English or Russian), interface font and panel spacing. With a book open, adjust column width, line spacing and paragraph spacing. These preferences stay on this computer.

To hide a side panel, drag its divider past the minimum width towards the nearest window edge. It closes immediately once you cross the threshold. The matching button on the top bar brings it back.

## Plan and revise

| When you want to… | Open… |
| --- | --- |
| See the plot at a glance | **Scene board**. Drag cards to reorder scenes. Double-click a synopsis to edit it or a title to start writing. Switch to **Outline** for a table. |
| Check when events happen | **Timeline**. Add dates and times, then compare story order with chapter order. Filtering by character or location leaves the manuscript in place. |
| Keep track of people and places | **Character graph** for relationships or **World map** for locations and routes. Both can be saved as PNG images. |
| Set a target | **Writing progress** below the chapter list. Pick words, characters or author’s sheets, add a deadline and choose days off. |
| Catch repeated words and long sentences | **Text analysis**. Check a scene, chapter or book. Click a result to select the passage. Sentence counts are estimates. |
| Read a draft without editing | **Reading mode**. Use the left and right arrow keys to move between scenes. Press **Esc** to return or **Edit scene** to work on the page you’re reading. |

<details>
<summary>See the scene board and timeline</summary>

![Scene cards grouped by chapter in Rose](docs/screenshots/corkboard.png)

![Scenes arranged by story date in Graphite](docs/screenshots/timeline.png)

</details>

<details>
<summary>See the character graph and world map</summary>

![Character relationships](docs/screenshots/graph.png)

![Locations and routes on a map in Forest](docs/screenshots/map.png)

</details>

<details>
<summary>See reading mode</summary>

![A read-only scene with its own text size and navigation](docs/screenshots/reader.png)

</details>

## Save and recover your work

Once your book has a file, NovelCraft saves changes every 30 seconds. **Ctrl+S** saves immediately. Keep a separate copy of the `.novel` file when moving to another computer.

- **Want an earlier paragraph?** Open **Scene → Scene history**. Compare the current text on the left with the saved version on the right. Restore just the passage you want, or name a version before rewriting. Automatic versions share 8 MiB per book, with up to ten per scene. Named versions stay until you delete them.
- **Need an older copy of the whole book?** Choose **Restore from Backup** on the start screen or in the file menu. After an unexpected shutdown, check the recovery prompt on the next launch.
- **The file changed on disk?** Autosave pauses. If you’re unsure which version to keep, save your work as a separate copy before comparing the two.

## Export your book

Click **Compile book**, select the scenes to include and check the preview. Add a title page or a table of contents if you need one.

| For… | Choose… |
| --- | --- |
| Editing in Word | DOCX |
| E-readers | EPUB or FB2 |
| Printing or sharing a fixed layout | PDF |
| A web page or plain text | HTML or TXT |

Keep your `.novel` file for future edits. It holds the working notes, scene history and project details.

<details>
<summary>See the export preview</summary>

![Book preview and export options](docs/screenshots/compile.png)

</details>

## Writing shortcuts

| Action | Windows and Linux | macOS |
| --- | --- | --- |
| Search and commands | Ctrl+K | Cmd+K |
| Find or replace | Ctrl+F / Ctrl+H | Cmd+F / Cmd+H |
| Save a copy | Ctrl+Shift+S | Cmd+Shift+S |
| Attach a note to selected text | Ctrl+Shift+M | Cmd+Shift+M |
| Enter focus mode | Ctrl+Shift+F | Cmd+Shift+F |
| Leave a quote / continue a quote | Enter / Shift+Enter | Enter / Shift+Enter |
| Leave focus or reading mode | Esc | Esc |

In the visual editor, type two hyphens to insert an em dash. Undo once to keep the hyphens. To remove quotation formatting, select any part of the quoted lines and click the quote button again.

## Your writing belongs to you

You can publish and sell what you write. NovelCraft is free to use and **source-available** under the [MIT License with the Commons Clause](LICENSE). The clause restricts selling the software and certain services based on it. This restriction falls outside the OSI definition of open source.

[Report a problem](https://github.com/UnKnownHelp69/novel-craft/issues) · [Contribute](CONTRIBUTING.md) · [Development guide](docs/DEVELOPMENT.md)
