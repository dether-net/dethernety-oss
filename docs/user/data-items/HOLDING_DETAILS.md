---
title: 'Record Holding Details for an Element'
description: 'Fill in the details an installed module asks for about how an element holds each of its data items'
category: 'documentation'
position: 4
navigation: true
tags: ['data-items', 'holdings', 'holding-details', 'modules', 'how-to']
---

# Record Holding Details for an Element

## What it is

Some facts belong to neither an element nor a data item alone, but to the pair: how *this* store keeps *this* data, for example. A module can ask for such facts. They are called **holding details**, and you record them per **holding**: one data item attached to one element.

Holding details appear only when an installed module adds them. The module decides which details it asks for, what values they take, and on which kinds of element a missing value matters. Until such a module is installed, nothing on this page shows on your screen, and the Data tab looks as described in [Add and attach data items](./ATTACHING_DATA_ITEMS.md).

## When to use it

- A module you rely on asks for holding details, and an element's Data tab shows **Not recorded** cells.
- You have attached a data item to a store, a process, an external entity or a boundary, and want to say how that element holds it.
- A module's own page links you to an element's holdings to fill in what is missing.

## Before you start

- The data items must be **attached** to the element: only a ticked item has holding details. See [Add and attach data items](./ATTACHING_DATA_ITEMS.md).
- Holding details apply to **stores, processes, external entities and boundaries**. A data flow carries data but holds none, so its Data tab shows no holding columns.

## What you see on the Data tab

When a module adds holding details, the element's **Data** tab gains:

- **A column per detail** the module shows, after **Class**. The heading is the detail's name. Hover over it to see the module's label and the name.
- **A cell for each ticked item**, which reads one of:
  - the recorded value, in short;
  - **Not recorded** with a solid coloured outline, where the module expects a value on this kind of element;
  - **Not recorded** with a dashed grey outline, where a value is optional here. Hover over it for the module's hint;
  - a value with a short note under it, when the value needs one more detail to be complete.
- **A not-recorded button** beside the view switch, reading for example **2 not recorded**, when some ticked items have details not recorded or incomplete where they matter. The same number shows beside the **Data** tab's own label.
- **An expand button** beside the table, **Open expanded view of holdings**.

The outline tells the two kinds of **Not recorded** apart: solid where the value matters here, dashed where it is optional.

The cells are read-only. You edit holding details in the expanded view.

## Record holding details

1. Open the element's settings and its **Data** tab.
2. Open the expanded view, titled **Holdings of** and the element's name, for example *Holdings of Customer database*. There are three ways in:
   - click a cell, to open it on that item;
   - click the not-recorded button (**2 not recorded**, for example), to open it on the items not recorded yet, with the cursor in the first empty field;
   - click **Open expanded view of holdings**, to open it on all of them.
3. On the left, under the list head (*Data items Customer database holds*, for example), pick an item. The filters above the list switch between **All** and **Not recorded**, each with its count.
4. On the right, fill in the details. There is one section per module, with the module's guide beside each field. Some fields appear only for certain values, and some text fields offer ready-made texts to start from.
5. Click **Save**. Everything you changed, on every item, is saved together.

Until you save, an item you changed is marked in the list. **Revert** takes back everything not yet saved.

## What you see in the expanded view

- **Marks on the list.** Each item shows whether it has unsaved changes, whether its values disagree (see [When a holding shows two values](./CONFLICTING_VALUES.md)), and whether a detail is **Not recorded** (outlined where it matters here) or *Not recorded, optional*.
- **The data item's own fields.** A module can also show some of the data item's own fields here, such as how long the data must be kept. They belong to the data item, not to the holding, so every element holding the item shows the same value. You don't edit them here: click **Edit on the item** to open the item's Data dialog on top of this view, and you come back here when it closes. An item with no class asks to be classified first, because these fields come with its class.
- **A way back.** When you came here from a module's page, a button beside **Close** takes you back to it.

## Closing with unsaved changes

Closing the view with changes not yet saved asks first:

| Choice | What happens |
|--------|--------------|
| **Save & Close** | Saves everything, then closes. If anything is refused, the view stays open on it |
| **Discard** | Closes and drops the unsaved changes |
| **Keep Editing** | Goes back to where you were |

## Holding details and detaching

Holding details live on the holding. When you detach a data item from the element, or delete the data item from the model, its holding details there are deleted with it. Ticking the item again later does not bring them back. The confirmation lists what will be deleted before you agree. See [Detach a data item](./ATTACHING_DATA_ITEMS.md#detach-a-data-item).

## Troubleshooting

| Symptom | Cause | What to do |
|---------|-------|------------|
| No holding columns on the Data tab | No installed module adds holding details, or the selected element is a data flow | Check with whoever runs your platform which modules are installed. Select a store, process, external entity or boundary |
| The tab says *Holding details could not be read* | The platform could not be reached for the values | Click **Try again** |
| The **Not recorded** filter lists more items than the button counted | The button counts only the details that matter on this kind of element; the filter lists every item with a detail missing, optional ones included, marked *Not recorded, optional* | Fill in the ones with a solid outline first |
| After **Save**, a field is marked with a reason, and some changes are still unsaved | The platform refused those values; the rest were saved | Correct the marked value, or take the change back, and save again |
| **Save** says *Could not save. Your changes are kept.* | The platform could not be reached | Your changes are still there. Save again once the connection is back |

## Related

- [Data Items](./README.md)
- [Review and set holdings across the model](./DATA_HOLDINGS.md): every holding of the model in one view, and one value set on many at once.
- [When a holding shows two values](./CONFLICTING_VALUES.md)
- [Understanding Modules](../UNDERSTANDING_MODULES.md)
