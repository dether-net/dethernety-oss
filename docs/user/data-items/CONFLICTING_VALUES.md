---
title: 'When a Holding Shows Two Values'
description: 'Why a holding detail can be recorded differently in more than one place, which value is shown, and how to settle it'
category: 'documentation'
position: 6
navigation: true
tags: ['data-items', 'holdings', 'holding-details', 'conflicts', 'troubleshooting']
---

# When a Holding Shows Two Values

## What it is

Holding details exist only when an installed module asks for them, for example **Encryption at rest** from the **Dethernety General** module. See [Record holding details for an element](./HOLDING_DETAILS.md).

A holding (one data item attached to one element) is usually a single link. Now and then the platform holds **more than one link** for the same element and data item, for example when the same item was attached to the same element twice at the same moment. Each link carries its own holding details, so the links can disagree: one says one thing, another says something else, or says nothing.

When they disagree, the holding detail shows **the weakest** of the recorded values. The module that asks for the detail orders its values from weakest to strongest, so a disagreement never makes a holding look safer than its weakest record. For a detail with no such order, a text for example, the value recorded last is shown.

## When you see this

- A holding detail says *Recorded differently in 2 places; showing the weakest*, or the same with another number.
- Data holdings shows a **Values disagree** chip, or a row marked *Values disagree*.
- You updated a model on the platform from a model file, and a holding still shows a value you thought the file had changed.

## What you see

In the element's expanded view (titled **Holdings of** and the element's name), or in the pane of **Data holdings**, the detail says:

- *Recorded differently in 2 places; showing the weakest* (with the number of links), adding *, and some with no value* when a link has none;
- a **Make them all …** button for each value recorded, naming the value.

In **Data holdings**, the **Values disagree** chip counts these holdings and lists them, and each one is marked *Values disagree*. In an element's expanded view, the list head shows *Values disagree* with its count.

## Settle it in the editor

1. Open the holding: from the element's Data tab and its expanded view (see [Record holding details for an element](./HOLDING_DETAILS.md#record-holding-details)), or from **Data holdings** with the **Values disagree** chip (see [Review and set holdings across the model](./DATA_HOLDINGS.md)).
2. Choose the right value with its **Make them all …** button. That works for the value shown too, when it is the right one. The line now says *All will be set to …* with the value, *… when you save*; **Undo** takes the choice back.
3. Click **Save**. The value is written to every link of the holding, and the disagreement is gone.

Typing a different value into the field, setting one with **Set for ticked** in Data holdings, or replacing it with **Replace … that differ** for all of an element's items, also writes it to every link when you save.

## With model files

A model can be exported to a model file, edited outside the platform, and the platform's copy then updated from the file: a **push**. An export writes one value per holding: the one shown, so the weakest, or the latest for a detail with no weakest-to-strongest order. A file holds holding details only when the tool that wrote it carries them; a file without them changes none.

When you push a file, what happens to a holding whose links disagree depends on what the file holds for it:

| You push a file that… | What happens |
|-----------------------|--------------|
| holds the value shown, unchanged | Nothing changes, and the links still disagree. The file matches what is shown, so there is nothing to send |
| holds a different value | That value is written to every link of the holding, and the disagreement is gone |
| leaves the detail out | Nothing changes |

So a file can settle a disagreement only by changing the value. To keep the value that is shown, settle it in the editor with its **Make them all …** button.

## Troubleshooting

| Symptom | Cause | What to do |
|---------|-------|------------|
| After a push from a model file, the holding still shows *Recorded differently…* | The file held the value already shown, so nothing was sent | Settle it in the editor, as above |
| The weakest value is shown, but you know the stronger one is right | The platform shows the weakest on purpose while the links disagree | Choose the right value with its **Make them all …** button, and save |
| The disagreement comes back after you settled it | Something attached the data item to the element again, making another link | Settle it again. If it keeps coming back, find what attaches the item, such as a script or an integration |

## Related

- [Data Items](./README.md)
- [Record holding details for an element](./HOLDING_DETAILS.md)
- [Review and set holdings across the model](./DATA_HOLDINGS.md)
