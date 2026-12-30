# dt-ui design language

The app is a work tool. People spend long stretches modelling systems and reading findings in it. So the look is
quiet, dense and dark, and it uses one monospace font. Colour shows state and action. It is never decoration.

These rules apply to every page and dialog. The Risks page and the risk dialog follow them in full, so use them as
the reference. Notes marked **Known gap** describe how the app works today. They are not rules.

## 1. Colour (dark theme)

| Role | Token | Value | Used for |
|---|---|---|---|
| Page background | `background` | `#2d3748` | Behind everything, with the dotted pattern |
| Page shell | `background` at 85% | `rgba(45, 55, 72, 0.85)` | The shell of every page (§3) |
| Surface | `surface` | grey darken-4 (`#212121`) | What floats over the page: dialogs, the editor's floating windows, menus |
| Banner | `primary` | `#264653` | Dialog title banners only. Never a control colour, because it barely shows on the surface |
| Action | `secondary` | teal `#2a9d8f`, text on it `#121212` | Buttons, tabs, sliders, links, the selected state |
| Label | `tertiary` | amber-gold `#e9c46a` | The icon in a title banner, section band titles, matrix axis names |
| Warning | `warning` | amber | Overdue dates, the unsaved-changes dot, "needs attention" |
| Error | `error` | red | Failures and destructive confirmations only |

### The palette

The whole palette is:

- `secondary` for actions;
- `tertiary` for labels;
- `warning` for attention;
- `error` for failure;
- the severity scale (below).

**Retired colours.** `quaternary` (orange), `quinary` (coral) and `info` (blue) are not UI colours. Coral and orange
read as high severity next to the severity scale.

- A button that used one of them takes `secondary`. The editor's Add issue button is teal, like Add risk.
- A module's Reset is a labelled text button.
- `info` notices become the empty state (§7). Hints in dialogs become neutral notes with no tint.
- Frame outlines are gone; the page shell replaces them (§3).

**No green.** A green state reads as "safe" in a threat tool.

> **Known gap:** `success` is still shown by the sign-in callback page.

### Severity

- The issue ramp is the app's one severity scale (`utils/issueSeverity.ts`):

  | Severity | Colour |
  |---|---|
  | critical | `red-darken-2` |
  | high | `deep-orange` |
  | medium | `amber-darken-2` |
  | low | `blue-grey` |

- Severity always comes with the word, never with colour alone.
- Written as text, not as a chip, critical and high take lighter shades that can be read on the page
  (`SEVERITY_TEXT_CLASS`).
- **The risk matrix has no colour.** Likelihood and impact are management's judgement. A heat map would read as a
  computed score.
- **Counts are bars, not pies.** The Issues page's side panel has one row for each value: the word, the count and a
  6px bar measured against the longest one. Severity bars take the severity colours; all others are neutral
  (`on-surface` 0.55). A row is a toggle button that filters the list.

### Status marks

- done, healthy or applied: neutral, a check icon in `on-surface`;
- in progress: `secondary`;
- needs attention, paused or stale: `warning`;
- failed: `error`.

Success messages carry no colour. A snackbar whose state still names `success` or `info` passes it through
`utils/snackbarColor.ts`, which gives no colour for the two and leaves `warning` and `error` as they are.

### Controls and states

- Controls take `secondary`. Vuetify's default for `VBtn`, `VTabs` and `VSlider` is set to it.
- A button on a title banner takes `color="foreground"`.
- **States are tints, not new colours:**
  - hover: `on-surface` at the hover opacity;
  - selected or pressed: `secondary` at 0.14 to 0.25 behind, with a 1px inset `secondary` outline;
  - group or section rows: `on-surface` at 0.04 to 0.05;
  - an expanded detail: `on-surface` at 0.025.
- **Faint text** (meta, counts, hints): opacity 0.7 at `0.8125rem`, or Vuetify's medium emphasis.

### Teal as text

Plain `secondary` text reads only about 3.6:1 on the page blue-grey.

- **Teal text** (links, refs, the labels of `secondary` text and outlined buttons, the selected segment) takes the
  secondary text colour, `rgb(var(--dt-secondary-text, var(--v-theme-secondary)))` (`styles/main.scss`; the token is
  set in the dark theme only, so the fallback keeps the plain `secondary` elsewhere). It is teal mixed 60% with white,
  `#7fc4bc`, and reads about 6.0:1 on the shell and at least 4.5:1 on its tints and hover.
- **A text or outlined button's border and icon** follow its label, since Vuetify draws them in the text colour.
- **Fills** keep the plain `secondary`.
- **Text on filled colours:** `on-secondary`, `on-error` and `on-warning` are a near-black `#121212`. Vuetify would
  pick white, which falls below 4.5:1 on all three. The light theme sets `on-warning` too; its own error is dark
  enough for white.

> **Known gap:** the editor, the analysis results page and the dialogs do not use the secondary text colour yet, apart
> from Cancel in the shared dialog foot (§4) and the shared segmented control.

### Light theme

Its `secondary` is a dark grey that vanishes on its blue-grey surface. So links and the selected state switch to
`on-surface`, and links are underlined.

Its `background` is a light grey, but text on a page takes the surface's light `on-surface`. So in the light theme the
page shell and a sticky table header keep the solid `surface` instead of the 85% `background` (§3). The app ships the
dark theme; nothing switches to the light one today.

## 2. Type

- **One font:** JetBrains Mono, app-wide, tables included. If a column does not fit, fix the layout. Never use a
  second font.
- **Sizes:**
  - table body `0.875rem`;
  - meta and faint text `0.8125rem`;
  - segmented-control labels `0.75rem` in uppercase at 0.05em;
  - section-band titles `0.71875rem` in uppercase at 0.07em, in `tertiary`.
- **Weights:** 500 for headings, the selected row's ref and group names. 400 elsewhere.
- **Widths** are set in `ch` or by content, never in pixels, so they follow the font.

The app ships the font itself, in weights 400, 500 and 700 (`plugins/vuetify.ts`). Vuetify's `$body-font-family` in
`styles/settings.scss` sets it everywhere: the page, Vuetify's text classes, and what Vuetify mounts outside
`.v-application` (dialogs, menus, tooltips, snackbars). `styles/main.scss` gives it to `code` text. A component does
not set a font of its own; only `ConfigUnavailable.vue` does, because it renders without Vuetify.

## 3. Page frame

### The shell

- **One shell per page:** a single `v-card` on the dotted background, with `elevation="2" border="thin opacity-25"
  class="mx-5 mt-2 rounded-lg"`.
- **Its fill** is the page's blue-grey at 85%: `rgba(var(--v-theme-background), 0.85)`. Only the fill is
  see-through. The dots show faintly where the page is empty, and text stays at full strength.
- **Never `opacity-*`** on the shell or any container. It fades the text along with the card.
- **Opaque parts.** A sticky table header, and anything else that content scrolls under, takes the solid
  `background`. Rows never show through it.
- **No frame outlines.** No coloured outlines around a page's content. The shell is the frame.
- **Charcoal is for what floats over the page.** Dialogs and the editor's floating windows stay solid `surface`.

### Height and scrolling

- **The page never scrolls.** The shell is as tall as the window allows:
  `calc(100dvh - var(--v-layout-top) - var(--v-layout-bottom) - 24px)`.
- Only the shell's inner parts scroll.

### Inside the shell

- A toolbar row at the top (`12px 16px 8px` padding).
- Under it, one bordered box (thin border, 8px radius, `16px` side margin). It holds the page's parts, divided by
  thin borders.
- **A side panel** (the risk matrix, the Issues page's counts; `ListPage/SidePanel.vue`) folds to a 40px rail. The rail keeps the panel's name, read upwards, and a
  chevron. The panel never hides completely. Below 960px it stacks above the main part.
- **No page heading in a list page.** The sidebar names the page, so the shell starts with its toolbar.

### Variants of the top row

- **Page-level tabs** (Modules) form the shell's top row:
  - `secondary`, in capitals;
  - pinned while the content scrolls;
  - page-wide actions such as Refresh sit at the row's right end;
  - a role marker such as ADMIN stays on its tab.
- **A page about one object** names the object at the start of its top row, as the editor shows the model name.

Home is the one page without a shell; see §8.

## 4. Dialog frame

A dialog is a card, `v-card class="pa-0 ma-0 rounded-lg overflow-hidden"`, with up to three shared parts from
`components/Dialogs/General/`:

| Part | Component | Holds |
|---|---|---|
| Title bar | `DialogBanner` | What the dialog is about, and what is done with that thing as a whole |
| Body | `DialogBody` | One bordered box, with tabs or a list at its side |
| Foot | `DialogFoot` | What is done with the edits, and Delete, Add issue and Add risk |

```vue
<v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
  <DialogBanner :dirty="isDirty" icon="mdi-cog-outline" title="Control: Edge firewall" @close="attemptClose" />
  <DialogBody>
    <template #side><v-tabs v-model="tab" color="secondary" direction="vertical">…</v-tabs></template>
    …
  </DialogBody>
  <DialogFoot :hint="isDirty ? '' : 'No changes to save'" :main-disabled="!isDirty" @cancel="attemptClose" @main="save" />
</v-card>
```

### Title bar

- A `primary` bar with `pa-2`: the dialog's icon at `size="small"` in `tertiary`, then the title in
  `text-body-large`. A long title is cut to one line, with the whole of it in a tooltip.
- **The title names the thing:** "Control: Edge firewall", "Attributes of Orders API", "New data item".
- A `warning` ● when there are unsaved changes (`dirty`).
- **Actions on the thing as a whole** stand before Close, in the `actions` slot, as labelled `foreground` text buttons:
  the model dialog's Open, Export and Move. When one of them saves first, its label says so: "Save and open".
- Close is the last button. `closeLabel` names what it does when that is not closing: "Keep editing", "Back".

### Body

- A thin border with an 8px radius, `12px 16px` around it.
- **`side`** holds what picks the content: vertical `v-tabs` in `secondary` with an icon for each tab, or a list. It is
  at least 200px wide, with a border between it and the pane. A dialog with one part has no side.
- The pane has `8px 12px` padding. `flush` takes it away for a table or a view with its own.
- `fill` gives the box the height the dialog has left, for a dialog of a fixed height.
- Switching tabs does not resize the dialog, so a dialog with tabs gives its pane one height.
- A message or a short question needs no box: plain text with `px-4 py-3`.

### List and details

For a dialog that shows one of many things: an element's attributes (by category), its exposures, and a control's
countermeasures. It is 85vh high and 90vw wide. Its box, in place of `DialogBody`, takes its styles from the shared
`components/DataFlow/masterDetail.css`, included as a scoped style. The exposures and the countermeasures share the
whole body and foot too, in `components/Disposition/FindingsView.vue`.

- **The list** at the left is 300px wide, or 340px for findings, whose names are longer. Its head stays in view: the
  count, an add button where things can be added, and a `SegmentedControl` that filters the list, with counts.
- **A row** has the whole name, never cut, and a line under it: faint facts at the left, and at the right, in `warning`
  with an icon, what still needs the person. The selected row has a `secondary` tint and a 3px `secondary` bar at its
  left.
- **The details** have the name, a faint line of facts under it, and a box of two equal panes: the main one, and an
  aside with what explains it (the guide, the techniques). Headings in the panes are in the uppercase `tertiary` style.
- The list and each pane scroll on their own.
- **What can be done with the selected thing** is in the dialog's foot, not beside its name.

A dialog about one entry, such as a MITRE technique (`components/Dialogs/Mitre/MitreDialog.vue`), has the details without
the list: the facts line and the box of two panes, the main one wider (3 to 2). It is at most 1000px wide and keeps one
height for every entry.

### Choosing one out of many

Choosing from a long list, such as a class, a MITRE entry, a boundary, a model or a control, is a dialog on the shared
`components/Dialogs/General/ChooserDialog.vue`, with the look of list and details. It is at most 1160px wide and keeps
one height for every list. The host filters the rows and draws the details, whose head is `ChooserDetail.vue`.

- **Over the list** are the search, the filters (`FilterMultiSelect` with `searchable` and `block`), and the count: "249
  classes", or "22 of 249 classes" while something is left out, with a "Clear filters" link.
- **A filter by folder** (`ListPage/FolderFilter.vue`) takes one folder, which stands for the folders inside it too. Its
  menu is the folder tree, with a count for each folder and without the empty ones; while it is typed into, it shows
  whole paths.
- **A row** has the name and a faint line under it, which can end with one short fact at the right: "opened 45m ago". A
  model's other facts, as on its Browser tile (§8), are in the details only. A small grey badge marks what is in use: "Current", "Added". What
  cannot be chosen has one that says why: "This model".
- **Matches** come best first. What the platform finds similar follows under its own heading, "Similar", and is never
  selected for the person.
- **The keyboard:** focus starts in the search. The arrows move the selection, Enter in the search chooses, and Esc
  clears the search, then closes. A double click on a row chooses too.
- **The foot** has Cancel and Select where one is chosen. Where several can be, the dialog stays open, with Done and
  Add. The hint says why the main action is off: "Select a class", "Already added". What was added is taken
  back with Remove, beside its badge in the details: not on the main button, where a second click would undo the first.

**Picking a place** in the folder tree, to move something (`components/Dialogs/Browser/FolderSelectDialog.vue`), is one
list with every folder under the one it is in. The present place is marked "Here now" and cannot be picked; a click on
another only selects it, the hint gives its full path, and nothing moves before the main button.

### Foot

Every dialog that saves or confirms has a foot, under a top border. From left to right:

1. **What is done with the thing itself** (`start` slot), as labelled text buttons: Delete in `error`, then Add
   issue and Add risk.
2. **A faint hint**, while the main action is disabled, that says what it still needs: "Give it a name to save it",
   "No changes to save". With nothing at the left the hint takes that place; otherwise it stands before the buttons at
   the right.
3. **Revert** (`end` slot), as a labelled text button, only while there is something to take back.
4. **Cancel**, as a labelled text button.
5. **The main action**, as a labelled, **filled** button (`variant="flat"`) in `secondary`: Save, Create, Select, and so
   on.

The main action stays disabled until the form is complete, and never fails silently. The foot has no icon-only buttons.

**A dialog whose actions take effect at once,** such as an element's exposures or a control's countermeasures, has no
main action and no Cancel (`main-label=""`, `cancel-label=""`); Close in the title bar closes it.

- Its actions are in the `end` slot: the ways to somewhere else, and Customize, as text buttons, then the decisions,
  outlined.
- No decision is filled, so that the dialog does not lean towards one answer: Dispose and Affirm look the same. Review,
  on a stale decision, is outlined in `warning`.
- The hint says that nothing waits for a save: "Each decision is saved right away".

### Something that runs

The dialog of a running analysis (`components/Dialogs/Analysis/AnalysisFlowDialog.vue`) keeps one height. It is at most
760px wide.

- **A line under the title bar** says how the run stands, with a status mark (§1) and in words: "Working", "Paused: the
  analysis has a question for you", or "Failed: " and the reason.
- **A question** is in a tinted box over the messages, not in a dialog of its own. Its choices are all in view.
- **The foot** has Close, and a hint that the run goes on without the dialog. For a question it has Answer later and Send
  answer, after a failure Retry.

### Unsaved changes

A dirty dialog is persistent. Before it closes it asks through the shared `UnsavedChangesPrompt`:

- its title and text say what is unsaved: "Unsaved changes to this control";
- **Keep Editing** goes back, and so do Esc and Close; **Discard** closes without saving; **Save & Close** saves first,
  and closes only when everything was saved;
- when the edits cannot be saved, Save & Close is disabled and the prompt says why;
- `saveLabel` renames Save & Close where something else follows the save.

### Confirmations

Confirmations use the shared `ConfirmDeleteDialog`: the title bar, one question and the foot.

- **A delete** is filled `error`. Its title names the kind and its question names the thing: "Delete exposure", "Delete
  Weak encryption? This cannot be undone." For what leaves the model: "Delete Web server from the model? This cannot be
  undone."
- **A reversible action**, such as Unlink, is filled `secondary`.
- A dialog that needs more than a question, such as typing the model's name to delete it, keeps the same title bar and
  the same order of buttons.
- **What goes with it** is said in the question, with its count and in the person's words, not the database's: "Delete
  Old Server and the 12 components that use it?" A line in plain text under it, with a `warning` mark, says what else is
  lost, and another how to avoid that.

### The settings window

The editor's settings window is the same frame in a panel over the canvas, not a dialog:

- **Its title bar** is the header of an expansion panel, with the icon, the element's type and name, and the ●. In
  place of Close it has an icon that folds and unfolds the panel.
- **Its body** is a `flush` `DialogBody` with the tabs at its side. A tab with unsaved changes has a ● too.
- **Its foot** has no Cancel, because the window stays open. An element that was just added has Discard in place of
  Delete, and no Add issue or Add risk until it is saved.
- **Leaving** it for another element while it is dirty asks through the same prompt, with **Save & Continue**.
- The panel is solid `surface`, and its height does not change with the tab.

> **Known gap:** some dialogs have the look of the frame but still draw their own title bar and foot: the risk and issue
> dialogs, "Close duplicates", Data holdings and an element's holdings, and the report details dialog.

## 5. Controls

### Buttons

Buttons take `secondary` and come in three variants:

| Variant | Use |
|---|---|
| **filled** (`variant="flat"`) | The one main action of a dialog (§4) or a page, such as Home's New model |
| **outlined** (`variant="outlined"`) | Other boxed actions: an action in an empty or failed state, "New risk" in a page toolbar, Home's Open model and Browse |
| **text** (`variant="text"`) | Inline and link-style actions: "Show all", "Try again" |

- `tonal` and `elevated` are retired for buttons. `tonal` is still allowed for chips.
- An add button in a tab or a list is outlined and labelled: "Add control", "New exposure", "Add class".
- **A mark that is on or off** is an outlined button with an icon and a label, such as the General tab's "Crown jewel".
  While it is on, its icon is filled, the button has a light tint, and `aria-pressed` says so.

**Text case:**

- **Capitals** for every button with a box or a fill: filled and outlined buttons, and segmented options. This is
  the md2 blueprint's default, so do not add `text-none` to them.
- **Normal case** for link-style actions, which are bare text in a sentence or a row: "Show all", "Try again",
  "Unlink", "Close risk". They are `secondary`, underlined on hover, and `text-none`.

**Delete in a row** is a link-style "Delete" in `error`. Its confirmation uses the filled `error` button (§4).

### Icon buttons

- `variant="text" size="small"`; with `density="comfortable"` where several stand side by side, or one sits on
  something clickable, so that each has room around it.
- Always with a tooltip, and the same text as `aria-label`.

### One-of choices

Status, group by, link vs new, class or model: use the shared `SegmentedControl`.

- 30px high, uppercase;
- the selected option is a `secondary` tint with an inset outline;
- an option can have an `icon`, and `disabled` turns off the whole control.

### The class box

What defines an element, its class or the model it stands for, is in a box
(`components/DataFlow/ClassPicker/DefinitionBox.vue`): a thin border with an 8px radius on a faint tint, filling the
height of its column.

- **Filled in**, it has the name, a faint line with the category and the module, and the description, which scrolls.
- **Empty, or while the class is being changed**, it holds the search, with the list always under it. An element without
  a model has "Choose a model" there instead.
- **At its foot** are small text buttons for what can be done: "Change", "Remove", "Open", "Browse all classes".
- **Over it** is a `SegmentedControl`, Class or Model, where both are possible; otherwise the heading "Class".

The Zoning tab's approved channels are in the same box: a heading with the count and an add button, over rows that
scroll. With no rows, a line of text and an outlined add button stand in the middle.

### Filters

- Compact selects and the search box are 30px high, `0.8125rem`.
- The search box is a plain field with a 1px border.
- Active filters are pill chips (12px radius) that use the selected tint.
- "Clear filters" is a text button in `secondary`.

### Section band

The band of a side panel:

- 30px minimum height, an `on-surface` 0.04 tint and a bottom border;
- the title in the uppercase `tertiary` style;
- a collapse button before the title, and the panel's own buttons after it (the risk matrix has an information button).

A lighter card-label form exists for content without controls, as in the editor's holdings dialog: a `6px 12px`
label over a bordered card with an 8px radius, and no buttons.

### Focus

A 2px solid `on-surface` outline with a 2px offset, on every custom control.

## 6. Tables

There are three table forms. Not every list is a table.

### The native table

For a page-sized list, such as the Risks page, the Issues list and Modules' orphaned classes (one table, grouped by
kind).

- **Sizing:** sized by its content. The main text column takes what the others leave (`width: 100%; max-width: 0`,
  with a `16ch` floor).
- **Header:** sticky, weight 500, on the solid page `background` (§3), with a bottom border. Sortable headings are buttons, with an
  arrow on the sorted column and `aria-sort`.
- **Rows:**
  - thin bottom borders and a hover tint;
  - the row's identifier (a ref) is the link: `secondary` at 500, underlined on hover;
  - long text is cut by the shared `DescriptionCell`, which carries a tooltip.
- **Groups:** one `tbody` per group, so the columns line up. The group row is tinted, with a drawn caret, the name at
  500 and a faint count at the end.
- **Expandable rows:** a chevron column. The detail opens in a full-width cell with the 0.025 tint and `12px 16px`
  padding.

### The paged table

For a list inside a fixed-height pane, such as the settings window's Data, Controls and Exposures tabs, and the control
dialog's Classes and Countermeasures tabs. They use `v-data-table`, with the shared styles
`components/DataFlow/SettingsTabs/settingsTable.css` and `nameLink.css`:

- fixed layout;
- 40px rows, one line each;
- a toolbar at least 46px high, with the labelled add button at its right end;
- **the name is the link that opens the item**, so a row has no edit button: `secondary` at 500, underlined on hover and
  focus. A name that cannot be opened yet is plain text with a small chip that says why, such as "Not saved" on a class
  added to a control;
- the shared pager, `SettingsTablePager.vue`.

### The whole table

For a list shown whole inside a fixed-height pane, without a pager: the Attributes tab of the settings window and of the
Data dialog, with a row for each category of questions, and the Zoning overview, with a row for each boundary. They use
`v-table` with a fixed layout and a fixed header, so only the rows scroll. The name in a row is the link.

Where the cells are edited in place, as in the Zoning overview:

- a field reads as plain text until its row is hovered or the field has focus;
- a value the row does not hold itself, such as an inherited zone, is in italics;
- a value that needs a dialog of its own, such as the channels, is a link: the count, or "Add" when there is none;
- a row with unsaved changes has a 3px `warning` bar at its left, as in Data holdings, and the foot counts the changes;
- nothing is stored before Save (§4).

### Lists that stay lists

Lists for choosing or browsing, not comparing, are not tables:

- the Browser tiles;
- Home's short lists;
- search results;
- the pick lists in dialogs.

The Modules configuration list is plain rows in one bordered box, in two groups: the modules with settings, which
unfold to their form, and below them those without, which do not unfold.

## 7. States and feedback

- **Loading:** skeleton loaders in the shape of the content.
- **Empty, filtered-empty, failed, forbidden:**
  - centred in the part they replace;
  - a 48px icon (`error` only for failed);
  - one `text-body-large` line, and an optional faint `text-body-small` hint;
  - one outlined `secondary` action.
- **No `info` notices.** A notice such as "No item selected." is the empty state above.
- **Hints in dialogs** are neutral notes with no tint.
- **Notes under the toolbar** (refresh failed, rows hidden by filters, list truncated): faint text with a text
  button, in one wrapping row.
- **Results:**
  - a snackbar with an 8-second timeout;
  - success messages carry no colour (§1);
  - snackbar actions are text buttons (Undo, Reload) with no colour of their own;
  - an error inside a dialog scrolls into view.

A page's plain messages go through `composables/useSnackbar.ts`, with the snackbar keyed on its `seq`, so that each
message gets its own 8 seconds. A page whose messages carry an action (Risks, Issues) keeps its own state, keyed the
same way.

> **Known gap:** the analysis results page still times out after 5 seconds.

## 8. Exceptions and judgement calls

- **Add issue and Add risk** are labelled text buttons, built alike, and side by side where a place has both.
  - Each gives its count, of unfinished issues or open risks, in words, in its tooltip and accessible name. Never as a
    badge: "Add risk · 2" would read as adding two.
- **The Browser** shows Folders, Models and Controls as titled sections in one scrolling box.
  - Tiles are neutral: a thin border, the icon in `tertiary`, the name, and one line of facts under it. Only hover
    tints them, in `secondary`.
  - Every tile has the same width and height. The name takes one line, and facts that do not fit are left out whole,
    the last ones first. The tooltip has the full name, the description and every fact in full.
  - The facts (`components/Browser/FactsLine.vue`), at `0.75rem`: a model's unfinished issues, open risks and when the user last opened it; what a folder
    holds; a control's class.
  - Only the count of critical, or else high, issues takes a colour, always with the word. Risks have no level, so
    their count has no colour.
  - A model without issues or risks says nothing about them, and neither does a count that could not be read: "0
    issues" would read as "safe".
  - Edit, move and delete folder are icon buttons beside the folder path, shown only inside a folder. Everything that
    creates is in one outlined New menu.
  - An empty or failed section is one line with its outlined button, not the centred block of §7: three blocks would
    fill the page.
- **Modules' Operations tab** shows one part at a time. A segmented control with counts switches between Module health,
  Orphaned classes, Identity events and Identity migration. The warning about class ids stays above it.
- **Home** is the one page without a shell, because it is a launch page.
  - It keeps its hero banner and may scroll.
  - Its cards take the 85% fill with a thin border, and no `opacity-*`.
  - "Your workspace" has no frame; its label and counts stay.
  - New model is filled; Open model and Browse are outlined.
  - With no models yet, one card invites to create the first: a filled New model and an outlined Import.
