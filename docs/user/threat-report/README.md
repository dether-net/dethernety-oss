---
title: 'Threat Report'
description: 'See where to look first in a threat model, decide on its exposures, and share the result'
category: 'documentation'
position: 1
navigation: true
tags: ['threat-report', 'reporting', 'index', 'overview']
---

# Threat Report

The **Threat Report** shows what your threat model says about your system: where to look first, which exposures are open, which routes lead to your crown jewels, which data flows break your zone rules, and which attack techniques stand behind the exposures. You make it from a model's **Analyses** dialog, read it on five tabs, and export it to print or share.

The report reads the model as it is drawn at that moment and stores the result. Making it scans nothing and changes nothing in the model. Only the decisions you make in the report are written to the model.

New to the report? Start with **[Getting Started](./GETTING_STARTED.md)**.

---

## What it tells you

| Tab | The question it answers |
|---|---|
| **Start here** | Where do I stand, and which places do I look at first? |
| **Exposures** | What is open, what is it, and what do we decide on it? |
| **Routes** | How can a crown jewel be reached, how are two components connected, and what can one component reach? |
| **Zone rules** | Which data flows break the rules of my trust zones, and what mends each? |
| **Techniques** | Which attack techniques could make use of the open exposures, and what helps against them? |

Click the name of an element to open a window with all that the report knows about it.

## What it does NOT tell you

- **No total score and no coverage percentage.** The report shows counts and lists. The score of an exposure sorts a list; it does not rate a risk.
- **No proof that a control works.** A control linked to a technique says what the control is meant to do.
- **No attack paths.** A route is a chain of drawn data flows, not an attack. Its number of steps says how near something is, not how easy it is to get there.
- **No proof of a separation.** "No drawn route" is what the drawing shows. The data flow may only be missing from the model.
- **Not the running system.** What is not drawn is not in the report.

An exposure that was set aside is never dropped. It stays listed, with the decision and its reason.

---

## Documentation map

| Guide | What it covers |
|---|---|
| [Getting Started](./GETTING_STARTED.md) | Make the first report, keep it up to date, and export it. **Start here.** |
| [Reading the Report](./READING_THE_REPORT.md) | The **Start here** and **Zone rules** tabs, the element window, the maps, severity, and who runs an element. |
| [Working with Exposures](./WORKING_WITH_FINDINGS.md) | The **Exposures** tab: find, filter, read and decide. |
| [Following the Routes](./REACHABILITY.md) | The **Routes** tab, and what a route does and does not say. |
| [Attack Techniques and What Helps](./UNDERSTANDING_COVERAGE.md) | The **Techniques** tab: gaps, linked controls, and what ATT&CK suggests. |

---

## Suggested reading order

1. **[Getting Started](./GETTING_STARTED.md)**: make your first report.
2. **[Reading the Report](./READING_THE_REPORT.md)**: learn the first tab and how to move around.
3. Then the guide for your task:
   - Decide on exposures → **[Working with Exposures](./WORKING_WITH_FINDINGS.md)**
   - Check how a crown jewel can be reached → **[Following the Routes](./REACHABILITY.md)**
   - Find techniques without a control → **[Attack Techniques and What Helps](./UNDERSTANDING_COVERAGE.md)**

---

## Prerequisites

- **A threat model with elements.** An empty model gives an empty report. A very large model cannot be reported on; see [If the model is too large](./GETTING_STARTED.md#if-the-model-is-too-large-for-the-report).
- **Permission to run an analysis**, to make or recreate the report. To decide on exposures, you need permission to change the model.
- **The Coverage Tools module**, for the **Techniques** tab. Without it, that tab says what is missing. The other tabs work, but no exposure names a technique there.

---

## For developers

For the design of the module, see the [Threat Report architecture documentation](../../architecture/dethernety-threat-report/README.md).
