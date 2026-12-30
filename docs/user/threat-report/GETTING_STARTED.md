---
title: 'Getting Started with the Threat Report'
description: 'Make your first Threat Report, open it, and keep it up to date'
category: 'documentation'
position: 2
navigation: true
tags: ['threat-report', 'reporting', 'getting-started', 'analysis']
---

# Getting Started with the Threat Report

This page takes you from a model to an open report, and shows how to keep it up to date.

You need a threat model with elements, and permission to run an analysis. See the [prerequisites](./README.md#prerequisites).

---

## Make the report

1. **Open your model** in the Data Flow Editor.
2. **Click Analyses**, the sparkle icon in the editor. A dialog titled *Analyses of* and the name of your model opens.
3. **Click New analysis** and choose **Threat Report**. A row appears with the status **Ready**.
4. **Click Run.** The report reads your model and stores the result. The status turns to **Done**.
5. **Click View results.**

![The dialog "Analyses of OrderDesk". The New analysis button is at the top right. The table has one row, Threat Report, with when it was created and updated, the status Done, the button View results and the ⋮ menu.](../images/threat-report/analyses-dialog.webp)

The report opens on the **Start here** tab. Its header says *From the model as drawn on*, with the date and time, *Nothing was scanned.* and **Up to date**.

Does the status say **Failed**? See [when the report cannot be made](./REFERENCE.md#making-the-report).

> **Read the lines under the header first**, if there are any. They say what the report could not see, for example a data flow that was left out. See [What the report left out](./REFERENCE.md#what-the-report-left-out).

---

## What makes the report tell more?

You can do these later and recreate the report:

- **Crown jewels.** Mark what is most worth protecting, on the **General** tab of a component. Without one, the report cannot say what the routes lead to.
- **External entities.** Draw who or what is outside. Without one, the report cannot say where outside comes in.
- **Zones.** Set them on the boundaries, on their **Zoning** tab. See [Boundary Trust Zones](../BOUNDARY_TRUST_ZONES.md).
- **Controls.** Record those that are in place, on the elements where they stand. See [Working with Security Controls](../WORKING_WITH_SECURITY_CONTROLS.md).

---

## Is the report still up to date?

The report shows the model as it was when the report was made. It does not follow your later changes. When the model changed, the header says **The model changed since**.

![The top of the report. The header says "From the model as drawn on Dec 30, 2026, 3:54 PM. Nothing was scanned." After it, with a warning sign, stands "The model changed since". Recreate and Export are at the right, and Recreate has a frame around it.](../images/threat-report/model-changed.webp)

Click **Recreate** to read the model again. In the **Analyses** dialog, **Re-run** in the **⋮** menu of the row does the same.

### What counts as a change?

These changes count, among others:

- An element or a data flow is added, removed or moved to another boundary.
- An exposure, or a decision on one, changes.
- A control is added to an element, or removed from it.
- A zone, an approved channel, a sensitivity or a crown jewel changes.

Saving the model without such a change does not count, and neither does moving an element inside its boundary. A new name often does not count either. Click **Recreate** if you want to see it in the report.

> **After an upgrade of the module**, a report made before it can say **The model changed since** although the model did not change. Click **Recreate** once.

---

## Decisions you make in the report

A decision you make on the [**Exposures** tab](./EXPOSURES.md) is saved in the model right away, and all tabs show it at once. The stored report does not have it yet. So a line above the tabs counts your decisions and asks you to recreate the report. You can go on deciding first.

Until you click **Recreate**:

- **Export** is off, so that no export leaves with old numbers.
- If you reload the page, or open another report in between, you see the stored report again, without your new decisions. They are not lost. Click **Recreate** to see them.

---

## Next Steps

- **[A First Review, Step by Step](./FIRST_REVIEW.md)**: follow a team from the first look to a decision.
- **[Where to Look First](./START_HERE.md)**: read the first tab.
- **[Export and Share the Report](./EXPORT_AND_SHARE.md)**: print it, or send it to others.
- **[Guide Index](./README.md)**: all Threat Report guides.
