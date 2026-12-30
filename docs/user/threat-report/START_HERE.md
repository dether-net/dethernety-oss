---
title: 'Where to Look First'
description: 'The Start here tab: where the model stands, the places to look at first, and how to go on from there'
category: 'documentation'
position: 4
navigation: true
tags: ['threat-report', 'reporting', 'start-here', 'places', 'navigation']
---

# Where to Look First

The report opens on the **Start here** tab. It answers two questions: where do we stand, and where do we look first?

You need a report first: see [Getting Started](./GETTING_STARTED.md).

![The Start here tab. The four lines at the top say: 331 open exposures on 42 elements, 38 critical and 206 high, 330 of them not reviewed yet, 1 more was set aside; Orders database, your crown jewel, can be reached from outside in 2 steps; 9 data flows break your own zone rules; 3 of 43 elements have a control recorded. Below them, the group "Outside comes straight in here" has three places: Webhook receiver, Edge gateway and Ops bastion. Each says why it is there, its critical and high exposures, a zone rule that is broken, and what to do next. Webhook receiver is selected. On the map beside the list, a line runs from Payment vendor to Webhook receiver, and a dashed line from there to Log platform. Add issue and Add risk are under the map.](../images/threat-report/start-here.webp)

---

## Where do we stand?

Read the four lines at the top:

1. **Exposures.** How many are open, on how many elements, and how many are not reviewed yet. It also says how many were set aside, and how many decisions need another look.
2. **Crown jewels.** Whether one can be reached from outside. For a single crown jewel, you also see the shortest way to it.
3. **Zone rules.** How many data flows break your zone rules, and how many more to check.
4. **Controls.** How many elements have a control recorded.

Click the text in the link color to go to its tab.

---

## Places to look at first

A **place** is a component with the data flows into it, and those it sends outside. The places stand in groups:

| Group | What is in it |
|---|---|
| **Outside comes straight in here** | An external entity connects straight to the component. |
| **Between the outside and a crown jewel** | The component is a crown jewel, or lies between the outside and one. |
| **Everywhere else** | All other places. |

The first two groups hold only places with a critical or high exposure, or with a data flow that breaks a zone rule. A place with none of these is in **Everywhere else**, even when outside comes straight in there.

A group shows a few places first, and **Everywhere else** may show only its count. Click **Show … more places** for the rest.

### Why is this place first?

The order comes from the drawing: from outside inwards, then broken zone rules, then more different exposures. In the picture above, all three places break a zone rule. **Webhook receiver** has the most different exposures, so it comes first.

**It is not an order of how likely or harmful an attack is.** It is an order to work in.

### What is not in the list?

Some exposures belong to no place, such as those on boundaries and data items. A line under the list counts them. They are all on the **Exposures** tab.

---

## What does a place say, and what do we do next?

| The place says | What you can do |
|---|---|
| **Its name** | Click it to open [its window](./ELEMENTS_AND_MAPS.md#the-element-window), with all that the report knows about the component. |
| **Why it is in the list**, for example *Every drawn route from there to Orders database passes here* | Look at the way on the [**Routes** tab](./ROUTES.md). |
| **Which critical and high exposures it has**, on the component and on its data flows | Click **Show … exposures** to see all of them on the [**Exposures** tab](./EXPOSURES.md). |
| **A line with a warning sign**: a data flow breaks a zone rule | Click it to see the rule, and [what mends it](./ZONE_RULES.md#what-mends-it). |
| **Next**: what to do first here | See the table below. |

| **Next** says | What it means |
|---|---|
| What mends a zone rule | A data flow of the place breaks a rule. Start with that. |
| *Decide whether the … critical and high exposures apply here* | Nobody has reviewed these yet. |
| *Record the controls that are in place* | No critical or high exposure waits for a decision, but neither the component nor its data flows have a control in the model. |
| *Nothing critical or high is waiting for a decision here* | Go on with another place. |

Click a place to see it on the [map](./ELEMENTS_AND_MAPS.md#the-maps). Under the map, **Add issue** and **Add risk** are about the component of the selected place. To change the component, click **Open in editor**.

---

## Move between the tabs

- **Click a tab** to open it. Each tab keeps its filters and what you selected while the report is open.
- **Follow a link**, for example **Show … exposures**. The other tab then shows only what you asked for. Filters you set there before are removed.
- **Click Clear filters** on the **Exposures** tab to see all exposures again.

If you came from the window of an element, you can also [go back to it](./ELEMENTS_AND_MAPS.md#go-on-and-come-back).

---

## Next Steps

- **[Working with Exposures](./EXPOSURES.md)**: decide on the exposures of a place.
- **[Elements and Maps](./ELEMENTS_AND_MAPS.md)**: learn more about one component.
- **[A First Review, Step by Step](./FIRST_REVIEW.md)**: see how a team works through its first place.
- **[Guide Index](./README.md)**: all Threat Report guides.
