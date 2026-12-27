---
title: 'Record Holding Details for an Element'
description: 'Record how an element holds each of its data items, such as how each stored copy is encrypted, when an installed module asks for it'
category: 'documentation'
position: 4
navigation: true
tags: ['data-items', 'holdings', 'holding-details', 'modules', 'how-to']
---

# Record Holding Details for an Element

## What it is

Some facts belong to neither an element nor a data item alone, but to the pair: how *this* store keeps *this* data, for example. They are called **holding details**, and you record them per **holding**: one data item attached to one element.

Holding details exist only when an installed module asks for them. The module decides which details it asks for, what values they take, and on which kinds of element a missing value matters.

The **Dethernety General** module, which ships with the platform, asks how each stored copy is encrypted: see [How a stored copy is encrypted](#how-a-stored-copy-is-encrypted). Other modules can add their own.

When no installed module asks for holding details, the Data tab has no holding columns, and looks as described in [Add and attach data items](./ATTACHING_DATA_ITEMS.md).

## When to use it

- An element's Data tab shows **Not recorded** cells.
- You have attached a data item to a store, a process, an external entity or a boundary, and want to say how that element keeps it.
- A module you rely on asks for holding details.
- A module's own page links you to an element's holdings to fill in what is missing.
- A finding on the element's **Exposures** tab is about one of the data items it holds, and you want to record how that copy is protected.

## Before you start

- An installed module must **ask for holding details**. **Dethernety General** does.
- The data items must be **attached** to the element: only a ticked item has holding details. See [Add and attach data items](./ATTACHING_DATA_ITEMS.md).
- Holding details apply to **stores, processes, external entities and boundaries**. A data flow carries data but holds none, so its Data tab shows no holding columns.

## What you see on the Data tab

When an installed module asks for holding details, the **Data** tab of a store, a process, an external entity or a boundary has:

- **Holding detail columns**, after **Class**: one for each detail a module shows there. **Dethernety General** shows **Encryption at rest**. Hover over a heading to see the name of its section in the form, and the detail's name.
- **A cell for each ticked item**, which reads one of:
  - the recorded value, in short;
  - **Not recorded** with a solid coloured outline, where a value is expected on this kind of element;
  - **Not recorded** with a dashed grey outline, where a value is optional here. Hover over it for the hint;
  - a value with a note under it, when it needs more detail to be complete. For example, *App* with *Record where its key is kept.* under it. The note names everything that is missing. Hover over the cell to read all of it.
- **A not-recorded button** beside the view switch, reading for example **2 not recorded**, when some ticked items have details not recorded or incomplete where they matter. The same number shows beside the **Data** tab's own label.
- **An expand button** beside the table, **Open expanded view of holdings**.

The outline tells the two kinds of **Not recorded** apart: solid where the value matters here, dashed where it is optional.

The cells are read-only. You edit holding details in the expanded view.

## Record holding details

1. Open the element's settings and its **Data** tab.
2. Open the expanded view, titled **Holdings of** and the element's name, for example *Holdings of Customer database*. There are four ways in:
   - click a cell, to open it on that item;
   - click the not-recorded button (**2 not recorded**, for example), to open it on the items not recorded yet, with the cursor in the first empty field;
   - click **Open expanded view of holdings**, to open it on all of them;
   - from the element's **Exposures** tab, on a finding about held data, click **Open the question**, to open it on the item the finding is about, with the cursor in the question. A finding that names no question has **Record protection for this holding** instead, which opens it on the item (see [Managing Findings → Findings about held data](../MANAGING_FINDINGS.md#findings-about-held-data)).
3. On the left, under the list head (*Data items Customer database holds*, for example), pick an item. The filters above the list switch between **All** and **Not recorded**, each with its count.
4. On the right, fill in the details. There is one section per module. A guide sits beside each field. Some fields appear only for certain values, and some text fields offer ready-made texts to start from.
5. Click **Save**. When you changed one item, it is saved at once. When you changed more, a review lists every change first: click **Save** in it to save them all together, **Keep current** on a line to take that change back, or **Back** to go on editing. It is the same review as in [Data holdings](./DATA_HOLDINGS.md#save).

   ![The Holdings of Customer database dialog. On the left, under All, with 2, and Not recorded, with 1, are All 2 items, Customer records and Order history, which is marked Not recorded. Customer records is selected. Its fields are in the middle, under Stored copy: Encryption at rest, Key protection, Key location and Backups, all filled in. The guide for Encryption at rest is on the right.](../images/data-items/holdings-of.webp)

Until you save, an item you changed is marked in the list. **Revert** takes back everything not yet saved.

## Answer for all items at once

When an element holds two or more data items, a row above them, **All 5 items** for example, lets you answer for all of them together. The answers go onto each item: nothing is kept on the element itself.

1. In the expanded view, click the **All … items** row. It covers every item, also those the **Not recorded** filter leaves out.
2. Read how the items answer each question now, unsaved changes included:
   - *Encryption at rest: None on all 5 items*: they all give the same answer;
   - *Encryption at rest: Mixed: None 3 · not recorded 2*: they differ, with how many give each answer;
   - *recorded differently*, or *missing on some links*: the item's own record disagrees (see [When a holding shows two values](./CONFLICTING_VALUES.md));
   - *Backups, asked on 3 items: …*: a follow-up question, counted only on the items it is asked on.
3. Choose an answer. If it has follow-up questions with a list of answers, a list appears for each: choose an answer, or keep **Leave as it is**.
4. Apply it:
   - **Fill the 2 empty ones** sets it on the items with no answer to the question. An item that already has the same answer gets only the follow-ups it lacks. All other items are left alone.
   - **Replace 2 that differ: Card number, Email** appears when some items have a different answer, and changes those. It names up to three items and counts the rest; hover over it to see them all. A line under it says which follow-up answers it clears, for example *Replacing clears Backups on 1 item*.
5. Check the items in the list, then click **Save**.

A fill or a replace is not saved until you click **Save**. **Undo**, at the foot, takes back the last one. It is there until you edit an item, change the filter, revert, delete an item or save.

When a module's answer also asks for a text, such as a reason, the text is not asked here: fill it in on each item.

## What you see in the expanded view

- **Marks on the list.** Each item shows whether it has unsaved changes, whether its values disagree (see [When a holding shows two values](./CONFLICTING_VALUES.md)), and whether a detail is **Not recorded** (outlined where it matters here) or *Not recorded, optional*.
- **What the classes add to the guide.** A field's guide starts with the module's text. Under it comes what the element's own class says about that field, then what the data item's data class says, each under **For** and the class's name. A class with nothing to say about the field adds nothing, and neither does an element or an item with no class. If a class cannot be read, its part is left out, and it is read again the next time you open the holding.
- **The data item's own fields.** A module can also show some of the data item's own fields here, such as how long the data must be kept. They belong to the data item, not to the holding, so every element holding the item shows the same value. You don't edit them here: click **Edit on the item** to open the item's Data dialog on top of this view, and you come back here when it closes. An item with no class asks to be classified first, because these fields come with its class.
- **The flows that carry the item,** under the form. See [See the flows that carry the item](#see-the-flows-that-carry-the-item).
- **A way back.** When you came here from a module's page, a button beside **Close** takes you back to it.

## See the flows that carry the item

Under an item's form, **Flows that carry this item** lists every data flow in the model that carries it, and how each one protects it on the way. It is there in the expanded view and in the pane of [Data holdings](./DATA_HOLDINGS.md#edit-one-holding).

Each flow shows its name, the elements it runs between, and **here** when one of them is this element. Then come the names of its open exposures about the connection, if any, and one line:

| The line reads | Meaning |
|----------------|---------|
| *Encryption in transit: Required · Minimum version: TLS 1.3*, for example | The flow's connection answers |
| *No connection answers* | The flow's class asks about the connection, but nobody has answered |
| *Its class asks no connection questions* | There is nothing to answer on this flow |
| *Not assessed: no class found* | No class was found for the flow. If it has none, give it one on its **General** tab |
| *Could not be read*, or *Its findings could not be read* after the answers | The platform could not be reached. Click **Try again** |

Flows with open exposures come first, the highest score on top, then flows with no connection answers, then the rest. An exposure you have disposed of is not shown.

The list is read-only. To change an answer, click the flow's name: this view closes, and the flow's settings open on the **Attributes** tab, where you click a category to answer its questions. Unsaved changes are asked about first. When you came from Data holdings, **Back to Data holdings** at the top right takes you back.

## How a stored copy is encrypted

The **Dethernety General** module asks how this element's copy of the data item is protected where it is stored. Its section in the form is titled **Stored copy**. The first question is always shown. Your answer decides which of the others are asked:

| Field | Asked when **Encryption at rest** is | What it records |
|-------|--------------------------------------|-----------------|
| **Encryption at rest** | Always asked | How this copy is protected. See [Choose the level](#choose-the-level) |
| **Key protection** | **Storage** or **App** | What protects the key that decrypts this copy: **Symmetric**, **RSA or elliptic curve**, **Post-quantum**, **Weak algorithm or short key**, or **Unknown** |
| **Key location** | **Storage** or **App** | Where that key is kept: **With the data**, **Separate (KMS, HSM or the application)**, **Held by the client**, or **Unknown** |
| **Backups** | **None** or **Storage** | Whether the backups of this copy are encrypted: **Not encrypted**, **Encrypted**, **No backups**, **Modelled separately**, or **Unknown** |

The guide beside each field says what counts, and where to find the answer.

### Choose the level

The list shows a short name for each answer, with its full name under it where the two differ:

| Answer | Full name | Choose it when |
|--------|-----------|----------------|
| **None** | None | The copy is not protected where it is stored |
| **Storage** | Storage level (disk, TDE, SSE) | The disk, the database or the bucket is encrypted. The element decrypts the data when it reads it |
| **Memory** | In memory only | The copy is kept in clear, only in memory, and never reaches a disk that this element keeps. An encrypted, tokenized or masked copy in memory takes that answer instead |
| **App** | Application or field level | The application encrypts the data, or single fields are encrypted |
| **Token** | Tokenized or hashed | The copy holds a token or a hash, not the full value |
| **Masked** | Masked or truncated | The copy holds only part of the value |
| **Secret mgr** | Secret manager | A secret manager keeps the value |
| **Not stored** | Not stored | This element keeps no copy. Nothing is judged then |
| **Unknown** | Unknown | Someone looked, and could not find out |

- **Several levels in place?** Record the one nearest the data: **App** before **Storage**.
- **A cache or a queue in memory?** Choose **Memory** only when nothing writes the copy to a disk. If the element takes snapshots, keeps an append-only file, uses unencrypted swap or writes memory dumps, choose **None**, or **Storage** when that disk is encrypted. With **Memory**, no question about keys or backups is asked.
- **Only some fields encrypted?** Record the level that covers the rest, or split the data item in two.
- **A plain hash of something that can be guessed,** such as an email address or a phone number, is not protection: record **None**.
- **Nobody has looked yet?** Leave it **Not recorded**. **Unknown** is for when someone looked.

### When an answer is incomplete

An answer is incomplete while a question it opens has no answer, or while any of the answers is **Unknown**. The form says what is missing under the field, for example *Record where its key is kept.* The cell on the Data tab says the same under the value.

**Where it counts.** On a store or a boundary, a missing or incomplete answer is a gap: its cell has the solid outline, and it counts in the not-recorded button. On a process or an external entity, the questions are optional. An empty cell has the dashed outline, and the expanded view says *Optional on processes and external entities: record it when this holder keeps a copy.*

### When a change hides an answer

When you change an answer so that another question is no longer asked, the form says what happens to the answer you gave there, for example *Backups will be cleared when you save*, with **Undo**. If that answer was never saved, it says *Backups will not be saved* instead.

## Closing with unsaved changes

Closing the view with changes not yet saved, also by a flow's name, asks first:

| Choice | What happens |
|--------|--------------|
| **Save & Close** (one item changed) | Saves it, then closes. If anything is refused, the view stays open on it |
| **Review and save…** (more than one item changed) | Lists every change first. **Save** in the list saves everything, then closes, unless anything is refused. **Back** returns to the view, with your changes kept |
| **Discard** | Closes and drops the unsaved changes |
| **Keep Editing** | Goes back to where you were |

## Holding details and detaching

Holding details live on the holding. When you detach a data item from the element, or delete the data item from the model, its holding details there are deleted with it. Ticking the item again later does not bring them back. The confirmation lists what will be deleted before you agree. See [Detach a data item](./ATTACHING_DATA_ITEMS.md#detach-a-data-item).

## Troubleshooting

| Symptom | Cause | What to do |
|---------|-------|------------|
| No holding columns on the Data tab | No installed module asks for holding details, or the selected element is a data flow, which carries data but holds none | Check with whoever runs your platform which modules are installed. Select a store, process, external entity or boundary |
| A cell on a store or a boundary shows an answer, and still counts as not recorded | A question that the answer opens has no answer yet, or an answer is **Unknown** | Open the holding: the note under the field says what is missing |
| The tab says *Holding details could not be read* | The platform could not be reached for the values | Click **Try again** |
| The **Not recorded** filter lists more items than the button counted | The button counts only the details that matter on this kind of element; the filter lists every item with a detail missing, optional ones included, marked *Not recorded, optional* | Fill in the ones with a solid outline first |
| After **Save**, a field is marked with a reason, and some changes are still unsaved | The platform refused those values; the rest were saved | Correct the marked value, or take the change back, and save again |
| **Save** says *Could not save. Your changes are kept.* | The platform could not be reached | Your changes are still there. Save again once the connection is back |

## Related

- [Data Items](./README.md)
- [Review and set holdings across the model](./DATA_HOLDINGS.md): every holding of the model in one view, and one value set on many at once.
- [When a holding shows two values](./CONFLICTING_VALUES.md)
- [Managing Findings → Findings about held data](../MANAGING_FINDINGS.md#findings-about-held-data)
- [Understanding Modules](../UNDERSTANDING_MODULES.md)
