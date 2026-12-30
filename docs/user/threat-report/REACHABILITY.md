---
title: 'Following the Routes'
description: 'How a crown jewel can be reached, how two components are connected, what one component can reach, and what a route does not say'
category: 'documentation'
position: 5
navigation: true
tags: ['threat-report', 'routes', 'reachability', 'crown-jewels']
---

# Following the Routes

The **Routes** tab follows the data flows you drew, in their direction. It answers three questions. Choose one at the top:

| Choice | The question |
|---|---|
| **To a crown jewel** | How can what is most worth protecting be reached? |
| **Between two components** | How are these two connected, and what do all routes pass? |
| **From one component** | If this one falls, what else is within reach? |

> **A route is not an attack.** It is a chain of drawn data flows. Read [How to Read This Correctly](#how-to-read-this-correctly) before you show the routes to others.

![The Routes tab of the Threat Report, on "To a crown jewel". A line at the top says from how many external entities the crown jewel can be reached, and in how many steps. The table lists where the routes start, their steps and the components that every route passes. Beside it, the selected route is drawn on the map, with what every route passes and the shortest route step by step.](../images/threat-report/routes.webp)

A sentence at the top gives the answer, and the table lists the routes. Select one to see it on the map, with its details below.

---

## To a crown jewel

A **crown jewel** is a component you marked as most worth protecting, on its **General** tab. If there is none, the tab says so. You can still use the other two choices.

In **From**, the first choice is **Outside: every external entity**. To start from one component instead, choose it in the list.

The table has a row for each start that has a route to the crown jewel, the nearest first:

| Column | What it tells you |
|---|---|
| **From** | Where the route starts. |
| **Steps** | The fewest data flows to get there. |
| **Every route passes** | The components that are on every drawn route from this start. *No single one* means that there is a route around each of them. *Directly* means that one data flow connects the two. |

A line under the rows names the starts without a drawn route.

---

## Between two components

Choose the two components in **From** and **To**, or click them on the map: first where the route starts, then where it ends. **Turn round** swaps the two.

In the lists, the components stand under their boundaries. Type a part of a name to find a component. The name of a boundary finds all that is in it.

The table lists the routes, the shortest first, with the components they go through (**By way of**), their steps, and the **Worst exposure on it**. It holds the 25 shortest routes of up to 6 steps. When there are more, the line above says so. When even the shortest route is longer than that, the tab says how many steps it has.

---

## From one component

Choose a component in **From**, or click it on the map. The table lists what it can reach, the nearest first, with the worst exposure of each. The map outlines all of them.

- **All it reaches** follows the data flows to the end.
- **One step** shows only what the component sends data to directly.

The lines above the table say how many components it can reach, whether a crown jewel is among them, and which boundaries lie between.

---

## The details of a route

Below the map, the selected route shows:

- **What every route passes.** These components are on every drawn route between the two ends, also on routes that are not listed. A control on one of them is on every one of these routes. It does nothing about a way that is not drawn, or about stolen credentials.
- **The steps.** For each component, you see its open exposures. For each data flow, you see the sensitivity of the data, and the boundaries it leaves or enters. Click a name to open the element.
- **Show the exposures on this route.** Opens them on the **Exposures** tab.
- **All routes between the two** and **What can be reached from …**. Go on from this route with another question.

---

## How to Read This Correctly

**Steps are not effort.** Three steps means three data flows. It does not mean three steps of work for an attacker. The report does not know how hard any of them is.

**The order is not likelihood.** The shortest route comes first. It is not the most likely one.

**No route is no proof of a separation.** *No drawn route* means that the drawing has no chain of data flows in that direction. The data flow may only be missing from the model. Never report it as "separated" or "safe".

**"Could not be worked out" is not "no route".** The routes are worked out in your browser, with a limit on the work. On a very large model, the tab can say that something could not be worked out. Then nothing is known about it.

**What the routes do not know:**

- stolen credentials, and connections that are not drawn
- weaknesses that are used one after the other
- how well a control on the way works

> **Say this:** "In our model, the orders database can be reached from outside in two steps, and every route passes the orders API."
>
> **Not this:** "An attacker can get to the orders database in two steps."

### Accepted inferred paths

A model can also hold **hidden edges**: ways that are not drawn, such as a reused credential, which a person reviewed and accepted. The tab follows them too, and marks them as *accepted inferred path*, with the evidence it was accepted on (high, medium or low) and the privilege it grants. If every drawn route passes a component, but such a path goes around it, the details say so. The zone rules do not judge these paths, and their exposures are counted apart. See [Reviewing Hidden Edges](../dethereal/HIDDEN_EDGES.md).

### Components that stand for another model

A component can stand for a whole other model. When a route goes through one, the details say *stands in for another model; the routes inside it are not shown*.

---

## Common Uses

- **Check that a database is only reached through its gateway.** Choose **Between two components** and look at **What every route passes**. If the gateway is not there, the model has a route around it. Either the model is wrong, or the system is.
- **Find the one place for a control.** Look at **Every route passes** under **To a crown jewel**.
- **See how far a problem can spread.** Choose **From one component**.
- **See where sensitive data leaves a boundary.** Read the steps of a route, then look at the [zone rules](./READING_THE_REPORT.md#zone-rules).

---

## Next Steps

- **[Working with Exposures](./WORKING_WITH_FINDINGS.md)**: decide on the exposures along a route.
- **[Reading the Report](./READING_THE_REPORT.md)**: the element window, the maps and the zone rules.
- **[Attack Techniques and What Helps](./UNDERSTANDING_COVERAGE.md)**: techniques, gaps and mitigations.
- **[Getting Started](./GETTING_STARTED.md)**: make, recreate and export the report.
- **[Guide Index](./README.md)**: all Threat Report guides.
