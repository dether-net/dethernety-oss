---
title: 'Review and Set Holdings Across the Model'
description: 'See every holding of a model in one view, find what is missing, and set one value on many holdings at once'
category: 'documentation'
position: 5
navigation: true
tags: ['data-items', 'holdings', 'holding-details', 'bulk', 'how-to']
---

# Review and Set Holdings Across the Model

## What it is

**Data holdings** shows every holding of the model in one table: each data item on each element that holds it, with its holding details. From there you can find what is missing across the whole model, fill it in, and set one value on many holdings at once.

Like holding details themselves, Data holdings is there only when an installed module adds holding details. See [Record holding details for an element](./HOLDING_DETAILS.md).

## When to use it

- You want to know how much of the model is recorded, and where the gaps are, without opening every element.
- Many holdings take the same value, for example every copy of one data item, or everything held by one kind of element.
- A module's own page links you here, filtered to what it needs.

To fill in one element's holdings, the element's own [expanded view](./HOLDING_DETAILS.md#record-holding-details) is quicker.

## Open it

In the data flow editor, click the database button on the left rail (its tooltip reads **Data holdings**). The dialog opens, titled **Data holdings** followed by the model's name.

The button is on the rail only when an installed module adds holding details.

## Find holdings

- **Group by** switches between **Holder** (one group per element, stores first, then boundaries, processes and external entities) and **Data item** (one group per data item, listing the elements that hold it).
- **Search** matches data item and element names.
- **Not recorded** lists the gaps: holdings with a detail missing where the module wants one. **Values disagree** and **Not saved** appear when there are such holdings. Each chip shows its count.
- **Holder:** the chips **Stores**, **Boundaries**, **Processes** and **External entities** narrow the list to that kind of element.
- **A value list per column** narrows it to one value, an incomplete value, or no value.
- **Clear filters** takes every filter off at once.

With more than 50 holdings, groups start collapsed. A filter opens the groups where it finds something. One button opens or closes every group: it reads **Expand all** while any group is closed, and **Collapse all** otherwise.

The line at the foot counts holdings, holders, gaps and incomplete values, unsaved changes included.

## Edit one holding

1. Click a cell. A pane opens beside the table on that holding, with the module's form and guide, as in the element's expanded view.
2. Fill in the details. The row is marked as changed.
3. Click **Save** at the foot (see [Save](#save)).

Grouped by **Data item**, a data item's own fields, when a module shows any, are edited once, under the item's group head. Elsewhere they are read-only, with **Edit on the item**.

## Set one value on many holdings

1. Tick the holdings. To tick quickly:
   - tick a group's box to tick the rows it shows;
   - click **Tick all … matching** (it names how many) to tick every row the filters leave, collapsed groups included.
2. In the bar that appears, pick the field (when the module asks for more than one) and the value. **Not recorded (clear the value)** clears it.
3. Read what the bar says before you set it: how many holdings already have a value that will be replaced.
4. Click **Set for ticked**.

The ticks clear, and a message says what was set. **Undo** takes it back until your next edit. Nothing is saved yet: the changes wait for **Save**, like any other edit.

Some values come with a text field, a reason for example, and ready-made texts to start from. The bar then offers that field too, and says how many holdings keep the text they already have.

## Save

1. Click **Save** at the foot.
2. A review opens, titled for example *Save 3 holdings (4 changes)?*. It lists every change, grouped by field and by what it changes from and to. Open a group to see the holdings in it. **Keep current** on a line takes that one change back.
3. Click **Save** in the review to write everything, or **Back** to return to the table.

**Revert** at the foot takes back every unsaved change; with more than one holding changed, it asks first.

Closing Data holdings with unsaved changes asks first, with **Review and save…**, **Discard** and **Keep Editing**.

## Go to an element

Click an element's name: a group head when grouped by **Holder**, or the element in a row when grouped by **Data item**. Its settings open on the **Data** tab, and Data holdings closes. Unsaved changes are asked about first.

A message at the top right says *Opened from Data holdings*, with **Back to Data holdings**. That opens the dialog again as you left it, with its grouping and filters.

## Troubleshooting

| Symptom | Cause | What to do |
|---------|-------|------------|
| There is no **Data holdings** button on the rail | No installed module adds holding details | Check with whoever runs your platform which modules are installed |
| The dialog says Data holdings are not available here | It was opened from a link, but no module that records them is loaded | As above |
| The dialog says the values could not be read | The platform could not be reached | Click **Try again**. Unsaved changes are kept |
| A row you just fixed is still listed under **Not recorded** | A row stays in view after a save fixes it, so the list does not jump while you work | Choose the filter again to refresh the list |
| **Set for ticked** is greyed out | No value is chosen yet, a typed reason is over its length limit, a save is running, or the values are still being read | Choose a value, shorten the reason, or wait for the save or the read to finish |

## Related

- [Data Items](./README.md)
- [Record holding details for an element](./HOLDING_DETAILS.md)
- [When a holding shows two values](./CONFLICTING_VALUES.md): the **Values disagree** chip.
