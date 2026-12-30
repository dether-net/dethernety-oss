---
title: 'Attack Techniques and What Helps'
description: 'The Techniques tab: which attack techniques could make use of the open exposures, what is recorded against them, and what ATT&CK suggests'
category: 'documentation'
position: 4
navigation: true
tags: ['threat-report', 'techniques', 'coverage', 'mitre', 'attack', 'gaps']
---

# Attack Techniques and What Helps

The **Techniques** tab lists the attack techniques that could make use of the open exposures of your model. For each, it shows which controls in the model are linked to it, what MITRE ATT&CK suggests against it, and where it could be used.

The tab needs the **Coverage Tools** module. If the module is not installed, the tab says so, and the other tabs still work.

---

## What the Tab Shows, and What It Does Not

![The Techniques tab of the Threat Report. A line at the top says how many attack techniques could make use of the open exposures, and how many have no linked control. The table lists the techniques, the largest gap first, each with its id, its worst exposure and the number of elements it is on. Beside the table are the details of the selected technique: what it is, what is recorded against it, what ATT&CK suggests and where it could be used.](../images/threat-report/techniques.webp)

- **Only the techniques of your open exposures are here**, not all of ATT&CK. A technique that is not listed is one that no open exposure names. That is no proof that it cannot be used.
- **There is no coverage percentage and no total.** You see each technique with what is recorded against it.
- **A linked control says what it is meant to do.** It does not prove that the control works.

### What is not in the table

A line that starts with **Not here:** counts what the table leaves out, such as:

- open exposures that name no technique; click the text to see them
- exposures that were set aside
- exposures that were added since the report was made

Read this line together with the table. An exposure without a technique is still open.

---

## What Is Recorded Against a Technique

The report looks at each element on its own, because a control only counts where it stands. A technique is as well off as its worst element.

| Heading | In **Against it** | What it means |
|---|---|---|
| **Nothing is recorded against it** | *Nothing* | No control is linked to it on any element where it could be used. |
| **Recorded on some elements only** | *On … of …* | On at least one element, nothing is recorded. |
| **Only a loose link** | *Loose link* | On at least one element, the link is only inferred through MITRE D3FEND. The control may help. |
| **Can be noticed, not prevented** | *Notices it* | On at least one element, the control is only meant to notice it. |
| **Meant to be prevented on each element** | *Prevents it* | On each element, a control is meant to prevent it. |
| **On data items only: not judged** | *Not judged* | What protects data usually stands on the elements that hold it, so the report does not judge it here. |

When all techniques are alike, the line at the top says it for all of them, and the **Against it** column is not shown.

A control counts when it is assigned to the element, or to the boundary the component stands directly in. See [What assignment means for coverage](../WORKING_WITH_SECURITY_CONTROLS.md#what-assignment-means-for-coverage).

> **"Prevents it" is not "safe".** It says what the control is meant to do in your model. Check in the real system that it does.

### A control that is linked to nothing here

A line with a warning sign names a control that is linked to none of the listed techniques. It does not count here. It may protect against something else, or it may not be set up yet: a control whose class has no answers brings no countermeasures. Click **Open in editor** to look at it.

---

## Finding a Technique

- **Search** looks in techniques, elements, controls and mitigations.
- **Tactic** keeps only the techniques that serve what the attacker is after, for example *Initial Access*.
- **With a gap** keeps only the techniques with nothing recorded on at least one element. It appears only when the techniques differ in what is recorded.

**Group by** changes the order of the table:

| Choice | What you see |
|---|---|
| **By technique** | The largest gap first. |
| **By tactic** | The techniques under what the attacker is after, in the order of ATT&CK. A technique can stand under several. |
| **By what helps** | The mitigations of ATT&CK, those that help against most of the listed techniques first. Click one to see its techniques. |

---

## The Details of a Technique

Select a technique to see:

- **What it is.** Click **MITRE details** for the whole text, its sub-techniques and mitigations, and the link to its public page.
- **What is recorded against it.** The linked controls, on which elements, and whether each is meant to prevent or to notice it.
- **What ATT&CK suggests.** Mitigations against this technique. Click one to see all techniques here that it helps against.
- **Where it could be used.** The elements. Click a name to open the element, or **Show … exposures** to see the exposures.

> **A suggestion is general advice.** It is not a control in place, and the list is not an order of risk.

---

## Closing Gaps

1. **Start with the largest gap.** Group **By technique** and look at the first group.
2. **Look for one thing that helps against many.** Group **By what helps**. The mitigations at the top help against most of the listed techniques.
3. **Check that it fits.** Open the mitigation and look at the techniques and the elements behind it.
4. **Record the control** where it stands. See [Working with Security Controls](../WORKING_WITH_SECURITY_CONTROLS.md).
5. **Click Recreate** to have the change in the report.

Record a control only when it is in place. For work that is still to be done, add an issue instead; see [Working with Exposures](./WORKING_WITH_FINDINGS.md#deciding-on-an-exposure).

### Talking about it

- **Say what kind of link it is.** "A control on the API is meant to prevent T1190" is clear. "T1190 is covered" is not.
- **Say what is not in the table.** The exposures without a technique are part of the picture.
- **Do not make a percentage of it.** It would mix strong links with loose ones and hide the gaps.

---

## If the Tab Shows No Techniques

| The tab says | What to do |
|---|---|
| *This tab needs the module dethernety-coverage-tools, which is not installed on this platform.* | Ask the person who runs your platform to install it. |
| *The installed module dethernety-coverage-tools is too old for this report …* | Ask the person who runs your platform to update it to version 2 or later. |
| *The techniques could not be read.* | Click **Try again**. |
| *No open exposure names an attack technique.* | That is what is recorded. It is no proof that nothing can be attacked. |

---

## Related Guides

- **[Working with Exposures](./WORKING_WITH_FINDINGS.md)**: decide on the exposures behind a technique.
- **[Reading the Report](./READING_THE_REPORT.md)**: the first tab, the element window, the maps and the zone rules.
- **[Following the Routes](./REACHABILITY.md)**: how a crown jewel can be reached.
- **[Getting Started](./GETTING_STARTED.md)**: make, recreate and export the report.
- **[Guide Index](./README.md)**: all Threat Report guides.
