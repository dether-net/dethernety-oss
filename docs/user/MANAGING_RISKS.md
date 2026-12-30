---
title: 'Managing Risks'
description: 'Record risks on a model from an element, an exposure, a data item or the model; state, assess and treat them; and review them on the Risks page and its matrix.'
category: 'risks'
position: 9
navigation: true
tags: ['intermediate', 'guide', 'risks', 'risk-register', 'treatment', 'matrix', 'workflow']
---

# Managing Risks

*Record what may happen, say how likely and how bad you judge it, and decide what to do about it.*

## Overview

A **risk** is something that may happen to the system your model describes. You write it down as a statement, assess its likelihood and impact yourself, decide a treatment, and give it an owner and dates. Each model keeps its own risks, and the **Risks** page shows them across models.

A risk can carry **evidence**: links to the element or exposure in the model that grounds it. Evidence is added when you raise the risk from an element or an exposure, or when you add the element or exposure to a risk that already exists.

### Risk, issue or finding?

The **Add risk** dialog says it in one line when you add a risk on a model, and so does the **Risks** page while it has no risks: *A risk is something that may happen, judged by management. An issue is work to track.*

| | Risk | Issue | Exposure (a finding) |
|---|---|---|---|
| What it is | Something that may happen, stated and judged by people | Work to track | A weakness a module derived from an element's class and attributes |
| Who creates it | You | You | A module, automatically |
| Where you see it | The **Risks** page | The **Issues** page | An element's **Exposures** tab |
| Its decision | A **treatment** | A status, and a reason when it is closed | A **disposition** |

Two things that sound alike are not risks in the register:

- **The Confirmed risk badge** on an exposure is the exposure's own state after you affirm it. It is not an entry on the Risks page. See [Managing Findings](MANAGING_FINDINGS.md).
- **The Risk Accepted disposition** mutes an exposure. It is not a risk's **Accept** treatment.

## Before you start

- You need a saved model. Risks are recorded on a model, so an element must be saved before you can raise a risk on it.
- To raise a risk on an exposure, the element's class must have produced exposures. See [Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md).

## Add a risk

Every place below has an **Add risk** button with a scale icon. It opens the **Add risk** dialog for that place, which the dialog names on its first line.

| Start from | Where the button is | The dialog says | Evidence linked |
|---|---|---|---|
| An exposure | Open an element's settings window, go to the **Exposures** tab and click the exposure's name. The button is at the bottom left of the dialog that opens, after **Add issue** | *On {exposure} · {element}* | The exposure |
| An element | The element's settings window (double-click the node or the flow on the canvas), at the bottom left after **Add issue**. The element must be saved | *On {element}* | The element |
| A data item | The data item's **Data** dialog, at the bottom left after **Add issue**, for a data item that already exists. See [Edit, Classify and Delete a Data Item](data-items/EDITING_DATA_ITEMS.md) | *On {data item}* | The data item |
| The model | The **Model** dialog, at the bottom left after **Add issue** (right-click a model card in the Browser, or click **Model settings**) | *On the model {name}* | None |
| The Threat Report | Under the map on the **Start here** tab, for the selected place. At the bottom of the details of an exposure on the **Exposures** tab, of a data flow that breaks a rule or is worth a check on the **Zone rules** tab, and of the window of an element. See the [Threat Report guide](threat-report/README.md) | *On {exposure} · {element}*, or *On {element}* | The exposure, or the element |
| The Risks page | **New risk** | *On the model {name}*, or a **Model** field to pick one | None |

On an element, an exposure or a data item, the button counts the open risks already on that element and gives the count in its tooltip, such as *2 open risks already on this element*; the button itself shows no number. On an exposure the count is its element's: *…already on this exposure's element*.

### Write the statement

1. Fill in the three parts of the statement. All three are required.
   - **Because…** — the cause. When you start from an exposure it is pre-filled with *{exposure} on {element}*; from an element, with the element's name; from a zone rule in the Threat Report, with what the rule says on the data flow. Change it to say what you mean.
   - **…may occur** — the event.
   - **…resulting in** — the impact.

   The **Preview** line under them shows the sentence as it will read: *Because {cause}, {event} may occur, resulting in {impact}.* A part you have not written yet shows as *…*.
2. Choose **Likelihood** and **Impact**, or leave them on *Not assessed*. The line under them says what both are: *Your judgement, not a computed value.* The values are:
   - Likelihood: **Rare**, **Possible**, **Likely**, **Almost certain**.
   - Impact: **Low**, **Medium**, **High**, **Critical**.

   You can clear either one again.
3. Open **Details** if you want to record more: **Owner**, **Review by**, **Treatment** (**Undecided** until you choose), **Treatment plan**, **Treatment due** and **Notes**.
4. Click **Save**.

You see *Risk {reference id} recorded.* with a **View in Risks** button, which opens the Risks page on the new risk. The platform gives every risk a **reference id**, such as `DT-CS-250314-3`: a prefix from the model, the day it was created and a number. The id is unique within the model, and the platform never gives an id it made to another risk, even after the risk is deleted.

**When Save stays off,** the line beside it says why: *Save needs: …* lists the fields still empty, and *Fix: …* lists the fields to correct (too long, a control character, or not a date).

### The exposure's score is for reference only

When you start from an exposure that has a score, the dialog shows *Exposure score (CVSS-like): 7.5. For reference only; it does not set the impact.* The impact is yours to judge: an exposure's score describes a weakness, not the consequence for your business.

When the exposure has a disposition, the dialog says so: *This exposure is marked {kind} by {who} on {day}. That is the exposure's disposition, not this risk's treatment.*

## Add to an existing risk

When you start from an element, an exposure or a data item, the dialog offers two modes: **New risk** and **Add to an existing risk**. Use the second when the risk is already recorded and this element or exposure is more evidence for it.

1. Click **Add to an existing risk**. The list **Open risks in this model** appears, with the risks on this element first, then the newest.
   - A risk tagged **on this element** already has this element as evidence.
   - A risk tagged **already linked** already carries this exact element or exposure, and cannot be chosen.
   - Type in **Search** to filter by reference id, owner or statement.
2. Choose a risk.
3. Click **Add to risk**. You see *Added to {reference id}.* with **View in Risks**.

If the model has no open risks, the dialog says *This model has no open risks yet.* and offers **New risk**.

## Edit a risk

On the Risks page, expand the risk and click **Edit**. The **Edit risk** dialog opens with **Details** expanded. Besides the fields above, you can change the **Reference id**. It cannot be empty, and if another risk in the model already uses it, the field says *Another risk in this model already uses this reference id.*

Click **Save**. You see *Risk {reference id} saved.* If nothing has changed, Save stays off with *Nothing has changed.*

When you choose a treatment, the risk records who decided it and when: *Treatment decided by {who} on {day}.*

**Cancel with unsaved changes** asks whether to discard them, keep editing, or save and close.

## When a risk was changed elsewhere

Someone else, or you in another tab, may change a risk while you edit it. Your save does not overwrite their change. Instead the dialog shows:

> *This risk was changed elsewhere. Reload shows the latest version; your changes here will be discarded.*

Click **Reload** to load the latest version, then make your change again. If the reload cannot reach the platform, you see *Couldn't read this risk again. Check the connection and try Reload again.* The same message, with **Reload**, appears on the Risks page when closing, reopening or deleting a risk meets a newer version.

## Review risks on the Risks page

Click **Risks** in the navigation, before **Issues**. The page lists risks across your models: open risks only by default (set **Status** to **All** to see closed ones too). The filter bar is on top; under it, the **Risk matrix** is a column on the left beside the table of risks. On a screen narrower than 960 pixels the matrix sits above the table and starts collapsed.

![The Risks page with the Model filter set to Online shop. The filter bar is at the top. The risk matrix is on the left, with three risks placed and one unassessed. The table on the right lists four risks; the first is expanded and shows its statement, its fields, and the Evidence and Issues boxes, with Edit, Close risk, Open model and Delete under them.](images/risks/risks-page.webp)

### Filters

The bar's first row holds the search, **Status**, **Group by**, **Refresh** and **New risk**:

| Control | What it does |
|---|---|
| **Search ref, statement, owner, model** | Shows the risks whose reference id, statement, owner or model name holds every word you type. **Esc** clears it |
| **Status** | **Open** (the default), **Closed** or **All** |
| **Group by** | Groups the table by **Model**, **Impact**, **Likelihood**, **Cell** (the matrix cell) or **None**. Grouping by model shows no groups when only one model is in the list |
| **Refresh** | Reads the risks again |
| **New risk** | Opens the **Add risk** dialog, on the model when the **Model** filter holds just one; otherwise the dialog asks which model |

The second row narrows the list further:

| Filter | What it does |
|---|---|
| **Model** | One or more models. Leave it on **All** to read every model |
| **Treatment** | One or more treatments |
| **Owner** | One or more owners, or **No owner** |
| **Unassessed · n** | Only risks missing a likelihood, an impact or both |
| **Assessed · n** | Only risks with both likelihood and impact set. Pressing it lets go of **Unassessed**, and the other way round |
| **Overdue · n** | Open risks whose review date or treatment due date has passed |

Each toggle chip counts the risks it would show with the other filters as they are; press it again to turn it off. A cell picked in the matrix shows as a pressed chip such as **Likely · High**; click it to clear the cell. **Clear filters** shows while any filter is on and returns to the defaults; it reads **Show all** when the defaults would hide every risk.

When filters hide some risks, a line under the bar says how many, such as *3 hidden by filters.*, with **Show all**. When there are more than the page reads at once, it says *Showing the first 2000 risks. Choose models to see the rest.*

### The risk matrix

The **Risk matrix** column places each risk by its likelihood (rows, **Almost certain** at the top) and impact (columns, **Low** to **Critical**). A cell that holds risks is tinted and shows how many; an empty cell is an outline. The arrow before the **Risk matrix** heading (*Hide the risk matrix*) folds the column into a narrow strip at the left, and the table takes the room; the strip's arrow and name (*Show the risk matrix*) bring it back. The page remembers your choice, and a cell you picked keeps filtering the table while the matrix is hidden: clear it with its chip in the filter bar. The information button beside the heading says how to read the matrix: *Likelihood and impact are ordinal judgements made by people: not probabilities, not loss estimates, and not a single risk score.*

- **Click a cell** to show only the risks in it. Click the cell again, or its chip in the filter bar, to clear it. The arrow keys move between cells that hold risks.
- **A risk with only one rating** is not placed in a cell; it is counted as **+n** beside the grid, in that row or column. Point at the count to read what it counts, such as *2 risks rated likelihood Likely, impact not assessed*.
- **The line under the grid** says how many risks are placed, how many are unassessed, and which risks the matrix counts: *5 placed · 3 unassessed · open risks only*, or *… · closed risks included*.
- **The matrix follows your filters,** except the cell you picked.

### The table

| Column | Shows |
|---|---|
| **Ref** | The reference id, or *No ref*, with a lock icon after it on a closed risk (its tooltip says *Closed*). The id is always shown whole, on one line |
| **Statement** | The risk statement on one line, in the width the other columns leave; point at it to read all of it |
| **Model** | The model; hidden while grouped by model, and when the list holds only one model. A long name is cut; point at it to read it whole |
| **Likelihood · Impact** | The two ratings, such as *Likely · High*, with *—* for one that is not set, or *Not assessed*. Only an *Almost certain* pair may take two lines, broken after the *·* |
| **Treatment** | The treatment |
| **Owner** | The owner. A long one is cut; point at it to read it whole |
| **Due** | The treatment due date. Once it has passed, the date shows in the warning colour, marked **overdue**; **review overdue** marks a review date that has passed. A closed risk is never overdue |
| **Evidence** | How many pieces of evidence, and how many are gone or dispositioned: *3 links · 1 gone*, or *No evidence*. When there are several parts, each takes a line of its own |

The other columns take the width of what they show, model and owner at most about 14 characters each, and the statement takes the rest of the width, never less than about 16 characters. On a narrow window, with the matrix open, the table can still be wider than its box: scroll it sideways, or hide the matrix.

The table is ordered by reference id within each group. Click the **Ref**, **Model**, **Treatment**, **Owner** or **Due** heading to sort by that column; click it again to reverse the order. Each group's heading row shows its name and how many risks it holds, and its arrow folds the group away. Choosing another **Group by** opens every group again.

Click a row, or its reference id, to expand it. The expanded row shows the statement, the model's full name and every field that is set, with who created and last changed the risk (*By {who} on {day} · last changed by {who} on {day}*), beside the risk's **Evidence** and its **Issues**: the issues linked to the risk, with their status and severity, or *No issues linked to this risk.* **Add issue** there raises an issue on the risk or adds the risk to an existing one; see [Issue Management Guide](ISSUE_MANAGEMENT_GUIDE.md). Under them are **Edit**, **Close risk** (or **Reopen**) and **Delete**, and **Open model** when no evidence opens an element in the model, or when the evidence could not be loaded.

## Evidence and what happens when the model changes

The expanded row lists the risk's evidence. Each row ends with *linked by {who} on {day}*.

Wherever a line says who did something, *you* is you; anyone else shows as the first eight characters of their user id, such as *f304c8f2…*. Point at the line to read the whole id.

**An element** reads *in the model*, or *no longer in the model* after the element is deleted.

**An exposure** reads:

| Line | Meaning |
|---|---|
| *present* | The exposure is on its element |
| *present · affirmed by {who} on {day}* | The exposure is affirmed: confirmed and still live |
| *marked {kind} by {who} on {day}* | The exposure has a muting disposition, such as Not Applicable |
| *no longer on the element* | The exposure, or its element, is gone |

An exposure row also shows its score when it was linked: *Exposure score (CVSS-like) at link, {day}: 7.5*. It is the score at that moment and is not updated.

**Evidence a module added** shows *Source: {module}* and its values as they were *at link*. If that module isn't installed on this deployment, the row says so: *Judged by {module}, which isn't installed here.*

**A gone element does not close a risk.** Deleting an element or an exposure, or muting an exposure, changes only what its evidence row says. The risk stays as you left it: open, with its ratings and treatment. Whether the risk still stands is your decision; review it, then edit, close or keep it.

**The title of an element or exposure** opens it in the model while it is still there: the editor opens with the element selected, on its **General** or **Exposures** tab. For a data item, or a data item's exposure, the title opens the data item's **Data** dialog instead, on its **General** or **Exposures** tab, because a data item has no place on the canvas to select. Once the element or exposure is gone, its title is plain text. A risk with no evidence that opens an element offers **Open model** instead, which opens the model in the editor.

**Unlink** removes one piece of evidence from the risk. It asks *Remove evidence link?*: the element or finding itself stays. There is no undo.

## Close, reopen and delete

- **Close risk** marks a risk closed, for example after the treatment is done or the risk no longer applies. A closed risk keeps everything, leaves the default view and the matrix's *Open risks only* count, and is never overdue. A message says *Risk {ref} closed.*, with **Undo** to reopen it at once. Set **Status** to **Closed** or **All** to see it.
- **Reopen** makes it open again; a message says *Risk {ref} reopened.*
- **Delete** asks *Delete risk?*: the risk and its evidence links are deleted, while the linked elements and exposures stay. There is no undo; a message says *Risk {ref} deleted.* Close a risk instead when you want to keep its record.

Deleting a model deletes its risks with it.

## Link to a risk

The **View in Risks** button, and any address of the form `/risks?model={model id}&risk={risk id}`, opens the Risks page on that model with the risk expanded. A closed risk switches **Status** to **All** so that it shows. Without the risk, `/risks?model={model id}` opens the page on that model's open risks. The page applies the link once and then removes it from the address, so a reload shows the page as usual.

## Troubleshooting

| Message | What happened | What to do |
|---|---|---|
| *This risk was changed elsewhere. Reload shows the latest version; your changes here will be discarded.* | Someone changed the risk after you opened it | Click **Reload**, then make your change again |
| *This risk no longer exists.* | The risk was deleted | Close the dialog |
| *This model no longer exists.* | The model was deleted | Close the dialog |
| *The element or exposure is no longer in this model.* | The element or exposure was deleted while you worked | Close the dialog and check the model |
| *This risk already holds the most evidence it can (256). Remove some evidence first.* | The risk is at its evidence limit | Unlink evidence you no longer need |
| *Another risk in this model already uses this reference id.* | The reference id is taken | Choose another |
| *The platform refused this change. Check the fields and try again.* | The platform did not accept the change | Check the fields, then save again |
| *You don't have permission to change this risk.* | Your account may not change risks | Ask an administrator |
| *Couldn't save. Check the connection and try again.* | The platform could not be reached | Check the connection, then save again |
| *That evidence link was already removed.* | Someone unlinked it first | Nothing; the list is up to date |
| *Couldn't load risks.* / *Couldn't refresh; showing earlier results* | The Risks page could not read the risks | Click **Try again** |
| *You don't have access to the risk register.* | Your account may not read risks | Ask an administrator |

## See also

- [Managing Findings](MANAGING_FINDINGS.md) — affirming and muting exposures, which the evidence rows show.
- [Issue Management Guide](ISSUE_MANAGEMENT_GUIDE.md) — tracking the work a treatment needs.
- [The Element Settings Window](ELEMENT_SETTINGS.md) — the element's tabs, Exposures included.
- [Risk Register architecture](../architecture/backend/LLD/RISK_REGISTER.md) — how the platform stores risks and evidence.
