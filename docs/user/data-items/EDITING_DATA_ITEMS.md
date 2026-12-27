---
title: 'Edit, Classify and Delete a Data Item'
description: 'Open a data item, change its details and class, raise an issue on it, or delete it from the model'
category: 'documentation'
position: 3
navigation: true
tags: ['data-items', 'data-dialog', 'class', 'delete', 'how-to']
---

# Edit, Classify and Delete a Data Item

## What it is

A data item has one dialog where everything about it is edited: its name and description, its classification, how long it must stay secret, its data class and that class's attributes, the controls that protect it, and its exposures. The same dialog deletes it from the model.

A data item is one object in the model. An edit you make here shows on every element it is attached to.

## When to use it

- A data item's name or description is wrong or vague.
- You want to classify it: its sensitivity and regulatory flags, its data class.
- You want to record how long its content must stay secret.
- You want to assign controls to it, review its exposures, or raise an issue on it.
- The data no longer exists in the system, and the item should leave the model.

## Open a data item

On any element's **Data** tab, or in [Data holdings](./DATA_HOLDINGS.md#open-a-data-item), click the data item's **name**. Its dialog opens, titled for example *Data item: Customer records*, with the tabs **General**, **Attributes**, **Controls** and **Exposures**.

A module page can also open a data item's dialog directly: the model opens in the editor with the dialog on top, on **General**, and nothing selected on the canvas. If the item is no longer in the model, the editor says *The linked data item is not in this model.*

![The dialog titled "Data item: Customer records", on its General tab. A line at the top, above the fields, reads "Stored in: Backup storage, Customer database · Handled by: Load balancer (process), Web server (process)", with each name a link. Name and Description are filled in; below them, Sensitivity and Origin read Unclassified, Credential reads Unknown, Regulatory flags is empty, and Must stay secret for and Secret until read Not recorded. On the right, the Class box shows Customer & Personal Data, its category, Sensitive Information, its module, dethernety-general, its description, and a Change button. Along the bottom are Delete, Add issue and Add risk on the left, and "No changes to save", Cancel and a disabled Save button on the right.](../images/data-items/data-dialog-edit.webp)

The dialog opens on top of whatever you opened it from. When it closes, you are back where you were.

## Change its details

1. On **General**, edit **Name**, **Description**, or the classification fields (**Sensitivity**, **Regulatory flags**, **Origin**, **Credential**; see [Classifying Data Items](../COMPONENT_CONFIGURATION_GUIDE.md#classifying-data-items)).
2. Click **Save** at the bottom right. **Revert** appears before it while you have unsaved changes, and takes them back.

Closing the dialog with unsaved changes asks what to do with them. **Save & Close** saves them first; **Discard** closes it without saving; **Keep Editing** takes you back to it.

## Pick or change the class

A data item takes one **data class**, from the classes your installed modules provide. The class decides which attributes the **Attributes** tab asks, and the exposures they raise.

1. On **General**, under **Class** on the right, type in **Search classes** and click a class in the list. If the item has a class already, click **Change** first.
2. On a saved item, the class applies straight away, and the box shows its name, category, module and description. In the **New data item** dialog, it is saved with the item when you click **Create**.

Changing a class that is already set asks first, because the attributes you answered belong to the old class. A data item's class can be changed here, but not removed. Searching, browsing and changing work as for every element: see [How an Element Gets Its Class](../COMPONENT_CONFIGURATION_GUIDE.md#how-an-element-gets-its-class).

Then answer the class's questions. The **Attributes** tab has a row for each category of questions: click one to answer it in the attributes dialog. On a new item, the tab asks you to save the item first. See [Configuring Data Attributes and Exposures](../COMPONENT_CONFIGURATION_GUIDE.md#configuring-data-attributes-and-exposures).

## Record how long it must stay secret

Two fields on **General**, under **Origin** and **Credential**, record how long the item's content stays valuable to an attacker who records it today. That is not how long you keep the data.

| Field | What it records |
|-------|-----------------|
| **Must stay secret for** | A period: **Not secret (public)**, **Up to 1 year**, **Up to 5 years**, **Up to 10 years**, **Up to 25 years** or **More than 25 years** |
| **Secret until** | For a single document whose content does not change, such as a contract or a design: the last year it must stay secret, four digits from 2000 to 2100 |

Record one or the other. Choosing a period empties **Secret until**, and typing a year clears **Must stay secret for**. An empty field reads *Not recorded*.

1. On **General**, pick a period in **Must stay secret for**, or type a year in **Secret until**.
2. Click **Save**. On a new item, the two fields are saved once the item is created.

**The guides.** The info button beside each field opens its guide: what the field asks, its security impact, and how to find the answer. When the item's data class has its own guidance for the field, it follows under **For** and the class's name.

**When the save is refused.** The reason shows under the two fields, and what you entered stays there to correct. Your other changes to the item are saved.

**A year out of range.** A year outside 2000 to 2100, or anything other than four digits, shows *A year from 2000 to 2100* under **Secret until**, and **Save** stays disabled until you correct or empty it.

## Controls, exposures and issues

- **Controls** lists the controls assigned to the data item. Click **Add control** to add one; untick a control to remove it, and confirm with **Unlink**. A control on a data item covers that item's own exposures, not the elements it is attached to. See [Working with Security Controls](../WORKING_WITH_SECURITY_CONTROLS.md#universal-control-assignment).
- **Exposures** lists the exposures the item's class raises. Click an exposure's name to open it in the expanded view, where you affirm, dispose or customize it. See [The element settings window → Exposures](../ELEMENT_SETTINGS.md#exposures) and [Managing Findings](../MANAGING_FINDINGS.md).

  When an element holds the item, a **Show** control above the table switches between **Own**, the item's own exposures, and **About this item, on holders**, the findings about this item on the elements that hold it. See [Managing Findings → Findings about held data](../MANAGING_FINDINGS.md#findings-about-held-data).

  While the item has no class, the tab says *Not assessed: no class found.* above the list. [Pick a class](#pick-or-change-the-class) to have the item assessed.
- **Raise an issue** with the **Add issue** button (a warning triangle with a plus) at the bottom left, after **Delete** and before **Add risk**. The issue links to the data item. See [Issue Management Guide](../ISSUE_MANAGEMENT_GUIDE.md).

## Delete a data item from the model

Deleting removes the data item from the model, and from every element it is attached to. If you only want it off one element, [detach it](./ATTACHING_DATA_ITEMS.md#detach-a-data-item) instead.

1. Open the data item, and click **Delete** at the bottom left.
2. A confirmation asks first, for example *Delete Order history from the model? This cannot be undone.*

   ![The Delete data item confirmation, asking "Delete Order history from the model? This cannot be undone.", with Cancel and Delete.](../images/data-items/delete-confirm.webp)

3. Click **Delete**.

**When elements hold holding details for the item,** the confirmation also lists them, element by element, says they are deleted with the item, and the button reads **Delete item and values**.

After the delete you are back where you opened the item from. On the Data tab, keyboard focus moves to the next item's name.

## Troubleshooting

| Symptom | Cause | What to do |
|---------|-------|------------|
| A warning says a save is still running, and the save or the control change is refused | An earlier save of the item, such as the one that runs after you pick a class, has not finished | Wait a moment and try again. Your edits stay in the form. If it does not finish, reload the page |
| **Save** is disabled although you changed something | **Secret until** holds a year outside 2000 to 2100, or something other than four digits | Correct the year, or empty the field |
| The **Exposures** tab has no **Show** control | No element holds the item | Attach it to the store, process, external entity or boundary that holds it: see [Add and attach data items](./ATTACHING_DATA_ITEMS.md) |
| The class you need is not in the list | No installed module provides it | Classes come from modules: see [Understanding Modules](../UNDERSTANDING_MODULES.md) |
| The delete confirmation says *Holding details could not be checked; deleting it may delete recorded values* | The platform could not be asked what is recorded | Click **Try again** in the confirmation. If it still fails, cancel, or delete with **Delete item and values**, knowing that any recorded details go with it |
| An edit does not show on another element | You may have opened a different item with a similar name: a data item is one object, so an edit shows everywhere it is attached | Search for the name on the **Data** tab in the **All** view |

## Related

- [Data Items](./README.md)
- [Add and attach data items](./ATTACHING_DATA_ITEMS.md)
- [Record holding details for an element](./HOLDING_DETAILS.md): the item's own fields there open this dialog with **Edit on the item**.
- [Component Configuration Guide](../COMPONENT_CONFIGURATION_GUIDE.md)
