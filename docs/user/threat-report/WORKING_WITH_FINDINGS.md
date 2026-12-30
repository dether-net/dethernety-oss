---
title: 'Working with Exposures'
description: 'The Exposures tab: find an exposure, read what it is, and decide on it'
category: 'documentation'
position: 6
navigation: true
tags: ['threat-report', 'exposures', 'findings', 'dispositions', 'decisions']
---

# Working with Exposures

The **Exposures** tab lists every exposure of the model. Here you read what an exposure is, and decide on it. All decisions of the report are made on this tab.

You need a report first: see [Getting Started](./GETTING_STARTED.md).

![The Exposures tab of the Threat Report. Search and filters are at the top. The table lists the exposures, the most severe first, each with its severity, its score and the elements it is on. Beside the table, the details of the selected exposure say what it is, where it is, which attack techniques it opens the way for and which other elements it is on. The buttons Add issue, Add risk, Customize, Dispose and Affirm are at the bottom.](../images/threat-report/exposures.webp)

> **Nothing is dropped.** An exposure that was set aside comes last in the table, under **Set aside**, with the decision and its reason.

---

## The Table

**Group by** changes what a row stands for:

| Choice | What you see |
|---|---|
| **By exposure** | Each exposure once. When it is on several elements, click the row to see them. |
| **By element** | Each element with its own exposures. Those with the most critical and high exposures come first. |

Both lists start with the open exposures. The [severity](./READING_THE_REPORT.md#severity) comes from the score. It sorts the list and does not rate a risk.

The **Decision** column appears when there is at least one decision to show. Move through the rows with the arrow keys, or click a row to see its details.

---

## Finding an Exposure

| Filter | What it keeps |
|---|---|
| **Search** | Exposures with your words in the name, the element, or a technique. |
| **Severity** | The severities you choose. |
| **Status** | **Not reviewed**, **Confirmed**, **Review again** or **Set aside**. |
| **On** | Exposures on components, data flows, boundaries or data items. |
| **Toward a crown jewel** | Exposures on elements between the outside and a crown jewel. It is off when no such route is known. |
| **No control recorded** | Exposures on elements that have no control of their own in the model. |

The filters work together: an exposure must pass all of them. The line below says how many of all exposures you see.

When you come from another tab, the list can be limited to one place, route, element or technique. The line then shows it, with a small cross to remove it. **Clear filters** removes all filters.

> **Tip:** To see what is left to review, set **Status** to **Not reviewed**.

---

## Reading an Exposure

Select an exposure to see its details beside the table:

- **Where it is.** The element, and **Open in editor** to change it. An exposure about data that the element holds also names the data items.
- **What is around it.** Whether the element lies between the outside and a crown jewel, which controls are on it, and who runs it.
- **What it is**, in words.
- **Techniques it opens the way for.** Click one to read about it. **Techniques** beside it leads to the technique in the [Techniques tab](./UNDERSTANDING_COVERAGE.md).
- **What usually helps** and **How to notice it.** This is general advice for this kind of exposure. These are not controls in place.
- **Also on.** Other elements with the same exposure.

### What the controls say

The details name the controls on the element. **This does not mean that they help against this exposure.** Two lines tell you to look closer:

- A control *is not linked to any technique of its exposures, so check whether it helps here*.
- *An exposure here was set aside because of a compensating control, but no control is recorded on it.* Record the control, or change the decision.

*No control is recorded on it* is about the element itself. A control on the boundary around it is not named here, but the **Techniques** tab counts it for the components that stand directly in that boundary.

---

## Deciding on an Exposure

The buttons are at the bottom of the details. Each decision is saved in the model right away.

| Button | What it does |
|---|---|
| **Affirm** | It applies here. The exposure stays open and gets the status **Confirmed**. A message offers **Undo** for a few seconds. |
| **Dispose** | Set it aside, with a reason. See [the reasons](#setting-an-exposure-aside) below. |
| **Customize** | Make a copy you can edit. The original is set aside as *Superseded*. Click **Recreate** to see the copy. |
| **Add issue** | Add an issue, or add the exposure to an existing one, so that someone works on it. See [Raise an issue](../ISSUE_MANAGEMENT_GUIDE.md#raise-an-issue). |
| **Add risk** | Record a risk in the platform's risk register, or add the exposure to an open one. Only the cause is filled in: you write what may happen, and judge how likely and how bad it is. See [Managing Risks](../MANAGING_RISKS.md#add-a-risk). |
| **Add note** | Add a note to your confirmation. |
| **Edit decision** | Change the reason, or open the exposure again. |
| **Review** | The model changed since this was decided. Decide again. |
| **Delete** | Delete an exposure that a person added. It asks first. This cannot be undone. |

**Add issue** and **Add risk** are always there. The others depend on the exposure:

| The exposure | Other buttons |
|---|---|
| Not reviewed | **Customize**, **Dispose**, **Affirm** |
| Affirmed | **Customize**, **Add note** |
| Set aside | **Edit decision** |
| To review again | **Review** |
| Added by a person | **Delete** |

An exposure about data that the element holds has no **Customize**; see [Findings about held data](../MANAGING_FINDINGS.md#findings-about-held-data). An exposure that a person added counts as confirmed from the start.

After a decision, a line above the tabs asks you to recreate the report. You can go on deciding first. **Export** is off until you click **Recreate**. See [Decisions you make in the report](./GETTING_STARTED.md#decisions-you-make-in-the-report).

### Setting an exposure aside

**Dispose** opens a dialog. Choose why, and write the reason. Both are needed. Write for the person who reads it a year from now.

| Choice | Use it when |
|---|---|
| **Not Applicable** | What the exposure describes does not exist on this element. |
| **False Positive** | The exposure was raised in error. |
| **Compensating Control** | It is real, but another control already helps against it. Say which one. |
| **Risk Accepted** | It is real, nothing helps against it, and you accept it. Say who accepted it and why. |

The exposure moves to **Set aside**. It no longer counts as open, and it stays in the report.

**To open it again**, click **Edit decision**, then **Remove disposition** twice.

**To set aside an exposure you affirmed**, click **Add note**, then **Remove disposition** twice. The exposure is not reviewed again, and you can **Dispose** it.

### When a decision needs another look

When the model changes after a decision, the decision may no longer be right. The exposure then has the status **Review again**, and the details say *The model changed since this was decided. Look at it again.*

Click **Review**, read the reason, and change it if you need to. Then click **Re-affirm** to keep the decision.

For more about decisions and their kinds, see [Managing Findings](../MANAGING_FINDINGS.md).

---

## Looking at an Element

Click the name of the element to open its window. There you see its data flows, its data, its controls, the boundaries around it and all its exposures. The window decides nothing: click an exposure there to decide on it in this tab. See [The element window](./READING_THE_REPORT.md#the-element-window).

---

## Next Steps

- **[Attack Techniques and What Helps](./UNDERSTANDING_COVERAGE.md)**: the techniques behind the exposures.
- **[Following the Routes](./REACHABILITY.md)**: how a crown jewel can be reached.
- **[Reading the Report](./READING_THE_REPORT.md)**: the first tab, the element window, the maps and the zone rules.
- **[Getting Started](./GETTING_STARTED.md)**: make, recreate and export the report.
- **[Guide Index](./README.md)**: all Threat Report guides.
