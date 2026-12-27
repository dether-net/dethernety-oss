---
title: 'Review and Set Holdings Across the Model'
description: 'See every holding of a model in one view, link the elements your flows show but nothing records, find what is missing, and set one value on many holdings at once'
category: 'documentation'
position: 5
navigation: true
tags: ['data-items', 'holdings', 'holding-details', 'bulk', 'how-to']
---

# Review and Set Holdings Across the Model

## What it is

**Data holdings** shows every holding of the model in one table: each data item on each element linked to it (stored in a store, within a boundary, handled by a process or an external entity), with the item's classification and the flows that carry it in and out. It also lists the elements that send or receive a data item by a flow but are not linked to it, so you can link them in a few clicks.

Data holdings is there for every model. When an installed module records values on holdings, the table also shows these holding details. You can then find what is missing across the whole model, fill it in, and set one value on many holdings at once. The **Dethernety General** module, which ships with the platform, records how each stored copy is encrypted. See [Record holding details for an element](./HOLDING_DETAILS.md).

When no installed module records values on holdings, Data holdings still shows what is linked and what may be missing. It then has no ticks, no **Not recorded** chips, no bar to set values, and no **Save**.

## When to use it

- You want to see, in one place, which elements are linked to each data item, starting with the most sensitive.
- Your flows carry data items into and out of elements that are not linked to them, and you want to link them.
- You want to know how much of the model's holding details are recorded, and where the gaps are, without opening every element.
- Many holdings take the same value, for example every copy of one data item, or everything linked to one kind of element.
- A module's own page links you here, filtered to what it needs.

To fill in one element's holdings, the element's own [expanded view](./HOLDING_DETAILS.md#record-holding-details) is quicker. It can also [answer for all of the element's items at once](./HOLDING_DETAILS.md#answer-for-all-items-at-once).

## Open it

In the data flow editor, click the database button on the left rail (its tooltip reads **Data holdings**). The dialog opens, titled **Data holdings** followed by the model's name.

![The Data holdings dialog of the model Online shop. At the top are Linked, with 7, and Not linked, with 5, a search field, and Group by with Holder chosen; under them are the filters. The table groups the data items by their holder, such as Backup storage and Customer database, each with its zone, and shows the classification and Encryption at rest of every item. The items not recorded are outlined. Cancel and Save are at the bottom right.](../images/data-items/data-holdings.webp)

You can also open it from a data item's holders list (see [See where a data item is linked](#see-where-a-data-item-is-linked)).

## Linked and Not linked

A switch at the top shows one of two views, each with its count:

- **Linked** lists the holdings: each data item on each element linked to it.
- **Not linked** lists the elements that send or receive a data item by a flow but are not linked to it. Its count is never part of the holdings count. See [Link what the flows show](#link-what-the-flows-show).

**Group by**, the search and the classification and holder filters apply to both views.

## What a holding shows

- **Classification.** The data item's sensitivity, **Credential** when it is one, and its regulatory flags, for example *Confidential · Credential · PCI cardholder*. An item with none of these reads *Unclassified*. Grouped by **Holder**, it is a column of its own, left of the holding details' columns, and the rows within each holder are ordered by it. Grouped by **Data item**, it sits on the item's group heading, and the groups are ordered by it. See [the order](#the-order).
- **Flows.** Beside a holding's name, for example *2 in · 1 out*: how many flows carry the item into and out of that element. Click it to open the pane, which names the flows (**In by** and **Out by**). A boundary is never a flow end, so its holdings show no flows.
- **Zone.** Grouped by **Data item**, each element's zone, while no pane is open. Wherever Data holdings shows an element's zone, in either view, an element with no trust zone set on any boundary up its chain reads *Not set (Internal)*: Internal is the tier it counts as (see [Boundary Trust Zones](../BOUNDARY_TRUST_ZONES.md#terms)). An element reads *Unknown* when a boundary up its chain is not in the loaded model (see [Troubleshooting](#troubleshooting)).
- **Holding details,** one column for each detail a module shows there. **Dethernety General** shows **Encryption at rest**. A column's heading has the name of its section in the form above the detail's name.

## Find holdings

- **Group by** switches between **Holder** (one group per element, stores first, then boundaries, processes and external entities) and **Data item** (one group per data item, listing the elements linked to it).
- **Search** matches data item names, element names and regulatory flags.
- **Holder:** the chips **Stores**, **Boundaries**, **Processes** and **External entities** narrow the list to that kind of element.
- **Sensitivity** narrows it to one sensitivity. **Unclassified** lists the items with none.
- **Credentials** narrows it to the data items that are credentials.
- **Clear filters** takes every filter off at once.

When an installed module records values on holdings, the Linked view also has:

- **Not recorded**, with a solid coloured ring, which lists the gaps: holdings with a detail missing or incomplete where a value is expected on that kind of element. For **Encryption at rest**, that is on stores and boundaries.
- **Not recorded, optional**, with a dashed grey ring, which lists the holdings with a detail missing where it is optional: the cells that show **Not recorded** with a dashed outline. It appears only when there are such holdings, or while it is pressed. With both **Not recorded** chips pressed, the list shows either kind.
- **Values disagree** and **Not saved**, which appear when there are such holdings. Each chip shows its count.
- **A value list per column**, which narrows it to one value, an incomplete value, or no value (**Nothing recorded**). A value that is always incomplete, such as **Unknown**, is listed once, as the value.

With more than 50 holdings, groups start collapsed. A filter opens the groups where it finds something. One button opens or closes every group: it reads **Expand all** while any group is closed, and **Collapse all** otherwise.

The line at the foot counts the links and the elements linked, for example *12 linked · 4 holders*. When a module records values, it also counts the gaps, with how many of them hold an incomplete value, and the optional ones apart: *12 linked · 4 holders · 3 not recorded (1 incomplete) · 2 optional, not counted*. Unsaved changes are included.

## When nothing is linked yet

If no element is linked to a data item, the Linked view says so instead of the table, and tells you to link one from the element's **Data** tab (Related).

When your flows carry data items, a line below names how many components send or receive them, for example *3 components send or receive data items by flows: review them*. Click it to open the Not linked view.

A note says what the platform cannot work out from your flows: backups, replicas, snapshots, log stores and caches filled out of band. Link those yourself.

## Link what the flows show

The **Not linked** view lists each store, process and external entity that a flow carries a data item into or out of, when that element is not linked to the item. Only the element's own link counts: a boundary around it that is linked to the item does not.

Each row says why it is listed, for example *receives by Pay, sends by Settle*, and offers a button: **Link as Stored in** for a store, **Link as Handled by** for a process or an external entity. Grouped by **Holder**, a row shows the item's classification; grouped by **Data item**, the element's zone. A line at the top counts the flows that carry no data item at all.

### The order

Rows come in order of how much the data item matters:

1. a credential, or an item with any regulatory flag;
2. **Restricted**, then **Confidential**, then **Internal**;
3. unclassified;
4. **Public**.

### Link one or many

1. To link one, click its **Link as Stored in** or **Link as Handled by** button.
2. To link several, tick them. Nothing is ticked when the view opens. A group's box ticks the rows it shows that are not linked yet; there is no box that ticks everything.
3. In the bar that appears, click **Link n (saved now, not part of Save)**.

A link is saved at once: it does not wait for **Save**, and **Revert** does not take it back. A message at the foot says how many were linked, and names any element that could not be.

A row you linked stays in the list, marked **Linked**, until you change a filter, the search or the view. When a module records values on holdings, the row offers **Record values**, which opens that holding in the Linked view with its pane open.

### Undo a link

After a link, **Undo linking n** appears at the foot. It takes back the last link, but only the holdings that have no holding detail recorded on them yet. Before it unlinks anything, it reads the holding details again; if that read fails, it unlinks nothing and says so. Like a Set's **Undo**, it goes with your next edit, and it waits while a save is writing.

There is one undo at a time: setting a value on ticked holdings replaces it, and a new link replaces an earlier one.

## Edit one holding

When an installed module records values on holdings:

1. Click a cell. A pane opens beside the table on that holding, with the same form and guide as the element's expanded view.
2. Fill in the details. The row is marked as changed.
3. Click **Save** at the foot (see [Save](#save)).

Grouped by **Data item**, a data item's own fields, when a module shows any, are edited once, under the item's group head. Elsewhere they are read-only, with **Edit on the item**.

## Set one value on many holdings

When an installed module records values on holdings:

1. Tick the holdings. To tick quickly:
   - tick a group's box to tick the rows it shows;
   - click **Tick all … matching** (it names how many) to tick every row the filters leave, collapsed groups included.
2. In the bar that appears, pick the **Field** and the **Value**. When the table has only one holding detail column, the bar names that field instead of offering a list. **Not recorded (clear the value)** clears it.
3. If the value asks follow-up questions, a list appears for each: **Key protection** and **Key location** when **Encryption at rest** is **App**, for example. Choose an answer to set it with the value, or keep **Leave as it is** so each holding keeps what it has.
4. Read what the bar says before you set it, for example:
   - how many holdings already have a value that will be replaced;
   - what the value hides and will clear: a reason as *1 reason will be cleared*, any other field by its title, as *Backups will be cleared on 1 holding*. The review before you save lists these too;
   - which follow-up answers will be replaced, as *Key location will be replaced on 1 holding*, and which are kept, as *1 keeps its recorded Key location*;
   - what stays incomplete, with everything that is missing: *2 will be incomplete: Record where its key is kept.*
5. Click **Set for ticked**.

The ticks clear, and a message says what was set. **Undo** takes it back until your next edit. Nothing is saved yet: the changes wait for **Save**, like any other edit.

Some values come with a text field, a reason for example, and ready-made texts to start from (**Quick picks**). The bar then offers that field too, and says how many holdings keep the text they already have, or how many reasons a text you type will replace.

## Save

When an installed module records values on holdings, **Save** is at the foot, with **Revert** beside it while something is unsaved.

1. Click **Save** at the foot.
2. A review opens, titled for example *Save 3 holdings (4 changes)?*. It lists every change, grouped by field and by what it changes from and to. Open a group to see the holdings in it. **Keep current** on a line takes that one change back.
3. Click **Save** in the review to write everything, or **Back** to return to the table.

**Revert** at the foot takes back every unsaved change; with more than one holding changed, it asks first.

Closing Data holdings with unsaved changes asks first, with **Review and save…**, **Discard** and **Keep Editing**.

## Open a data item

Click a data item's name: the item's group head when grouped by **Data item**, or the item in a row when grouped by **Holder**. Its Data dialog opens over Data holdings, which stays open, with its unsaved changes, grouping and filters. See [Edit, classify and delete a data item](./EDITING_DATA_ITEMS.md).

When the dialog closes, keyboard focus goes back to the name you clicked. **Edit on the item**, in the pane, opens the same dialog, and focus goes back to it.

The item names in the **Not linked** view are not links.

## Go to an element

Click an element's name: a group head when grouped by **Holder**, or the element in a row when grouped by **Data item**. Its settings open on the **Data** tab, and Data holdings closes. Unsaved changes are asked about first.

A message at the top right says *Opened from Data holdings*, with **Back to Data holdings**. That opens the dialog again as you left it, with its grouping and filters.

## Go to a flow

The pane's **Flows that carry this item** lists every flow that carries the holding's data item, with how each one protects it (see [See the flows that carry the item](./HOLDING_DETAILS.md#see-the-flows-that-carry-the-item)). Click a flow's name: its settings open on the **Attributes** tab, and Data holdings closes. Unsaved changes are asked about first, and **Back to Data holdings** takes you back, as with an element.

## See where a data item is linked

A data item's dialog lists the elements linked to it, read-only, on a line above the tab's content, whichever tab is open, for example:

*Stored in: Customer database · Within boundary: Payments zone · Handled by: Checkout (process), Card network (external entity)*

The list shows for an item that already exists, once the model has loaded. A long list takes up to about three lines and scrolls inside them, so the dialog does not grow.

When you opened the item from Data holdings, or from an element's **Data** tab, each name is a link. Click one: the item's dialog closes, and Data holdings shows that holding, grouped by **Data item**, with the item's group open. Unsaved changes in the item's dialog are asked about first, and, from an element's **Data** tab, unsaved changes in the element's settings too.

## Troubleshooting

| Symptom | Cause | What to do |
|---------|-------|------------|
| There are no ticks, no **Not recorded** chip and no **Save** | No installed module records values on holdings. The holdings and the Not linked view still work | Check with whoever runs your platform which modules are installed, if you expect holding details |
| The dialog says the values could not be read | The platform could not be reached | Click **Try again**. Unsaved changes are kept |
| An element is under **Not linked** though its boundary is linked to the item | Only the element's own link counts | Link the element, or leave it if the item does not stay in it |
| A row marked **Linked** is still under **Not linked** | A linked row stays in view so the list does not jump while you work | Change a filter or switch views to refresh the list |
| **Undo linking** kept some holdings | Holding details are recorded on them now | Untick the item on the element's **Data** tab, which asks before it deletes the details |
| **Undo linking** says *Nothing unlinked: holding details could not be read* | The platform could not be reached, so it could not check for recorded details | Untick the item on the element's **Data** tab |
| A data item's dialog lists no holders | No element is linked to it yet, or the item is new | Link it from an element's **Data** tab, or from the **Not linked** view |
| A row you just fixed is still listed under **Not recorded** or **Not recorded, optional** | A row stays in view after a save fixes it, so the list does not jump while you work | Choose the filter again to refresh the list |
| **Set for ticked** is greyed out | No value is chosen yet, a typed reason is over its length limit, a save is running, or the values are still being read | Choose a value, shorten the reason, or wait for the save or the read to finish |
| An element's zone reads *Unknown* | A boundary up its chain is missing from the model as loaded. This happens when a boundary is deleted but moving its elements out of it failed | Reload the page, or reopen the model. The element then shows where the platform has it |

## Related

- [Data Items](./README.md)
- [Record holding details for an element](./HOLDING_DETAILS.md)
- [When a holding shows two values](./CONFLICTING_VALUES.md): the **Values disagree** chip.
