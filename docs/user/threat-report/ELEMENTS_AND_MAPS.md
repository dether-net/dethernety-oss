---
title: 'Elements and Maps'
description: 'The window of an element, with all that the report knows about it, and the maps of the model'
category: 'documentation'
position: 9
navigation: true
tags: ['threat-report', 'elements', 'maps', 'navigation']
---

# Elements and Maps

What is this component, what is it connected to, and where is it in the model? The window of an element and the maps answer this from every tab.

You need a report first: see [Getting Started](./GETTING_STARTED.md).

---

## The element window

Click the name of an element, in a list or in the details beside it. It works for a component, a data flow, a boundary and a data item.

![The window of Edge gateway. On the left: it is an API Gateway, and it lies between the outside and Orders database. It has three data flows, from Customer, to Log platform and to Orders API, and the last two have the note "breaks a zone rule". Below them are the data it holds, the three boundaries around it, the control on it, Web application firewall, and who runs it. On the right are a map and its 7 open exposures, 2 critical, 4 high and 1 medium. Open in editor is at the top, Add issue and Add risk are at the bottom.](../images/threat-report/element-window.webp)

The window shows, where it applies:

- what the element is, and whether it is your crown jewel or lies between the outside and one
- its data flows, and which of them break a zone rule
- the data it holds or carries, or, for a data item, where it is
- for a boundary: its zone, its approved channels, and what stands in it
- the boundaries around it, from the inside out
- the controls recorded on it, and [who runs it](./REFERENCE.md#who-runs-an-element)
- where it is on the map, its open exposures, and those set aside

**Each name in the window opens that element.** So you can walk through the model from one to the next. The arrow at the top left goes back to the one before. Close the window to return to the tab as you left it.

### Go on, and come back

The window decides nothing. To do something, go on from it:

| Click | To |
|---|---|
| An exposure | Read it and decide on it in [**Exposures**](./EXPOSURES.md) |
| **The routes to it**, **The routes** or **What can be reached from it** | Look at routes in [**Routes**](./ROUTES.md) |
| **What mends it** | See the broken rule in [**Zone rules**](./ZONE_RULES.md) |
| **Open in editor**, **Open its controls** or **Open zoning** | Change it in the model |

- **From another tab**, click **Back to** and the name of the element, beside the tabs. The window opens again where you left it. The other tab gets back the filters you had set there before.
- **From the editor**, click **Back to Analysis Results**. The report is as you left it.

### Add an issue or a risk

**Add issue** and **Add risk**, at the bottom, are about the element itself, not about one of its exposures. The issue links to the element, and the risk starts with its name as the cause.

---

## The maps

The maps show your own diagram. What you selected is drawn strong and with its name. The rest is faint, so that the map stays easy to read.

![The enlarged map of Edge gateway. It shows the whole model: Internet at the left, AWS VPC with its cluster and subnets in the middle, Vendors at the right, each component with its name. Edge gateway is filled in color. A line runs to it from Customer, and dashed lines run from it to Orders API and Log platform. All other data flows are faint. At the top right are Zoom to it, Whole model, and the buttons to zoom out and in. The legend explains the selected place, its flows and "Breaks a zone rule".](../images/threat-report/map-large.webp)

- **Which component is this?** Point at it. Its name and its boundary appear.
- **Too small?** Click **Enlarge the map**. Scroll to zoom, and drag to move. More names appear as you zoom in.
- **Where is this in the model?** Click **Whole model**. To go back to what you selected, click **Zoom to it**. On a tab, this link has the name of what you look at: **This place**, **This flow** or **This route**.

A dashed line is a selected data flow that breaks a zone rule, like the two that leave **Edge gateway** in the picture. The maps on the **Routes** tab do not mark these. On that tab, you can choose components by a click on the map instead, when you look [between two components](./ROUTES.md#how-are-two-components-connected) or [from one](./ROUTES.md#what-can-one-component-reach).

---

## Next Steps

- **[Working with Exposures](./EXPOSURES.md)**: decide on the exposures of an element.
- **[Following the Routes](./ROUTES.md)**: see where an element leads.
- **[Where to Look First](./START_HERE.md)**: go back to the list of places.
- **[Guide Index](./README.md)**: all Threat Report guides.
