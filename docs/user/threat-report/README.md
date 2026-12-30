---
title: 'Threat Report'
description: 'What the Threat Report tells you about a threat model, what it does not, and which guide to read'
category: 'documentation'
position: 1
navigation: true
tags: ['threat-report', 'reporting', 'index', 'overview']
---

# Threat Report

You have a threat model with many exposures. Where do you start? The **Threat Report** shows the places to look at first, and helps you decide what to do there.

![The Threat Report of the model OrderDesk, on the Start here tab. Four lines at the top say where the model stands. Below them is the list "Places to look at first", with Webhook receiver, Edge gateway and Ops bastion. Beside it, a map shows the selected place, Webhook receiver, and its data flows.](../images/threat-report/start-here.webp)

The report reads the model as it is drawn at that moment, and stores the result. Making it scans nothing and changes nothing in the model. Only what you do in the report yourself is saved: your decisions, issues and risks.

New to the report? [Make your first one](./GETTING_STARTED.md), then follow [a first review, step by step](./FIRST_REVIEW.md).

---

## What it tells you

| Tab | The question it answers |
|---|---|
| **Start here** | Where do I stand, and which places do I look at first? |
| **Exposures** | What is open, what is it, and what do we decide on it? |
| **Routes** | How can a crown jewel be reached, how are two components connected, and what can one component reach? |
| **Zone rules** | Which data flows break the rules of my trust zones, and what mends each? |
| **Techniques** | Which attack techniques could make use of the open exposures, and what helps against them? |

## What it does NOT tell you

- **No total score and no coverage percentage.** The report shows counts and lists.
- **No proof that a control works.** A control linked to a technique says what the control is meant to do.
- **No attack paths.** A route is a chain of drawn data flows, not an attack. Its number of steps says how near something is, not how easy it is to get there.
- **No proof of a separation.** "No drawn route" is what the drawing shows. The data flow may only be missing from the model.
- **Not the running system.** What is not drawn is not in the report.

---

## Which guide do you need?

| You want to | Guide |
|---|---|
| Make the report, open it, keep it up to date | [Getting Started](./GETTING_STARTED.md) |
| See how a team works with it, from the first look to a decision | [A First Review, Step by Step](./FIRST_REVIEW.md) |
| Know where you stand and what to look at first | [Where to Look First](./START_HERE.md) |
| Find an exposure, read it and decide on it | [Working with Exposures](./EXPOSURES.md) |
| See how a crown jewel can be reached, or how far a problem can spread | [Following the Routes](./ROUTES.md) |
| Look up the zone rules, or mend a data flow that breaks one | [Checking the Zone Rules](./ZONE_RULES.md) |
| Find techniques without a control, and what helps against them | [Attack Techniques and What Helps](./TECHNIQUES.md) |
| See all that the report knows about one element, or use the maps | [Elements and Maps](./ELEMENTS_AND_MAPS.md) |
| Print the report, share it, or read it with a script | [Export and Share the Report](./EXPORT_AND_SHARE.md) |
| Look up a limit, a message or a severity | [Threat Report Reference](./REFERENCE.md) |

---

## Prerequisites

- **A threat model with elements.** An empty model gives an empty report. A very large one is over the [size limits](./REFERENCE.md#size-limits).
- **Permission to run an analysis**, to make or recreate the report. To decide on exposures, you need permission to change the model.
- **The Coverage Tools module**, for the **Techniques** tab. Without it, that tab says what is missing. The other tabs work, but no exposure names a technique there.

---

## For developers

For the design of the module, see the [Threat Report architecture documentation](../../architecture/dethernety-threat-report/README.md).
