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

![The lower part of the data flow editor. Over the canvas, the settings window of the process Order service is titled "Process: Order service". The tabs General, Attributes, Data, Controls and Exposures run down the left, with "(8)" beside Exposures, and General open: the Name field reads Order service, the Description is empty, and the class card on the right shows Application Service, its category, Application Processing, and its module, dethernety-general. Down the window's right edge are the save and delete buttons and the alert-plus button for raising an issue.](images/element-settings/settings-window.webp)

## Open it

Double-click an element on the canvas, or the arrow of a data flow. The window opens at the bottom of the editor, over the canvas, titled with the element's type and name, for example *Process: Order service*. The Quick Start and the Building Your First Model tutorial call the area where it opens the properties panel.

## The tabs

| Tab | What you do there | Read more |
|-----|-------------------|-----------|
| **General** | Name, description and class; for a component, the crown-jewel mark | [Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md) |
| **Zoning** | A boundary's trust zone and channels. Shown for boundaries other than the model's default one | [Boundary Trust Zones](BOUNDARY_TRUST_ZONES.md) |
| **Attributes** | The questions the element's class asks; for a data flow, also [the same connection answers on other flows](COMPONENT_CONFIGURATION_GUIDE.md#filling-in-the-same-connection-answers-on-other-flows) | [Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md) |
| **Data** | The data items the element handles, and, when a module asks for them, their holding details | [Data Items](data-items/README.md) |
| **Controls** | The controls that protect the element | [Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md) |
| **Exposures** | The weaknesses its class and attributes raise | [Managing Findings](MANAGING_FINDINGS.md) |

The tab labels carry small counts:
- Beside **Exposures**, a number counts the exposures awaiting review, and a separate badge counts decisions that have gone stale (see [Managing Findings](MANAGING_FINDINGS.md#when-a-disposition-goes-stale)).
- Beside **Data**, a number counts the attached items with holding details not recorded or incomplete, when a module asks for them.
- A dot on a tab means it has unsaved changes.

Selecting another element while this one has unsaved changes asks *Discard unsaved changes?* first. **Discard** moves on without saving; **Keep Editing** keeps you on this element.

On the right edge of the window are its own buttons: save and delete, then, under a thin line, **Add issue** (a warning triangle with a plus) and **Add risk** (scales), both on the element. See [Issue Management Guide](ISSUE_MANAGEMENT_GUIDE.md) and [Managing Risks](MANAGING_RISKS.md).

## Attributes

The Attributes tab holds the questions the element's class asks. **Open expanded view**, beside the form, shows them with a **Guide** column, which explains the questions of the category you open.

On a data flow, the guide can also show help from the products at both ends of the flow. Under **For this flow's ends**, above **General steps**, click **To** or **From** and the element's name to open its help. A row appears only when that element's class has help for the question.

If a line says that the help of an element could not be read, close the expanded view and open it again to retry.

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

![The Controls tab of Order service, sorted by Name in descending order. The add-controls button with a shield icon is at the top right. Four ticked controls show, their names cut to one line: "Web application fi…", "TLS on internal tr…", Patch management and Nightly backups, each with a description. The Classes column reads "2 classes" for the first and a class name, cut short, for the others. The pager reads 1–5 of 6.](images/element-settings/controls-tab.webp)

- **Assign a control** by ticking it: it saves at once. Unticking asks first, and the box stays ticked unless you confirm.
- **Add controls** with the shield-plus button: pick controls from your Browser folders, or create one.
- **Open a control** by clicking its name.
- **Classes** shows *No class*, the one class a control carries, or, for several, how many. Hover over the count, or move to it with the keyboard, to read every class name.

See [Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md).

## Exposures

![The Exposures tab of Order service, with a plus button and an expand button at the top right. The table lists exposures by Name, Description and Technique, the names and descriptions cut to one line: Server-Side Request Forgery with T1552.005 +1, Broken Access Control with T1190, Insecure Deserialization with T1190, and Injection with T1190 +1. The pager reads 1–5 of 8.](images/element-settings/exposures-tab.webp)

- **Technique** shows the first MITRE technique that exploits the exposure. Click it to open the ATT&CK technique; an ATLAS technique opens on the MITRE ATLAS site in a new tab. When there are more, **+N** follows. Click it for the list of all of them, each with its name, and each opens the same way. Hover over the cell to read every technique with its name.

  ![The list that "+1" opens on the Server-Side Request Forgery row, naming two techniques: T1552.005 Cloud Instance Metadata API, and T1190 Exploit Public-Facing Application.](images/element-settings/exposures-techniques-list.webp)

- **Open an exposure** by clicking its name. The expanded view, titled **Exposures of** and the element's name, opens on that exposure, with its actions: affirm, dispose, customize, edit, delete, **Add issue** and **Add risk**, depending on the exposure. When you close it, you are back on the name you clicked.

  ![The Exposures of Order service dialog, opened on Server-Side Request Forgery (SSRF), which is pending. On the left is the list of the element's exposures, each pending. On the right are the selected exposure's Affirm, Dispose, Customize, Add issue and Add risk buttons, its description, Score 8.6, Vector NETWORK and a misconfiguration tag, and under Exploited by its two techniques with their descriptions.](images/element-settings/exposures-expanded.webp)

- **Add an exposure** of your own with **+**. **Open expanded view**, beside it, opens the same view on the first exposure.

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
