---
title: 'The Element Settings Window'
description: 'Find your way around an element settings window: its tabs, and the Data, Controls and Exposures tables'
category: 'modeling'
position: 6
navigation: true
tags: ['settings-window', 'data-tab', 'controls', 'exposures', 'reference']
---

# The Element Settings Window

## What it is

Every element of a model, whether a component, a boundary or a data flow, has a **settings window**. It is where you name and describe the element, give it a class, answer its attributes, attach its data, assign its controls and review its exposures.

![The data flow editor with the model Online shop. Over the lower part of the canvas, the settings window of the process Order service is titled "Process: Order service". The tabs General, Attributes, Data, Controls and Exposures run down the left, with "(9)" beside Exposures, and General open: the Name field reads Order service, the Description is empty with the Crown jewel button under it, and the class box on the right shows Application Service, its category, Application Processing, its module, dethernety-general, and the start of its description. Along the bottom are Delete, Add issue and Add risk on the left, and "No changes to save" and a disabled Save button on the right.](images/element-settings/settings-window.webp)

## Open it

Double-click an element on the canvas, or the arrow of a data flow. The window opens at the bottom of the editor, over the canvas, titled with the element's type and name, for example *Process: Order service*. The Quick Start and the Building Your First Model tutorial call the area where it opens the properties panel.

## The tabs

| Tab | What you do there | Read more |
|-----|-------------------|-----------|
| **General** | Name, description and class; for a component or a boundary, a model in place of a class; for a component, the crown-jewel mark | [Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md) |
| **Zoning** | A boundary's trust zone, role, business function and approved channels. Shown for boundaries other than the model's default one | [Boundary Trust Zones](BOUNDARY_TRUST_ZONES.md) |
| **Attributes** | The questions the element's class asks, and your answers; for a data flow, also [the same connection answers on other flows](COMPONENT_CONFIGURATION_GUIDE.md#filling-in-the-same-connection-answers-on-other-flows) | [Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md) |
| **Data** | The data items the element handles, and, when a module asks for them, their holding details | [Data Items](data-items/README.md) |
| **Controls** | The controls that protect the element | [Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md) |
| **Exposures** | The weaknesses its class and attributes raise | [Managing Findings](MANAGING_FINDINGS.md) |

The tab labels carry small counts:
- Beside **Exposures**, a number counts the exposures awaiting review, and a separate badge counts decisions that have gone stale (see [Managing Findings](MANAGING_FINDINGS.md#when-a-disposition-goes-stale)).
- Beside **Data**, a number counts the attached items with holding details not recorded or incomplete, when a module asks for them.
- A dot on a tab means it has unsaved changes. The window's title shows the same dot.

## The buttons at the bottom

| Button | Where | What it does |
|--------|-------|--------------|
| **Delete** | Left | Deletes the element from the model, after a confirmation. The model's default boundary has no **Delete** |
| **Add issue** (a warning triangle with a plus) | Left | Raises an issue on the element. See [Issue Management Guide](ISSUE_MANAGEMENT_GUIDE.md) |
| **Add risk** (scales) | Left | Adds a risk on the element. See [Managing Risks](MANAGING_RISKS.md) |
| **Revert** | Right | Takes back your unsaved changes. Shown only while there are some |
| **Save** | Right | Saves your changes. With nothing to save, it is disabled and *No changes to save* stands beside it |

An element you have just added has **Discard** in place of **Delete**, and no **Add issue** or **Add risk** until it is saved.

Selecting another element while this one has unsaved changes asks what to do with them. **Save & Continue** saves them and moves on; **Discard** moves on without saving; **Keep Editing** keeps you on this element.

## Attributes

The Attributes tab sums up the answers to the class's questions. Above the table are the class and how many of its questions are answered. The table has one row for each category of questions:

- **Category** is the category's name.
- **Answers** shows the answers given, cut to one line, or *None yet*.
- **Not answered** counts the questions still open.

Hover over a row, or move to its name with the keyboard, to read its questions, each with its answer.

**Answer the questions** in the attributes dialog. Click a row to open the dialog at that category, or **Open expanded view**, at the top right of the tab, to open it at the first one. The dialog is titled **Attributes of** and the element's name:

- **On the left** is the list of categories, with how many questions of each are answered. **All** and **Not answered** above it choose what is listed.
- **On the right** are the questions of the category you pick, beside a **Guide** that follows the question you are in. Each guide entry has an **Add issue** button.
- **Save** stores the answers and keeps the dialog open. Closing it with unsaved answers asks first: **Keep Editing**, **Discard**, or **Save & Close**.

![The Attributes of Customer Database dialog. On the left, under the class name and the count of answers, is the list of categories, each with how many of its questions are answered; Authentication & Access is selected. In the middle are its four questions, each with the buttons Yes, No and Not answered. On the right is the guide for the question in use, with an Add issue button. Revert, Cancel and Save are at the bottom right.](images/element-settings/attributes-dialog.webp)

**On a data flow,** the guide can also show help from the products at both ends of the flow. Under **For this flow's ends**, above **General steps**, click **To** or **From** and the element's name to open its help. A row appears only when that element's class has help for the question. If a line says that the help of an element could not be read, close the dialog and open it again to retry.

The **Attributes** tab of a [data item's dialog](data-items/EDITING_DATA_ITEMS.md) works the same way.

See [Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md) for how to answer the questions.

## What the Data, Controls and Exposures tables share

The three tables work the same way:

- **One row is one line.** Text too long for its column is cut short; hover over it to read the whole of it. A description's tooltip wraps, so a long one stays readable.
- **The name opens it.** Click a data item's, a control's or an exposure's name to open it. There is no column of action buttons: what you do with an item, you do in what its name opens.
- **The pager** under each table sets **Items per page** (5, 10, 25, 50 or All), shows the range (for example *1–5 of 6*), and moves between pages.
- **The buttons:** the add button above the table and, where the tab has one, the expanded view's button in the column beside it.

## Data

The Data tab lists the model's data items and ticks those the element handles. Ticking one attaches it and saves at once. Clicking its name opens it. When an installed module asks for holding details, columns for them appear after **Class** on a store, a process, an external entity or a boundary, with a button that opens the element's holdings.

- [Add and attach data items](data-items/ATTACHING_DATA_ITEMS.md)
- [Edit, classify and delete a data item](data-items/EDITING_DATA_ITEMS.md)
- [Record holding details for an element](data-items/HOLDING_DETAILS.md)

## Controls

![The Controls tab of Order service. The Add control button is at the top right. Four ticked controls show, their names cut to one line: "Web application fi…", "TLS on internal tr…", Patch management and Nightly backups, each with a description. The Classes column reads "2 classes" for the first and a class name, cut short, for the others. The pager reads 1–5 of 6.](images/element-settings/controls-tab.webp)

- **Assign a control** by ticking it: it saves at once. Unticking asks first, and the box stays ticked unless you confirm.
- **Add control**, at the top right, lets you add controls from any folder, or create one. See [Choosing controls to add](WORKING_WITH_SECURITY_CONTROLS.md#choosing-controls-to-add).
- **Open a control** by clicking its name.
- **Classes** shows *No class*, the one class a control carries, or, for several, how many. Hover over the count, or move to it with the keyboard, to read every class name.

See [Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md).

## Exposures

![The Exposures tab of Order service, with a New exposure button and an expand button at the top right. The table lists exposures by Name, Description and Technique, the names and descriptions cut to one line: Broken access control with T1190, Insecure deserialization with T1190, Injection with T1190 +1, and Security misconfiguration with T1190. The pager reads 1–5 of 9.](images/element-settings/exposures-tab.webp)

- **Technique** shows the first MITRE technique that exploits the exposure. It can be an ATT&CK technique or, for attacks on AI systems, an ATLAS one, with an id such as *AML.T0051*. Click it to read about the technique: its description, its tactics, and its related techniques and mitigations. Click a related entry to open it in the same dialog, and **Back to** the earlier id to return. **Open on attack.mitre.org** (or **atlas.mitre.org**) opens the public page in a new tab. When there are more, **+N** follows. Click it for the list of all of them, each with its name, and each opens the same way. Hover over the cell to read every technique with its name.

  ![The dialog of the technique T1190 Exploit Public-Facing Application, over the exposures dialog. Under the title is "MITRE ATT&CK technique · Tactic: Initial Access". The description is on the left, and a list of mitigations, each a link, is on the right. The button Open on attack.mitre.org is at the bottom right.](images/element-settings/mitre-dialog.webp)

  ![The list that "+1" opens on the Injection row, naming two techniques: T1190 Exploit Public-Facing Application, and T1059 Command and Scripting Interpreter.](images/element-settings/exposures-techniques-list.webp)

- **Open an exposure** by clicking its name. The expanded view, titled **Exposures of** and the element's name, opens on that exposure. When you close it, you are back on the name you clicked.
  - **On the left** is the list of the element's exposures, each with its score, its attack vector, and *Pending*, *Needs review* or the badge of its decision. **All** and **Pending** above it choose what is listed.
  - **On the right** are the details of the exposure you pick: the decision recorded on it, its description, suggested mitigations, detection methods and tags. **Exploited by**, beside them, lists each technique with the first lines of its description. Click its name to read all of it.
  - **At the bottom** are its actions: **Delete** (your own exposures only), **Add issue** and **Add risk** on the left, and the decisions on the right. Each decision is saved right away. Which buttons show depends on the exposure: see [Managing Findings](MANAGING_FINDINGS.md#disposing-an-exposure).

  ![The Exposures of Order service dialog, opened on Server-side request forgery (SSRF), which is pending. On the left, under a New exposure button and the All and Pending filter, is the list of the element's exposures, each with its score and marked Pending. On the right, under the name, are Score 8.6, Network and the tag Misconfiguration, then the description, beside Exploited by, with two techniques and their descriptions. Along the bottom are Add issue and Add risk on the left, and Customize, Dispose and Affirm on the right.](images/element-settings/exposures-expanded.webp)

- **Add an exposure** of your own with **New exposure**. On **Information**, give it a name, a score and a description. On **ATT&CK Techniques** and **ATLAS Techniques**, pick the techniques that exploit it (see [the technique picker](WORKING_WITH_SECURITY_CONTROLS.md#attaching-mitre-techniques-with-the-technique-picker)). **Create** stays disabled until the exposure has a name. **Open expanded view**, beside the table, opens the same view on the first exposure.

- **About** appears when some of the element's findings are about the data it holds, and names those data items. See [Managing Findings → Findings about held data](MANAGING_FINDINGS.md#findings-about-held-data).

See [Managing Findings](MANAGING_FINDINGS.md) for what each action does.

### What is not assessed

A line above the list says what has not been checked, so that an empty list does not read as a clean one:

| The line reads | Shown on | What to do |
|----------------|----------|------------|
| *Stored data is not assessed: no data item is linked to this store.* | A store | Click **Link data** beside the line. The **Data** tab opens, where you tick the items the store holds |
| *Connections are not assessed: no flow leads to this element.* | A store or a process | Draw the data flows that lead to it. A flow that only leaves it does not count |
| *Not assessed: no class found.* | Any element or data flow | Pick a class on the **General** tab |

An element that represents a model, and the model's default boundary, never show the last line.

## Troubleshooting

| Symptom | Cause | What to do |
|---------|-------|------------|
| There is no Zoning tab | The element is not a boundary, or it is the model's default boundary | Zoning applies to the boundaries you draw |
| An exposure has no action buttons in the table | Actions are in the expanded view | Click the exposure's name |
| A control or data item you expect is not listed | It is on another page, or not in the current view | Use the pager; on the Data tab, switch to **All** |
| The Technique cell shows a dash | No MITRE technique is linked to the exposure | Nothing to do |

## Related

- [Data Items](data-items/README.md)
- [Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md)
- [Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md)
- [Managing Findings](MANAGING_FINDINGS.md)
- [Building Your First Model](BUILDING_YOUR_FIRST_MODEL.md): a guided tour that builds a model step by step.
