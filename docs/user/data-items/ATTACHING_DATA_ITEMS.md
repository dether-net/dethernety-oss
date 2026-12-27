---
title: 'Add and Attach Data Items'
description: 'Create a data item from an element, and attach it to or detach it from the elements that handle it'
category: 'documentation'
position: 2
navigation: true
tags: ['data-items', 'data-tab', 'attach', 'how-to']
---

# Add and Attach Data Items

## What it is

Every element's settings window has a **Data** tab. It lists the model's data items and shows, with a tick, which of them this element handles. From there you create new data items and attach existing ones.

![The Data tab of the store Customer database. Along the top are a search field, the switch with All selected beside Related and Own, a "1 not recorded" button, and a New data item button. The table below has Name, Description, Class and Encryption at rest columns. Customer records and Order history are ticked; Payment card data and Session tokens are not. Encryption at rest reads Storage for Customer records and Not recorded, outlined, for Order history. The pager at the bottom reads Items per page 5 and 1–4 of 4.](../images/data-items/data-tab.webp)

## When to use it

- You are modelling what data the system handles, and an element keeps, processes, receives or carries some of it.
- You add an element to the model, and it handles data that is already modelled.
- An element stops handling some data, and its attachments should say so.

## Before you start

Open the element's settings: double-click a component, a boundary or a data flow on the canvas. The settings window opens at the bottom of the editor, over the canvas, titled with the element's type and name, for example *Store: Customer database*. Click its **Data** tab.

## Add a new data item

1. On the **Data** tab, click **New data item** at the right of the toolbar. In a narrow window the button reads **New**.
2. The **New data item** dialog opens on its **General** tab. Enter a **Name** (required) and, optionally, a **Description**.

   ![The New data item dialog on its General tab. Name reads Shipping addresses and Description reads "Delivery addresses entered at checkout." Below them, Sensitivity and Origin read Unclassified, Credential reads Unknown, Regulatory flags is empty, and Must stay secret for and Secret until read Not recorded. The Class box on the right has a search field with a list of classes under it, and no class picked. At the bottom right are Revert, Cancel and Create.](../images/data-items/new-data-item.webp)

3. Optionally, classify it now: **Sensitivity**, **Regulatory flags**, **Origin** and **Credential** (see [Classifying Data Items](../COMPONENT_CONFIGURATION_GUIDE.md#classifying-data-items)). Then pick its class in the **Class** field on the right (see [Edit, classify and delete a data item](./EDITING_DATA_ITEMS.md#pick-or-change-the-class)).
4. Click **Create** at the bottom right.

The new data item is attached to the element you created it from. The dialog stays open, now for editing, and gains a **Controls** tab. When the item has a class, you can answer its questions from the **Attributes** tab.

## Attach a data item to an element

1. On the element's **Data** tab, find the data item. Use the switch to choose which items are listed:

   | View | Lists |
   |------|-------|
   | **All** | Every data item in the model |
   | **Related** (the default) | The items this element holds, and those on the elements directly connected to it: for a component, the data flows that arrive at or leave it; for a data flow, its source and target |
   | **Own** | Only the items this element holds |

   To attach an item that is not on this element or its neighbours yet, switch to **All**.
2. Tick its box. The attachment is saved at once: there is no separate Save step.

To narrow a long list, type in **Search**. It matches the item's name, description and class name, ignores case, and filters as you type. The pager under the table sets how many items a page shows (5, 10, 25, 50 or All), and moves between pages.

## Detach a data item

1. Clear the item's box.
2. A confirmation asks first, for example *Remove data item 'Session tokens' from this element?* The box stays ticked while it asks.

   ![The Remove data item confirmation, asking "Remove data item 'Session tokens' from this element?", with Cancel and Remove.](../images/data-items/detach-confirm.webp)

3. Click **Remove**. The box clears. The data item stays in the model; it is no longer attached to this element.

**Cancel** leaves the item attached and its box ticked.

**The box in the table's header acts on the whole page.** When every item on the page is ticked, clearing it detaches them all, after one confirmation that names every item it removes. When none or only some are ticked (the box is empty or shows a dash), clicking it **ticks every item on the page**: they are all attached and saved at once, with no confirmation. Check the page before you click it.

**When the element has holding details for the item,** the confirmation lists them, says they are deleted with the attachment, and the button reads **Remove and delete values**. Ticking the item again later does not bring them back. See [Record holding details for an element](./HOLDING_DETAILS.md).

## What you see

- **Name** is a link: it opens the item's Data dialog (see [Edit, classify and delete a data item](./EDITING_DATA_ITEMS.md)).
- **Description** shows one line; hover over it to read the whole text.
- **Class** shows the item's data class as a chip, or *No class*.
- **Holding columns** appear after Class on a store, a process, an external entity or a boundary, when an installed module asks for holding details. **Dethernety General** adds **Encryption at rest**. See [Record holding details for an element](./HOLDING_DETAILS.md).

## Troubleshooting

| Symptom | Cause | What to do |
|---------|-------|------------|
| A data item you know exists is not in the list | The **Related** or **Own** view hides items this element and its neighbours do not hold, or the search filters it out | Switch to **All**, and clear **Search** |
| A ticked item is not on the first page | The list pages five items at a time by default | Use the pager's arrows, or choose a larger **Items per page** |
| The detach confirmation says *Holding details could not be checked; removing it may delete recorded values* | The platform could not be asked what is recorded for this holding | Click **Try again** in the confirmation. If it still fails, cancel, or remove it with **Remove and delete values**, knowing that any recorded details go with it |
| **Create** is disabled in the **New data item** dialog | The hint beside it says why: the name is empty (*Give it a name to save it*), or **Secret until** is not a year from 2000 to 2100 (*Correct the year to save it*) | Enter a name, or correct or empty the year |
| A new data item does not appear on another element | Creating an item attaches it only to the element you created it from | Open the other element's **Data** tab and tick the item |

## Related

- [Data Items](./README.md): the overview and the other pages in this set.
- [Edit, classify and delete a data item](./EDITING_DATA_ITEMS.md)
- [Record holding details for an element](./HOLDING_DETAILS.md)
- [The element settings window](../ELEMENT_SETTINGS.md)
