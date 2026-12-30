---
title: 'Reading the Report'
description: 'The Start here and Zone rules tabs, the element window, the maps, severity, and who runs an element'
category: 'documentation'
position: 3
navigation: true
tags: ['threat-report', 'reporting', 'navigation', 'start-here', 'zone-rules']
---

# Reading the Report

This guide shows the first tab, how to move around, and the **Zone rules** tab. The **Exposures**, **Routes** and **Techniques** tabs have guides of their own.

You need a report first: see [Getting Started](./GETTING_STARTED.md).

## Start here

**Start here** is the tab the report opens on.

![The Start here tab of the Threat Report. Four lines at the top say how many exposures are open, how the crown jewel can be reached from outside, how many data flows break the zone rules, and how many elements have a control recorded. Below them is the list "Places to look at first", in groups. Each place says why it is in the list, which exposures it has and what to do next. On the right, a map of the model shows the selected place and its flows, with Add issue and Add risk under it.](../images/threat-report/start-here.webp)

### Where you stand

Four lines at the top say where the model stands:

1. How many exposures are open, on how many elements, and how many are not reviewed yet.
2. Whether a crown jewel can be reached from outside. For a single crown jewel, you also see the shortest way to it.
3. How many data flows break your zone rules, and how many more to check.
4. How many elements have a control recorded.

Click the text in the link color to go to its tab.

### Places to look at first

A **place** is a component with the data flows into it, and those it sends outside. The places stand in groups:

| Group | What is in it |
|---|---|
| **Outside comes straight in here** | An external entity connects straight to the component. |
| **Between the outside and a crown jewel** | The component is a crown jewel, or lies between the outside and one. |
| **Everywhere else** | All other places. |

The first two groups hold only places with a critical or high exposure, or with a data flow that breaks a zone rule. A place with none of these is in **Everywhere else**, even when outside comes straight in there.

The order comes from the drawing: from outside inwards, then broken zone rules, then more different exposures. **It is not an order of how likely or harmful an attack is.**

Each place says why it is there, which exposures it has, and what to do **next**. You can:

- Click a place to see it on the map.
- Click its name to open [its window](#the-element-window), with all that the report knows about the component.
- Click the line with the warning sign to see the broken rule, and what mends it, on the **Zone rules** tab.
- Click **Show … exposures** to open them on the **Exposures** tab.
- Click **Open in editor** to change the component.

Under the map, **Add issue** and **Add risk** are about the selected place's component. They work as in [its window](#the-element-window).

A group shows a few places first. Click **Show … more places** for the rest. A line under the list counts the exposures that belong to no place, such as those on boundaries and data items. They are all on the **Exposures** tab.

## Moving around the report

### The tabs

Click a tab to open it. Each tab keeps its filters and what you selected while the report is open. When you follow a link to certain exposures, the **Exposures** tab shows only those. Click **Clear filters** there to see all again.

### The element window

Click the name of an element, in a list or in the details beside it, to open its window. It works for a component, a data flow, a boundary and a data item. It shows, where it applies:

- what the element is, and whether it is your crown jewel or lies between the outside and one
- its data flows, and which of them break a zone rule
- the data it holds or carries, or, for a data item, where it is
- for a boundary: its zone, its approved channels, and what stands in it
- the boundaries around it, from the inside out
- the controls recorded on it, and [who runs it](#who-runs-an-element)
- where it is on the map, its open exposures, and those set aside

**Each name in the window opens that element.** The arrow at the top left goes back to the one before. Close the window to return to the tab as you left it.

From the window you can also go on:

| Click | To |
|---|---|
| An exposure | Read it and decide on it in **Exposures** |
| **The routes to it**, **The routes** or **What can be reached from it** | Look at routes in **Routes** |
| **What mends it** | See the broken rule in **Zone rules** |
| **Open in editor**, **Open its controls** or **Open zoning** | Change it in the model |

At the bottom, **Add issue** and **Add risk** are about the element itself, not about one of its exposures. The issue links to the element, and the risk starts with its name as the cause.

After you go on to another tab, a link beside the tabs says **Back to** and the name of the element. Click it to return to the window.

### The maps

The maps show your own diagram. What you selected is drawn strong and with its name. The rest is faint, so that the map stays easy to read.

- **To see which component is which**, point at it. Its name and its boundary appear.
- **To see more**, click **Enlarge the map**. Scroll to zoom, and drag to move. More names appear as you zoom in.
- **To see everything**, click **Whole model**.

A dashed line is a data flow that breaks a zone rule. On the **Routes** tab, you can also choose components by a click on the map.

## Severity

The severity comes from the score of the exposure. It sorts the lists. It does not rate a risk.

| Severity | Score |
|---|---|
| **Critical** | 9 to 10 |
| **High** | 7 to 8.9 |
| **Medium** | 4 to 6.9 |
| **Low** | below 4 |
| **No score** | None is recorded. This does not mean low. |

## Zone rules

The **Zone rules** tab lists the data flows that cross a boundary, and compares the trust zones at their two ends. The zones are the ones you set in the editor; see [Boundary Trust Zones](../BOUNDARY_TRUST_ZONES.md).

**The rules judge the drawing. They do not prove what your network lets through.**

![The Zone rules tab of the Threat Report. A line at the top says how many data flows break the zone rules. The table lists the data flows in groups, those that break a rule first, each with its zones, what it carries and its exposures. Beside the table, the selected data flow is shown on a map, with what the rules say on it, what mends it, what it carries and the boundaries it crosses. The buttons Add issue and Add risk are at the bottom.](../images/threat-report/zone-rules.webp)

### Reading the list

| Group | What it holds |
|---|---|
| **Breaks a rule** | The rules do not allow the data flow as it is drawn. |
| **Worth a check** | The data flow is unusual, or an approved channel is missing. |
| **Other flows that cross a boundary** | The rules allow the flow, or say nothing on it. This does not make it safe. |

The last group is folded when there is something above it. Click **Show** to open it.

The data flows stand under what the rules say on them. Click a data flow to see the details: where it runs, what the rules say, **What mends it**, what it carries, the boundaries it crosses, and its exposures.

**Carries** shows the highest sensitivity of the data. *Not classified* means that data is named on the flow, but no sensitivity is set. *Nothing named* means that no data item is named on it.

Click **What the zones mean** for the zones. The report uses the short words that the diagram shows on a boundary. The **Trust zone** field in the editor has longer ones:

| In the report | In the **Trust zone** field |
|---|---|
| **Untrusted** | Open internet |
| **Public** | Internet-facing |
| **DMZ** | Behind the front door (DMZ) |
| **Internal** | Internal |
| **Restricted** | Restricted |
| **Vendor** | Trusted external |

### What mends it

| The report says | When |
|---|---|
| *Approve the channel, or change the flow* | An approved channel is missing. For example, data goes to a partner, or the internet comes into a DMZ. |
| *Change the route or the zones; an approved channel does not allow it* | The rules never allow the crossing. For example, the internet comes straight into Internal, or a flow skips a zone. |
| *Check that this is meant* | The flow is allowed, but unusual. For example, something in Restricted opens a connection outwards. |
| *Protect it like what it reaches* | A management service in a less protected zone reaches into Restricted. |

Where an approved channel helps, a link under the text opens the zoning of the boundary the flow leaves. An approved channel records what you mean to allow. It never allows a crossing that the rules forbid.

When you cannot mend it right away, use the buttons at the bottom of the details. A data flow that the rules allow does not have them.

- **Add issue**: work for someone to do. It starts with the rule and what mends it, and links to the data flow. See [Raise an issue](../ISSUE_MANAGEMENT_GUIDE.md#raise-an-issue).
- **Add risk**: a risk in the platform's risk register. Only the cause is filled in; the rest is your judgement. See [Managing Risks](../MANAGING_RISKS.md#add-a-risk).

> **Tip:** Put external entities in a boundary with the zone **Open internet** or **Trusted external**. An external entity that stands straight on the canvas is read as Internal, so the zone rules do not see it as outside.

### Approved channels and zone settings

Two more lists appear above the table when there is something in them:

- **Approved channels**: channels that no drawn data flow uses, or that do not help because the rules forbid the crossing.
- **Zone settings**: boundaries whose zone is worth a look, for example where no zone is set, or where something valuable stands in an outer zone.

## What the report left out

Lines under the header say what the report could not see. Read them before the numbers. A line with a warning sign needs your attention: something is missing, in the report or in the model.

| The line says | What to do |
|---|---|
| *The model has no boundaries …* | Draw the boundaries. Without them, the zone rules have nothing to compare. |
| *… valuable element has no exposure recorded …* | Check its class and its attributes. This is a gap in the model, not an all-clear. |
| *… component stands in no boundary …* | Move it into a boundary. |
| *… data flow was left out …* | Give the flow one source and one target, two different components of this model. Its exposures are still listed. |
| *… element was left out because of a missing or malformed id* | Make the element again. |
| *The model nests deeper than the 50 levels the report reads …* | Nest the boundaries less deeply. |
| *… element stands in several boundaries …* | Keep it in one. The report chose one of them by a fixed rule. |
| *… data flow does not join two different components of the model …* or *This report was made before version 2.6.0 …* | Click **Recreate**. |

No line does not mean that the model is complete. Where a part was left out and no route is found, the **Routes** tab says that the answer may be incomplete.

## Who runs an element

The report also states who runs each component and boundary, as it was declared when the report was made. You set this in the editor; see [Operation & version](../COMPONENT_CONFIGURATION_GUIDE.md#operation--version). It changes no count and no exposure. The report does not judge whose task an exposure is.

You find it under **Who runs it** in the element window, in one line of the exposure details, and in the last part of the HTML report. That part lists only the elements with something to say.

| The report says | What it means |
|---|---|
| *A vendor, as declared* | **Operated by** is set to **A vendor**. |
| *You (your organisation), as declared* | **Operated by** is set to **You (your organisation)**. |
| *A vendor, read from its Vendor zone; not declared* | Nothing is set, and the zone is **Trusted external**. |
| *Not declared; treated as yours* | Nothing is set. |
| *The declared value is not valid; treated as yours* | The stored value is neither of the two choices. |

More can follow: the product, how many components drawn in the boundary are declared as run by its vendor, and who runs the boundary around the element.

If it says *Recreate the report to see who runs each element*, the report was made by an old version of the module: click **Recreate**. If it says *Who runs it could not be worked out for this report*, recreate the report to try again.

## Where to go next

- [Working with Exposures](./WORKING_WITH_FINDINGS.md): read exposures and decide on them.
- [Following the Routes](./REACHABILITY.md): how a crown jewel can be reached.
- [Attack Techniques and What Helps](./UNDERSTANDING_COVERAGE.md): techniques, gaps and mitigations.
- [Threat Report overview](./README.md) · [Getting Started](./GETTING_STARTED.md)
