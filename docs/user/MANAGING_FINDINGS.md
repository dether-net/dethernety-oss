---
title: 'Managing Findings'
description: 'Record decisions on system-generated exposures and countermeasures — affirm them as confirmed live risk, or mute them as not applicable, false positive, waived, or superseded — instead of deleting them.'
category: 'analysis'
position: 7
navigation: true
tags: ['intermediate', 'guide', 'findings', 'exposures', 'countermeasures', 'disposition', 'workflow']
---

# Managing Findings

*Record decisions on system-generated findings instead of deleting them.*

## Overview

Modules generate findings for you automatically:

- **Exposures** — security weaknesses detected on a component, security boundary, data flow, or data item.
- **Countermeasures** — defensive controls derived from a control's class.

These are *system-generated*: the platform re-derives them whenever the element's class or attributes change, and after a module update that changes the class's rules (see [After a module update](#after-a-module-update)). Often you'll disagree with a specific finding for a specific situation — an exposure that doesn't apply to an internal-only tool, a control you've consciously decided not to implement, a finding the template raised by mistake. Deleting it doesn't help: the next time the model changes, the platform recreates it.

A **disposition** records your decision *on* the finding — a kind plus a written reason — so the finding stays visible but clearly marked, the decision survives re-derivation, and your reasoning is captured for the next reviewer.

A disposition does one of two things. Most kinds **mute** the finding: they record that it doesn't apply, isn't real, or has been waived, and the finding drops out of your live risk. One kind — **Affirm** — does the opposite: it records that the finding *is* real and you've confirmed it, and the finding **stays live**. See [Affirming a finding](#affirming-a-finding-confirmed-live-risk) and [The finding lifecycle](#the-finding-lifecycle).

### System-generated vs. your own findings

| | System-generated | Your own (user-authored) |
|---|---|---|
| Created by | A module, automatically | You |
| Edit / delete directly | No | Yes |
| Disposition | Yes — record a decision | No — just edit or delete it |
| Survives re-derivation | Yes | Yes |

To take over a system-generated finding and edit it freely, **Customize** it (see [Customizing a finding](#customizing-a-finding-editable-copy)).

## Disposition kinds

Pick the kind that matches your reasoning. Every disposition requires a reason.

| Kind | Applies to | Keeps finding live? | Meaning |
|------|------------|:---:|---------|
| **Affirmed** | Exposures, Countermeasures | **Yes** | You reviewed the finding and confirmed it: a real, live risk (Exposure) / a control that is confirmed in place (Countermeasure). |
| **Not Applicable** | Exposures, Countermeasures | No | The finding cannot or does not apply to this instantiation. |
| **False Positive** | Exposures, Countermeasures | No | The template raised this finding incorrectly for this kind of element. |
| **Compensating Control** | Exposures | No | Another control — not formally linked — already mitigates this. |
| **Risk Accepted** | Exposures | No | The threat is real and unmitigated, and you accept the residual risk. |
| **Waived** | Countermeasures | No | You have decided not to implement this control. |
| **Superseded** | Both (set automatically) | No | The finding was replaced by your own copy via Customize. |

**Affirmed** is the exception. Every other kind **mutes** the finding — it stops counting toward your live, residual risk. Affirming a finding keeps it **live** while still marking it as triaged: it's the difference between "this doesn't apply" (mute) and "yes, this is real, and I've confirmed it" (keep live, now clearly reviewed). See [Affirming a finding](#affirming-a-finding-confirmed-live-risk).

Dispositions carry no severity colour-coding — the kind and the reason carry the meaning, and a disposed row keeps the quiet outlined chip whatever kind it holds. The **Affirm** action button is teal for both finding types, like the other actions. The badge it *produces* is red for an exposure and has no colour for a countermeasure — see [Reading the lifecycle badges](#reading-the-lifecycle-badges).

## Disposing an exposure

Exposures live on the element they were detected on — a component, a security boundary, a data flow, or a data item.

1. Select the element and open its **settings window**, then the **Exposures** tab. For a data item, open the **Data** dialog instead; it hosts the same tab.
2. Click the exposure's **name**. The expanded view, titled **Exposures of** and the element's name, opens on it. The tab's table has no buttons on its rows: every action on an exposure is at the foot of the expanded view.
3. On a pending system-generated exposure, click **Dispose**, at the bottom right.
4. Choose a kind, enter a reason explaining the decision, and **Save**.

   ![The Dispose Exposure dialog for SQL injection. Under Select a disposition are Not Applicable, False Positive, Compensating Control, which is chosen, and Risk Accepted. The Reason field reads "The API uses parameterized queries only, checked in code review." Cancel and Save are at the bottom right.](images/findings/dispose.webp)

The expanded view has no **Save** of its own: each decision is saved right away. To work through what nobody has reviewed yet, choose **Pending** above its list. A finding of your own is never pending, so when you create or customize one, the list goes back to **All**.

The buttons at the foot follow the exposure's state:

| State | Button |
|-------|--------|
| Pending | **Dispose** and **Affirm** |
| Affirmed (Confirmed risk) | **Add note**, which edits the reason only |
| Stale | **Review** (see [When a disposition goes stale](#when-a-disposition-goes-stale)) |
| Disposed | **Edit disposition** |
| Your own (user-authored) | **Edit**, and **Delete** at the left |

A live system-generated exposure also offers **Customize**, unless it is a finding about held data.

The exposure now shows a disposition badge beside its name and sorts to the bottom of the list. To change the decision, select it in the expanded view and click **Edit disposition**; to remove it, use **Remove disposition** in the dialog. See [The element settings window → Exposures](ELEMENT_SETTINGS.md#exposures).

If the exposure you have open leaves the list, because it was deleted or a change to the model replaced it, the expanded view says *This finding is no longer listed. Select another one.*

If the tab says *Could not read the findings of this element* (or *of this item*, in the **Data** dialog), click **Try again**.

## Disposing a countermeasure

Countermeasures live on the **control** they were derived from.

1. Open the **Control** dialog and select the **Countermeasures** tab.
2. Click the countermeasure's **name**. The expanded view, titled **Countermeasures of** and the control's name, opens on it. The rows of the tab's table have no buttons: every action on a countermeasure is at the foot of the expanded view.
3. On a pending system-generated countermeasure, click **Dispose**, at the bottom right.
4. Choose a kind (**Not Applicable**, **False Positive**, or **Waived**), enter a reason, and **Save**.

The view works like the one for exposures: the **All** and **Pending** filter is the same, and so are the [buttons that follow the finding's state](#disposing-an-exposure). It has no **Add issue** or **Add risk**. Each decision is saved right away; the **Save** in the **Control** dialog is for the control's own changes.

The countermeasure now shows a disposition badge beside its name and sorts to the bottom of the list. To change or remove the decision, select it in the expanded view and click **Edit disposition**.

The **Countermeasures** tab can show two counts beside its name: how many countermeasures await a first review and, in yellow, how many decisions need review because something changed (see [When a disposition goes stale](#when-a-disposition-goes-stale)).

If the tab says *Could not read the countermeasures of this control*, click **Try again**.

## Affirming a finding (confirmed live risk)

Sometimes the right answer isn't to mute a finding — it's to confirm it. You've looked at the exposure, agree it's a real risk for this element, and want that decision on the record without making the finding disappear. **Affirm** is the one-click action for exactly that.

Affirm is at the foot of the expanded view, beside **Dispose**. For an exposure, open that view from the exposure's name on an element's or a data item's **Exposures** tab; for a countermeasure, from its name on the **Countermeasures** tab of the **Control** dialog. Click **Affirm** on a pending system-generated finding to record it as:

- **Confirmed live risk** — for an exposure you've reviewed and accept as a genuine, unmitigated risk, or
- **Confirmed in place** — for a countermeasure you've verified is actually implemented.

An affirmed finding **stays live**. Unlike the muting kinds, it still counts toward your residual risk — it's just now clearly triaged rather than unreviewed. You'll see a lifecycle cue on the row: a filled red **Confirmed risk** badge on affirmed exposures, or a filled grey **In place** badge on affirmed countermeasures. The difference is on purpose — see [Reading the lifecycle badges](#reading-the-lifecycle-badges).

> **A Confirmed risk badge is not an entry on the Risks page.** It marks the exposure. To record a risk you state, assess and treat, click **Add risk** on the exposure; see [Managing Risks](MANAGING_RISKS.md).

### Add a note or review an affirmation

To revisit an affirmation — to refine the reason you recorded, or simply re-read it — open its **Add note** / **Review** action. This opens the affirm-edit dialog, where **only the reason is editable**. Editing the note never converts the finding into a muting disposition; an affirmed finding stays affirmed and live. To mute it after all, click **Remove disposition** in the same dialog: the finding is pending again, and you can **Dispose** of it.

> **Affirm is not "re-affirm."** *Affirm* is a decision kind that confirms a finding as a live risk. *Re-affirm* is a separate action that re-stamps an **existing** disposition of any kind to clear a stale flag. They are different — see [When a disposition goes stale](#when-a-disposition-goes-stale).

## The finding lifecycle

Every finding sits in one of three lifecycle states. You don't set this state directly — the platform derives it from the finding's disposition and who recorded it, so the same rules apply everywhere a finding is shown.

| State | What it means | How a finding gets here |
|-------|---------------|-------------------------|
| **Pending** | A system-generated finding awaiting your review. | A module derived it and no one has acted on it yet. |
| **Confirmed** | A reviewed, live finding. | You **affirmed** it, or you authored it yourself. |
| **Disposed** | A muted finding that no longer counts as live risk. | You gave it any muting kind (Not Applicable, False Positive, Compensating Control, Risk Accepted, Waived, or Superseded). |

Both **pending** and **confirmed** findings are live — they count toward your residual risk. The difference is review status: pending means "nobody has looked at this yet," confirmed means "someone reviewed it and stands behind it." Only **disposed** findings drop out of your live risk.

Each tab shows a **pending count** — for example `Countermeasures (N)` — so you can see at a glance how many findings still need a first look.

### Reading the lifecycle badges

The lifecycle state is shown as a badge beside the finding's name, in the table of an **Exposures** tab and of the **Control** dialog's **Countermeasures** tab, and in their expanded views. There are three cases, and the middle one is deliberately *not* the same for the two finding types:

| State | Exposure | Countermeasure |
|---|---|---|
| **Pending** | No badge | No badge |
| **Confirmed** | Filled red **Confirmed risk** badge | Filled grey **In place** badge |
| **Disposed** | Quiet outlined badge naming the kind | Quiet outlined badge naming the kind |

Three things are worth understanding here.

**Pending shows no badge on purpose.** A model that has just been analyzed is *all* pending. Badging every row would make an untouched model look alarming when nothing is wrong yet. The backlog is surfaced once, as the per-tab pending count, rather than on every row. The expanded view, where you decide, does say *Pending* or *Needs review* on each finding that waits for you.

**Colour marks what needs attention.** Both badges mean "reviewed and confirmed", but only one leaves something to deal with. An exposure you've confirmed is a live risk, so its badge is red. A countermeasure you've confirmed in place leaves nothing to do, so its badge has no colour, and its text says what it is.

**A confirmed exposure is red, not yellow.** Yellow marks what waits for you: the [stale marker and the **Review** button](#when-a-disposition-goes-stale), and *Pending* and *Needs review* in the expanded view. So a confirmed risk never reads as "this needs your attention again."

Disposed rows keep the quiet outlined chip whatever kind they carry — that is where the "no severity colour-coding" rule holds. It applies to *dispositions*, not to the lifecycle badge.

> **Subtlety:** an affirmation only counts as **confirmed** when it carries an attributed author. An affirmation with no recorded author is treated as **pending**, not confirmed — a safeguard so that an unattributed affirmation is never mistaken for a reviewed decision.

## When a disposition goes stale

A disposition reflects the model as it was when you set it. The platform flags it as **stale** when the model changes underneath it: the row gets a yellow marker, and in the expanded view the finding says *Needs review* and has a **Review** button in place of **Add note** or **Edit disposition**. Two changes do this:

- You change an **instantiation attribute** of the element — the kind of change that drives what findings the module derives.
- A save of the element changes the MITRE techniques or other references linked to a system-generated finding: the class's policy now emits different ones, or the save removes a link someone added to the finding by hand. The platform's own re-evaluation after a module update counts as a save here.

Stale means "the model changed underneath this decision — confirm it still holds." Click **Review** to:

- **Re-affirm** the disposition (the reason and decision still apply) — this clears the stale flag and re-stamps the *existing* decision, whatever kind it is. (This is **not** the same as [Affirm](#affirming-a-finding-confirmed-live-risk), which records a finding as a confirmed live risk; re-affirm only refreshes a disposition you already set.) Or
- **Change** the kind or reason, or
- **Remove** the disposition entirely.

Adding or removing a MITRE technique on a user-authored finding, such as your customized copy, does *not* make any disposition stale.

## After a module update

When a module is updated, the rules that derive an element's findings may change. The platform then re-evaluates, in the background, every element whose class rules changed, as if the element were saved with no changes. You don't need to do anything, and the element's attribute values stay as they are. Once it has run:

- **New findings** the module now derives appear, awaiting review.
- **Findings the module no longer derives are removed, with their dispositions.** An affirmation, a mute and its reason are removed with the finding.
- **A dispositioned finding whose techniques or references changed is flagged stale.** Click **Review** on it (see [When a disposition goes stale](#when-a-disposition-goes-stale)).
- **Your own findings are not touched**, including customized copies, even when the original a copy came from is removed.

The first start after an upgrade to a release with this behaviour re-evaluates every element once, so expect these changes then too. Elements of some modules, such as modules served from a remote service, are not re-evaluated; their findings change when you next save the element.

> **Tip:** to keep your own version of a live finding whatever a module update does to it, **Customize** it (below). Your copy stays when the original is removed.

## Customizing a finding (editable copy)

When you want your own editable version of a system-generated finding — to adjust its content, references, or techniques — **Customize** it. Change techniques and references on the copy: the next save of the element resets a system-generated finding's techniques and references to what the class's policy emits.

1. On any **live** system-generated finding (except a [finding about held data](#findings-about-held-data)), click **Customize** at the foot of the expanded view.
2. The platform creates a user-authored copy (named `… (custom)`) attached to the same element or control, and marks the original as **Superseded** with a reason that references your copy.
3. Edit the copy freely. The original stays visible, marked Superseded, as a record of where the copy came from.

**Live** means pending *or* affirmed. An affirmed finding carries a disposition and still offers Customize — confirming a finding as real is exactly the moment you may want your own version of it. **Disposed** findings hide the action: a muted finding has already been ruled out, so there is nothing to supersede.

If creating the copy succeeds but marking the original as superseded fails, you'll see a notice with a **Retry** option — your copy is already saved; retry only re-attempts the disposition.

Deleting your customized copy later flags the superseded original as **stale**, prompting you to decide what to do with it now that the copy is gone.

## Findings about held data

Some exposures on a store, a process, an external entity or a security boundary are about the data it holds: they concern a data item attached to that element, and how its copy is protected there. Each such finding names the data items it is about. They are disposed and affirmed like any other exposure, but have no **Customize**: you decide one by recording how the copy is protected, or by disposing it.

### On the element's Exposures tab

- **About** names the data items each finding is about. The column appears only when at least one of the element's findings names data items. Click an item's name to open its Data dialog over the tab.
- **In the expanded view,** the list shows *About* and the item names under each such finding. A button at the foot closes the expanded view and opens the element's holdings on that item, where you record how the copy is protected (see [Record holding details for an element](data-items/HOLDING_DETAILS.md)). When the finding names the question it comes from, the button is **Open the question**, and the cursor is in that question. Otherwise it is **Record protection for this holding**. When the finding is about several items, the button opens a menu of their names: pick the one to record.
- **The list follows your changes.** When you act on a finding, record a holding's protection, attach, detach or rename a data item, or move an element, the findings on show are read again. Unsaved edits in the window stay.

### On the data item

A data item held by at least one element has a **Show** control on its **Exposures** tab, in the Data dialog:

| Show | Lists |
|------|-------|
| **Own** (the default) | The item's own exposures |
| **About this item, on holders** | The findings about this item on every element that holds it, with an **On** column naming the element each is on |

In **About this item, on holders**:

- The expanded view is titled **Exposures about** and the item's name, **on its holders**, and the list names each finding's element under it (*On Customer database*).
- Every action on a finding (affirm, dispose, raise an issue and the rest) acts on the finding on its own element.
- There is no add button: you add an exposure of your own on the element, not here.
- **Record protection for this holding** shows when you opened the item from a place that can show holdings: an element's **Data** tab, or Data holdings. It closes the dialog (asking first if you have unsaved changes) and opens that element's holding of the item, the same way an element's name in the dialog's holders line does.
- If the element a finding is on cannot be named, its **On** cell is empty, the list names no element under it, and it has no **Record protection for this holding**.
- When there are none, the list says *No findings about this item on its holders.*
- The findings are read when you choose this view, and again when a change elsewhere may have altered them. If the read fails, the tab says *Could not read the findings about this item*: click **Try again**.

## Findings about a data flow's connection

An exposure on a data flow can name the question it comes from, for example one about encryption in transit on the flow *Query*. The foot of the expanded view then has **Open the connection answers**:

1. Click **Open the connection answers**. The expanded view closes, and the flow's [attributes dialog](ELEMENT_SETTINGS.md#attributes) opens at the question's category, with the focus on the question.
2. Change the answer and click **Save**. The flow's exposures are worked out again from its answers.

When the question is not asked at the moment, because of how another one is answered, the focus is on the first question of its category instead.

You affirm, dispose or customize such a finding like any other exposure.

## When something is not assessed

An empty list of exposures is not always a clean one. When something could not be checked, such as a store with no data item, the **Exposures** tab says so above the list. See [The element settings window → What is not assessed](ELEMENT_SETTINGS.md#what-is-not-assessed).

## What you can't do

- You can't delete or edit a system-generated finding directly from the UI — dispose it, or Customize it and edit the copy.
- You can't dispose a user-authored finding — edit or delete it directly instead.
- You can't add an exposure in a data item's **About this item, on holders** view — add it on the element instead.

## See also

- [Security Analysis Workflow](SECURITY_ANALYSIS_WORKFLOW.md) — running analysis and interpreting findings.
- [Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md) — creating controls and attaching MITRE techniques.
- [Issue Management Guide](ISSUE_MANAGEMENT_GUIDE.md) — turning findings into tracked work.
- [Managing Risks](MANAGING_RISKS.md) — recording risks on a model, with an exposure or an element as evidence.
