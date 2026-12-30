---
title: 'Getting Started with the Threat Report'
description: 'Make, open, recreate and export a Threat Report'
category: 'documentation'
position: 2
navigation: true
tags: ['threat-report', 'reporting', 'getting-started', 'analysis']
---

# Getting Started with the Threat Report

This guide takes you from a model to a report you can share. You make the report, open it, keep it up to date, and export it.

---

## Prerequisites

| You need | Why |
|---|---|
| **A threat model with elements** | The report reads your components, data flows, boundaries and data items. |
| **Permission to run an analysis** | The report is made like any other analysis. |
| **The Coverage Tools module** | The **Techniques** tab needs it. The other tabs work without it. |

### What makes the report tell more

You can do these later and recreate the report:

- **Crown jewels.** Mark what is most worth protecting, on the **General** tab of a component. Without one, the report cannot say what the routes lead to.
- **External entities.** Draw who or what is outside. Without one, the report cannot say where outside comes in.
- **Zones.** Set them on the boundaries, on their **Zoning** tab. See [Boundary Trust Zones](../BOUNDARY_TRUST_ZONES.md).
- **Controls.** Record those that are in place, on the elements where they stand. See [Working with Security Controls](../WORKING_WITH_SECURITY_CONTROLS.md).

---

## Making the Report

1. **Open your model** in the Data Flow Editor.
2. **Click Analyses**, the sparkle icon in the editor. A dialog titled *Analyses of `<your model's name>`* opens.
3. **Click New analysis** and choose **Threat Report**. A row appears with the status **Ready**.
4. **Click Run.** The report reads your model and stores the result.
5. **Click View results** when the status is **Done**.

The report opens on the **Start here** tab. Its header says *From the model as drawn on `<date and time>`. Nothing was scanned.* and **Up to date**.

If the run fails, the row shows **Failed**. Hover over the status for the reason, and click **Retry**. A report that was made before stays as it was.

### If there is no report yet

If you open the results before the first run, for example from a saved link, you see *There is no report on this model yet*. Click **Generate the report**.

### If the model is too large for the report

The report reads at most:

| In the model | Limit |
|---|---|
| Components | 5,000 |
| Boundaries | 2,000 |
| Data flows | 10,000 |
| Hidden Edge flows | 2,000 |
| Data items | 10,000 |
| Exposures on crown jewels | 5,000 |

Above a limit, the run fails and the reason names it, for example *The model is too large for the threat report: it has more components than the report reads. The previous report is kept.* The report made before then says **The model changed since**. To report on the model again, split a part of it into a model of its own.

---

## Reading the Report

The report has five tabs:

| Tab | Use it to |
|---|---|
| **Start here** | See where you stand, and the places to look at first. |
| **Exposures** | Read each exposure and decide on it. |
| **Routes** | Follow the data flows to a crown jewel, between two components, or from one component. |
| **Zone rules** | See which data flows break your zone rules, and what mends each. |
| **Techniques** | See the attack techniques behind the exposures, and what helps against them. |

Below the header, the report may say what it could not see, for example a data flow that was left out. Read these lines before the numbers. See [What the report left out](./READING_THE_REPORT.md#what-the-report-left-out).

[Reading the Report](./READING_THE_REPORT.md) shows the first tab and how to move around.

---

## Keeping the Report Up to Date

The report shows the model as it was when the report was made. It does not follow your later changes.

When the model changed since, the header says **The model changed since**. Click **Recreate** to read the model again. You can also use **Re-run** in the **⋮** menu of the row in the **Analyses** dialog.

These changes, among others, count:

- An element or a data flow is added, removed or moved to another boundary.
- An exposure, or a decision on one, changes.
- A control is added to an element, or removed from it.
- A zone, an approved channel, a sensitivity or a crown jewel changes.

Saving the model without such a change does not count.

> **After an upgrade of the module**, a report made before it can say **The model changed since** although the model did not change. Click **Recreate** once.

### Decisions you make in the report

A decision you make on the **Exposures** tab is saved in the model right away, and you see it on the tabs at once. A line above the tabs counts these decisions and asks you to recreate the report. Until you do:

- **Export** is off, so that no export leaves with old numbers.
- If you reload the page, or open another report in between, you see the stored report again, without your new decisions. They are not lost. Click **Recreate** to see them.

See [Working with Exposures](./WORKING_WITH_FINDINGS.md).

---

## Exporting and Sharing

Click **Export** in the header and choose:

| Choice | What you get |
|---|---|
| **Report to print or share (HTML)** | One file that opens in any browser. |
| **Data (JSON)** | The report as data, for your own scripts. |

**The HTML report** has the same parts and words as the tabs, in the same order. After a cover, it shows where you stand, the diagram of the model, the places to look at first, what the report cannot see, the exposures with the decisions, the routes to the crown jewels, the zone rules, the techniques, and who runs each element. What a tab folds away is written out.

The cover can name the client, the author and the project. Set them before you export; see [Report Details](../SECURITY_ANALYSIS_WORKFLOW.md#report-details).

To save the report as a PDF, open the file and print it from your browser. Chrome or Edge give the best result.

**The JSON file** holds the stored report and what the tabs work out from it. Its field names do not follow the words on the screen, so your scripts can rely on them.

Both exports show the report as it was made. If the header says **The model changed since**, click **Recreate** first.

---

## Troubleshooting

| You see | What to do |
|---|---|
| *The report could not be made.* | Try again. If there was a report before, it is unchanged. |
| *The report could not be exported. Try again.* | Try again. If it fails again, ask the person who runs your platform. |
| **Export** is off | You made decisions since the report was made. Click **Recreate**. |
| The **Techniques** tab says that a module is not installed or too old | Ask the person who runs your platform for the Coverage Tools module, version 2 or later. |

---

## Next Steps

- **[Reading the Report](./READING_THE_REPORT.md)**: the first tab, the element window, the maps and the zone rules.
- **[Working with Exposures](./WORKING_WITH_FINDINGS.md)**: read exposures and decide on them.
- **[Following the Routes](./REACHABILITY.md)**: how a crown jewel can be reached.
- **[Attack Techniques and What Helps](./UNDERSTANDING_COVERAGE.md)**: techniques, gaps and mitigations.
- **[Guide Index](./README.md)**: all Threat Report guides.
