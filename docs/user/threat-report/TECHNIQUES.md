---
title: 'Attack Techniques and What Helps'
description: 'The Techniques tab: which attack techniques could make use of the open exposures, what is recorded against them, and what ATT&CK suggests'
category: 'documentation'
position: 8
navigation: true
tags: ['threat-report', 'techniques', 'coverage', 'mitre', 'attack', 'gaps']
---

# Attack Techniques and What Helps

Which control would help most? The **Techniques** tab lists the attack techniques that could make use of your open exposures. For each, you see which controls in the model are linked to it, what MITRE ATT&CK suggests against it, and where it could be used.

The tab needs the **Coverage Tools** module. If the tab shows no techniques, see [the messages on the Techniques tab](./REFERENCE.md#on-the-techniques-tab).

![The Techniques tab, grouped By technique. The line at the top says "65 attack techniques could make use of the open exposures. 57 have no linked control, 1 has one only on some elements." Two lines with a warning sign name the controls MFA for administrators and Patch management, which are linked to none of these techniques. At the right stands "Not here: 64 open exposures that name no technique, 1 set aside". The table starts with the group "Nothing is recorded against it". Its first technique, Unsecured Credentials, is selected. The details say what it is, that no control is linked to it, and what ATT&CK suggests.](../images/threat-report/techniques.webp)

> **A linked control says what it is meant to do in your model.** It does not prove that the control works. Check that in the real system.

---

## Close the gaps

1. **Start with the largest gap.** Group **By technique** and look at the first group.
2. **Look for one thing that helps against many.** Group **By what helps**. The mitigations at the top are meant to help against the most techniques. In the picture below, **User Account Management** comes first.
3. **Check that it fits.** Open the mitigation and look at the techniques and the elements behind it.
4. **Record the control** where it stands. See [Working with Security Controls](../WORKING_WITH_SECURITY_CONTROLS.md).
5. **Click Recreate** to have the change in the report.

![The Techniques tab, grouped By what helps. The first row is the mitigation User Account Management, M1018: it helps against 24 techniques, on 37 elements. It is open and lists these techniques, each with its worst exposure and the number of elements it is on. Nothing is recorded against those in view. The first one, Valid Accounts, is selected, with its details at the right.](../images/threat-report/techniques-what-helps.webp)

Record a control only when it is in place. For work that is still to be done, [add an issue](./EXPOSURES.md#give-the-work-to-someone) instead.

> **What ATT&CK suggests is general advice.** It is not a control in place, and the list is not an order of risk.

---

## What is recorded against a technique?

The report looks at each element on its own, because a control only counts where it stands. A technique is as well off as its worst element.

| Heading | In **Against it** | What it means |
|---|---|---|
| **Nothing is recorded against it** | *Nothing* | No control is linked to it on any element where it could be used. |
| **Recorded on some elements only** | *On … of …* | On at least one element, nothing is recorded. |
| **Only a loose link** | *Loose link* | On at least one element, the link is only inferred through MITRE D3FEND. The control may help. |
| **Can be noticed, not prevented** | *Notices it* | On at least one element, the control is only meant to notice it. |
| **Meant to be prevented on each element** | *Prevents it* | On each element, a control is meant to prevent it. This is not "safe". |
| **On data items only: not judged** | *Not judged* | What protects data usually stands on the elements that hold it, so the report does not judge it here. |

When this is the same for all techniques, the **Against it** column is not shown. If no technique has a linked control, the line at the top says so.

### Which controls count?

A control counts when it is assigned to the element, or to the boundary the component stands directly in. See [What assignment means for coverage](../WORKING_WITH_SECURITY_CONTROLS.md#what-assignment-means-for-coverage).

### A control that is linked to nothing here

A line with a warning sign names a control that is linked to none of the listed techniques. In the first picture, these are **MFA for administrators** and **Patch management**. Such a control does not count here. It may protect against something else, or it may not be set up yet: a control whose class has no answers brings no countermeasures. Click **Open in editor** to look at it.

---

## Find a technique

- **Search** looks in techniques, elements, controls and mitigations.
- **Tactic** keeps only the techniques that serve what the attacker is after, for example *Initial Access*.
- **With a gap** keeps only the techniques with nothing recorded on at least one element. It appears only when the techniques differ in what is recorded.

**Group by** changes the order of the table:

| Choice | What you see |
|---|---|
| **By technique** | The largest gap first. |
| **By tactic** | The techniques under what the attacker is after, in the order of ATT&CK. A technique can stand under several. |
| **By what helps** | The mitigations of ATT&CK, those that help against the most techniques first. Click one to see its techniques. |

---

## Read about one technique

Select a technique to see:

- **What it is**, in short.
- **What is recorded against it.** The linked controls, on which elements, and whether each is meant to prevent or to notice it.
- **What ATT&CK suggests.** Mitigations against this technique. Click one to see all techniques here that it helps against.
- **Where it could be used.** The elements. Click a name to open the element, or **Show … exposures** to see the exposures.

Click **MITRE details** for the whole text, its mitigations, its sub-techniques if it has any, and the link to its public page.

![The MITRE dialog on T1190 Exploit Public-Facing Application, a MITRE ATT&CK technique of the tactic Initial Access. The description is at the left. At the right is the list of mitigations, such as Vulnerability Scanning, Network Segmentation and Update Software. The button "Open on attack.mitre.org" is at the bottom.](../images/threat-report/mitre-dialog.webp)

---

## What is not in the table?

**Only the techniques of your open exposures are here**, not all of ATT&CK. A technique that is not listed is one that no open exposure names. That is no proof that it cannot be used.

A line that starts with **Not here:** counts what the table leaves out:

- open exposures that name no technique; click the text to see them. They are still open.
- exposures that were set aside
- exposures of [accepted inferred paths](./ROUTES.md#accepted-inferred-paths)
- exposures that were added since the report was made

> **Why can the tab know about new exposures?** The links between exposures, techniques and controls are read from the platform while the report is open. The rest of the report is as it was made.

---

## Talk about it correctly

- **Say what kind of link it is.** "A control on the API is meant to prevent T1190" is clear. "T1190 is covered" is not.
- **Say what is not in the table.** The exposures without a technique are part of the picture.
- **Do not make a percentage of it.** It would mix strong links with loose ones and hide the gaps.

---

## Next Steps

- **[Working with Exposures](./EXPOSURES.md)**: decide on the exposures behind a technique.
- **[Following the Routes](./ROUTES.md)**: find the place that every route passes.
- **[Export and Share the Report](./EXPORT_AND_SHARE.md)**: take the list to others.
- **[Guide Index](./README.md)**: all Threat Report guides.
