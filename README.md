# NovelCraft

**[RU · Русская версия](#ru)** · **[EN · English version](#en)**

## RU

NovelCraft помогает писать роман по сценам, следить за сюжетом и собирать главы в книгу. Текст, заметки, досье персонажей, карта и история правок хранятся в одном файле `.novel` на вашем компьютере. Можно работать без интернета и регистрации.

Можно начать с финала. Поставьте сценам даты и сравните хронологию событий с порядком глав. Перенесите сцену в другую главу на доске, и вместе с ней переместятся заметки и история версий. Чтобы отправить отрывок редактору, выберите для экспорта только нужные сцены.

**[Скачать NovelCraft](https://github.com/UnKnownHelp69/novel-craft/releases/latest)** · [Начать роман](#начать-роман) · [Настроить редактор](#настроить-редактор) · [Восстановить текст](#сохранение-и-восстановление) · [Собрать книгу](#собрать-книгу)

![Дерево рукописи, редактор сцены и заметки к выделенным фразам](docs/screenshots/editor.png)

### Установка

На [странице последнего релиза](https://github.com/UnKnownHelp69/novel-craft/releases/latest) раскройте **Assets** и скачайте один файл для вашей системы.

| Система | Какой файл выбрать |
| --- | --- |
| Windows 10 или 11, 64 бита | Установщик с окончанием `-setup.exe`. Для Windows Installer выберите `.msi`. |
| Mac с процессором Apple или Intel | Откройте `.dmg` и перетащите NovelCraft в «Программы». |
| Ubuntu, Debian или Mint | Откройте `.deb` в установщике приложений. |
| Fedora или openSUSE | Скачайте пакет `.rpm`. |
| Другие 64-битные дистрибутивы Linux | Скачайте `.AppImage` и разрешите запуск в свойствах файла. |

Windows или macOS могут предупредить, что издатель не подтверждён. Устанавливайте только файлы, которым доверяете, с официальной страницы релизов. Проверить обновления можно при запуске или вручную в настройках.

### Начать роман

1. Нажмите **Новый роман**. Выберите имя и папку для файла `.novel`. Откроется пустая сцена.
2. Дважды щёлкните по названию романа вверху, чтобы изменить его. Начните писать в центре страницы.
3. Выделите фразу, чтобы изменить оформление или добавить заметку. Чтобы создать следующую сцену, нажмите **+** рядом с главой.
4. Нажмите **Ctrl+S** или **Cmd+S** на Mac. В следующий раз откройте `.novel` из файлового менеджера или перетащите файл в окно. Если NovelCraft уже запущен, книга откроется в том же окне. При несохранённых правках появится запрос на подтверждение.

**Уже есть рукопись?** На стартовом экране выберите **Импорт рукописи**. Проверьте разбиение на главы. Можно создать новый роман или добавить главы в открытый. Исходный документ сохранится без изменений.

| Формат | Начало главы | Начало сцены |
| --- | --- | --- |
| Word (`.docx`) | Стиль «Заголовок 1» | Стиль «Заголовок 2» |
| Markdown или обычный текст | `# Название главы` | `## Название сцены` |

Нажмите **Ctrl+K** или **Cmd+K** на Mac, чтобы открыть **Поиск и команды**. Введите название команды, имя героя, заголовок сцены или фразу из рукописи.

- **Ctrl+F** ищет по тексту и названиям глав и сцен во всей книге. **Ctrl+H** начинает замену с текущей сцены. На Mac используйте **Cmd**. Названия остаются прежними. Массовую замену можно отменить одним действием.
- В списке глав используйте стрелки для навигации, **Enter** для открытия сцены и **F2** для переименования.

### Работать с несколькими сценами

Чтобы редактировать главу целиком, нажмите **Редактировать несколько сцен** в шапке рукописи. Выберите главу или отметьте отдельные сцены. Текст откроется на одной странице, у каждой сцены сохранится своя история.

Чтобы поставить тексты рядом, перетащите главу или сцену из рукописи к краю редактора. Подсветка покажет место вставки. Можно также нажать **Разделить экран** справа вверху и выбрать раскладку до шести областей. Перетаскивайте заголовки для перестановки и границы для изменения размеров. В режиме фокуса все области остаются на экране.

В разделе **Материалы** слева добавьте PDF, Markdown или изображения. Перетащите файл в редактор, чтобы сверяться с ним во время работы. Материалы хранятся внутри `.novel`. Можно добавить файлы до **8 МиБ** каждый. Вместе они могут занимать до **16 МиБ** после кодирования. Занятое место видно в панели материалов.

Книга может занимать до **128 МиБ**. Если в старой книге материалы превышают 16 МиБ, они останутся на месте. Чтобы добавить новые, освободите место. Для книги больше 128 МиБ сохраните оригинал и уменьшите копию в предыдущей версии приложения.

### Настроить редактор

Откройте **Настройки → Оформление** с главного экрана или через шестерёнку внизу слева. У каждой темы есть светлый и тёмный варианты. Можно выбрать «Графит», «Золото», «Лес», «Прилив» или «Роза» и включить переключение вслед за системой.

**Как создать свою тему**

1. Выберите близкую по цветам тему и нажмите **Создать тему**.
2. Дайте ей имя. Нажмите на образец цвета или введите HEX-код. Настройте отдельно светлый и тёмный варианты.
3. Проверьте контрастность и пример текста. Нажмите **Сохранить и применить**.

Карандаш открывает редактор своей темы. Кнопки с папкой и стрелкой позволяют импортировать и экспортировать тему в формате JSON. **Сбросить оформление** вернёт тёмный «Графит» и сохранит ваши темы.

![Конструктор тем с образцами цветов, проверкой контраста и примером текста](docs/screenshots/themes.png)

В настройках можно поменять язык интерфейса, шрифт и плотность панелей. В открытом романе доступны ширина колонки и интервалы между строками и абзацами. Настройки оформления остаются на этом компьютере.

Чтобы скрыть боковую панель, потяните разделитель к ближайшему краю окна за предел минимальной ширины. Вернуть панель можно кнопкой в верхней строке.

### Планирование и редактура

| Задача | Где искать |
| --- | --- |
| Переставить сцены | **Доска сцен**. Перетащите карточку. Дважды щёлкните по синопсису для правки или по названию для перехода к тексту. В таблице можно править заголовки и синопсисы. В меню **Собрать книгу** можно выгрузить план выбранных сцен в Markdown или TXT. |
| Сверить события по датам | **Хронология**. Укажите даты и время. Отфильтруйте сцены по герою или месту. Порядок глав останется прежним. |
| Проследить связи и маршруты | **Граф персонажей** и **Карта мира**. Оба вида можно сохранить в PNG. |
| Спланировать работу | Нажмите **Цель романа** под списком глав. Выберите слова, знаки или авторские листы, задайте срок и выходные. Выходной не прерывает серию. Если выполнить дневную цель в выходной, он тоже засчитается. |
| Проверить повторы, ритм, знаки и словарь | **Анализ текста**. Выберите сцену, главу или роман. Нажмите на фрагмент, чтобы выделить его в редакторе. Границы предложений определяются приблизительно. |
| Перечитать черновик | **Режим чтения**. Стрелки влево и вправо переключают сцены. Нажмите **Esc** для выхода или **К редактированию** для возврата к тексту. |

<details>
<summary>Доска сцен и хронология</summary>

![Карточки сцен по главам в теме «Роза»](docs/screenshots/corkboard.png)

![События в хронологическом порядке](docs/screenshots/timeline.png)

</details>

<details>
<summary>Персонажи, карта и режим чтения</summary>

![Связи персонажей](docs/screenshots/graph.png)

![Места и маршруты в теме «Лес»](docs/screenshots/map.png)

![Страница в режиме чтения](docs/screenshots/reader.png)

</details>

**Проверка орфографии** использует словари системы. Имена героев и вымышленные названия из карточек могут подчёркиваться. Если в контекстном меню есть команда добавления слова в словарь, она может действовать и за пределами этой книги.

### Сохранение и восстановление

После выбора файла NovelCraft сохраняет изменения каждые 30 секунд. **Ctrl+S** сохраняет сразу. Перед переносом на другой компьютер сделайте отдельную копию файла `.novel`.

- **Вернуть один абзац.** Откройте **Сцена → История сцены**. Слева текущий текст, справа сохранённая версия. Можно вернуть отдельный фрагмент или перед большой правкой создать именованную версию. Для автоматических версий отведено 8 МиБ на роман и до десяти версий на сцену. Именованные версии хранятся до удаления.
- **Восстановить весь роман.** Выберите **Восстановить из резервной копии** на стартовом экране или в меню файла. После аварийного завершения проверьте предложение о восстановлении при следующем запуске.
- **На диске появилась другая версия.** Автосохранение приостановится. Если сомневаетесь, сохраните свою работу в отдельный файл и сравните обе копии.

### Собрать книгу

Нажмите **Собрать книгу**, отметьте нужные сцены и проверьте предпросмотр. При желании добавьте титульную страницу и оглавление.

| Для чего | Формат |
| --- | --- |
| Правки в Word | DOCX |
| Электронная книга | EPUB или FB2 |
| Печать или отправка с сохранением вёрстки | PDF |
| Страница сайта или простой текст | HTML или TXT |

Оставьте файл `.novel` для дальнейшей работы. В нём сохраняются заметки, история версий и материалы романа.

<details>
<summary>Предпросмотр книги перед экспортом</summary>

![Настройки экспорта и предпросмотр книги](docs/screenshots/compile.png)

</details>

### Горячие клавиши

| Действие | Windows и Linux | macOS |
| --- | --- | --- |
| Поиск и команды | Ctrl+K | Cmd+K |
| Найти или заменить | Ctrl+F / Ctrl+H | Cmd+F / Cmd+H |
| Сохранить копию | Ctrl+Shift+S | Cmd+Shift+S |
| Заметка к выделению | Ctrl+Shift+M | Cmd+Shift+M |
| Режим фокуса | Ctrl+Shift+F | Cmd+Shift+F |
| Выйти из цитаты или продолжить её | Enter / Shift+Enter | Enter / Shift+Enter |
| Выйти из режима фокуса или чтения | Esc | Esc |

В визуальном редакторе два дефиса превращаются в длинное тире. Одной отменой можно вернуть дефисы. Чтобы убрать цитирование, выделите хотя бы часть нужных строк и ещё раз нажмите кнопку цитаты.

### Права на текст

Вы можете публиковать и продавать свои произведения. NovelCraft бесплатен для использования. Исходный код доступен на условиях [MIT с Commons Clause](LICENSE). Дополнительное условие ограничивает продажу самой программы и некоторых услуг на её основе. Такая лицензия не относится к открытым по определению OSI.

[Сообщить о проблеме](https://github.com/UnKnownHelp69/novel-craft/issues) · [Участие в проекте](CONTRIBUTING.md) · [Техническое руководство](docs/DEVELOPMENT.md) · [К началу](#novelcraft)

---

## EN

[RU · Русская версия](#ru) · **EN · English version**

Plan, write and revise your novel in scenes. Keep the manuscript, notes, character profiles and maps together in a single `.novel` file on your computer. You can write offline without an account.

**Writing scenes out of order?** Draft the last chapter first. Give each scene a story date and compare the timeline with the order your reader sees. Move a scene on the board and its notes and version history move with it. When you need feedback, compile just the chapters you want to share.

**[Download NovelCraft](https://github.com/UnKnownHelp69/novel-craft/releases/latest)** · [Get started](#start-your-book) · [Make it yours](#make-it-yours) · [Recover your work](#save-and-recover-your-work) · [Export](#export-your-book)

![The manuscript tree, a scene in the editor and notes linked to selected phrases](docs/screenshots/editor.png)

### Install NovelCraft

Open the [latest release](https://github.com/UnKnownHelp69/novel-craft/releases/latest) and expand **Assets**. Choose one file for your computer.

| Your computer | What to download |
| --- | --- |
| Windows 10 or 11, 64-bit | The file ending in `-setup.exe`. Use `.msi` if you prefer Windows Installer. |
| Mac with Apple silicon or Intel | Open the `.dmg` and drag NovelCraft to Applications. |
| Ubuntu, Debian or Mint | Open the `.deb` with your software installer. |
| Fedora or openSUSE | Choose the `.rpm` package. |
| Other 64-bit Linux distributions | Download the `.AppImage` and allow it to run in the file’s permissions. |

Windows or macOS may warn that the publisher is unverified. Only install a file you trust from the official release page. Once installed, NovelCraft can check for updates at startup. You can also check manually in **Settings**.

### Start your book

1. Choose **New Novel** and pick a name and location for the `.novel` file. You’ll see one empty scene.
2. Double-click the title in the top bar to name your book. Start writing in the centre of the page.
3. Select a phrase to format it or attach a note. Click **+** beside a chapter to add another scene.
4. Save with **Ctrl+S** (**Cmd+S** on Mac). Next time, open the `.novel` file from your file manager or drag it into NovelCraft. The app reuses its window and asks before discarding unsaved changes.

**Already writing in Word?** Choose **Import manuscript** on the start screen. Preview the chapter breaks, then create a book or append to an open one. Your original stays untouched.

| Source | Chapter headings | Scene headings |
| --- | --- | --- |
| Word (`.docx`) | Heading 1 | Heading 2 |
| Markdown or plain text | `# Chapter title` | `## Scene title` |

Press **Ctrl+K** (**Cmd+K** on Mac) to open **Search and commands**. Type a command, a scene title, a character’s name or a phrase from your manuscript.

- **Ctrl+F** searches the book, including chapter and scene titles. **Ctrl+H** starts replacement in the current scene. On Mac, use **Cmd**. Replacement leaves titles alone. You can undo a batch in one step.
- In the manuscript tree, use the arrows to navigate, **Enter** to open a scene and **F2** to rename it.

### Work with multiple scenes

Choose **Edit multiple scenes** above the manuscript tree. Select a whole chapter or a few scenes to edit them on one page. Each scene keeps its own history.

To compare scenes, drag a chapter or scene from the tree to the edge of the editor. The highlight shows where it will open. You can also choose **Split view** at the top right and pick a layout with up to six panes. Drag headings to rearrange panes and dividers to resize them. Focus mode keeps all panes visible.

Use **Reference** on the left to add PDFs, Markdown files or images. Drag a file into the editor to consult it while writing. Attachments travel inside the `.novel` file. Each new file can be up to **8 MiB**, with **16 MiB** available for all encoded attachments. The sidebar shows the space used.

Books can be up to **128 MiB**. Older attachments stay in place even if they exceed 16 MiB. Free some space before adding more. For a book over 128 MiB, keep the original and reduce a copy in the previous version of the app.

### Make it yours

Open **Settings → Appearance** from the start screen or the gear at the bottom of the left sidebar. Choose Graphite, Gold, Forest, Tide or Rose. Each theme has light and dark colours and can follow your system.

**Create your own theme**

1. Select the theme closest to what you want and click **Create theme**.
2. Give it a name. Click a swatch or type a hex colour. Use **Dark** and **Light** to edit each version independently.
3. Check the preview and contrast readings. Choose **Save and apply** to keep both versions.

Use the pencil to edit a custom theme. The folder and download buttons import and export a theme as a JSON file. **Reset appearance** returns to dark Graphite and keeps your saved themes.

![The theme editor with a live preview, colour swatches and contrast readings](docs/screenshots/themes.png)

You can also change the interface language (English or Russian), interface font and panel spacing. With a book open, adjust column width, line spacing and paragraph spacing. These preferences stay on this computer.

To hide a side panel, drag its divider past the minimum width towards the nearest window edge. It closes immediately once you cross the threshold. The matching button on the top bar brings it back.

### Plan and revise

| When you want to… | Open… |
| --- | --- |
| See the plot at a glance | **Scene board**. Drag cards to reorder scenes. Double-click a synopsis to edit it or a title to start writing. Edit titles and summaries in **Outline**. In **Compile**, export a Markdown or TXT outline of just the selected scenes. |
| Check when events happen | **Timeline**. Add dates and times, then compare story order with chapter order. Filtering by character or location leaves the manuscript in place. |
| Keep track of people and places | **Character graph** for relationships or **World map** for locations and routes. Both can be saved as PNG images. |
| Set a target | **Writing progress** below the chapter list. Pick words, characters or author’s sheets, add a deadline and choose days off. Rest days preserve your streak. Meeting the daily goal on a rest day still earns you a day. |
| Check repetition, rhythm, punctuation and vocabulary | **Text analysis**. Check a scene, chapter or book. Click a result to select the passage. Sentence counts are estimates. |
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

**Spellchecking** uses the system dictionaries. Invented names may be underlined even if they appear in your character or location cards. If your system offers “Add to dictionary” in the context menu, that choice can affect other books too.

### Save and recover your work

Once your book has a file, NovelCraft saves changes every 30 seconds. **Ctrl+S** saves immediately. Keep a separate copy of the `.novel` file when moving to another computer.

- **Want an earlier paragraph?** Open **Scene → Scene history**. Compare the current text on the left with the saved version on the right. Restore just the passage you want, or name a version before rewriting. Automatic versions share 8 MiB per book, with up to ten per scene. Named versions stay until you delete them.
- **Need an older copy of the whole book?** Choose **Restore from Backup** on the start screen or in the file menu. After an unexpected shutdown, check the recovery prompt on the next launch.
- **The file changed on disk?** Autosave pauses. If you’re unsure which version to keep, save your work as a separate copy before comparing the two.

### Export your book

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

### Writing shortcuts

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

### Your writing belongs to you

You can publish and sell what you write. NovelCraft is free to use and **source-available** under the [MIT License with the Commons Clause](LICENSE). The clause restricts selling the software and certain services based on it. This restriction falls outside the OSI definition of open source.

[Report a problem](https://github.com/UnKnownHelp69/novel-craft/issues) · [Contribute](CONTRIBUTING.md) · [Development guide](docs/DEVELOPMENT.md) · [Back to top](#novelcraft)
