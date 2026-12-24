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

> **Known gap:** about 25 files outside the Risks page and the risk dialog still use `success`: snackbars,
> Save buttons, and health and status marks.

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

Success messages carry no colour.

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
> from the shared segmented control.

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

- **Card:** `v-card class="pa-0 ma-0 rounded-lg overflow-hidden"`.
- **Title banner:**
  - `v-sheet color="primary" class="pa-2"`;
  - the dialog's icon at `size="small"` in `tertiary`, then the title in `text-body-large`;
  - a warning-coloured ● when there are unsaved changes;
  - the close button: `icon="mdi-close" color="foreground" variant="text" size="medium"`.
- **Body:** `px-4 py-3`.
- **Dialogs with sections** (the data dialog): vertical `v-tabs` in `secondary` with a prepend icon per tab, beside
  a content pane with `elevation-3`. The pane has one fixed height, from a single `clamp()`, so switching tabs never
  resizes the dialog.
- **Unsaved changes:** a dirty dialog is persistent. It asks through the shared unsaved-changes prompt before it
  closes.

### Footer

Every dialog that saves or confirms has the same footer:

- a top border;
- on the left, while the main action is disabled, a faint hint that says what Save still needs;
- on the left, **Revert** as a labelled text button, where a dialog has it;
- on the right, **Cancel** as a labelled text button;
- then the main action as a labelled, **filled** button (`variant="flat"`) in `secondary`: Save, Create, Link, and
  so on;
- the main action stays disabled until the form is complete, and never fails silently;
- no icon-only footer buttons.

### Confirmations

Confirmations use the shared `ConfirmDeleteDialog`, with its labelled buttons and the same footer:

- a delete's main action is filled `error`;
- a reversible action, such as unlink, is filled `secondary`.

> **Known gap:** the data dialog has no unsaved-changes dot yet, and its Save and Revert are still icon-only.

## 5. Controls

### Buttons

Buttons take `secondary` and come in three variants:

| Variant | Use |
|---|---|
| **filled** (`variant="flat"`) | The one main action of a dialog (§4) or a page, such as Home's New model |
| **outlined** (`variant="outlined"`) | Other boxed actions: an action in an empty or failed state, "New risk" in a page toolbar, Home's Open model and Browse |
| **text** (`variant="text"`) | Inline and link-style actions: "Show all", "Try again" |

- `tonal` and `elevated` are retired for buttons. `tonal` is still allowed for chips.
- The editor's round raised buttons are the one exception; see §8.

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

Status, group by, link vs new: use the shared `SegmentedControl`.

- 30px high, uppercase;
- the selected option is a `secondary` tint with an inset outline.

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

There are two table forms. Not every list is a table.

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

For a list inside a fixed-height pane, such as the editor's settings tabs. They use `v-data-table` with:

- fixed layout;
- 40px rows;
- a toolbar at least 46px high;
- the shared pager (`components/DataFlow/SettingsTabs/settingsTable.css`).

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

> **Known gap:** the editor, the analysis results page and most dialogs still time out after 2.5 to 6 seconds.

## 8. Exceptions and judgement calls

- **The editor's round raised buttons.** The element actions (add issue, add risk, save, delete) are raised, round,
  outlined icon buttons.
  - Each one has a tooltip and an `aria-label`.
  - Add risk is built like the add-issue control it sits beside.
  - Add risk gives its count of open risks in words, in its tooltip and accessible name. Never as a badge: "Add
    risk · 2" would read as adding two.
- **Round buttons stay in the editor.** Everywhere else the button rules in §5 apply.
- **The Browser** shows Folders, Models and Controls as titled sections in one scrolling box.
  - Tiles are neutral: a thin border, the icon in `tertiary`, the name, and one line of facts under it. Only hover
    tints them, in `secondary`.
  - Every tile has the same width and height. The name takes one line, and facts that do not fit are left out whole,
    the last ones first. The tooltip has the full name, the description and every fact in full.
  - The facts, at `0.75rem`: a model's unfinished issues, open risks and when the user last opened it; what a folder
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
  Orphaned classes, Identity events and Identity migration. The blocked-install warning stays above it.
- **Home** is the one page without a shell, because it is a launch page.
  - It keeps its hero banner and may scroll.
  - Its cards take the 85% fill with a thin border, and no `opacity-*`.
  - "Your workspace" has no frame; its label and counts stay.
  - New model is filled; Open model and Browse are outlined.
  - With no models yet, one card invites to create the first: a filled New model and an outlined Import.
