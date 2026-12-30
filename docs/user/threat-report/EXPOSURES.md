---
title: 'Working with Exposures'
description: 'The Exposures tab: find an exposure, read what it is, and decide on it'
category: 'documentation'
position: 5
navigation: true
tags: ['threat-report', 'exposures', 'findings', 'dispositions', 'decisions']
---

# Working with Exposures

The **Exposures** tab lists every exposure of the model. For each one you ask: does this apply here, and what do we do about it? All decisions of the report are made on this tab.

You need a report first: see [Getting Started](./GETTING_STARTED.md).

![The Exposures tab, grouped By exposure: "332 exposures, 172 different ones". The search and the filters are at the top. The first row, HTTP request smuggling, critical with score 9, is open and lists the 5 data flows it is on. Admin API call is selected. Its details say that the data flow lies between the outside and Orders database, that no control is recorded on it, what the exposure is, which technique it opens the way for, and which other data flows it is also on. At the bottom are the buttons Add issue, Add risk, Customize, Dispose and Affirm.](../images/threat-report/exposures.webp)

---

## Find an exposure

### Choose how to work

**Group by** changes what a row stands for:

| Choice | What you see | Use it to |
|---|---|---|
| **By exposure** | Each exposure once, the most severe first. In each severity, those on the most elements come first. When an exposure is on several elements, click the row to see them. | Ask one question, and answer it for each element. |
| **By element** | Each element with its own exposures. Those with the most critical and high exposures come first. | Finish one component. |

The [severity](./REFERENCE.md#severity) comes from the score. Open exposures come first. Move through the rows with the arrow keys, or click a row to see its details.

### Use the filters

![The Exposures tab with two filters in use: Severity is set to Critical, and Toward a crown jewel is on. The line below says "18 of 332 exposures, 12 different ones". The list of the Severity filter is open, with a count beside each choice: Critical (18), High (79), Medium (22) and Low (5). The table is grouped By element and shows critical exposures on Payment vendor, Edge gateway and Webhook receiver.](../images/threat-report/exposures-filtered.webp)

| Filter | What it keeps |
|---|---|
| **Search** | Exposures with your words in the name, the element, or a technique. |
| **Severity** | The severities you choose. |
| **Status** | **Not reviewed**, **Confirmed**, **Review again** or **Set aside**. |
| **On** | Exposures on components, data flows, boundaries or data items. |
| **Toward a crown jewel** | Exposures on elements between the outside and a crown jewel. It is off when no such route is known. |
| **No control recorded** | Exposures on elements that have no control of their own in the model. |

The filters work together: an exposure must pass all of them. The number beside a choice says how many exposures it has under the other filters. The line below says how many of all exposures you see.

When you come from another tab, the list can be limited to one place, route, element or technique. The line then shows it, with a small cross to remove it. **Clear filters** removes all filters.

> **Tip:** To see what is left to review, set **Status** to **Not reviewed**.

---

## Read what it is

Select an exposure. Beside the table you see:

- **Where it is.** The element, and **Open in editor** to change it. An exposure about data that the element holds also names the data items.
- **What is around it.** Whether the element lies between the outside and a crown jewel, which controls are on it, and [who runs it](./REFERENCE.md#who-runs-an-element).
- **What it is**, in words. Start here: does this describe your element?
- **Techniques it opens the way for.** Click one to read about it. **Techniques** beside it leads to the technique on the [**Techniques** tab](./TECHNIQUES.md).
- **What usually helps** and **How to notice it.** This is general advice for this kind of exposure. These are not controls in place.
- **Also on.** Other elements with the same exposure.

To learn more about the element, click its name to open [its window](./ELEMENTS_AND_MAPS.md#the-element-window).

### Does a control already help?

The details name the controls on the element. **This does not mean that they help against this exposure.** Two lines tell you to look closer:

- A control *is not linked to any technique of its exposures, so check whether it helps here*.
- *An exposure here was set aside because of a compensating control, but no control is recorded on it.* Record the control, or change the decision.

*No control is recorded on it* is about the element itself. A control on the boundary around it is not named here, but the **Techniques** tab [can count it](./TECHNIQUES.md#which-controls-count).

---

## Decide on it

The buttons are at the bottom of the details:

| Does it apply? | Click | What happens |
|---|---|---|
| **Yes** | **Affirm** | The exposure stays open and gets the status **Confirmed**. A message offers **Undo** for a few seconds. |
| **No**, or it needs no more work | **Dispose** | You [set it aside](#set-an-exposure-aside), with a reason. |
| **Yes, but the description does not fit** | **Customize** | You get a copy that you can edit. The original is set aside as *Superseded*. Click **Recreate** to see the copy. |

Each decision is saved in the model right away. The **Decision** column shows it. A line above the tabs then asks you to recreate the report: see [Decisions you make in the report](./GETTING_STARTED.md#decisions-you-make-in-the-report).

### Give the work to someone

These two buttons are always there, before and after a decision:

- **Add issue**: add an issue, or add the exposure to an existing one, so that someone works on it. See [Raise an issue](../ISSUE_MANAGEMENT_GUIDE.md#raise-an-issue).
- **Add risk**: record a risk in the platform's risk register, or add the exposure to an open one. Only the cause is filled in: you write what may happen, and judge how likely and how bad it is. See [Managing Risks](../MANAGING_RISKS.md#add-a-risk).

### Which buttons do you see?

| The exposure is | Buttons |
|---|---|
| Not reviewed | **Customize**, **Dispose**, **Affirm** |
| Affirmed | **Customize**, **Add note** (add a note to your confirmation) |
| Set aside | **Edit decision** (change the reason, or open the exposure again) |
| To review again | **Review** |
| Added by a person | **Delete**. It asks first, and cannot be undone. |

An exposure that a person added counts as confirmed from the start. An exposure about data that the element holds has no **Customize**; see [Findings about held data](../MANAGING_FINDINGS.md#findings-about-held-data).

---

## Set an exposure aside

![The Dispose Exposure dialog for Cross-site scripting. Not Applicable is chosen, above False Positive, Compensating Control and Risk Accepted. The reason says: "The webhook receiver has no web pages. It answers the payment vendor with a status code only."](../images/threat-report/review-7-set-aside.webp)

1. Click **Dispose**.
2. Choose why:

   | Choice | Use it when |
   |---|---|
   | **Not Applicable** | What the exposure describes does not exist on this element. |
   | **False Positive** | The exposure was raised in error. |
   | **Compensating Control** | It is real, but another control already helps against it. Say which one. |
   | **Risk Accepted** | It is real, nothing helps against it, and you accept it. Say who accepted it and why. |

3. Write the reason. You cannot save without one. Write for the person who reads it a year from now.
4. Click **Save**.

The exposure no longer counts as open. **It is not gone:** it comes last in the table, under **Set aside**, with the decision and its reason.

### Change your mind

- **To open an exposure again**, click **Edit decision**, then **Remove disposition**. The button changes to **Click again to confirm**: click it within a few seconds.
- **To set aside an exposure you affirmed**, click **Add note** and remove the disposition in the same way. The exposure is not reviewed again, and you can **Dispose** it.

---

## When a decision needs another look

When the model changes after a decision, the decision may no longer be right. The exposure then has the status **Review again**, and the details say *The model changed since this was decided. Look at it again.*

1. Click **Review**.
2. Read the reason, and change it if you need to.
3. Click **Re-affirm** to keep the decision.

For more about decisions and their kinds, see [Managing Findings](../MANAGING_FINDINGS.md).

---

## Next Steps

- **[Attack Techniques and What Helps](./TECHNIQUES.md)**: find what helps against many exposures at once.
- **[Following the Routes](./ROUTES.md)**: see how a crown jewel can be reached.
- **[A First Review, Step by Step](./FIRST_REVIEW.md)**: see how a team decides on its first two exposures.
- **[Guide Index](./README.md)**: all Threat Report guides.
