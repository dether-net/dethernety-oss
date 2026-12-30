---
title: 'Threat Report Reference'
description: 'Severity, size limits, what the report left out, messages and what to do, and who runs an element'
category: 'documentation'
position: 11
navigation: true
tags: ['threat-report', 'reference', 'severity', 'limits', 'troubleshooting', 'messages']
---

# Threat Report Reference

Look up a severity, a limit or a message here.

- [Severity](#severity)
- [Size limits](#size-limits)
- [What the report left out](#what-the-report-left-out)
- [Messages and what to do](#messages-and-what-to-do)
- [Who runs an element](#who-runs-an-element)

---

## Severity

The severity comes from the score of the exposure. It sorts the lists. It does not rate a risk.

| Severity | Score |
|---|---|
| **Critical** | 9 to 10 |
| **High** | 7 to 8.9 |
| **Medium** | 4 to 6.9 |
| **Low** | below 4 |
| **No score** | None is recorded. This does not mean low. |

---

## Size limits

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

## What the report left out

Lines under the header say what the report could not see. Read them before the numbers. A line with a warning sign needs your attention: something is missing, in the report or in the model.

| The line says | What to do |
|---|---|
| *The model has no boundaries …* | Draw the boundaries. Without them, the zone rules have nothing to compare. |
| *The report holds no zones …* | Click **Recreate**. If the line stays, the zones could not be worked out: ask the person who runs your platform. |
| *The model is too large to work out which elements lie between the outside and a crown jewel …* | Do not read a missing "lies between" as "does not lie between". Look at single ways on the [**Routes** tab](./ROUTES.md). |
| *… valuable element has no exposure recorded …* | Check its class and its attributes. This is a gap in the model, not an all-clear. |
| *… component stands in no boundary …* | Move it into a boundary. |
| *… data flow was left out …* | Give the flow one source and one target, two different components of this model. Its exposures are still listed. |
| *… element was left out because of a missing or malformed id* | Make the element again. |
| *The model nests deeper than the 50 levels the report reads …* | Nest the boundaries less deeply. |
| *… element stands in several boundaries …* | Keep it in one. The report chose one of them by a fixed rule. |
| *… data flow does not join two different components of the model …* or *This report was made before version 2.6.0 …* | Click **Recreate**. |

No line does not mean that the model is complete.

---

## Messages and what to do

### Making the report

| You see | What to do |
|---|---|
| The status **Failed** in the **Analyses** dialog | Hover over the status for the reason, and click **Retry**. A report that was made before stays as it was. If the reason says that the model is too large, see [Size limits](#size-limits). |
| *There is no report on this model yet* | You opened the results before the first run, for example from a saved link. Click **Generate the report**. |
| *The report could not be made.* | Try again. If there was a report before, it is unchanged. |
| *The report cannot be made here …* | Open the report from the **Analyses** dialog of the model, and try again. |

### Exporting

| You see | What to do |
|---|---|
| **Export** is off | See [Export is off?](./EXPORT_AND_SHARE.md#export-is-off) |
| *The report could not be exported. Try again.* | Try again. If it fails again, ask the person who runs your platform. |

### On the Exposures tab

| You see | What to do |
|---|---|
| *Created your editable copy of …, but marking the original superseded failed …* | You have the copy. Set the original aside with **Dispose**. |
| *Couldn't affirm …* or *Couldn't delete …* | Nothing was changed. Try again. |

### On the Zone rules tab

For what the report says on a single data flow, see [All the rules](./ZONE_RULES.md#all-the-rules). These lines stand above the table:

| You see | What to do |
|---|---|
| *… external entity stands in an inner zone …* | Put it in a boundary for the outside. See the tip in [Checking the Zone Rules](./ZONE_RULES.md#which-zone-is-which). |
| *… data flow carries data without a sensitivity across a boundary …* | Set the sensitivity on the data items. |
| *Some boundaries point to a parent that is missing or loops …* | Check in the editor which boundary stands in which. Some data flows may be missing from the list. |
| *… accepted inferred path is not judged by the rules …* | Nothing. See [Accepted inferred paths](./ROUTES.md#accepted-inferred-paths). |

### On the Techniques tab

| You see | What to do |
|---|---|
| *This tab needs the module dethernety-coverage-tools, which is not installed on this platform.* | Ask the person who runs your platform to install it, in version 2 or later. |
| *The installed module dethernety-coverage-tools is too old for this report …* | Ask the person who runs your platform to update it to version 2 or later. |
| *The techniques could not be read.* | Click **Try again**. |
| *No open exposure names an attack technique.* | That is what is recorded. It is no proof that nothing can be attacked. |
| *What ATT&CK suggests could not be read.* The choice **By what helps** can be missing too. | Reload the page. If the message stays, ask the person who runs your platform to check the MITRE ATT&CK data. |

### In the window of an element

| You see | What to do |
|---|---|
| *This element is not in the report …* | It may have been removed from the model since. Click **Recreate**. |

---

## Who runs an element

The report also states who runs each component and boundary, as it was declared when the report was made. You set this in the editor; see [Operation & version](../COMPONENT_CONFIGURATION_GUIDE.md#operation--version). It changes no count and no exposure. The report does not judge whose task an exposure is.

You find it under **Who runs it** in the element window, in one line of the exposure details, and in the last part of the printed report. That part lists only the elements with something to say.

| The report says | What it means |
|---|---|
| *A vendor, as declared* | **Operated by** is set to **A vendor**. |
| *You (your organisation), as declared* | **Operated by** is set to **You (your organisation)**. |
| *A vendor, read from its Vendor zone; not declared* | Nothing is set, and the zone is **Trusted external**. |
| *Not declared; treated as yours* | Nothing is set. |
| *The declared value is not valid; treated as yours* | The stored value is neither of the two choices. |
| *Product: …* | The product that is declared on the element. |
| *Its environment, …: a vendor, as declared* | Who runs the boundary that the component stands directly in. |
| *Declared as running the environment of … components drawn directly in it* | A vendor runs this boundary, and so the environment of the components in it. This does not say who runs the components. |
| *Recreate the report to see who runs each element* | The report was made by an old version of the module. Click **Recreate**. |
| *Who runs it could not be worked out for this report* | Recreate the report to try again. |

---

## Next Steps

- **[Getting Started](./GETTING_STARTED.md)**: make the report and keep it up to date.
- **[Guide Index](./README.md)**: all Threat Report guides.
