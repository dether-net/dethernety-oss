---
title: 'Following the Routes'
description: 'How a crown jewel can be reached, how two components are connected, what one component can reach, and what a route does not say'
category: 'documentation'
position: 6
navigation: true
tags: ['threat-report', 'routes', 'reachability', 'crown-jewels']
---

# Following the Routes

The **Routes** tab follows the data flows you drew, in their direction. Choose your question at the top:

| Your question | Choose |
|---|---|
| [How can a crown jewel be reached?](#how-can-a-crown-jewel-be-reached) | **To a crown jewel** |
| [How are two components connected?](#how-are-two-components-connected) | **Between two components** |
| [What can one component reach?](#what-can-one-component-reach) | **From one component** |

A sentence at the top gives the answer, and the table lists the routes. Select one to see it on the map, with [its details](#read-one-route) below.

> **A route is not an attack.** It is a chain of drawn data flows. Read [How to read this correctly](#how-to-read-this-correctly) before you show the routes to others.

You need a report first: see [Getting Started](./GETTING_STARTED.md).

---

## How can a crown jewel be reached?

A **crown jewel** is a component you marked as most worth protecting, on its **General** tab. If there is none, the tab says so. You can still ask the other two questions.

![The Routes tab, on "To a crown jewel". The line at the top says "Orders database, your crown jewel, can be reached from 3 of 5 external entities, the nearest in 2 steps." The table lists On-call engineer with 2 steps, Payment vendor with 2 and Customer with 3. A line under them says "No drawn route from Identity provider and Log platform." On-call engineer is selected. On the map, the route runs from On-call engineer through Ops bastion to Orders database. Below the map stand what every route passes and the shortest route, step by step.](../images/threat-report/routes.webp)

1. Choose **To a crown jewel**.
2. In **From**, keep **Outside: every external entity**, or choose one component to start from.
3. Read the table. It has a row for each start that has a route to the crown jewel, the nearest first:

| Column | What it tells you |
|---|---|
| **From** | Where the route starts. |
| **Steps** | The fewest data flows to get there. |
| **Every route passes** | The components that are on every drawn route from this start. *No single one* means that there is a route around each of them. *Directly* means that one data flow connects the two. |

A line under the rows names the starts without a drawn route. If exposures on the ways to a crown jewel were accepted as a risk, their number stands beside its name.

**Looking for one place for a control?** Look at **Every route passes**. In the picture, every route from the on-call engineer passes **Ops bastion**.

---

## How are two components connected?

![The Routes tab, on "Between two components", from On-call engineer to Orders database: "3 routes of up to 6 steps." The first goes by way of Ops bastion in 2 steps, the second by way of Ops bastion and Orders API in 3, the third by way of Ops bastion, Orders API, Payment vendor and Webhook receiver in 5. The worst exposure on each is critical. The second route is selected and drawn on the map. Below the map stand "Every drawn route passes Ops bastion." and the steps of this route.](../images/threat-report/routes-between.webp)

1. Choose **Between two components**.
2. Choose the two in **From** and **To**, or click them on the map: first where the route starts, then where it ends.
3. Read the table. The shortest route comes first. **By way of** names the components between the two. **Worst exposure on it** is the worst one on the whole route.

**Turn round** swaps the two.

> **Tip:** In the lists, the components stand under their boundaries. Type a part of a name to find a component. The name of a boundary finds all that is in it.

The table holds the 25 shortest routes of up to 6 steps. When there are more, the line above says so. When even the shortest route is longer than that, the tab says how many steps it has.

**Is a database only reached through its gateway?** Look at **What every route passes** in the details. If the gateway is not there, the model has a route around it. Either the model is wrong, or the system is.

---

## What can one component reach?

If this component falls, what else is within reach?

![The Routes tab, on "From one component", with On-call engineer and All it reaches. The lines at the top say "On-call engineer can reach 7 of 9 other components, a crown jewel among them." and "On the way it crosses 7 boundaries: AWS VPC, Internet, Managed Kubernetes cluster, Operations subnet and 3 more." The table lists the seven, from Ops bastion with 1 step to Webhook receiver with 4. Orders database, with 2 steps, is marked as the crown jewel. Ops bastion is selected, and the map shows the data flow that leads there.](../images/threat-report/routes-from.webp)

1. Choose **From one component**.
2. Choose the component in **From**, or click it on the map.
3. Choose how far to look. **All it reaches** follows the data flows to the end. **One step** shows only what the component sends data to directly.

The table lists what it can reach, the nearest first, with the worst exposure of each. The map outlines all of them. The lines above the table say how many components it can reach, whether a crown jewel is among them, and which boundaries are crossed on the way.

---

## Read one route

Below the map, the selected route shows:

- **What every route passes.** These components are on every drawn route between the two ends, also on routes that are not listed. A control on one of them is on every one of these routes. It does nothing about a way that is not drawn, or about stolen credentials.
- **The steps.** For each component, you see its open exposures. For each data flow, you see the sensitivity of the data, and the boundaries it leaves or enters. Click a name to open the element.

From here you can go on:

- **Show the exposures on this route** opens them on the [**Exposures** tab](./EXPOSURES.md).
- **All routes between the two** and **What can be reached from …** ask another question about this route.
- Does sensitive data leave a boundary? Then look at the [zone rules](./ZONE_RULES.md) too.

---

## How to read this correctly

**Steps are not effort.** Three steps means three data flows. It does not mean three steps of work for an attacker. The report does not know how hard any of them is.

**The order is not likelihood.** The shortest route comes first. It is not the most likely one.

**No route is no proof of a separation.** *No drawn route* means that the drawing has no chain of data flows in that direction. The data flow may only be missing from the model. Never report it as "separated" or "safe". When a part of the model was [left out](./REFERENCE.md#what-the-report-left-out), the tab also says that the answer may be incomplete.

**"Could not be worked out" is not "no route".** The routes are worked out in your browser, with a limit on the work. On a very large model, the tab can say that something could not be worked out. Then nothing is known about it.

**What the routes do not know:**

- stolen credentials, and connections that are not drawn
- weaknesses that are used one after the other
- how well a control on the way works

> **Say this:** "In our model, the orders database can be reached from outside in two steps, and every route from the payment vendor passes the webhook receiver."
>
> **Not this:** "An attacker can get to the orders database in two steps."

---

## Special cases

### Accepted inferred paths

A model can also hold **hidden edges**: ways that are not drawn, such as a reused credential, which a person reviewed and accepted. The tab follows them too, and marks them as *accepted inferred path*, with the evidence it was accepted on (high, medium or low) and the privilege it grants. If every drawn route passes a component, but such a path goes around it, the details say so.

The zone rules do not judge these paths, and their exposures are counted apart. See [Reviewing Hidden Edges](../dethereal/HIDDEN_EDGES.md).

### Components that stand for another model

A component can stand for a whole other model. When a route goes through one, the details say *stands in for another model; the routes inside it are not shown*.

---

## Next Steps

- **[Working with Exposures](./EXPOSURES.md)**: decide on the exposures along a route.
- **[Checking the Zone Rules](./ZONE_RULES.md)**: see which data flows should not cross a boundary like this.
- **[Attack Techniques and What Helps](./TECHNIQUES.md)**: find a control for the place that every route passes.
- **[Guide Index](./README.md)**: all Threat Report guides.
