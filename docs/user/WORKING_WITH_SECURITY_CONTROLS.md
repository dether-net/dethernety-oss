---
title: 'Working with Security Controls'
description: 'Learn how to create, manage, and assign reusable security controls in Dethernety to protect your threat models.'
category: 'controls'
position: 7
navigation: true
tags: ['intermediate', 'guide', 'controls', 'browser', 'countermeasures', 'mitre', 'universal-assignment', 'practical']
---

# Working with Security Controls

*Learn how to create, manage, and assign reusable security controls in Dethernety to protect your threat models.*

## Overview: Controls in Dethernety

A **control** is a reusable protective measure that lives in the Browser, independent of any single model, and can be assigned to many elements at once:

- **Create once, use everywhere**: the same control can be assigned to components, data flows, boundaries, data items, and whole models
- **Classes do the work**: a control gets its substance from one or more **control classes** supplied by modules
- **Countermeasures are generated**: configuring an assigned class produces the control's countermeasures, each carrying its MITRE ATT&CK and D3FEND relations
- **Mixed control types**: combine technical, administrative, and process classes in a single control

Two things are worth separating from the start. A control's **countermeasures** are derived from its own classes and attributes — they belong to the control, and they are the same wherever the control is used. What changes with assignment is **which elements the control covers**. See [What assignment means for coverage](#what-assignment-means-for-coverage).

## Creating Security Controls

### Using the Browser Interface

The Browser is your primary interface for creating and managing reusable controls.

**1. Navigate to Browser**:
- Open the **Browser** section in Dethernety
- Use the breadcrumbs at the top to move through folders. In a folder four or more levels below **Home**, they show **Home**, a **…** button (click it for the folders in between), and the last two folders; hover over a cut-off name to read it in full
- To find a control or model in any folder, use the search field in the header. See [Finding a Control or Model](#finding-a-control-or-model)
- To create a folder in the one you have open, click **New** at the right end of the header, then **Folder**. Give it a name that no other folder has, and click **Create**
- To edit, move, or delete the folder you have open, use the icon buttons after the breadcrumbs. **Home** has none. **Edit folder** changes its name and description. A folder with subfolders can't be deleted: move or delete them first
- To move a model or a control, open it from the Browser and click **Move** in the title bar of its dialog
- A move opens a list of **Home** and the folders. The place where the item is has the mark *Here now*. A folder can't go into itself, so it and its subfolders are not in the list. Click another place, check the path at the bottom, and click **Move here**. For a model or a control with unsaved changes the button reads **Save and move here**, and saves them too
- Deleting a folder doesn't delete what is in it: its models and controls move to **Home**. Confirm with **Delete folder**
- A message confirms when a folder is created, saved, moved, or deleted, and when a model or control is moved
- The line under each tile's name sums the item up. Facts that don't fit are left out, the last ones first. Point at the tile to see the full name, the start of the description, and every fact
  - **Folder**: how many folders, models, and controls it holds, or *Empty*
  - **Model**: its unfinished issues, with how many are critical (or high, if none is critical), its open risks, and when you last opened it, for the last few models you opened in this browser. Issues and risks are left out when there are none, but also when they couldn't be counted, so a model that shows none isn't necessarily safe
  - **Control**: its class, a count such as *2 classes*, or *No class*

**2. Create the control**:
- Click **New**, then **Control**. In a folder with no controls, the **New control** button in the **Controls** section does the same thing
- The control is created immediately with a placeholder name, and its **Control** dialog opens

**3. Name and describe it** (General tab):
- Give it a descriptive **Name** (3–100 characters) and a **Description**
- Click **Save** at the bottom right of the dialog. It stays disabled until something has changed
- Closing the dialog with unsaved changes asks what to do with them. **Save & Close** saves them first; **Discard** closes it without saving; **Keep Editing** takes you back to it

**4. Assign control classes** (Classes tab):
- Open the **Classes** tab and click **Add class**. A dialog titled **Add classes** and the control's name opens
- Search by name, category or description, and narrow the list with the **Category** and **Module** filters
- Click a class to read its description beside the list, then click **Add** (or double-click the row) to add it. Classes already on the control are marked **Added**
- The dialog stays open so you can add several classes in one session. Select one marked **Added** and click **Remove** to take it out again. Click **Done** to close it
- The table lists the control's classes, a line each, with the **Name**, **Description** and **Category**. Hover over a name to see which module the class comes from
- A class you just added is marked **Not saved**. Click **Save** to assign it to the control

![The Classes tab of the control Web application firewall. The Add class button is at the top right. The table lists two classes, Web Application Firewall Rules and Firewall Policy, each with its description, its category, and a trash button.](images/controls/control-classes.webp)

**5. Configure each control class**:
- Click the class's **name** to open its attributes in a dialog titled **Attributes of** and the control's name. While a class is marked **Not saved**, its name is not a link: save the control first. The dialog works like [an element's expanded Attributes view](ELEMENT_SETTINGS.md#attributes)
- Fill in the attributes the class defines, then **Save**. The dialog stays open; **Cancel** closes it. A yes/no attribute answers **Yes**, **No**, or **Not answered**, and an answer can be taken back — see [Answering yes-or-no attributes](COMPONENT_CONFIGURATION_GUIDE.md#answering-yes-or-no-attributes). A list row you clear is removed from the list when you save
- **Only configured classes generate countermeasures.** A class's policy fires on the attribute values you set — an unconfigured class contributes nothing
- Attributes are saved by their own dialog, separately from the control's name, description, and class list

To remove a class, click the trash button on its row (tooltip **Remove class**). What happens next depends on the class:

- **With stored attributes**, it asks first, in a dialog titled **Remove class**. Click **Remove**, and the class goes at once, without **Save**, together with the answers stored for it. This can't be undone. Only this removal is saved: other changes to the class list, and edits to the control's name and description, stay unsaved until you click **Save**.
- **Without stored attributes**, it leaves the table without a question, and the control when you click **Save**.

### Where control classes come from

Control classes are supplied by **modules** — you do not author them in the control dialog. The **Add classes** dialog lists every control class from every module installed on your Dethernety instance, which is why it has a **Module** filter. If the class you need doesn't exist, the answer is a module that provides it. See [Understanding Modules](UNDERSTANDING_MODULES.md) for what modules contribute and how they are built.

## Assigning Controls to Elements

### Universal control assignment

A control can be assigned to any element type, including a data item, from that element's own settings surface. In every case the pattern is the same: a **Controls** tab listing controls, with a checkbox per row.

**From a component, data flow, or security boundary**:
- Double-click the node or the flow arrow on the canvas to open its **settings window**
- Open the **Controls** tab
- Tick a control's checkbox to assign it — assignment saves immediately, with no separate Save step
- Untick to unassign. This asks first: *Remove control '…' from this element?*, or *Remove N controls from this element?* when you untick several at once with the box in the table's header. The box stays ticked while it asks. Click **Unlink**, and the removal is saved and the box clears; cancel, and the control stays assigned, its box ticked
- Click **Add control** to pull in controls that aren't listed yet. See [Choosing controls to add](#choosing-controls-to-add)
- Click a control's **name** to open its full **Control** dialog

**From a data item**:
- In an element's **Data** tab, click the data item's **name** to open its **Data** dialog — see [Edit, classify and delete a data item](data-items/EDITING_DATA_ITEMS.md)
- Open the **Controls** tab. It appears once the data item exists: while the dialog still reads **New data item**, click **Create** first, and the dialog stays open with the tab in place
- The table lists the controls assigned to this data item. Click **Add control** to add more, [in the same dialog as on an element](#choosing-controls-to-add)
- Untick to unassign. This asks first: *Remove control '…' from this data item?* (or *Remove N controls…* when you untick several). The box stays ticked while it asks. Click **Unlink**, and the removal is saved and the box clears; cancel, and the control stays assigned, its box ticked
- Click a control's **name** to open its full **Control** dialog

**From the Model dialog**:
- Right-click a model card in the Browser, or click the **Model settings** icon on the card or on the editor's canvas toolbar
- Open the **Controls** tab and tick the controls that apply model-wide, adding more with [**Add control**](#choosing-controls-to-add)
- Unlike in an element's settings window, ticking or unticking a control here needs an explicit **Save**. Controls you add with **Add control** are saved when you leave that dialog, together with any other unsaved change in the model dialog
- Click a control's **name** to open its full **Control** dialog

The **Classes** column on each row shows which control classes a control carries, so you can tell at a glance whether it will contribute countermeasures. One class shows by its name, several as a count such as *2 classes*, with every name in its tooltip, and none as *No class*. The table pages like the element's other tables: see [The element settings window](ELEMENT_SETTINGS.md#controls).

### Choosing controls to add

**Add control** opens the **Add controls** dialog. It lists all controls from every folder, by name, each with its folder under the name. Select one to see its folder, its classes and its description on the right.

![The Add controls dialog. On the left are the search field, the Folder filter, and the list of six controls, each with its folder; TLS on internal traffic and Web application firewall are marked Added. Patch management is selected, and its folder, class and description are on the right. New control is at the bottom left; "2 added", Done and Add are at the bottom right.](images/controls/add-controls.webp)

1. Find the control. **Search name or folder** looks at both, and puts matching names first. **Folder** narrows the list to one folder and the folders inside it, or to **Home, not in a folder**. You can type in it to find a folder.
2. Click **Add**. The control gets the mark **Added**, and the dialog stays open for more.
3. Click **Done**. All the controls you added are saved together. Closing the dialog another way saves them too.

- **Remove**, beside the **Added** mark on the right, takes a control back. For a control that was assigned before, it asks first, as unticking it in the table does. In the model dialog it doesn't ask: the control is unticked there, and that is saved with the dialog's other changes.
- **New control**, at the bottom left, creates a control in the chosen folder, or in **Home**, and opens its **Control** dialog. When you close that, the new control is selected in the list. Click **Add** to assign it.

### What assignment means for coverage

Assignment does not change a control's countermeasures — those are fixed by the control's classes and attributes. Assignment records **which elements the control protects**, and that is what coverage and gap analysis read:

- A control assigned **directly to an element** covers that element.
- A control assigned **to a security boundary** also covers the components that sit directly inside that boundary. Deeper nesting is not credited — a control on a grandparent boundary does not reach a grandchild's components.
- A control assigned **to a data item** covers that data item's own exposures, through the direct assignment only. It does not cover the components, data flows, or boundaries the data item is attached to, and a control on any of those does not cover the data item. A data item does not sit inside a security boundary, so a boundary's controls never reach it. Gap analysis takes such a control into account for the data item's exposures.
- A control assigned **to a model** is recorded against the model. It is a useful statement of a system-wide standard, but it is not counted as covering the model's individual components, flows, and boundaries. Assign it where you want the credit.

So define your security standard once as a control, then assign it wherever it genuinely applies. A single "Encryption Control" can protect a database component, an API data flow, and a network boundary at the same time — it is the same control, with the same countermeasures, credited against three elements.

## What a Countermeasure Carries

Every countermeasure a module generates is more than a sentence of advice: it carries explicit MITRE relations that make it machine-checkable. There are two kinds, and they answer different questions.

### What the countermeasure *is*

Each countermeasure names the ATT&CK **mitigations** it implements and the **D3FEND techniques** it corresponds to. This is the countermeasure's identity in framework terms — for example, an EDR agent countermeasure identifies as *Antivirus/Antimalware (M1049)* and *Behavior Prevention on Endpoint (M1040)* on the ATT&CK side, and *Process Analysis (D3-PA)* on the D3FEND side.

You see these on the **Countermeasures** tab of the control dialog, in the **Technique** column, after the techniques the countermeasure [counters](#how-the-countermeasure-counters). Their ids tell them apart: ATT&CK mitigations have ids such as *M1049*, D3FEND techniques ids such as *D3-PA*, and MITRE ATLAS mitigations, for AI systems, ids such as *AML.M0015*. The column shows the first entry, and **+N** when there are more: click it for the list of all of them. Click an id to read its full framework description, with its related entries: for a mitigation, the techniques it works against. Click a related entry to open it in the same dialog. **Open on attack.mitre.org** (or **d3fend.mitre.org**, or **atlas.mitre.org**) opens the public page in a new tab. The expanded view lists the mitigations and D3FEND techniques with the first lines of their descriptions, under **Puts in place** (see [Reviewing a Control's Countermeasures](#reviewing-a-controls-countermeasures)).

### How the countermeasure *counters*

A countermeasure may also point at specific ATT&CK or ATLAS **techniques** and state what it actually does to each one. The wording is not decoration — each is a different security outcome:

| Relation | What it claims |
|----------|----------------|
| **Mitigates** | Reduces the technique's effectiveness or blast radius. |
| **Protects against** | Hardens the target so the technique does not land in the first place. |
| **Detects** | Surfaces the technique when it is attempted — it does **not** stop it. |
| **Isolates** | Contains the technique by cutting the path it needs. |

This distinction is the whole point. A countermeasure that **detects** *T1078 Valid Accounts* tells you that misuse of a legitimate credential will show up in your telemetry. A countermeasure that **isolates** the same technique tells you the compromised account cannot reach anything worth reaching. Both are "coverage" for T1078; only one of them stops the attack. Collapsing them into a single "covered" flag is exactly the over-claim the platform is built to avoid.

Four further relations cover the rest of the defensive lifecycle: **deceives** (misleads the attacker), **evicts** (removes the attacker), **restores** (repairs what was damaged), and **responds to** (acts once the technique is noticed). The platform's own classes do not use them, but you can pick them for a countermeasure of your own. The control dialog shows them; the coverage does not count them.

### Where the relations surface

- **In the control dialog**: both kinds, in the **Technique** column and in the expanded view.
- **In the Threat Report**: the relations to ATT&CK techniques drive the **Coverage & Gaps** matrix. A countermeasure that names a technique directly produces the strongest, most specific coverage tier; the `⛉` / `◎` glyphs on a cell come straight from the prevent-versus-detect reading above. See [Understanding Coverage and Gaps](threat-report/UNDERSTANDING_COVERAGE.md).
- **In gap analysis**: for each exposure, the platform walks from the exposure's attack techniques to the ATT&CK mitigations that defend against them, then asks whether any control covering that element provides a countermeasure implementing one of those mitigations. If none does, the exposure is reported as a gap — and controls that *would* address it are recommended.

A generated countermeasure takes these relations from the module's policy, so you get them without hand-mapping anything. What you *do* control is whether they apply: a class whose attributes you never configured emits no countermeasures, and therefore contributes no coverage.

## Authoring Your Own Countermeasures

Alongside the countermeasures a module generates, you can write your own on any control.

1. Open the control's **Countermeasures** tab and click **New countermeasure**. A dialog of the same name opens with six tabs on the left.
2. On **Information**, fill in the **Name**, **Description**, **Score**, and **Type**.
3. On **ATT&CK Techniques** and **ATLAS Techniques**, attach the attack techniques this countermeasure acts on, and choose what it does to each one.
4. On **ATT&CK Mitigations** and **ATLAS Mitigations**, attach the mitigations it implements.
5. On **D3FEND Techniques**, attach the corresponding defensive techniques.
6. Click **Create** at the bottom right. It stays disabled, with the hint *Give it a name to save it*, until there is a name.

Closing the dialog with unsaved changes asks first, with **Keep Editing**, **Discard**, and **Save & Close**.

You need only the name: attach what applies. The five framework tabs use the same [technique picker](#attaching-mitre-techniques-with-the-technique-picker).

### Choosing what it does to a technique

On the two attack technique tabs, each technique you pick gets a line of its own under the search. The menu on the line says what the countermeasure does to the technique, in the words of [How the countermeasure counters](#how-the-countermeasure-counters). It starts as **Mitigates**. Tick one or more; the last one ticked cannot be unticked, so remove the technique with the **x** at the end of its line instead.

For ATT&CK techniques, the menu also shows how the Threat Report's coverage counts each choice:

| Choice | In the coverage |
|--------|-----------------|
| **Mitigates**, **Protects against**, **Isolates** | Counts as prevention |
| **Detects** | Counts as detection |
| **Deceives**, **Evicts**, **Restores**, **Responds to** | Not counted |

ATLAS techniques are not part of the coverage. Gap analysis reads only the ATT&CK mitigations, so attach those too when the countermeasure should close a gap.

A module can record a reason for each of its links. A [customized copy](MANAGING_FINDINGS.md) keeps those reasons for as long as you keep the links. You cannot type a reason of your own here: use the description.

## Attaching MITRE Techniques with the Technique Picker

When you author or edit your own countermeasures and exposures, you can attach MITRE references directly using the **technique picker**:

- **Countermeasures** map to the MITRE **ATT&CK** and **ATLAS** techniques they act on, and to the ATT&CK and ATLAS **mitigations** and **D3FEND** techniques they put in place.
- **Exposures** map to the ATT&CK and ATLAS techniques that exploit them.

ATLAS covers attacks on AI systems. Each kind has its own tab in the dialog.

### Finding the right technique

The picker is built for the reality that you rarely know the exact id. Type into the search box and it matches progressively:

- **By id** — type a full id (`T1003`) or a prefix (`T1003` also surfaces its sub-techniques).
- **By name** — type part of the technique's name (`credential dumping`).
- **By description** — type words that appear in the technique's description.
- **By meaning** — click **Suggest matches** to seed the search from the finding's own description. This uses semantic matching to surface techniques that are conceptually related even when they don't share the exact words.

**Suggest matches** stays disabled until the finding's description is at least 20 characters — the tooltip tells you so. It reads the description only, not the name.

Results show the technique id, name, and tactic. Hover over a result to read its description, and click it to attach it. What you picked shows as chips, or as lines on a countermeasure's attack technique tabs: click its name to read about it, in the same dialog as an id in the **Technique** column opens. With the search box empty, the dropdown offers **Recently used in this model** to speed up repeat work.

**Browse all →**, at the foot of the dropdown, opens a dialog with every entry of that kind, such as **Choose ATT&CK techniques**:

- Search by id, name or description. Techniques also have a **Tactic** filter, where you can tick several.
- When no entry has the text you typed, **Similar** lists up to ten entries close to it in meaning.
- Click an entry to read its description beside the list, with a link to its page on the MITRE site.
- Click **Add**, or double-click the entry, to attach it. The dialog stays open so you can add several: those attached are marked **Added**. Select one of those and click **Remove** to detach it. Click **Done** to close it.

![The Choose ATT&CK techniques dialog, with "password" in the search field and 78 of 697 techniques listed. T1110.001 Password Guessing is selected and marked Added. Its tactic, Credential Access, a link to attack.mitre.org, a Remove button, and its description are on the right. Done and Add are at the bottom right.](images/controls/technique-chooser.webp)

### When semantic suggestions are unavailable

Semantic results (**Suggest matches** and **Similar**) depend on the deployment having an embedding backend configured and the MITRE corpus embedded. If that isn't available, the picker quietly falls back to id, name, and description matching — you can still find and attach any technique; only the meaning-based suggestions are turned off.

## Reviewing a Control's Countermeasures

The **Countermeasures** tab of the control dialog is also where you triage. Each row has the countermeasure's name, its description and its techniques. An icon before the name shows where the countermeasure came from (a module, or a person), and a badge after it shows whether it is confirmed in place or disposed. One that awaits review has no badge. The tab label itself carries a count of countermeasures still needing a first look, and a second count, in yellow, when a decision has gone stale because something changed underneath it: the control's attributes, or the techniques and references its class policy links to the countermeasure.

Click a countermeasure's **name** to open the expanded view, titled **Countermeasures of** and the control's name, on it. The **Open expanded view** button beside the table opens the same view on the first countermeasure.

- **On the left** is the list of the control's countermeasures, each with *Pending*, *Needs review* or the badge of its decision. **All** and **Pending** above it choose what is listed, and **New countermeasure** adds one of your own.
- **On the right** are the details of the countermeasure you pick: the decision recorded on it, its description and its tags. Beside them are its framework entries. The techniques it acts on come first, under what it does to them, such as **Mitigates** or **Detects**, each with the reason recorded for it, or else the first lines of the technique's description. **Puts in place** then lists its mitigations and D3FEND techniques, with the first lines of their descriptions. Click an entry's name to read all of its description.
- **At the bottom** are its actions. You can **Affirm** a pending countermeasure as confirmed in place, **Dispose** of it with a reason, or **Customize** it as an editable copy you own. Your own countermeasures have **Edit** and **Delete** instead.

![The Countermeasures of Web application firewall dialog. On the left, under All and Pending, are two countermeasures, both pending. Managed core ruleset deployed and current is selected: its description is in the middle, and on the right are the techniques it protects against, then the mitigations it puts in place. Customize, Dispose and Affirm are at the bottom right.](images/controls/countermeasures-of.webp)

Each decision is saved right away, apart from the control's own **Save**.

That lifecycle is shared with exposures and is documented once, in [Managing Findings](MANAGING_FINDINGS.md).

## Viewing Control Protection

### On the element

Open any component, data flow, or boundary's **settings window**:

- **Controls tab**: the controls assigned to this element, with the classes each one carries
- **Exposures tab**: the security weaknesses detected on this element, with the ATT&CK techniques that exploit them

For a data item, the **Data** dialog has the same **Controls** and **Exposures** tabs.

Countermeasures are not listed on the element — they belong to the control. Open a control from the **Controls** tab (click its name) to see what protection it actually provides.

### Across the model

Element-by-element inspection tells you what is assigned, not what is covered. For the model-wide picture — which techniques your live exposures reach, which controls counter them, how strongly, and where the honest gaps are — use the Threat Report's **Coverage & Gaps** tab. It is the surface that reads the MITRE relations described above, and it deliberately reports coverage tier by tier rather than as a single percentage. See [Understanding Coverage and Gaps](threat-report/UNDERSTANDING_COVERAGE.md).

## Finding a Control or Model

The search field in the Browser's header finds a control or a model by name in every folder, so you don't need to know where it is.

1. In the Browser, click the **Search models and controls** field, to the left of **New**. In a narrow window it is a magnifier button: click it to open the field.
2. Type part of the name. Case and accents don't matter. A list opens under the field with up to 50 matches, best first: an exact name, then names that start with your text, then names with a word that starts with it. Each match shows **Model** or **Control** and the folder it is in. Hover over the folder to see its full path.
3. Pick a match. Use the arrow keys to move through the list, or point at a row.
   - **To open it**, click it or press Enter. A control opens in its **Control** dialog. A model opens in the data flow editor.
   - **To see it in its folder**, click the folder icon on its row (tooltip **Show in folder**) or press Alt+Enter (Option+Enter on a Mac). The Browser opens the folder and outlines the tile for a moment.

When you open a model from the search, the Browser first moves to the model's folder. Your web browser's Back button, or **Browser** in the left rail, brings you back to that folder.

Your text stays in the field when you click elsewhere. Press Esc to clear it, and Esc again to leave the field. The clear button (**×**) also clears it.

The search finds models and controls only, not folders. If nothing matches, the list reads *No matches*.

**To open a model from the home page**, click **Open model** at the top. The **Open a model** dialog lists all models from every folder, by name, with the folder of each and, for the last few you opened in this browser, when that was. Narrow the list with **Search name or folder** or **Folder**, select a model, and click **Open**. On the right are its description, its unfinished issues and its open risks. Click the issues or the risks to open the **Issues** or **Risks** page for that model. A model that shows none isn't necessarily safe: they are also left out when they couldn't be counted.

## Control Management Best Practices

### Organizing controls

**Folder structure in Browser**:
- Create folders by security domain (Network Security, Data Protection, Identity Management)
- Organize by compliance requirements (PCI DSS Controls, GDPR Controls)
- Group by system type (Web Application Controls, Database Controls, Cloud Controls)

Move a control between folders with **Move** in the title bar of its dialog, and delete it with **Delete** at the bottom left. Both are available when you open the control from the Browser.

**Naming conventions**:
- Use descriptive names that indicate purpose ("Web Server Hardening Package")
- Include scope indicators ("Enterprise Network Controls", "Development Environment Controls")
- Controls are not versioned by the platform, so if you need to track revisions, put them in the name ("Payment Processing Controls v2.1")

### Reusing controls across projects

**Control libraries**:
- Keep a folder of standard controls that every model draws from
- One control assigned to many elements means one place to update — improving its class configuration improves every element it covers
- Prefer assigning an existing control over creating a near-duplicate; duplicates fragment your coverage picture

**Best practices**:
- Test controls in development models before production use
- Record implementation notes in the control's description
- Review control configuration when the systems it describes change — attribute changes flag existing countermeasure decisions as stale for re-review
- Track which models use a control before changing it, since the change propagates everywhere

## Common Control Scenarios

### Web application security

**Essential web app control package**:
- **TLS Encryption Control**: Secure communications
- **Input Validation Control**: Prevent injection attacks
- **Authentication Control**: User identity verification
- **Session Management Control**: Secure session handling
- **Security Headers Control**: Browser security policies

### Database protection

**Database security control package**:
- **Database Encryption Control**: Data at rest and in transit
- **Access Control**: Role-based database permissions
- **Audit Logging Control**: Database activity monitoring
- **Backup Security Control**: Secure backup procedures
- **Connection Security Control**: Secure database connections

### Network security

**Network protection control package**:
- **Firewall Control**: Network traffic filtering
- **Network Segmentation Control**: Zone-based security
- **Intrusion Detection Control**: Threat monitoring
- **VPN Control**: Secure remote access
- **DDoS Protection Control**: Attack mitigation

---

**Next Steps:**
- **[Security Analysis Workflow](SECURITY_ANALYSIS_WORKFLOW.md)**: Run analysis to identify where controls are needed
- **[Managing Findings](MANAGING_FINDINGS.md)**: Affirm, dispose, and customize the countermeasures your controls generate
- **[Understanding Coverage and Gaps](threat-report/UNDERSTANDING_COVERAGE.md)**: Read the model-wide coverage matrix your controls feed
- **[Issue Management Guide](ISSUE_MANAGEMENT_GUIDE.md)**: Track control implementation as security improvements
- **[Building Your First Model](BUILDING_YOUR_FIRST_MODEL.md)**: Practical model creation with control assignment
