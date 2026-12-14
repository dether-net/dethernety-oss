# Element Settings Window

## Table of Contents
- [Overview](#overview)
- [Tabs](#tabs)
- [The shared table layout](#the-shared-table-layout)
- [The Data tab](#the-data-tab)
- [The Controls tab](#the-controls-tab)
- [The Exposures tab](#the-exposures-tab)
- [The holding views](#the-holding-views)
- [Testing](#testing)

## Overview

The settings window is the panel below the canvas where an element's details are read and edited: its General settings, zoning, attributes, data items, controls and exposures. This page describes how dt-ui builds it. It covers the three tables (Data, Controls and Exposures) in most detail, and the two holding views: the expanded view, which a module's link fields add, and Data holdings, which every model has.

**Terms.**
- A **holder** is a component of type store, process or external entity, or a security boundary.
- A **holding** is one holder–data-item link, the `HANDLES` relationship from the holder to the data item.
- A module can declare **link fields** on a holding. The UI calls their values **holding details**.
- **Data holdings** is the view of every holding of a model.

The platform side of the values is in [Link Values](../../backend/LLD/LINK_VALUES.md). The contract a module declares the fields with is in [DTModule Interface → Link fields](../../modules/DT_MODULE_INTERFACE.md#link-fields).

**Sources** (under `apps/dt-ui/src/`):

| Area | Files |
|------|-------|
| The window | `components/DataFlow/SettingsWindow.vue` |
| The tabs | `components/DataFlow/SettingsTabs/`: `SettingsDataTab.vue`, `SettingsControlsTab.vue`, `SettingsExposuresTab.vue`, `SettingsTablePager.vue`, `DescriptionCell.vue`, `settingsTable.css`, `LinkValueCell.vue`, `LinkGapCount.vue` |
| Exposures | `components/DataFlow/ExposuresPanel.vue`, `components/Dialogs/DataFlow/ExposuresDialog.vue` |
| A data item | `components/Dialogs/DataFlow/DataItemEditor.vue`, `DataDialog.vue`, `DataItemHolders.vue`, `ConfirmUnlinkDataDialog.vue` |
| The holding views | `components/Dialogs/DataFlow/LinkValuesDialog.vue`, `components/DataFlow/LinkValuesOverviewDialog.vue`, `LinkValuesOverview.vue`, `LinkHintsTable.vue`, `LinkValueDetail.vue`, `components/Dialogs/Model/LinkValuesReview.vue`, `composables/useHoldings.ts`, `stores/linkValuesStore.ts` |
| The editor around them | `components/DataFlow/DataFlowBackground.vue` (the rail's Data holdings button), `components/DataFlow/DataFlow.vue` (the bar that offers the way back to Data holdings) |

## Tabs

| Tab | Value (`&tab=`) | Shown for |
|-----|-----------------|-----------|
| General | `general` | Every element |
| Zoning | `zoning` | A boundary other than the default one |
| Attributes | `attributes` | Every element |
| Data | `data` | Every element |
| Controls | `controls` | Every element |
| Exposures | `exposures` | Every element |

A link into the editor can name the tab (see [Frontend Architecture](../FRONTEND_ARCHITECTURE.md)). The tab labels carry counts:
- **Data** shows `LinkGapCount`, the same count as the tab's `<n> not recorded` button (`gapItemIds`): ticked items with a holding detail not recorded or incomplete, on a holder type where that counts as a gap. It is not the wider count of the expanded view's Not recorded filter. It is not interactive; the button in the tab is the way in.
- **Exposures** shows the stale and pending badges.

A dot marks a tab with unsaved changes. The Controls and Exposures tabs are also reused inside a data item's Data dialog, for the item's own controls and exposures.

## The shared table layout

The Data, Controls and Exposures tabs lay their tables out the same way. The pieces are shared, not copied:

| Piece | Source | What it does |
|-------|--------|--------------|
| Layout | `settingsTable.css`, included by each tab as a scoped style | The tab is 300 px high. A toolbar sits above the table, and only the table's rows scroll; the column headers and the pager stay in view. Where a tab has an expanded view, its button sits in a column of its own beside the table, so it never covers a column. Cells are padded 8 px (the select cell 4 px) and rows are 40 px high |
| Pager | `SettingsTablePager.vue`, in the table's `#bottom` slot | **Items per page** (5, 10, 25, 50, All), the range shown (for example *1–5 of 12*), and Previous and Next. A page size change goes back to page 1. A page past the last one is pulled back, also when a tab shows its table again after no element was selected |
| Description | `DescriptionCell.vue` | One line, cut with an ellipsis, with the whole text in a tooltip that wraps at 400 px |

**The common rules:**
- **One row is one line.** The tables use fixed column widths, with Description taking whatever room is left, and nothing scrolls sideways. Long text is cut, with the whole text in a tooltip.
- **The name opens the item.** It is a native button styled as a link and named `Edit <name>` or `Open <name>`. There are no per-row action buttons.
- **The toolbar's add button comes first, then the expanded view's button.** Both are 40 px round buttons in the secondary colour: the add button outlined, the expand button text-only.

## The Data tab

`SettingsDataTab.vue` lists the model's data items and ticks those the element holds.

- **Toolbar:**
  - a search over name, description and class;
  - **Show**: All, Related (the default) or Own;
  - the `<n> not recorded` button, when a module contributes link fields and there are gaps;
  - **New data item**.
- **Columns:**
  - the tick;
  - **Name**, which opens the item;
  - **Description**;
  - **Class**: a chip, or *No class*;
  - one column for each link field a loaded module shows as a column.
- **Ticking an item** links it to the element and saves at once. **Unticking** asks first (see [Unticking and deleting](#unticking-and-deleting)).

### Link columns

When a loaded module contributes link fields, each field it lists in `columns` becomes a read-only column:
- **On a holder.** Columns appear on a holder only. A data flow gets none.
- **The heading** is the field's title, and its tooltip is `<label> › <title>`.
- **The cells** (`LinkValueCell.vue`). Only a ticked item has a cell. A cell is a button that opens the expanded view on its item, and it shows one of:
  - the value's short label;
  - **Not recorded**, ringed in the warning colour (`link-cell--ring`), when the holder's type is one where the field's gap counts;
  - **Not recorded** with a dashed neutral border (`link-cell--dashed`) on any other holder. The module's optional hint (or *Nothing recorded*) is its tooltip, and a screen reader hears *Not recorded, optional*. The border comes out of the padding, so the cell keeps its size. The two states read the same and differ by the line, not by colour alone;
  - a value with the module's note under it, when the value counts as incomplete.
- **The not-recorded button.** `<n> not recorded` counts the ticked items whose value is not recorded or incomplete, on a holder type where that counts as a gap, and its tooltip says so. It opens the expanded view on its **Not recorded** filter, with focus in the first field not recorded.

  That filter is wider than the count: it lists every ticked item with a column not recorded or a value incomplete, on any holder type. So the filter can list more items than the button counts; an item whose value is only optional on this holder is marked *Not recorded, optional*.
- **The expand button.** *Open expanded view of holdings* opens the expanded view on all of the holder's items. It sits beside the table.

If the values cannot be read, the tab says *Holding details could not be read* and offers **Try again**.

### Opening an item

The item's name opens its **Data dialog** through `DataItemEditor.vue`, the one editor every view shares. The dialog opens on top of whatever view opened it, and focus goes back to the name, or the button, when it closes. The Data dialog holds:
- the item's own tabs: General, Attributes, Controls once the item exists, and Exposures;
- for an item that exists, its holders, read-only (`DataItemHolders.vue`): `Stored in: … · Within boundary: … · Handled by: … (process), … (external entity)`. The line sits above the tab pane, in the right-hand column, so it shows on every tab and no field scrolls it out of sight. It is capped at about three lines (`.data-holders-top`, `max-height: 4rem`); a longer list scrolls inside it, so the dialog never grows. Where the opener can show Data holdings (the Data holdings dialog, and a holder's Data tab), a holder's name closes the dialog, asking first about unsaved changes, and shows that holding in Data holdings, grouped by item. From a holder's Data tab, `SettingsWindow.vue` (`onOpenHoldings`) first asks about its own unsaved changes;
- the issue action;
- **Delete**.

Closing it with unsaved changes asks *Discard unsaved changes?*, with **Discard** and **Keep Editing**. The element's settings window asks the same when another element is selected, and so do the exposure, control and countermeasure dialogs on close.

### Unticking and deleting

Both ask first, in `ConfirmUnlinkDataDialog.vue`, which reads the holding details it would delete:

| Action | Title | What it lists | Confirm button |
|--------|-------|---------------|----------------|
| Untick one or more items | *Remove data item* / *Remove data items* | Every item being removed, and the holding details on this element that go with them | **Remove**, or **Remove and delete values** when values go |
| **Delete** in the Data dialog | *Delete data item* | The holding details on every element that holds the item | **Delete**, or **Delete item and values** when values go |

The dialog opens with focus on **Cancel**. While it is open, the row's box stays ticked: the tab draws each box from the element's list, not from Vuetify's own box state, so it clears only when **Remove** changes the list, and **Cancel** leaves it ticked. While it reads, the confirm button is disabled. If the read fails, it says *Holding details could not be checked* and treats the removal as deleting values. After a delete, focus goes to the next row's name, else the previous one, else **New data item**.

## The Controls tab

`SettingsControlsTab.vue`:

- **Add controls** (the shield-plus button) opens the control picker, where new controls can also be created.
- **The columns:**
  - the tick, which assigns a control and saves at once;
  - **Name**, which opens the control's dialog;
  - **Description**;
  - **Classes**: *No class*, the one class's name, or `<n> classes`, with every name in the tooltip, one per line. A count can take focus, and a screen reader hears every name.
- Unticking a control asks first. As on the Data tab, the box is drawn from the element's list, so it stays ticked while the question is open and after **Cancel**.

## The Exposures tab

`SettingsExposuresTab.vue` hosts `ExposuresPanel.vue`:

- **New exposure** (+) comes first, then **Open expanded view** in its own column.
- **Name** shows the provenance icon, the name and its lifecycle badge on one line. A pending exposure has no badge.
- **Opening an exposure.** The name opens the expanded view, `Exposures of <element>`, on that exposure, and focus comes back to the name when it closes. The expanded view holds every action on an exposure: affirm, dispose, review, customize, edit, delete and the issue action.
- **Technique** shows the first technique's id, then `+<n>` for the rest:
  - **The first id** opens the ATT&CK technique's dialog. An ATLAS id links to atlas.mitre.org in a new tab instead.
  - **The `+<n>` button,** named `<n> more techniques`, opens a list of every technique with its id and title, and each opens as the first id does.
  - **The line's tooltip** lists every technique with its title, one per line. Keyboard focus in the line opens it too; a mouse user's focus does not. It stays closed while the list is open.
  - **After the dialog closes,** focus goes back to the id or the `+<n>` that opened it.
- **Unlinked references.** An exposure whose class references could not be linked shows a small *unlinked* badge after its techniques.

## The holding views

Both views edit holding details when a loaded module records them. They share the detail pane (`LinkValueDetail.vue`), and they read and write through `linkValuesStore.ts` and `DtLinkValues`.

**The views reach the backend only through the stores.** A view, `LinkHintsTable.vue` and `DataItemHolders.vue` issue no request of their own: values go through `linkValuesStore.ts` (`DtLinkValues`), and a link or unlink goes through `flowStore.updateNode`.

### The holdings in the store

`linkValuesStore.ts` reads who holds each data item from the flow store alone: its nodes, its flows, the items each node lists, and the items' classification. It hands them to dt-core's pure reader `readHoldings` (see [Holdings Reader](../../dt-core/HOLDINGS.md)). It never reads the link values for this, so a new link shows at once, with or without a module and before any values read.

| Member | Kind | What it gives |
|--------|------|---------------|
| `holdingsReady` | getter | `false` while a model loads, or while a node is still being created under a temporary id |
| `holdersOfItem`, `holderListOf` | getters | An item's holders; the second grouped as the item's dialog lists them (`Stored in`, `Within boundary`, `Handled by`) |
| `flowsOfLink` | getter | The flows carrying an item into and out of one holder; none for a boundary |
| `hintRows`, `hintCount` | getters | The Not linked view's rows: flow ends that send or receive an item they hold no link to, and how many |
| `flowsWithoutItems` | getter | Flows with a counted end that carry no data item |
| `classificationOf`, `compareItems` | getters | An item's classification text, and the order by it (`compareByClassification`) |
| `recordsValues` | getter | Whether a loaded module records anything on the holdings: a link column or an item field |
| `zoneOf` | getter | The zone label of a holder: the effective zone of the holder itself when it is a boundary, else of its parent boundary (`resolveEffectiveZone` over `flowStore.boundaryById`). Three outcomes: the zone's name when a boundary up the chain has a zone set; `Not set (Internal)`, the tier such an element counts as, when every boundary up the chain was read and none has one (a looping chain included); `Unknown` when a boundary up the chain is not in the loaded model, as after a boundary delete whose move-out failed, until the model is loaded again |
| `linkHints(pairs)` | action | Links each holder to its items: one `updateNode` per holder, each awaited before the next. Saved at once, outside Save; the pairs linked are kept for `undoLinked` |
| `undoLinked()` | action | Takes back the last `linkHints`. It reads the values first (the model's, or each holder's again), then unlinks only the pairs still linked with no value from any module. When that read fails, it unlinks nothing |

`holdersOfItem`, `holderListOf`, `flowsOfLink`, `hintRows` and `flowsWithoutItems` return nothing until `holdingsReady`.

### The expanded view (Holdings of a holder)

`LinkValuesDialog.vue` edits one holder's holding details, under the title `Holdings of <holder>`. It opens from a link cell, the not-recorded button, the expand button, or a link from a module page (see [Module System → Editor links](./MODULE_SYSTEM.md#editor-links)).

- **The list** is headed `Data items <holder> holds`, with the filters **All** and **Not recorded**, each with its count. Each item carries marks: changed, not saved, values disagree, *Not recorded* (ringed, where it is a gap) and *Not recorded, optional*.
- **The detail pane** shows the selected item's form, one section per contributing module, with the module's guide beside each field.
- **Edits are buffered.** Nothing is saved until **Save**, and **Revert** takes back what is unsaved.
  - Save sends only the changed keys of the changed holdings, through `DtLinkValues.setLinkValues`.
  - The platform writes a request all or nothing, so when some holdings are refused, the client sends the rest again without them (see [GraphQL Operations → DtLinkValues](../../dt-core/GRAPHQL_OPERATIONS.md#dtlinkvalues)).
  - The rest are then written, and the refused fields are marked with the reason.
- **Closing while dirty asks first,** with **Save & Close**, **Discard** and **Keep Editing**. A clean view closes at once.
- **Values that disagree.** One holder and one data item can be joined by more than one link, and the links can disagree. The field then says `Recorded differently in <n> places; showing the weakest`, with a `Make them all <value>` button for each recorded value. A choice says `All will be set to <value> when you save`, and Save writes it to every link.
- **A data item's own fields.** When a module declares `holdingFields`, the pane shows the item's own fields read-only, with **Edit on the item**. That opens the item's Data dialog on top of the view, and focus comes back to the button. An item with no class asks to be classified first.
- **A way back.** When a module page opened the view with a way back, a Back control sits left of Close and says where it goes.

### Data holdings

`LinkValuesOverviewDialog.vue` and `LinkValuesOverview.vue` show every holding of the model in one dialog, titled `Data holdings · <model>`. They open from the **Data holdings** button on the editor's left rail (`DataFlowBackground.vue`). The button is shown for every model, with or without a module that records values.

- **Without a module that records values** (`recordsValues` false), `useHoldings.ts` shows the view from the model alone, without waiting for the values read; there is no "not available" landing. The controls that need a module are hidden: the two **Not recorded** chips, the ticks, the bulk bar, **Save** and **Revert**. The footer counts `<n> linked` and the holders.
- **Linked and Not linked.** A switch, each side with a neutral count, shows the holdings (`LinkValuesOverview.vue`) or the flow ends linked to none of the items they carry (`LinkHintsTable.vue`). The user guide describes both: [Review and set holdings across the model](../../../user/data-items/DATA_HOLDINGS.md).
- **One row per holding.** **Group by** switches between **Holder** and **Data item**. Holders are listed store, boundary, process, external entity. A **Classification** column sits left of every module's columns; grouped by item, the classification is on the item's group heading instead, and item groups sort by it. Grouped by holder, the rows within each holder sort by it too (`compareItems`). A row's flows read `<n> in · <n> out`, with the flow names in the detail pane. Each field's column is headed by its module above its title.
- **Filters:**
  - a search over item and holder names and regulatory flags;
  - **Sensitivity** and **Credentials**;
  - **Not recorded** (the gaps, with a module), with a solid ring in the warning colour (`mlv-ring`) and its count;
  - **Not recorded, optional** (with a module): the rows not recorded that are not gaps, the cells with the dashed border. Its ring is dashed and neutral (`mlv-dash-ring`), and it shows its count. It is shown above zero or while pressed. With **Not recorded** it is an OR: with both pressed, a row of either kind matches; the two sets never overlap. `HoldingsView.notRecordedOptional` carries it to a holder's Data tab and back;
  - **Values disagree** and **Not saved**, each with its count;
  - one chip per holder type;
  - a value select per column.

  **Clear filters** clears them all.
- **Nothing linked.** The Linked view shows an empty state instead of the table, with a line into Not linked when flows carry items, and a note on what the platform cannot infer (backups, replicas, snapshots, log stores, caches filled out of band).
- **Groups** start collapsed above 50 holdings. A filter opens the groups where it finds a match. One button works on every group: it reads **Expand all** while any group is collapsed, and **Collapse all** otherwise.
- **Editing:**
  - A cell opens the shared detail pane on its holding.
  - Grouped by data item, an item's own fields are edited once, under its group head.
  - Edits are buffered, and **Revert** asks before it takes back more than one holding.
- **Saving goes through a review.** **Save** opens `LinkValuesReview.vue`, titled `Save <n> holdings (<m> changes)?`.
  - It lists every change, grouped by field and by what it changes from and to, with **Keep current** on each line to take one change back.
  - Its **Save** writes them, and **Back** returns to the table.
  - Closing the dialog while dirty asks first, with **Review and save…**, **Discard** and **Keep Editing**.
- **Set for ticked:**
  - Tick rows, or a whole group from its header, or `Tick all <n> matching`.
  - **Set for ticked** sets one value on all of them, and says how many existing values it will replace, values that disagree included.
  - Its value list offers **Not recorded (clear the value)**, which clears the field.
  - After a Set, **Undo** is offered until the next edit. It shares one undo slot with the Not linked view's **Undo linking n**: a Set's undo replaces a Link's, and a Link's replaces a Set's.
- **A holder's name** opens that holder's Data tab and closes the dialog, taking the view's grouping and filters along. A bar at the top right (`DataFlow.vue`) reads *Opened from Data holdings* and offers **Back to Data holdings**, which opens the dialog again as it was.
- **An item's name** (its group head grouped by item, the row's name grouped by holder) opens the item's Data dialog through `DataItemEditor.vue`, over the view, which stays open with its edits, grouping and filters. When the dialog closes, focus goes back to the name that opened it, else to **Edit on the item** in the pane (`focusEditItem`). The Not linked view's names are plain text.

## Testing

The tabs' specs mount them with the stubs in `apps/dt-ui/src/components/DataFlow/__tests__/linkValuesHarness.ts`. The test build loads no Vuetify, so:
- `VDataTableStub` renders the `#top`, `#item.<key>`, `#header.<key>` and `#bottom` slots;
- `VTooltipStub` shows its text as `data-tooltip`;
- a spec that drives a menu also mounts `VMenuStub`.

The Controls, Exposures and pager specs are under `apps/dt-ui/src/components/DataFlow/SettingsTabs/__tests__/`. The Data tab's spec is `apps/dt-ui/src/components/DataFlow/__tests__/SettingsDataTab.linkValues.test.ts`.
