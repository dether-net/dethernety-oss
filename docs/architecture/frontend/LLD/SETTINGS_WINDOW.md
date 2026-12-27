# Element Settings Window

## Table of Contents
- [Overview](#overview)
- [Tabs](#tabs)
- [The General tab](#the-general-tab)
- [The Zoning tab](#the-zoning-tab)
- [The shared table layout](#the-shared-table-layout)
- [The Attributes tab](#the-attributes-tab)
- [The Data tab](#the-data-tab)
- [The Controls tab](#the-controls-tab)
- [The Exposures tab](#the-exposures-tab)
- [A data item's secrecy](#a-data-items-secrecy)
- [A flow's connection answers](#a-flows-connection-answers)
- [The holding views](#the-holding-views)
- [Testing](#testing)

## Overview

The settings window is the panel over the lower part of the canvas where an element's details are read and edited: its General settings, zoning, attributes, data items, controls and exposures. This page describes how dt-ui builds it. It covers the three tables (Data, Controls and Exposures) in most detail, and the two holding views: the expanded view of one holder, which a module's link fields add, and Data holdings, the view of every holding, which every model has.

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
| The tabs | `components/DataFlow/SettingsTabs/`: `SettingsGeneralTab.vue`, `SettingsZoningTab.vue`, `SettingsAttributesTab.vue`, `SettingsDataTab.vue`, `SettingsControlsTab.vue`, `SettingsExposuresTab.vue`, `SettingsTablePager.vue`, `DescriptionCell.vue`, `settingsTable.css`, `nameLink.css`, `LinkValueCell.vue`, `LinkGapCount.vue`, `FlowAnswersOffer.vue` |
| The class or model | `components/DataFlow/ClassPicker/`: `ClassPicker.vue`, `ClassPickerInline.vue` (the search and its list), `DefinitionBox.vue`, `ClassChooserDialog.vue`; `components/Dialogs/DataFlow/ConfirmClassOrModelChangeDialog.vue`, `utils/bindingChangeFeedback.ts` |
| Connection answers | `stores/flowAnswersStore.ts`, `utils/connectionAnswers.ts`, `components/DataFlow/ItemFlows.vue` |
| Attributes | `components/DataFlow/AttributesDialog.vue`, `AttributesForm.vue` (the questions of one category, inside the dialog), `attributeRenderers.ts`, `composables/useAttributeCategories.ts` |
| Exposures | `components/DataFlow/ExposuresPanel.vue`, `components/Dialogs/DataFlow/ExposuresDialog.vue`, `components/Disposition/FindingsView.vue`, `FindingNameCell.vue`, `TechniquesCell.vue` and `utils/findingRows.ts` (shared with a control's countermeasures), `components/DataFlow/masterDetail.css` (the layout it shares with the attributes dialog), `utils/notAssessed.ts`, `utils/mitreText.ts` |
| Fact guides | `components/DataFlow/FactGuide.vue`, `FactGuideMenu.vue`, `utils/guide.ts` |
| A data item | `components/Dialogs/DataFlow/DataItemEditor.vue`, `DataDialog.vue`, `DataItemHolders.vue`, `ConfirmUnlinkDataDialog.vue` |
| The holding views | `components/Dialogs/DataFlow/LinkValuesDialog.vue`, `components/DataFlow/LinkValuesOverviewDialog.vue`, `LinkValuesOverview.vue`, `LinkHintsTable.vue`, `LinkValueDetail.vue`, `HolderAnswersPane.vue`, `components/Dialogs/Model/LinkValuesReview.vue`, `composables/useHoldings.ts`, `stores/linkValuesStore.ts`, `utils/linkEdits.ts`, `utils/holderAnswers.ts`, `utils/linkLabels.ts` (the words a field and its values are shown by) |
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

**Height.** The tab area is 300 px high (`.settings-window`) and cuts off what is taller, so each tab scrolls inside it. General scrolls as a whole (`.settings-general`); in Zoning the fields and the channels scroll each by itself; the tables scroll their rows (see [The shared table layout](#the-shared-table-layout)).

A dot marks a tab with unsaved changes. The Attributes, Controls and Exposures tabs are also reused inside a data item's Data dialog, for the item's own attributes, controls and exposures.

**The zoning buffer.** The Zoning tab edits a buffer the window holds (`pendingZoning`), written on Save. When the [Zoning overview](../FRONTEND_ARCHITECTURE.md#boundary-zoning) saves the selected boundary, the window takes the stored zoning into the buffer (`takeStoredZoning`): all of it when the tab has nothing unsaved, else only the zone, the role and the channels the tab has not edited, so a later Save does not write the old ones back. A channel added, removed or given another reason elsewhere is taken over; one the tab itself has edited, added or removed stays as it is there (`withStoredChannels`). While the tab's own save runs, it takes nothing (`savingZoning`), so a save that fails keeps the tab's edits.
## The General tab

On the left are the name, the description and, for a component, the **Crown jewel** button, which saves at once. On the right is a box with what defines the element.

- **Class or model.** A component and a boundary have the `SegmentedControl` **Class** | **Model** over the box (`isFromClass`). It only changes what the box shows. A data flow has the heading **Class** instead, as a data item has in the Data dialog.
- **The class** is `ClassPicker.vue`. It shows the class the element has (`itemClass`), not one that was picked and is not saved yet, with **Change** and, where the host sets `removable`, **Remove**. The Data dialog does not set it.
- **The search** is `ClassPickerInline.vue`. With nothing typed, it lists what `matchClasses` suggests for the element's name and description, read again 800 ms after they change, then the recent classes. What is typed is searched for by itself: the name matches, then the vector matches under **Similar**. `type_match` results, which only have the right type, are under **Classes of this type**. Enter picks the first row only when it was found by its name.
- **The model** is a `DefinitionBox.vue` in the tab itself, with **Open**, **Change** and **Remove**, or **Choose a model**. A model is chosen in `ContentChooserDialog.vue`, which gets the model being edited as `ownModelId`, so that it cannot be picked.

**A change** is held in the tab (`pending`) until it is decided. An element with neither a class nor a model takes it at once; otherwise `ConfirmClassOrModelChangeDialog.vue` asks, with a `mode` for each case: `change`, `remove`, `link-model` and `remove-model`. A cancel leaves nothing behind. The window's `proceedWithClassChange` then writes it: an empty class or model, while the element has one, means it is to be taken away. While the search has focus, or a dialog of the picker is open, a save on leaving the name or the description waits until it is over.

## The Zoning tab

`SettingsZoningTab.vue`, for a boundary other than the default one, has the fields on the left and the approved channels on the right. Every edit goes to the window's [zoning buffer](#tabs) and is stored on Save.

- **Trust zone** is `BoundaryZoning/ZoneSelect.vue`, which the Zoning overview uses too. It always shows a zone: the boundary's own with a filled square; an inherited or default one in italics with a dashed square. The last choice, **Inherit from the parent**, takes the boundary's own zone away. The line under it says what the zone means, or *Inherited from* and the boundary's name, or *Not set, read as Internal*. The zone is resolved over the unsaved value.
- **Role** has a hint under each choice (`ROLE_HINT`), and **Business function** takes free text and offers the functions of the other boundaries, each with the boundaries that have it. One typed in another case takes the spelling used there. The words for zones and roles are in `utils/zoneColor.ts`.
- **Approved channels** is a `DefinitionBox.vue` with one row for each channel and direction: **To** or **From**, the other boundary, its zone pill, the reason, and a button that removes it. After a removal, focus goes to the row that takes its place, else to the add button. A boundary that is no longer in the model is named without a link.
- **The channel dialog** is `BoundaryPicker/ChannelDialog.vue`. A row's name opens it on that boundary (`openOn`, with `showApproved`); **Add** opens it on all boundaries.

## The shared table layout

The Data, Controls and Exposures tabs lay their tables out the same way. The pieces are shared, not copied:

| Piece | Source | What it does |
|-------|--------|--------------|
| Layout | `settingsTable.css`, included by each tab as a scoped style | The tab is 300 px high. A toolbar sits above the table, and only the table's rows scroll; the column headers and the pager stay in view. Where a tab has an expanded view, its button sits in a column of its own beside the table, so it never covers a column. Cells are padded 8 px (the select cell 4 px) and rows are 40 px high |
| Pager | `SettingsTablePager.vue`, in the table's `#bottom` slot | **Items per page** (5, 10, 25, 50, All), the range shown (for example *1–5 of 12*), and Previous and Next. A page size change goes back to page 1. A page past the last one is pulled back, also when a tab shows its table again after no element was selected |
| Description | `DescriptionCell.vue` | One line, cut with an ellipsis, with the whole text in a tooltip that wraps at 400 px |
| Name link | `nameLink.css`, included as a scoped style (the Exposures tab has it through `FindingNameCell.vue`) | The name as a link: `secondary` at weight 500, underlined on hover and focus, and always underlined in the light theme. It shrinks in its line, so what stands beside it always shows |

**The common rules:**
- **One row is one line.** The tables use fixed column widths, with Description taking whatever room is left, and nothing scrolls sideways. Long text is cut, with the whole text in a tooltip.
- **The name opens the item.** It is a native button styled as a link and named `Edit <name>` or `Open <name>`. There are no per-row action buttons.
- **The toolbar's add button comes first, then the expanded view's button.** Both take the secondary colour: the add button is outlined and labelled, the expand button is an icon button.

The Attributes tab uses the same style, with the differences described next.

**In the control dialog.** The Classes and Countermeasures tabs (`components/Dialogs/Control/ClassesTab.vue`, `CountermeasuresTab.vue`) use the same pieces, at 460 px high (`--settings-tab-height`) and with 10 rows a page. For the countermeasures, see [Finding Disposition Surface](../FRONTEND_ARCHITECTURE.md#7-finding-disposition-surface). In the Classes tab:
- **The name opens the class's attributes** only for a class the control is saved with (`savedIds`), because answers can be stored only for those. Any other class has a plain name with a **Not saved** chip. The name's tooltip gives the module and, on such a class, says to save the control first.
- **Remove class** is the one button on a row. `ControlDialog.vue` holds the list and asks first when the class has stored answers.
- **Focus** goes back to the name when the attributes dialog closes, to the remove button when the class stays, and to **Add class** when its row is gone.

## The Attributes tab

`SettingsAttributesTab.vue` is an overview: one row for each category of the class's questions. The questions are answered in the attributes dialog, `AttributesDialog.vue`. The settings window and the Data dialog both use the tab.

- **Toolbar:** `<class> · <n> of <total> answered`, and the **Open expanded view** button at its right end. The button has no column of its own here, and the table has no pager.
- **Columns:**
  - **Category** (250 px), a native button styled as a link;
  - **Answers**, one line of `<question>: <answer> · …`, cut with an ellipsis: *None yet* when nothing is answered, *Nothing to answer* when the category asks nothing;
  - **Not answered**, the count with a circle in the warning colour, or a dash.
- **A row's tooltip** lists each question with its answer or *Not answered*. It names twelve, then `and <n> more`. It opens after 400 ms under the mouse, or when the category's name has keyboard focus.
- **Opening the dialog.** A click anywhere on a row emits `open` with the category's index, and so does the category's name from the keyboard. The expand button emits it without one, and the dialog then opens at its first category.
- **In place of the table:** a skeleton while the class or the answers are read; a line when there is no class, or the class has no usable form; or the host's `notice`, when there is nothing to answer for. The settings window gives one when no element is selected, and the Data dialog for an item not created yet: *Save the data item first. Its attributes can be answered after that.*
- **When the stored answers could not be read,** the host says so in place of the table, with **Try again**: *Could not read the attributes of this element* in the settings window, *Could not read the attributes of this item* in the Data dialog. An open attributes dialog closes, and nothing is saved over the unread answers.

### The categories

`useAttributeCategories.ts` reads the categories, their questions and the counts from the class's form template. The tab and the dialog share it, so they agree.

- A template with no categories is one category, *Attributes*.
- A question that the layout's rules hide over the current answers is not counted. A category whose questions are all hidden is left out.
- An answer is given in the form's words: Yes or No, or the option's title. A password field says only *Answered*.

### The attributes dialog

`SettingsWindow.vue` mounts the dialog over the window, and `DataDialog.vue` over itself for a data item, from the same tab. `ControlDialog.vue` uses the same component for a control's class. The points below are the settings window's.

- **Where it opens** is the `start` prop: a `category`, or a question by its attribute's `key`, which takes focus (see [A question opened from a finding](#a-question-opened-from-a-finding)).
- **The guide follows the question** that takes focus or is clicked, by a control or by its name: its entry is marked and scrolls into view (`followInGuide`). The click is needed because Safari does not focus a clicked button. A click between the questions changes nothing.
- **The answers are a copy** of the window's, unsaved ones included. When the window's own are not saved yet (`unsaved`), the dialog's Save is on from the start.
- **Save** hands the answers to the window (`attributes:save`), which stores them with `saveAttributes`. It saves the attributes only, not the window's other tabs. The dialog stays open. A save that fails leaves the answers unsaved in the window, and the Attributes tab gets its dot.
- **On close,** focus goes back to the row or the button that opened it, else to the Attributes tab. A read of the answers that fails closes the dialog.

## The Data tab

`SettingsDataTab.vue` lists the model's data items and ticks those the element holds.

- **Toolbar:**
  - a search over name, description and class;
  - **Show**: All, Related (the default) or Own;
  - the `<n> not recorded` button, when a module contributes link fields and the holder has gaps;
  - **New data item**.
- **Columns:**
  - the tick;
  - **Name**, which opens the item;
  - **Description**;
  - **Class**: a chip, or *No class*;
  - on a holder, one column for each link field a loaded module lists in its contribution's `columns`.
- **Ticking an item** links it to the element and saves at once. **Unticking** asks first (see [Unticking and deleting](#unticking-and-deleting)).

### Link columns

When a loaded module contributes link fields, each field it lists in `columns` becomes a read-only column (`columnsFor`), in prefix order:
- **On a holder.** Columns appear on a holder only. A data flow gets none.
- **The heading** is the field's title, and its tooltip is `<label> › <title>`.
- **The cells** (`LinkValueCell.vue`). Only a ticked item has a cell. A cell is a button that opens the expanded view on its item, and it shows one of:
  - the value's short label;
  - **Not recorded**, ringed in the warning colour (`link-cell--ring`), when the holder's type is one of the contribution's `gapHolderTypes`;
  - **Not recorded** with a dashed neutral border (`link-cell--dashed`) on any other holder. The contribution's optional hint (or *Nothing recorded*) is its tooltip, and a screen reader hears *Not recorded, optional*. The border comes out of the padding, so the cell keeps its size. The two states read the same and differ by the line, not by colour alone;
  - a value with a note under it, when the value counts as incomplete (`incompleteWhen`). The note joins every note met under the column: each missing follow-up, and a follow-up answered with a value that is incomplete in itself (a follow-up is a field whose `showWhen` names the column, and that is no column of its own). It is ringed too on a holder type in `gapHolderTypes`.
- **The not-recorded button.** `<n> not recorded` counts the ticked items whose value is not recorded or incomplete, on a holder type where that counts as a gap, and its tooltip says so. It opens the expanded view on its **Not recorded** filter, with focus in the first field not recorded.

  That filter is wider than the count: it lists every ticked item with a column not recorded or a value incomplete, on any holder type. So the filter can list more items than the button counts; an item whose value is only optional on this holder is marked *Not recorded, optional*.
- **The expand button.** *Open expanded view of holdings* opens the expanded view on all of the holder's items. It sits beside the table.

If the values cannot be read, the tab says *Holding details could not be read* and offers **Try again**.

### Opening an item

The item's name opens its **Data dialog** through `DataItemEditor.vue`, the one editor every view shares. The dialog opens on top of whatever view opened it, and focus goes back to the name, or the button, when it closes. The Data dialog holds:
- the item's own tabs: General, Attributes, Controls once the item exists, and Exposures;
- for an item that exists, its holders, read-only (`DataItemHolders.vue`): `Stored in: … · Within boundary: … · Handled by: … (process), … (external entity)`. The line sits above the tab pane, in the right-hand column, so it shows on every tab and no field scrolls it out of sight. It is capped at about three lines (`.data-holders-top`, `max-height: 4rem`); a longer list scrolls inside it, so the dialog never grows. Where the opener can show Data holdings (the Data holdings dialog, and a holder's Data tab), a holder's name closes the dialog, asking first about unsaved changes, and shows that holding in Data holdings, grouped by item. From a holder's Data tab, `SettingsWindow.vue` (`onOpenHoldings`) first asks about its own unsaved changes. Opened by an editor link (`view=item`, see [Module System → Editor links](./MODULE_SYSTEM.md#editor-links)), with nothing selected, a holder's name instead selects that holder and opens its Data tab on the item;
- the **Add issue** and **Add risk** buttons, for an item that exists;
- **Delete**.

The dialog's tab pane (`.data-window`) grows with the browser window, from 260 pt to 480 px (`clamp(260pt, calc(100vh - 300px), 480px)`), and scrolls inside.

Closing it with unsaved changes asks through the shared `UnsavedChangesPrompt`, with **Keep Editing**, **Discard** and **Save & Close**. The exposure, control and countermeasure dialogs ask the same on close, and so does the element's settings window when another element is selected, with **Save & Continue** in place of **Save & Close**.

#### The Data dialog's Exposures tab

For an item that some node, or the default boundary, lists in its `dataItems` (`isHeld`), the tab has a **Show** control (`SegmentedControl.vue`): **Own** (the default) and **About this item, on holders**.

- **Own** is the item's own exposures (`readOwnExposures`), read when the dialog loads the item, after the panel's `updateForm`, and when findings may have changed elsewhere. An attribute save does not read them itself: it follows `findingsRevision`, which the store raises for the save.
- **About this item, on holders** reads `flowStore.getExposuresAboutItem({ dataItemId })` when chosen, and again on **Try again** and whenever `findingsRevision` goes up, which an action in this view also does (see [Keeping the findings current](#keeping-the-findings-current)). An answer is dropped when a later read superseded it, or when the dialog shows another item. A progress bar shows during the first read only: once read, the rows stay shown while they are read again, so the list, its expanded view and their snackbars (with **Undo** or **Retry**) are not torn down. A failed read says *Could not read the findings about this item*, with **Try again**, above whatever was shown. While **Try again** reads, that line stays and its button shows it is loading; after a read that succeeds, focus goes to the **Show** control's chosen button. The rows go to `SettingsExposuresTab.vue` with `about` on, and `recordHoldings` set to the dialog's `holdingLinks`.
- **Recording the holding** from that view goes through the dialog's existing way to a holding: `open-holding` calls `openHolding(holderId)`, as a holder's name in the holders line does. It asks about unsaved changes first, then the dialog closes and the opener shows the holding. It opens no question, so the action here reads **Record protection for this holding** also when the finding names one.
- **Not assessed.** While the saved item has no class, both lists say *Not assessed: no class found.* over the findings (`NO_CLASS`, see [What is not assessed](#what-is-not-assessed)): the item's own findings and those on its holders both come from its class.

### Unticking and deleting

Both ask first, in `ConfirmUnlinkDataDialog.vue`, which reads the holding details it would delete:

| Action | Title | What it lists | Confirm button |
|--------|-------|---------------|----------------|
| Untick one or more items | *Remove data item* / *Remove data items* | Every item being removed, and the holding details on this element that go with them | **Remove**, or **Remove and delete values** when values go |
| **Delete** in the Data dialog | *Delete data item* | The holding details on every element that holds the item | **Delete**, or **Delete item and values** when values go |

The dialog opens with focus on **Cancel**. While it is open, the row's box stays ticked: the tab draws each box from the element's list, not from Vuetify's own box state, so it clears only when **Remove** changes the list, and **Cancel** leaves it ticked. While it reads, the confirm button is disabled. If the read fails, it says *Holding details could not be checked* and treats the removal as deleting values. After a delete, focus goes to the next row's name, else the previous one, else **New data item**.

## The Controls tab

`SettingsControlsTab.vue`:

- **Add control** opens `ContentChooserDialog.vue` over the controls of all folders (see [Choosing a model or controls](../FRONTEND_ARCHITECTURE.md#choosing-a-model-or-controls)). It hands over what was added in one `update:addControls`, on the way out. Its **Remove** on a control the element had already is an untick in the tab, with the same question.
- **The columns:**
  - the tick, which assigns a control and saves at once;
  - **Name**, which opens the control's dialog;
  - **Description**;
  - **Classes**: *No class*, the one class's name, or `<n> classes`, with every name in the tooltip, one per line. A count can take focus, and a screen reader hears every name.
- Unticking a control asks first. As on the Data tab, the box is drawn from the element's list, so it stays ticked while the question is open and after **Cancel**.

`ModelDialog.vue` has the same tab for the controls of a whole model. There a tick or an untick asks nothing and waits for the dialog's **Save**, while the controls added with **Add control** are saved when that dialog closes, with any other unsaved edit.

## The Exposures tab

`SettingsExposuresTab.vue` hosts `ExposuresPanel.vue`. The panel shares its table's Name and Technique cells (`FindingNameCell.vue` and `TechniquesCell.vue`, in `components/Disposition/`) and the body of its expanded view with a control's countermeasures (see [Finding Disposition Surface](../FRONTEND_ARCHITECTURE.md#7-finding-disposition-surface)):

- **New exposure** comes first, then **Open expanded view** in its own column.
- **Name** shows the provenance icon, the name and its lifecycle badge on one line. A pending exposure has no badge.
- **Opening an exposure.** The name opens the expanded view, `Exposures of <element>`, on that exposure, and focus comes back to the name when it closes. The expanded view holds every action on an exposure (see [The exposures dialog](#the-exposures-dialog)).
- **The open exposure is kept by its id** when the list is read again. When it leaves the list (deleted, or replaced as its facts changed), nothing is selected, and the detail pane says *This finding is no longer listed. Select another one.* (`selectionGone`), so no action lands on an exposure that took its place. The line (`role="status"`) is always mounted and only its text changes, so a screen reader announces it. Focus that was in the removed detail or in the foot, or on nothing, goes to the first finding in the list.
- **Technique** shows the first technique's id, then `+<n>` for the rest:
  - **The first id** opens the technique, ATT&CK or ATLAS, in `MitreDialog.vue` (see [The MITRE dialog](../FRONTEND_ARCHITECTURE.md#the-mitre-dialog)).
  - **The `+<n>` button,** named `<n> more techniques`, opens a list of every technique with its id and title, and each opens as the first id does.
  - **The line's tooltip** lists every technique with its title, one per line. Keyboard focus in the line opens it too; a mouse user's focus does not. It stays closed while the list is open.
  - **After the dialog closes,** focus goes back to the id or the `+<n>` that opened it.
- **Unlinked references.** An exposure whose class references could not be linked shows a small *unlinked* badge after its techniques.

### The exposures dialog

`ExposuresDialog.vue`, the expanded view, is the dialog and its title bar. The rest is `ExposuresPanel.vue` with `variant="expanded"`, which mounts `components/Disposition/FindingsView.vue`: the list, the details and the foot. `FindingsView.vue` writes nothing: the panel handles each action, and adds the buttons only exposures have through its slots. The view has the attributes dialog's layout and shares its styles, `components/DataFlow/masterDetail.css` (see [Design Language → List and details](../DESIGN_LANGUAGE.md#list-and-details)).

- **The list** has the number of exposures, **New exposure**, and a filter, **All** and **Pending**, each with its count. A row has the whole name, the score and the attack vector, and *Pending*, *Needs review* (a stale decision) or the lifecycle badge. Under **Pending**, the exposure on show stays listed once it is decided; with nothing pending, the list says *No exposure is pending.* above it. Creating or customizing an exposure sets the filter back to **All** (`showAll`), as one of the person's own is never pending.
- **The details** have the name and, in one line, the score, the attack vector, the type and the category, as far as they are set, with the state. Under them is a box in two panes: the disposition, description, suggested mitigations, detection methods and tags; and **Exploited by**, with each technique and the first four lines of its text.
- **The foot** has the actions on the selected exposure, and no Cancel and no main button: each takes effect at once. With a platform finding selected, it says *Each decision is saved right away*.

| Place | Action | Shown for |
|-------|--------|-----------|
| Left | **Delete** | The person's own exposure |
| Left | **Add issue**, **Add risk** | Any exposure; **Add risk** not where the holder is unknown |
| Right | **Open the question**, **Record protection for this holding** or **Open the connection answers** | See [Findings about held data](#findings-about-held-data) |
| Right | **Customize** | A live platform finding that is not about held data |
| Right | **Edit** | The person's own exposure |
| Right | **Review** | A stale platform finding, before the states below |
| Right | **Dispose** and **Affirm** | A pending one |
| Right | **Add note** | A confirmed one |
| Right | **Edit disposition** | A disposed one |

**Names and technique texts.** `findingName` (`utils/findingRows.ts`) writes an exposure's name with its first letter in capitals and underscores as spaces, in the tab, in the dialog and in the messages after an action. `plainMitreText` (`utils/mitreText.ts`) takes citation marks, link markup and `<code>` tags out of a technique's text. The expanded view shows the text as one running paragraph (`mitreSummary`, beside it), and the MITRE dialog in paragraphs and lists (`mitreBlocks`).

### What is not assessed

An empty list can mean that nothing was checked. The tab then says so in lines over the findings, also when there are some. `notAssessedOf` (`utils/notAssessed.ts`) works them out from the open model, and `SettingsWindow.vue` passes them on as `notAssessed`:

| The line | Shown for |
|----------|-----------|
| `Not assessed: no class found.` | Any element or data flow whose class was read (`classRead`) and is none. Not for an element that stands for a model, nor for the default boundary |
| `Stored data is not assessed: no data item is linked to this store.` | A store with no data item. **Link data** beside it (`link-data`) opens the Data tab, with focus on the tab |
| `Connections are not assessed: no flow leads to this element.` | A store or a process that is the target of no flow. A flow that leaves it does not count |

A boundary or an external entity with no data item or no flow is normal, so neither gets the last two. The expanded view does not show the lines.

### Keeping the findings current

A change made elsewhere can alter the findings on show: a holding saved in another view, another element moved, or a data item renamed. `SettingsWindow.vue` and `DataDialog.vue` watch `flowStore.findingsRevision` (see [Flow Store → Findings Revision](./FLOW_STORE.md#findings-revision)) and read again what they show:

| View | Reads again |
|------|-------------|
| `SettingsWindow.vue` | The selected element's findings (`loadExposures`) |
| `DataDialog.vue` | The item's own findings (`readOwnExposures`), and those about it on its holders (`readAbout`) while that view shows |

- **An action on a finding** (affirm, dispose, edit, delete, undo, customize) makes the panel emit `updateForm`, and the host reads the list on show again with the same functions. In the About view, where the finding is on a holder, the dialog raises `findingsRevision` instead, so the holder's own list follows too.
- **Only the lists change.** Neither the counter nor an action reloads the form, so its unsaved edits stay.
- **A late answer is dropped** when a newer read overtook it, or when its element or item is no longer shown. The settings window also drops it when another model is open.
- **A failed first read** is said in place of the list, with **Try again**, as an empty list would look like no findings: *Could not read the findings of this element* in the settings window, and *Could not read the findings of this item* in the Data dialog. After a retry that succeeds, focus goes to the list's first control.
- **A class that cannot be read** does not hide the findings: they do not rest on it, so they are read either way. The settings window says *Could not read the class of this element* above every tab, with **Try again**, which reads the class only and keeps unsaved edits. Until the class is read, the class box on the General tab stays empty and its **Class** and **Model** buttons disabled, because the element may have a class. After a retry that succeeds, focus goes to the open tab.
- **A later failed read** keeps the list as it is and is logged. The About view also shows its **Try again** line.

### Findings about held data

A finding about data a holder holds has `heldData` set, and names the data items it is about in `aboutData`. No other finding names data items. Any finding can name the question whose answer caused it, in `questionKey` (see [Schema → Exposure](../../backend/LLD/SCHEMA.md#exposure)). The two fields decide what an element's Exposures tab and its expanded view offer:

| Finding | `heldData` | About column | Action with a `questionKey` | Action without one | **Customize** |
|---------|------------|--------------|------------------------------------|---------------------------|---------------|
| About data a holder holds | `true` | Its items | **Open the question** | **Record protection for this holding** | No |
| Any other, on a data flow | `null` | Empty | **Open the connection answers** | Neither | Yes |
| Any other, on another element | `null` | Empty | Neither | Neither | Yes |

`SettingsExposuresTab.vue` takes these props, all off or empty by default, and passes them down to `ExposuresPanel.vue`. `ExposuresDialog.vue`, the expanded view, takes all but `notAssessed`:

| Prop | Effect |
|------|--------|
| `recordHoldings` | The host can open a holding. For a finding about held data, the foot of the expanded view has **Open the question** or **Record protection for this holding**: one button for one target, a menu of item names for several. It emits `record-holding` with a `HoldingTarget`: `{ itemId, holderId }`, and the question as `key` when the finding names one |
| `openAnswers` | The host can open the element's own answers. For a finding that names a question and is not about held data, the foot of the expanded view has **Open the connection answers**. It emits `open-answers` with the question's key |
| `notAssessed` | The lines over the findings, in the tab only (see [What is not assessed](#what-is-not-assessed)) |
| `about` | The rows are the findings about one item, each on its own holder (`HeldExposureAbout.holder`). An **On** column (160 px) names the holder, and the expanded list's subtitle reads `On <holder>`. A row whose holder the platform cannot name (`holder: null`) shows none, in the column or the subtitle, and offers no **Record protection for this holding**; an issue raised on it links the finding and names no element. An action on a row acts on its holder: an issue raised on a row links the finding, and its name starts as `<finding> on <holder>`. Nothing is created: the toolbar's **New exposure** and the expanded view's add button are not shown. The expanded view is titled `Exposures about <item>, on its holders`. With no rows, the list, and the expanded view once it empties, read *No findings about this item on its holders.* |

**On an element's tab** (`about` off):
- **The About column** (160 px, after Name) shows only when some row names data items (`anyAbout`). Each item is a link button, named `Open data item <name>`, that opens the item's Data dialog through the panel's own `DataItemEditor.vue`. The editor is mounted whenever `about` is off, not only while the column shows: a save in the item's dialog can leave no finding that names an item, and the dialog stays open. It renders nothing until opened. In the expanded list, the subtitle reads `About <items>`.
- **Open the question, or Record protection for this holding.** `SettingsWindow.vue` sets `recordHoldings` when the selected element is a holder (`holderTypeOf`) and a loaded module asks for holding details (`columnsFor`): without one, the form it opens would be empty. While the link fields are not read, or could not be, the action stays, and the view it opens says so. `SettingsExposuresTab.vue` turns `record-holding` into `open-holding`, after closing the expanded view; the window (`onExposureHolding`) then opens the expanded holdings view, `Holdings of <holder>`, on the item and, when the target has a `key`, on that question (see [The expanded view](#the-expanded-view-holdings-of-a-holder)). A target whose holder is no longer the selected element is ignored.
- **Open the connection answers.** `SettingsWindow.vue` sets `openAnswers` when the selected element is a data flow. `SettingsExposuresTab.vue` closes the expanded view and passes `open-answers` on; the window then opens the attributes dialog at the question (see [A question opened from a finding](#a-question-opened-from-a-finding)).
- **No Customize.** The expanded view does not offer **Customize** on a finding about held data (`isHeldFinding`): such a finding is decided per holding, by recording the holding's protection, and the platform refuses to supersede it.

**On a data item** (`about` on): see [The Data dialog's Exposures tab](#the-data-dialogs-exposures-tab).

## A data item's secrecy

How long a data item must stay secret is the platform's own question, asked on the item, not on a holding. Its descriptors (`SECRECY_PERIOD_FACT`, `SECRET_UNTIL_FACT`) give each field its label, hint, values or bounds, and guide entry; see [Protection Facts → A Data Item's Secrecy](../../dt-core/PROTECTION_FACTS.md#a-data-items-secrecy). It is written through its own mutation, apart from the item's other fields; the platform side is [Link Values → A data item's secrecy](../../backend/LLD/LINK_VALUES.md#a-data-items-secrecy). Each field's `aria-describedby` keeps its own hint and messages (`<id>-messages`), and adds the refusal after them.

On its General tab, `DataDialog.vue` shows **Must stay secret for** (a clearable select) and **Secret until** (a numeric text field) in one row, under Origin and Credential, each with its info button.

- **One clears the other.** Choosing a period empties the year; typing a year clears the period. `flowStore.setDataProtectionFacts` sends both, the one not set as `null`.
- **The year** must be four digits (so `2e3` or `0x7D0` is refused), from `SECRET_UNTIL_FACT.minimum` to `maximum` (2000 to 2100). Otherwise, the field shows `A year from 2000 to 2100` and **Save** is disabled.
- **Written apart, after the item's other fields.** The dialog keeps the stored secrecy apart from its general snapshot (`initialFacts`), and a change counts as dirty (`factsEdit`). On an edit, Save writes the general fields first (`updateDataItem`; a failure there stops the save), then the secrecy, then the attributes. One *Data entity updated successfully* shows when the general fields, the secrecy or both are saved; a refused secrecy-only save shows none. A class change saves the item without Save (`onClassChangeCommit`), and a year out of range is then not sent: its message stays under the field. On a create, the secrecy is written once the item exists; refused, it is put back in the form after the refresh.
- **A refusal** shows its message under the two fields (`role="alert"`), and the form keeps what was entered. **Revert** restores the stored secrecy and clears the refusal.
- **The guides**: each field's descriptor entry, then the item's data class's entry (`currentItemClass`). See [Fact guides](#fact-guides).

### Fact guides

`utils/guide.ts` builds a field's guide in layers, and `FactGuide.vue` renders them:

- **`factGuideLayers(key, own, classes, className?)`** returns the field's own entry as the first layer, with no heading, then one layer per class whose guide has an entry for `key`, headed `For <class name>`. A class with no such entry, or with an entry that has no description, impact or step, adds nothing; so does a missing class. `className` is the entry's name in a class's guide when it is not `key`. `classGuideEntry` reads a class's guide only when it is a list.
- **`guideLayer`** groups an entry's `how_to_obtain` steps by `type`, in the order the types first come, under a heading made from the type (`config_file` becomes *Config file*).
- **`FactGuide.vue`** renders each layer: heading, description, *Security impact*, then the step groups. A class layer is set apart by a thin rule.
- **`FactGuideMenu.vue`** puts the guide behind an info button, named `<title>: guide`, for forms with no guide column: the secrecy fields. It renders nothing when there is no layer.

The holding views' detail pane uses `FactGuide.vue` in its guide column; see [Guides and their class layers](#guides-and-their-class-layers).

## A flow's connection answers

A data flow's class can ask how the connection is protected. The answers are ordinary class attributes, edited in the flow's [attributes dialog](#the-attributes-dialog). Two features read them apart from the form: the [offer to the other flows](#the-offer-to-the-other-flows) to the same server, and the [flows listed under a holding](#the-flows-that-carry-an-item).

### The connection block

`utils/connectionAnswers.ts` finds the questions through the class's layout only: it knows no question, answer or class by name. `connectionBlockOf(klass)` returns the first `Category` with `options.block` set to `connection`, at any depth, with the questions its controls ask, or `null` when the layout marks none. How a class declares it is in [Module Development Guide → Connection questions of a data flow class](../../modules/DEVELOPMENT_GUIDE.md#connection-questions-of-a-data-flow-class).

| Function | What it gives |
|----------|---------------|
| `answersThatCount(block, values)` | The answers shown and copied, in the form's order: each a string from its question's list of values, whose control, and every layout around it up to the block, is visible over the flow's values (JSONForms' `isVisible`) |
| `hasConnectionAnswer(block, values)` | Whether any question of the block holds a non-empty string, its control hidden or not. *Unknown* is an answer |
| `sharedAnswers(from, values, to)` | The answers another flow can take: those that count, without the questions marked `options.perCaller`, and only where the other flow's class has the same key and value in its own block |

### A question opened from a finding

**Open the connection answers** on a flow's finding (see [Findings about held data](#findings-about-held-data)) calls `onOpenAnswers(key)` in `SettingsWindow.vue`. It shows the Attributes tab and opens the attributes dialog over it, with `start` set to `{ key }`. Nothing is loaded again, so unsaved answers stay.

- **The dialog** opens at the question's category and puts focus in the question. When the answers are still loading, it does this once they are there.
- **A question the form does not ask now** gives focus to the first question of its category. One the class does not have gives it to the first question of the first category.
- **When the answers could not be read,** the dialog does not open: focus goes to the Attributes tab, which says so.
- **When the dialog closes,** focus goes to the Attributes tab.

### Help from the flow's ends

The guide in a flow's [attributes dialog](#the-attributes-dialog) has the flow class's entries for the questions of the open category. Under each, it can also show what the classes of the elements at the flow's ends say about the question: the entry `flow.in.<question>` of the target's class, and `flow.out.<question>` of the source's (`flowEndGuideEntry` in `utils/guide.ts`). The entries are described in [DTModule Interface → getClassGuide](../../modules/DT_MODULE_INTERFACE.md#getclassguideid-token).

- **When it is read.** `SettingsWindow.vue` calls `readHolderGuide` for both ends when the dialog opens, not when the flow is selected. The guides are cached as in [Guides and their class layers](#guides-and-their-class-layers).
- **The order.** The target comes first, as most of the questions are about the server (`flowEndIds`).
- **What it shows.** Under the question's own text, the band **For this flow's ends** has one row per end, `To <element>` or `From <element>`, with the class's name under it. The flow class's own steps follow under **General steps**. The rows start closed. An open row shows the entry's description, its security impact and its steps (`FactGuide.vue`), all as plain text.
- **What is left out.** An end with no class, one whose class is still being read, and one whose class has no entry with text for the question in the flow's direction. When no end has a row for a question, neither band shows.
- **A failed read** (`holderGuideFailed`) shows `The help of <element> could not be read.` above the questions, once per element, also when the element is both ends (`unreadEnds`). The rest of the guide stays. Opening the dialog again reads it again.

### The answers in the store

`flowAnswersStore.ts` reads a flow's class and answers on demand, as the model's load carries neither.

| Member | Kind | What it does |
|--------|------|--------------|
| `read(flowId)`, `answersOf(flowId)` | action, getter | The flow's class, block and values, as a `FlowAnswers` state: `loading`, `read`, `no-class` or `error`. Read once and kept; an `error`, or a `no-class` (which may have been a failed read), is read again on the next ask |
| `readProblems(flowId)`, `problemsOf(flowId)` | action, getter | The flow's findings about its connection answers, the highest score first. A finding counts when its `questionKey` is a question of the block and nobody has decided it away (`lifecycleStatus` is not `disposed`). Read on every call; the findings already known stay while it reads |
| `unansweredBeside(flowId)` | action | The other flows with the same target that have no connection answer and can take at least one of this flow's |
| `shareAnswers(flowId, others)` | action | Writes this flow's shared answers to the others, one after another, and returns the flow ids as `filled`, `answered` (meanwhile) and `failed`, with `stale`, how many decisions need another review. It writes nothing more once this flow is saved again or the model changes, nor to a flow that no longer shares its target. A flow is also `failed` while a save of it, or of this flow, is under way |

- **At most four reads at once** (`READS_AT_ONCE`). A flow's class and answers take one turn, read one after the other; its findings take another.
- **Forgotten** when the flow's class or attributes are saved, also when that save fails, and when the flow is deleted. The store follows the flow store's actions (`$onAction`), so no caller has to say so. Opening another model forgets every flow. A read in flight for a forgotten flow is discarded.

### The offer to the other flows

`FlowAnswersOffer.vue` sits above the table on a data flow's Attributes tab, so it is seen once the attributes dialog is closed. `saveAttributes` in `SettingsWindow.vue` calls its `offer()` after a successful save that changed an answer of the connection block, while the flow is still selected.

- **What it says:** `<n> other flows to <server> have no connection answers: <names>. Fill in the same answers?`, then which questions are not copied because they depend on the caller. It names three flows, then `and <n> more`; its tooltip names them all. With no such flow, nothing shows.
- **Fill in** calls `shareAnswers`. Each flow is read again just before its write, and one answered meanwhile is left alone. Only the shared answers are sent, so the flow's other attributes stay. A failure does not stop the rest.
- **The result** replaces the offer: `Filled in: …`, `Not filled in: …` and `Answered meanwhile, so left as is: …`, each with the flows' names (the filled ones past three are counted), then how many dispositions need review, and **Close**. Focus goes to the line, unless the person has gone on to something else.
- **Not now** closes the offer, with focus on the tab; so does selecting another element or rerouting the flow. A fill still running then says what it did in the editor's snackbar.

The line is in a live region (`role="status"`) that is there before the offer comes, so a screen reader announces it.

## The holding views

Both views edit holding details when a loaded module records them. They share the detail pane (`LinkValueDetail.vue`), and they read and write through `linkValuesStore.ts` and `DtLinkValues`.

**The views reach the backend only through the stores.** A view, `LinkHintsTable.vue` and `DataItemHolders.vue` issue no request of their own: values go through `linkValuesStore.ts` (`DtLinkValues`), a link or unlink goes through `flowStore.updateNode`, and a flow's answers and findings are read through `flowAnswersStore.ts`.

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
| `contributions` | state | The loaded modules' link field contributions, sorted by prefix: what the holding views show |
| `recordsValues` | getter | Whether a loaded module records anything on the holdings: a link column or an item field |
| `zoneOf` | getter | The zone label of a holder: the effective zone of the holder itself when it is a boundary, else of its parent boundary (`resolveEffectiveZone` over `flowStore.boundaryById`). Three outcomes: the zone's name when a boundary up the chain has a zone set; `Not set (Internal)`, the tier such an element counts as, when every boundary up the chain was read and none has one (a looping chain included); `Unknown` when a boundary up the chain is not in the loaded model, as after a boundary delete whose move-out failed, until the model is loaded again |
| `linkHints(pairs)` | action | Links each holder to its items: one `updateNode` per holder, each awaited before the next. Saved at once, outside Save; the pairs linked are kept for `undoLinked` |
| `undoLinked()` | action | Takes back the last `linkHints`. It reads the values first (the model's, or each holder's again), then unlinks only the pairs still linked with no value stored from any module, whether or not it [counts](#values-that-count). When that read fails, it unlinks nothing |
| `counting(values)` | function | The values given, without the answers that do not count (see [Values that count](#values-that-count)) |
| `readHolderGuide(holderId)`, `holderGuideOf(holderId)`, `readDataClassGuide(dataClassId)`, `dataClassGuideOf(dataClassId)` | actions, getters | A holder's own class, or a data class, with its guide, for the layers of a field's guide (see [Guides and their class layers](#guides-and-their-class-layers)) |
| `holderGuideFailed(holderId)` | getter | Whether the last read of a holder's own class failed (see [Help from the flow's ends](#help-from-the-flows-ends)) |
| `reconcile(modelId)` | action | Asks the platform to bring the model's findings about held data up to date (see [Held-data findings](#held-data-findings)) |

`holdersOfItem`, `holderListOf`, `flowsOfLink`, `hintRows` and `flowsWithoutItems` return nothing until `holdingsReady`.

### Values that count

A link can store an answer to a question its `showWhen` rule does not ask over the link's values. That is no answer (see [DTModule Interface → Keys that do not count](../../modules/DT_MODULE_INTERFACE.md#keys-that-do-not-count)).

- **What the views read.** `counting` (`countingValues` in `utils/linkEdits.ts`, on dt-core's `hiddenLinkKeys`) leaves such an answer out, and a hidden text's code with it. The cells, gap counts, filters, summaries, disagreement marks and the save review all read a link through it. Where a view shows unsaved edits, they are applied first, so an edit that asks a question makes its answer count.
- **Asked again, it starts empty.** When a change asks the question again, the field is empty, and Save clears the stored answer unless the person gives one (`commitLinkEdits`). While the question is not asked, no value is sent for it, and one the edits hold is dropped.
- **Where edges disagree on the first answer,** an answer that some edge was asked for is kept as one (`recordedAnswers`), although the weakest first answer, which is shown, does not ask it. Setting every edge to an answer that asks it keeps it; setting them to one that does not clears it, as a change the review lists.
- **The clearing of what was no answer is not shown as a change.** The review does not list it, and the unsaved-changes prompt does not count it (`changeCount`).

### Guides and their class layers

The pane's guide column shows, for each field shown, a guide built with `factGuideLayers` (see [Fact guides](#fact-guides)) and rendered by `FactGuide.vue`, under the field's title and the chosen value. While it stands beside the form, the entry of the field that takes focus or is clicked scrolls into view; when it is under the form, nothing scrolls. An entry has these layers:

1. the entry of the field's own contribution;
2. the holder's own class (`holderGuideOf`), then the item's data class (`dataClassGuideOf`), each under `For <class name>` when its guide has an entry for the field, named `holding.<prefix>.<name>` (`classGuideNameOf`).

The name is not the key because the platform drops a class's own `dtx_` entries from a guide before serving it (see [DTModule Interface → How a template and a guide are merged](../../modules/DT_MODULE_INTERFACE.md#how-a-template-and-a-guide-are-merged)). The Attributes guide shows only the entries of the open category's fields, so a `holding.` entry never shows there.

A field with no layer has no guide. `readHolderGuide` reads the holder's class (`flowStore.getBoundaryClass` for a boundary, else `getComponentClass`), and `readDataClassGuide` the data class (`flowStore.getDataClass`).

- **Cached** in `classGuides` for the open model, keyed `holder:<holder id>:<class id>` and `data:<class id>`. Keying a holder's guide by its class means a class change reads the new class, with no forgetting.
- **Once per key.** An `error` is read again on the next ask; a holder with no class asks nothing; a model load clears the cache, and a read in flight for the old model is discarded.
- **A missing layer.** A class still loading, failed, or with no entry for the field adds no layer: the guide shows what it has.

### Held-data findings

After a change that can alter which findings about held data apply, the store asks the platform to bring the model's findings up to date: `reconcile(modelId)`. It follows the flow store's actions (`$onAction`) and asks after each that succeeds:

| Action | Asks when |
|--------|-----------|
| `updateNode` | The node is a holder, and its `dataItems` gained or lost an item |
| `updateNode` | The save changes the node's `type`, and the node holds an item before or after the save |
| `updateNode` | The save moves the node into or out of a boundary (`parentId`, an empty parent read as the default boundary), and anything in the model holds an item: any node, the default boundary, or the save's own `data.dataItems`. A holder and the boundary holding the same item can sit at any depth below and above the moved node |
| `updateDataItem` | The save carries a field a finding about held data reads: `classId`, `sensitivity`, `isCredential` or `regulatoryFlags` (`HELD_ITEM_INPUT`). Those writes bring no finding up to date themselves |
| `createDataItem` | The item is created on a holder (`elementId`) |
| `deleteDataItem` | Always |
| `deleteComponentNode`, `deleteBoundaryNode` | The deleted node is a holder that held at least one data item |

- **A new type or parent.** A type change, or a move across a boundary, can start or stop the platform's skip of a boundary's holding while a holder inside it holds the same item, so the findings follow both.
- **A flow's carried items** ask nothing: a reconcile evaluates holders only, and a flow is not one.
- **A deleted holder.** Its own findings are deleted with it. But a boundary's holding is skipped while a holder inside it holds the same item, so deleting that inner holder makes the boundary's copy count again, and only a reconcile re-evaluates it.
- **One running, one queued.** The calls run one after another on one chain (`reconcileTail`). An ask for a model already queued joins that call (`reconcileQueued`), so a run of changes makes at most one call running and one queued per model.
- **A node still being created.** Its edits wait in the flow store's queue until the node is written, and until then the platform holds nothing to reconcile. For `updateNode` and `createDataItem` on a pending node (`flowStore.isPendingNode`), the store keeps the temporary id with its model (`reconcileWhenCreated`), watches `flowStore.pendingNodes`, and asks once the node leaves the pending list. A model load or reset drops a reconcile still waiting for a pending node (`beginModel` clears `reconcileWhenCreated`).
- **The views follow.** When a reconcile of the open model ends, failed or not, the store raises `flowStore.findingsRevision`, and the views read their findings again (see [Keeping the findings current](#keeping-the-findings-current)).
- **A failure is logged only.** Nothing is shown to the user; the platform's sweep picks up what a missed call leaves.
- **The client call.** The store calls `DtLinkValues.reconcileHeldFindings(modelId)` directly (see [GraphQL Operations → DtLinkValues](../../dt-core/GRAPHQL_OPERATIONS.md#dtlinkvalues)).

### The flows that carry an item

`ItemFlows.vue` is the section *Flows that carry this item* in the shared detail pane, under the form, so both views have it. It lists, read-only, every flow of the model whose `dataItems` has the item. What it shows comes from [`flowAnswersStore`](#the-answers-in-the-store).

Each row has the flow's name, its ends (`<source> → <target>`), **here** when one end is this holder, the names of its open findings about its connection answers, and one line:

| The line | When |
|----------|------|
| `<question>: <answer> · …` | The answers that count |
| `No connection answers` | The class asks, and no question has an answer |
| `Its class asks no connection questions` | The class's layout marks no connection block |
| `Not assessed: no class found` | The flow has no class, or the class read found none |
| `Reading…` | The read is running |
| `Could not be read` | The read failed. **Try again** reads the flow again |

When only the findings could not be read, *Its findings could not be read.* follows the line, with **Try again**.

- **The order:** the flows with findings first, the highest score on top, then those with no connection answers, then the rest, by name. Until every flow has been read once, the order is by name only, so the rows do not move at each answer.
- **Read again:** the findings each time the list opens, as one can be decided elsewhere; the answers only when the store has forgotten them. While open, the list reads a forgotten flow again, and a flow that comes to carry the item. It does not watch `findingsRevision`.

**Following a flow's name.** The view asks about its unsaved changes first, as for its other ways out, and closes. Then `DataFlow.vue` (`landOnFlow`) selects the flow and asks for its Attributes tab.

- **The tab is asked for one element** (`requestedTabElement`). When the settings window has unsaved changes of its own, it asks before the selection moves: **Discard** selects the flow and opens the tab, with focus on it; **Keep Editing** drops the request, so the tab of the element that stays does not switch.
- **From Data holdings,** the view is kept as with a holder's name, and the same bar offers **Back to Data holdings**. From the expanded view there is no way back.
- **A flow that is no longer in the model** is said: *The linked element is not in this model.*

### The expanded view (Holdings of a holder)

`LinkValuesDialog.vue` edits one holder's holding details, under the title `Holdings of <holder>`. It opens from a link cell, the not-recorded button, the expand button, a finding about held data on the Exposures tab, or a link from a module page (see [Module System → Editor links](./MODULE_SYSTEM.md#editor-links)).

A cell, or a finding that names its question, opens it on one field (`initialKey`), which takes focus. When the form does not ask that field now, its first field does.

When such a link asks for the expanded view, `SettingsWindow.vue` opens it once the link fields are read. Otherwise it emits `link-message`: *Holding details could not be read.* when the read failed, and *Data holdings are not available here: no module that records them is loaded.* when the selected element has no link columns.

- **The list** is headed `Data items <holder> holds`, with the filters **All** and **Not recorded**, each with its count. Each item carries marks: changed, not saved, values disagree, *Not recorded* (ringed, where it is a gap) and *Not recorded, optional*. With two or more items, a row for all of them stands above the list (see [All of a holder's items at once](#all-of-a-holders-items-at-once)).
- **The detail pane** shows the selected item's form: one section per contributing module, with the module's guide beside each field, then [the flows that carry the item](#the-flows-that-carry-an-item). A section with no field to show is left out.
- **Where the not-recorded opener lands.** On the first field that is a column with nothing recorded, or that an incomplete value needs. An `incompleteWhen` entry points at its `missing` field, or at its own field when it names none.
- **Edits are buffered.** Nothing is saved until **Save**, and **Revert** takes back what is unsaved.
  - Save sends only the changed keys of the changed holdings, through `DtLinkValues.setLinkValues`.
  - The platform writes a request all or nothing, so when some holdings are refused, the client sends the rest again without them (see [GraphQL Operations → DtLinkValues](../../dt-core/GRAPHQL_OPERATIONS.md#dtlinkvalues)).
  - The rest are then written, and the refused fields are marked with the reason. `INCONSISTENT_VALUE` reads *Doesn't fit the other answers on this holding; check them.*
- **A save of more than one item is reviewed first** (`listsFirst`), however the items were edited. **Save** opens `LinkValuesReview.vue`, the same review as in [Data holdings](#data-holdings); a save of one item is written at once.
  - **Back** returns to the view with every edit kept and focus on **Save**.
  - **Keep current** takes one change back. When nothing is left to save, the review closes.
  - While the review is open, the view starts no close and no leave.
- **A value an edit hides.** When a choice hides a field with a value, a note with **Undo** says what Save does with it: `<field> will be cleared when you save` when the value was recorded, `<field> will not be saved` when it was only typed.
- **Closing while dirty asks first,** with **Save & Close**, **Discard** and **Keep Editing**. With more than one item changed, **Review and save…** takes the place of **Save & Close**: it opens the review, whose **Save** writes and then closes the view. A clean view closes at once.
- **Values that disagree.** One holder and one data item can be joined by more than one link, and the links can disagree. The field then says `Recorded differently in <n> places; showing the weakest`, with a `Make them all <value>` button for each recorded value. A choice says `All will be set to <value> when you save`, and Save writes it to every link.
- **A data item's own fields.** When a module declares `holdingFields`, the pane shows the item's own fields read-only, with **Edit on the item**. That opens the item's Data dialog on top of the view, and focus comes back to the button. An item with no class asks to be classified first.
- **A way back.** When a module page opened the view with a way back, a Back control sits left of Close and says where it goes.

#### All of a holder's items at once

The row `All <n> items` shows once the values are read, for a holder of two or more items (`offersAll`). It opens `HolderAnswersPane.vue` in place of the detail pane. The pane covers every item the holder holds, whatever the list's filter.

**Nothing is kept on the holder.** What the pane says is counted from the items, and what it sets is each item's own edit, planned by the bulk Set's rule (`planBulkEdit`). The pane only emits the next edits (`apply`); the dialog holds and saves them. The logic is in `utils/holderAnswers.ts`, free of Vue.

The pane has one section per column, the **first question**, with its follow-ups (`bulkFollowUps`):

| Part | Function | What it does |
|------|----------|--------------|
| The summary lines | `summariseAnswers`, `summaryText` | One line for the first question and one per follow-up, unsaved edits included: `<title>: <answer> on all <n> items`, or `<title>: Mixed: <answer> <count> · …`. An item with nothing recorded counts as *not recorded*; one whose links hold different answers, with no edit to settle it, as *recorded differently*; one with an answer that some of its links lack as *missing on some links*. A follow-up counts only the items it is asked on (`<title>, asked on <n> items: …`), and has no line when it is asked on none |
| **Fill the \<n> empty ones** | `fillEmpty` | An item with no first answer gets the chosen answer and follow-ups. An item that already has that first answer gets only the chosen follow-ups it lacks. The answer an item has on some of its links only is completed by a fill with the same answer. Every other item is left alone, one whose links disagree on the first answer included |
| **Replace \<n> that differ: \<names>** | `replaceDifferent` | Sets the chosen answers on the items that record another first answer, or another answer to a chosen follow-up, links that disagree included. Shown only when there are such items. It names three, then `and <n> more`; its description and tooltip then name them all |
| `Replacing clears <title> on <n> item(s), …` | `clearedBy` | The line under the button, and its description: the follow-ups the replace takes away |

- **The selects** start on *Choose an answer*. The chosen answer's follow-ups then show, each on *Leave as it is*, which keeps what each item has. Only follow-ups with a list of values are offered: a text is given on each item.
- **Undo.** A fill or a replace changes only unsaved edits. The status line says what it did (`<title> filled on <n> items, not saved`) and takes focus, with **Undo** beside it (`undoSnapshot`). There is one undo, for the last fill or replace. It ends with the status line's message (`endNotice`): on the next edit, an item's discard, a filter, **Revert**, an item's delete or a save.

### Data holdings

`LinkValuesOverviewDialog.vue` and `LinkValuesOverview.vue` show every holding of the model in one dialog, titled `Data holdings · <model>`. They open from the **Data holdings** button on the editor's left rail (`DataFlowBackground.vue`). The button is shown for every model, with or without a module that records values.

- **Without a module that records values** (`recordsValues` false), `useHoldings.ts` shows the view from the model alone, once the contributions are read, without waiting for the values. The controls that need a module are hidden: the two **Not recorded** chips, the ticks, the bulk bar, **Save** and **Revert**. The footer counts `<n> linked · <n> holders`.
- **With one,** the view waits for the values read for the open model (`status === 'ready'`), and the footer counts the gaps too: `<n> linked · <n> holders · <n> not recorded (<n> incomplete) · <n> optional, not counted`, the incomplete and optional parts left out at zero, led by *Counts include unsaved changes:* while there are any.
- **Linked and Not linked.** A switch, each side with a neutral count, shows the holdings (`LinkValuesOverview.vue`) or the flow ends linked to none of the items they carry (`LinkHintsTable.vue`). A row linked in Not linked offers **Record values** when a module records them. The user guide describes both: [Review and set holdings across the model](../../../user/data-items/DATA_HOLDINGS.md).
- **One row per holding.** **Group by** switches between **Holder** and **Data item**. Holders are listed store, boundary, process, external entity. A **Classification** column sits left of the field columns; grouped by item, the classification is on the item's group heading instead, and item groups sort by it. Grouped by holder, the rows within each holder sort by it too (`compareItems`). A row's flows read `<n> in · <n> out`, with the flow names in the detail pane. Each field's column is headed by its contribution's label above its title.
- **Filters:**
  - a search over item and holder names and regulatory flags;
  - **Sensitivity** and **Credentials**;
  - **Not recorded** (with a module: the gaps, incomplete values on a gap holder type included), with a solid ring in the warning colour (`mlv-ring`) and its count;
  - **Not recorded, optional** (with a module): the rows not recorded that are not gaps, the cells with the dashed border. Its ring is dashed and neutral (`mlv-dash-ring`), and it shows its count. It is shown above zero or while pressed. With **Not recorded** it is an OR: with both pressed, a row of either kind matches; the two sets never overlap. `HoldingsView.notRecordedOptional` carries it to a holder's Data tab and back;
  - **Values disagree** and **Not saved**, each with its count;
  - one chip per holder type;
  - a value select per column: its values, its incomplete states, and *Nothing recorded*. A single value that is always incomplete (an `incompleteWhen` entry with no `missing`) is listed once, as the value.

  **Clear filters** clears them all.
- **Nothing linked.** The Linked view shows an empty state instead of the table, with a line into Not linked when flows carry items, and a note on what the platform cannot infer (backups, replicas, snapshots, log stores, caches filled out of band).
- **Groups** start collapsed above 50 holdings. A filter opens the groups where it finds a match. One button works on every group: it reads **Expand all** while any group is collapsed, and **Collapse all** otherwise.
- **Editing:**
  - A cell opens the shared detail pane on its holding.
  - Grouped by data item, an item's own fields are edited once, under its group head.
  - Edits are buffered, and **Revert** asks before it takes back more than one holding.
- **Saving goes through a review.** **Save** opens `LinkValuesReview.vue`, titled `Save <n> holdings (<m> changes)?`. It names each answer by its full title (`fullLabelOf`); the short labels are for the tables' cells.
  - It lists every change, grouped by field and by what it changes from and to, with **Keep current** on each line to take one change back.
  - Its **Save** writes them, and **Back** returns to the table.
  - Closing the dialog while dirty asks first, with **Review and save…**, **Discard** and **Keep Editing**.
- **Set for ticked:**
  - Tick rows, or a whole group from its header, or `Tick all <n> matching`.
  - The bar offers a **Field** select over the columns; with one column it names it instead.
  - **Set for ticked** sets one value on all of them, and says how many existing values it will replace, values that disagree included.
  - Its value list offers **Not recorded (clear the value)**, which clears the field.
  - **Follow-ups.** A value that asks follow-up questions shows a select for each (`bulkFollowUps`: the enumeration fields whose `showWhen` the value meets), on **Leave as it is** by default. The follow-ups chosen are set with the value (`planBulkEdit`); one left as it is keeps what each holding has.
  - **The lines before the Set** (`lines`), each its own:
    - the values replaced;
    - what the value hides and clears, follow-ups it does not ask included: a reason and its code said as a reason (`<n> reason(s) will be cleared`), any other field named by its title (`<title> will be cleared on <n> holding(s)`, for example *Key location will be cleared on 1 holding*). The review lists these too;
    - the follow-ups replaced (`<title> will be replaced on <n> holding(s)`);
    - the reasons a typed reason replaces;
    - the holdings that keep their recorded reason or follow-up (`<n> keep(s) its/their recorded <title>`);
    - the holdings left incomplete: `<n> will be incomplete: <notes>`, with every note met, or `Without a reason, <n> stay(s) incomplete` when only the bar's own reason field is missing.
  - After a Set, **Undo** is offered until the next edit. It shares one undo slot with the Not linked view's **Undo linking n**: a Set's undo replaces a Link's, and a Link's replaces a Set's.
- **A holder's name** opens that holder's Data tab and closes the dialog, taking the view's grouping and filters along. A bar at the top right (`DataFlow.vue`) reads *Opened from Data holdings* and offers **Back to Data holdings**, which opens the dialog again as it was.
- **An item's name** (its group head grouped by item, the row's name grouped by holder) opens the item's Data dialog through `DataItemEditor.vue`, over the view, which stays open with its edits, grouping and filters. When the dialog closes, focus goes back to the name that opened it, else to **Edit on the item** in the pane (`focusEditItem`). The Not linked view's names are plain text.
- **A flow's name** in the detail pane opens the flow's Attributes tab and closes the dialog, with the same bar (see [The flows that carry an item](#the-flows-that-carry-an-item)).

## Testing

The tabs' specs mount them with the stubs in `apps/dt-ui/src/components/DataFlow/__tests__/linkValuesHarness.ts`. The test build loads no Vuetify, so:
- `VDataTableStub` renders the `#top`, `#item.<key>`, `#header.<key>` and `#bottom` slots;
- `VTooltipStub` shows its text as `data-tooltip`;
- a spec that drives a menu also mounts `VMenuStub`.

The Controls, Exposures and pager specs are under `apps/dt-ui/src/components/DataFlow/SettingsTabs/__tests__/`, with `SettingsExposuresTab.held.test.ts` (findings about held data on a holder and on an item, the actions that open a question, and the lines on what is not assessed). The exposures dialog's list, details and actions are covered by `apps/dt-ui/src/components/DataFlow/__tests__/ExposuresPanel.actions.test.ts`, the same view of a control's countermeasures by `apps/dt-ui/src/components/Dialogs/Control/__tests__/CountermeasuresTab.test.ts`, and the technique texts by `apps/dt-ui/src/utils/__tests__/mitreText.test.ts`. Which lines an element gets is covered by `notAssessed.test.ts` beside the latter. The Data tab's spec is `apps/dt-ui/src/components/DataFlow/__tests__/SettingsDataTab.linkValues.test.ts`.

The Data dialog's secrecy fields and its About view are covered by `DataDialog.secrecy.test.ts` and `DataDialog.about.test.ts` under `apps/dt-ui/src/components/Dialogs/DataFlow/__tests__/`; the guides by `FactGuideMenu.test.ts` and `LinkValueDetail.guides.test.ts` (their class layers in the holding pane) beside the other DataFlow specs, and `apps/dt-ui/src/utils/__tests__/guide.test.ts`; the flow store's secrecy write by `apps/dt-ui/src/stores/__tests__/flowStore.protectionFacts.test.ts`; what asks for a reconcile of the findings about held data by `linkValuesStore.heldFindings.test.ts` beside it.

`SettingsWindow.findings.test.ts`, beside the other DataFlow specs, covers the settings window reading its findings again, and that a change of a flow's carried items asks for no reconcile. The test DOM computes no layout, so `settingsPanes.style.test.ts` beside it checks the General tab's and the Data dialog's heights in the components' own styles.

`followUpQuestions.test.ts`, beside the other DataFlow specs, covers a module's question with follow-ups across the store, Data holdings, the review and the detail pane.

All of a holder's items at once is covered by `apps/dt-ui/src/utils/__tests__/holderAnswers.test.ts` (the summaries, the fill, the replace and what it clears) and by `LinkValuesDialog.allItems.test.ts` under `apps/dt-ui/src/components/Dialogs/DataFlow/__tests__/` (the row, the pane, **Undo**, and the review before a save of more than one item, from **Save** and from the close prompt).

A flow's connection answers are covered by `connectionAnswers.test.ts` under `apps/dt-ui/src/utils/__tests__/`, `flowAnswersStore.test.ts` under `apps/dt-ui/src/stores/__tests__/`, `FlowAnswersOffer.test.ts` under `apps/dt-ui/src/components/DataFlow/SettingsTabs/__tests__/`, and `ItemFlows.test.ts` beside the other DataFlow specs. They share `connectionBlock.ts`, beside the last, a class template with the block. What the form asks over the answers is covered, also there, by `AttributesForm.connectionBlock.test.ts`, and a question opened from a finding by `AttributesDialog.start.test.ts` (the dialog) and `SettingsWindow.flowAnswers.test.ts` (the window).

The Attributes tab's rows and tooltips are covered by `SettingsAttributesTab.test.ts` under `apps/dt-ui/src/components/DataFlow/SettingsTabs/__tests__/`, and the window's handling of the attributes dialog by `SettingsWindow.attributesView.test.ts` beside the other DataFlow specs. `SettingsWindow.storedZoning.test.ts`, also there, covers a zone, role or channel saved in the Zoning overview for the selected boundary. The guide that follows a question or a field is covered by `AttributesDialog.guideHeader.test.ts` and `LinkValueDetail.guides.test.ts`, the Zoning tab by `SettingsTabs/__tests__/SettingsZoningTab.test.ts`, the overview by `BoundaryZoning/__tests__/BoundaryZoningOverview.test.ts`, and the channel dialog by `BoundaryPicker/__tests__/ChannelDialog.test.ts`.

The help from a flow's ends is covered by `AttributesDialog.flowEnds.test.ts` (the bands, the rows, the line on a failed read, and text shown as text) and `SettingsWindow.flowAnswers.test.ts` (when the classes are read, their order, what is left out, and the retry), both beside the other DataFlow specs. The entry's name is covered by `guide.test.ts`, and `holderGuideFailed` by `linkValuesStore.heldFindings.test.ts`.
