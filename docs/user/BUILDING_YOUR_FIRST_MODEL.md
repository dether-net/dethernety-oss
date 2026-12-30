---
title: 'Building Your First Model'
description: 'Build a threat model of an online store in about 30 minutes, run a Threat Report on it, and raise an issue from a finding.'
category: 'modeling'
position: 5
navigation: true
tags: ['getting-started', 'tutorial', 'modeling', 'boundaries', 'trust-zones', 'components', 'data-flows', 'threat-report', 'issues']
---

# Building Your First Model

This tutorial walks you through your first threat model from an empty platform to a finished report. You draw an online store as a data flow diagram, place its parts in trust zones, let the platform derive the exposures, run a **Threat Report**, and turn one finding into a tracked issue. Plan on about 30 minutes.

Every step names exactly what to click and what to type, so you can follow along with the platform open in another tab. Your model will look like the screenshots.

---

## What you will build

You model **E-commerce Platform**: a small online store. Customers browse and buy through a public web server. Behind it, an API server runs the business logic, a payment service authorises cards with an outside payment processor, and two data stores hold customer records and login sessions. Because the store takes card payments, it falls under **PCI-DSS**.

![The finished E-commerce Platform model in the data flow editor. A Customer on the left sends "Shopping" to a Web Server inside a DMZ boundary. "API requests" flow on to an API Server inside an Internal Network boundary, which sends "Payments" to a Payment Service, which sends "Card authorisation" to an external Payment Gateway. Inside Internal Network, a nested Database Zone holds a Customer Database, outlined in gold, and a Session Cache. Each boundary shows its trust zone chip: DMZ, Internal, and Restricted.](images/first-model/model-complete.webp)

The model has three kinds of building blocks:

| Building block | What it represents | In this model |
|---|---|---|
| **Boundary** | A trust boundary: a network segment, a tier, or a data layer that groups elements | DMZ, Internal Network, Database Zone |
| **Component** | Something in the system: a **process**, a data **store**, or an **external entity** outside your control | Web Server, API Server, Payment Service, Customer Database, Session Cache, Customer, Payment Gateway |
| **Data flow** | Data moving from one component to another | Six flows, from "Shopping" to "Sessions" |

Here is the plan you build from. Each boundary shows the trust zone you give it.

```mermaid
flowchart LR
  Customer[Customer]
  Gateway[Payment Gateway]
  subgraph DMZ["DMZ: Behind the front door"]
    Web((Web Server))
  end
  subgraph Internal["Internal Network: Internal"]
    API((API Server))
    Pay((Payment Service))
    subgraph DB["Database Zone: Restricted"]
      CDB[(Customer Database)]
      Cache[(Session Cache)]
    end
  end
  Customer -- Shopping --> Web
  Web -- API requests --> API
  API -- Payments --> Pay
  Pay -- Card authorisation --> Gateway
  API -- Customer data --> CDB
  API -- Sessions --> Cache
```

---

## Before you start

| You need | Why |
|---|---|
| **A running Dethernety deployment** | The tutorial runs on a stock install. To set one up, see [Installing the BYODt Deployment](byodt/INSTALLATION.md). |
| **A modern web browser** | Chrome, Edge, Firefox, or Safari, with the platform open (signed in, if your deployment uses sign-in). |
| **About 30 minutes** | You can stop at any point. Everything saves as you go. |

> **Tip:** When you model your own system later, start the same way: a rough sketch. List the trust boundaries (what is reachable from the internet, what is internal, where the sensitive data lives), the components inside each one, and the data that moves between them. You don't need every detail. Classes and exposures fill in the security picture once the shape is right.

---

## The editor at a glance

You'll do most of your work in the **data flow editor**. Here are its parts, so the steps below make sense. You open it for the first time in [Create your model](#create-your-model).

![The empty data flow editor for E-commerce Platform, with ten numbered callouts. 1 marks the model name at the top left. 2 to 7 mark the six buttons stacked under it, in two groups with a gap between them: 2 Search and 3 Edit lock, the open padlock, then 4 Model settings, 5 Zoning overview, 6 Data holdings, and 7 Analyses. 8 marks the palette on the right with Process, Store, External Entity, and Boundary. 9 marks the "Select an item" bar along the bottom. 10 marks the zoom controls at the bottom right.](images/first-model/editor-tour.webp)

1. **Model name**: the model you're editing.
2. **Search** (magnifier icon, or Ctrl+F, ⌘F on a Mac): finds components, boundaries, and data flows by name. Pick a match to select it and centre the view on it.
3. **Edit lock**: switches between edit mode (open padlock, tooltip *Edit mode (click to lock)*) and view mode (closed padlock, tooltip *View mode (click to edit)*).
4. **Model settings**: opens the model dialog, where you edit the name, description, and compliance drivers, and pick the controls that apply to the whole model.
5. **Zoning overview**: lists every boundary and its trust zone.
6. **Data holdings** (database icon): shows which elements hold each data item. You don't need it for this tutorial. See [Data holdings](data-items/DATA_HOLDINGS.md).
7. **Analyses** (sparkle icon): creates and runs analyses on the model.
8. **Palette**: the four element types, **Process**, **Store**, **External Entity**, and **Boundary**. Click its header to collapse or expand it.
9. **Properties panel**: shows the settings of whatever you select. It reads *Select an item* until you select something. Use the chevron at its right end to expand or collapse it. Once you select an element, this panel is its settings window: see [The Element Settings Window](ELEMENT_SETTINGS.md).
10. **Canvas controls**: zoom in, zoom out, and fit view.

The canvas is a boundary too. It is the model's **Default Boundary**, the outermost container that holds everything else. Click an empty spot on the canvas and the panel reads *Boundary: Default Boundary*. It has no **Zoning** tab, so you give trust zones to the boundaries you draw inside it.

Select a component and the canvas brings its neighbourhood forward: the flows into it draw in blue and the flows out of it in teal, both thicker and with an arrowhead of their colour, and the components at their other ends are outlined. Select a data flow and it draws thicker, with the two components it joins outlined. Everything else dims except the boundaries, so you still see which flows cross a trust boundary. Click a dimmed element to move the highlight to it. Selecting a boundary, or an empty spot on the canvas, shows no highlight. While **Search** (2) has a query, its matches take the canvas over instead.

> **Important:** When you reopen a model later, it opens in **view mode**: the padlock (3) is closed and the palette (8) is collapsed. Click the padlock to start editing, then click the palette header to expand it. Dropping an element from the palette also turns edit mode on, but moving, resizing, or connecting existing elements needs the padlock open. A brand-new model opens ready to edit.

---

## Create your model

1. In the left rail, click **Browser**. The **Home** folder opens. On a new install, the **Models** section reads *No models here.*, with a **New model** button beside it.
2. Optional: open the folder you want the model in. A new model is created in the folder you have open.
3. Click **New** at the right end of the Browser's header, then **Model** in the menu. In a folder with no models, the **New model** button does the same thing.

   ![The Browser showing an empty Home folder, with the New menu open at the right end of its header. The menu lists Folder, Model, Control and Import model, and the pointer rests on Model. Below the header, the Folders, Models and Controls sections are empty, each with its own New button.](images/first-model/browser-new-model.webp)

   A model named *New Model*, with no description, is created straight away, and its dialog opens on the **General** tab.

4. Fill in the fields:

   | Field | Enter |
   |---|---|
   | **Name** | `E-commerce Platform` |
   | **Description** | `Online store: storefront, API, payment processing and data stores.` |
   | **Compliance drivers** | Pick **PCI-DSS** from the list. It is added as a chip. |

   In **Compliance drivers** you can pick a recommended framework or type your own and press Enter. Each recommendation carries a label for how much the platform does with that driver, such as *Full enrichment*, *Data classification*, or *Declared only*.

5. Click **Save and open** in the dialog's title bar. It saves your changes and opens the empty model in the editor.

![The model dialog, here reopened after saving and titled "Model: E-commerce Platform", with Name, Description, and Compliance drivers filled in for E-commerce Platform and a PCI-DSS chip. The tabs General and Controls are on the left. Open, Export, and Move are in the title bar. Along the bottom are Delete, Add issue, and Add risk on the left, and "No changes to save", Cancel, and a disabled Save button on the right.](images/first-model/model-dialog.webp)

The dialog's buttons:

| Button | Where | What it does |
|---|---|---|
| **Open** | Title bar | Opens the model on the canvas. With unsaved changes it reads **Save and open**, and saves them first. |
| **Export** | Title bar | Exports the model as a ZIP archive. With unsaved changes it reads **Save and export**, and saves them first. See [Export and import your model](#export-and-import-your-model). |
| **Move** | Title bar | Moves the model to another folder. Unsaved changes are saved with it. |
| **Delete** | Bottom left | Deletes the model, after you confirm by typing its name. |
| **Add issue** | Bottom left | Raises an issue on the whole model. |
| **Add risk** | Bottom left | Adds a risk on the whole model to the risk register. |
| **Revert** | Bottom right | Takes back your unsaved changes. Shown only while there are some. |
| **Cancel** | Bottom right | Closes the dialog. With unsaved changes it asks first. |
| **Save** | Bottom right | Saves the dialog and keeps it open. |

To come back to this dialog later, click the settings icon on the model's tile in the Browser. Right-clicking the tile also works. **Model settings** (4) in the editor opens it too, without **Open**, **Export**, **Move** and **Delete**.

> **Note:** The model has no module step. The classes you pick for boundaries, components, and data flows come from the modules installed on your deployment, and every model gets the same set. See [Where the classes you can pick come from](UNDERSTANDING_MODULES.md#where-the-classes-you-can-pick-come-from).

---

## Set up security boundaries

Start with the boundaries, because components belong to the boundary you drop them into. For each boundary, you pick a **class** (what kind of boundary it is), give it a name and description, and set its **trust zone**.

| Name | Class | Place it | Trust zone | Description |
|---|---|---|---|---|
| **DMZ** | Network Segment | On the canvas, left of center | Behind the front door (DMZ) | `Public-facing services, reachable from the internet` |
| **Internal Network** | Network Segment | On the canvas, right of the DMZ. Make it large. | Internal | `Private network for application services` |
| **Database Zone** | Data Layer | **Inside** Internal Network | Restricted | `Databases holding customer and payment data` |

### Add the DMZ

1. Drag **Boundary** from the palette onto the canvas. The new boundary is selected, and the properties panel opens on its **General** tab.
2. In the box on the right, type `Network Segment` in **Search classes** and click **Network Segment** in the list under it. The class applies straight away. A message confirms the change and reports how many exposures it generated, and the box shows the class's name, category, module, and description.
3. Replace the placeholder **Name** with `DMZ` and the **Description** with the text from the table, then click **Save** at the bottom right of the panel.

   ![The properties panel for the DMZ boundary, open on the General tab. The Name and Description are filled in, and the class box on the right shows Network Segment with its category, module, and description, and the buttons Change and Remove.](images/first-model/boundary-class-assigned.webp)

4. Open the **Zoning** tab. In the **Trust zone** list, choose **Behind the front door (DMZ)**, then click **Save**. The message *Zoning saved successfully* appears, and the boundary gets a coloured stripe down its left edge and a zone chip.

   ![The Zoning tab of a boundary with the Trust zone list open. Under "Your tiers" are Internet-facing, Behind the front door (DMZ), Internal, and Restricted, each with a one-line description. Under "Outside" are Open internet and Trusted external, and at the end is Inherit from the parent.](images/first-model/boundary-trust-zones.webp)

5. Drag a corner handle of the selected boundary to make it big enough for one component.

> **Tip:** **Pick the class first**, then edit the name and description and save. If you change the name or description and then pick a class before saving, the class pick can be lost. Following the class-first order avoids this. Name and description also save on their own when you click out of the field (*Item updated successfully*).

The trust zones you can choose from:

| Trust zone | Meaning |
|---|---|
| **Internet-facing** | Reachable directly from the internet |
| **Behind the front door (DMZ)** | Reachable only through a public edge |
| **Internal** | Reachable only from trusted zones, with no untrusted ingress |
| **Restricted** | Cardholder data environments, secrets, domain controllers, regulated-data stores |
| **Open internet** | Outside your estate entirely |
| **Trusted external** | Outside your estate, but run by a vetted vendor or partner |

A boundary with no zone of its own inherits its parent's zone. At the top of the chain it is read as **Internal**, and the Zoning overview counts it as **Not set**. A zone is declared design intent, not verified evidence. Everything else on the Zoning tab, **Role**, **Business function** and **Approved channels**, is optional, and you can skip it for this tutorial. [Boundary Trust Zones](BOUNDARY_TRUST_ZONES.md) covers all of it.

### Add Internal Network and Database Zone

1. Add **Internal Network** the same way: drag **Boundary** onto the canvas to the right of the DMZ, pick **Network Segment**, enter the name and description, save, and set the trust zone to **Internal** on the **Zoning** tab. Resize it so that it fills most of the right side of the canvas, leaving room for a nested boundary.
2. Drag another **Boundary** and drop it **inside** Internal Network. Dropping it there makes it a child of Internal Network.
3. Pick the **Data Layer** class, name it `Database Zone`, add the description, and save.
4. On the **Zoning** tab, the trust zone reads *Internal* in italics, and the line under it says *Inherited from Internal Network.* Choose **Restricted** and save.
5. Resize Database Zone so that it can hold two stores.

The animation below shows steps 2 to 5.

![Animation: a Boundary is dragged from the palette into Internal Network. In the properties panel, the Data Layer class is picked, the boundary is named Database Zone and saved, Restricted is chosen on the Zoning tab, and the boundary is resized by its corner handle.](images/first-model/add-boundary.webp)

Your boundary structure is now:

```text
Default Boundary (the canvas)
├── DMZ                    Behind the front door (DMZ)
└── Internal Network       Internal
    └── Database Zone      Restricted
```

> **Tip:** To move an element or a boundary into a different boundary later, drag it there. Drag it out onto the open canvas to take it out of every boundary you drew.

---

## Add the components

Each component works like a boundary: drop it where it belongs, pick its class, then name, describe, and save it.

| Name | Palette type | Class | Drop it in | Description |
|---|---|---|---|---|
| **Customer** | External Entity | End User | The canvas, outside every boundary | `Anonymous or signed-in shopper on the internet` |
| **Payment Gateway** | External Entity | Payment Service Provider | The canvas, outside every boundary | `Third-party card processor (for example Stripe)` |
| **Web Server** | Process | Web Server | DMZ | `Serves the storefront to customers over HTTPS` |
| **API Server** | Process | Application Service | Internal Network | `Business logic: catalogue, accounts, orders` |
| **Payment Service** | Process | Application Service | Internal Network | `Authorises and records card payments` |
| **Customer Database** | Store | Relational Database | Database Zone | `PostgreSQL: customer accounts, orders and payment records` |
| **Session Cache** | Store | Cache / In-Memory Store | Database Zone | `Redis: login sessions and carts` |

For each row:

1. Drag the palette type onto the canvas, or into the boundary named in the table. The component is selected, and its properties panel opens with a placeholder name such as *New Process*.
2. In the box on the right, type the class name in **Search classes** and click the class in the list. Classes with a matching name come first, then related ones under **Similar**. If you're unsure what a class is called, click **Browse all classes** at the foot of the box.

   ![The properties panel of a new process with "Web Server" typed into the class search in the box on the right. The list shows Web Server first, then Reverse Proxy / WAF Appliance and DNS Server under the heading Similar. Browse all classes is at the foot of the box.](images/first-model/component-class-picker.webp)

3. Enter the **Name** and **Description**, then click **Save**.

> **Note:** On a freshly installed deployment, the class search may show *Semantic search is unavailable on this deployment — showing name-based matches.* That happens while the deployment is still setting up its search model. Typing the class name still finds it. The **Similar** matches appear once setup finishes.

> **Tip:** An element with no class shows an orange **?** badge. Hover over it for the reason: *No class assigned. Open Settings to assign one.* Select the element and pick a class to clear the badge.

### Mark the crown jewel

A **crown jewel** is an asset an attacker would most want to reach. The Threat Report checks which of your crown jewels can be reached, and how. In this store, that's the customer database.

1. Select **Customer Database**.
2. In the **General** tab, click **Crown jewel**, under the description.

The button's crown fills in and the node gets a gold outline. Click the button again to unmark it. See [Marking crown jewels](COMPONENT_CONFIGURATION_GUIDE.md#marking-crown-jewels) for more.

![The properties panel of Customer Database, with the Crown jewel button under the description switched on. On the canvas behind it, the Customer Database node has a gold outline.](images/first-model/crown-jewel.webp)

> **Note:** Over the class box are two buttons, **Class** and **Model**. With **Model**, a component stands for another model on the platform instead of a class, which is useful for drawing a large system as linked sub-models. You don't need it for this tutorial. See the [Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md).

---

## Connect the data flows

A data flow is an arrow from one component to another. Its direction is the direction the data travels in.

| From | To | Name | Class | Description |
|---|---|---|---|---|
| Customer | Web Server | `Shopping` | HTTP/S Request | `Browsing, cart and checkout over HTTPS` |
| Web Server | API Server | `API requests` | API Call | `REST calls carrying the customer's session token` |
| API Server | Payment Service | `Payments` | Internal Service Communication | `Order total and card token for authorisation` |
| Payment Service | Payment Gateway | `Card authorisation` | API Call | `HTTPS to the processor's API, authenticated with an API key` |
| API Server | Customer Database | `Customer data` | Database Query | `SQL over TLS with a pooled service account` |
| API Server | Session Cache | `Sessions` | Database Query | `Session and cart reads and writes` |

For each row:

1. Point at the source component. Small round connection handles appear on its edges.
2. Drag from a handle on the source to a handle on the target, and release. The flow is created, and its properties panel opens.
3. Under **Class**, search for the class from the table and click it.
4. Enter the **Name** and **Description**, then click **Save**.

The animation below shows the first flow, from Customer to Web Server.

![Animation: the pointer drags from a handle on Customer to a handle on Web Server, creating an arrow. In the properties panel, the HTTP/S Request class is picked, the flow is named Shopping, and the panel is saved.](images/first-model/add-data-flow.webp)

> **Tip:** The editor draws each flow's name as a label on the canvas. Short names keep the diagram readable, so put the detail in the description.

### See what the platform found

Each class you picked comes with policies that derive **exposures**: weaknesses that could be exploited on that element, each linked to the MITRE ATT&CK techniques that exploit it. You've been generating them all along. That's what the message after each class pick counted.

1. Select **Customer Database** and open its **Exposures** tab. The tab shows a count, such as **EXPOSURES (7)**, and a table with each exposure's name, description, and the techniques that exploit it.
2. Click the tab's expand button. The **Exposures of Customer Database** dialog opens.
3. Click an exposure to see its score, attack vector, and the techniques that exploit it, such as *Exploit Public-Facing Application (T1190)* or *Valid Accounts (T1078)*.

![The "Exposures of Customer Database" dialog. On the left, under a New exposure button and the All and Pending filter, is the list of exposures, each with its score and marked Pending. On the right, under the selected exposure's name, score, attack vector and tag, is its description, beside the technique that exploits it. Along the bottom are Add issue and Add risk on the left, and Customize, Dispose, and Affirm on the right.](images/first-model/exposures-dialog.webp)

New exposures are **pending**: nobody has reviewed them yet. **Affirm** confirms one as a real risk, **Dispose** mutes one that doesn't apply (with a reason), and **Customize** makes an editable copy. You can leave them all pending for now. You review them in bulk in the Threat Report. [Managing Findings](MANAGING_FINDINGS.md) explains each decision.

---

## Check your work

Before you run the report, make sure the model is complete.

1. **Every element has a class.** No orange **?** badges are left on the canvas.
2. **Every boundary has a trust zone.** Click **Zoning overview** (5). The dialog lists each boundary with its trust zone, where the zone comes from, its role, and its channels. **Set by** reads *This boundary* in every row, and **Not set** at the top counts 0. If a row reads something else, pick the zone you missed in its **Trust zone** column and click **Save**.

   ![The Zoning overview dialog. At the top are All, with 3, and Not set, with 0, and a search field. The table lists Internal Network, Database Zone nested under it, and DMZ, each with its trust zone, "This boundary" under Set by, the role Undecided, and its channels.](images/first-model/zoning-overview.webp)

3. **The diagram matches the plan.** Compare your canvas with the figure in [What you will build](#what-you-will-build): seven components, three boundaries with their zone chips, six flows, and a gold outline on Customer Database.

> **Tip:** On a busy canvas, press Ctrl+F (⌘F on a Mac) and type part of a name. Every match stays lit and the rest of the canvas dims.

---

## Run the Threat Report

Analyses come from modules, not from the core platform, so the analysis types you can run depend on the modules your deployment has installed. **A stock install has one analysis type, Threat Report.** It reads your model as it stands and shows where to look first, which exposures are open, which crown jewels can be reached, and which flows break your zone rules. It runs in seconds, asks you no questions, and never changes the model. Additional modules can add other analysis types.

1. Click **Analyses** (7), the sparkle icon. A dialog titled *Analyses of E-commerce Platform* opens.
2. Click **New analysis**. A menu lists one entry for each available analysis type. Click **Threat Report**.
3. A row appears, named *Threat Report*, with the status **Ready**. Click **Run**.
4. Within a few seconds, the status changes to **Done** and the button changes to **View results**. Click it.

The animation below shows these steps.

![Animation: in the "Analyses of E-commerce Platform" dialog, New analysis is clicked and Threat Report is chosen from the menu. A Threat Report row appears with status Ready. Run is clicked, the status turns to Done, and the pointer moves to View results.](images/first-model/run-analysis.webp)

> **Tip:** A new analysis takes the analysis type's name. To tell runs apart later, rename the row with **Rename** in its **⋮** menu. **Re-run**, also in the **⋮** menu, replaces that row's result. To keep a result for comparison, create a new analysis instead.

### Read the report

The report opens on its **Start here** tab. The header says when the model was read, and **Up to date**.

![The Start here tab of the Threat Report, for another model, OrderDesk. Four lines at the top say how many exposures are open, how the crown jewel can be reached from outside, how many data flows break the zone rules, and how many elements have a control recorded. Below them is the list "Places to look at first", with Webhook receiver, Edge gateway and Ops bastion in the first group. Each place says why it is in the list, which critical and high exposures it has, which zone rule is broken and what to do next. On the right, a map shows Webhook receiver and its flows, with Add issue and Add risk under it.](images/threat-report/start-here.webp)

The pictures in this section show another model. For yours, expect a hundred or more open exposures. The number depends on the module versions on your deployment.

| Tab | What it shows |
|---|---|
| **Start here** | Where you stand, and the places to look at first. |
| **Exposures** | Every exposure, with its details. You decide on them here. |
| **Routes** | How your crown jewel can be reached over your flows. |
| **Zone rules** | Which flows break the rules of your trust zones, and what mends each. |
| **Techniques** | The attack techniques behind the exposures, and what helps against them. |

Open **Exposures** and select an exposure in the table. The details beside it say what it is, where it is, and what usually helps. At the bottom are five buttons: **Add issue**, **Add risk**, **Customize**, **Dispose**, and **Affirm**.

![The Exposures tab of the Threat Report, for another model, OrderDesk. Search and filters are at the top. The table lists the exposures, the most severe first. The first one, HTTP request smuggling, is open and lists the 5 data flows it is on. Beside the table, the details of the selected one say where it is, that no control is recorded on it, what it is, which attack technique it opens the way for and which other data flows it is on. The buttons Add issue, Add risk, Customize, Dispose and Affirm are at the bottom.](images/threat-report/exposures.webp)

The report is a snapshot. If you change the model afterwards, the header says **The model changed since**. Click **Recreate** to bring the report up to date. **Export** saves the report to share. [Getting Started with the Threat Report](threat-report/GETTING_STARTED.md) and [Export and Share the Report](threat-report/EXPORT_AND_SHARE.md) cover this in depth, and the [Threat Report guide](threat-report/README.md) covers every tab.

---

## Raise an issue from a finding

An **issue** is a piece of work to track: it gives a finding an owner, a severity, and a status that outlive the next report.

1. On the report's **Exposures** tab, select the exposure you want to act on. Click **Add issue** at the bottom of its details. The **Add issue** dialog opens on **New issue**. After **Links to**, it names the finding and its element.

   ![The Add issue dialog. At the top, "Links to JWT signature bypass (alg=none / alg-confusion)", an exposure on API requests with a score of 9.3. New issue is chosen, beside Add to existing. Below are Class, which reads General, Name, filled in from the finding and its element, Severity, not rated, and Description. Details is folded. Cancel and Create are at the bottom right.](images/first-model/raise-issue-dialog.webp)

2. In **Class**, choose **Vulnerability**. The class's own fields, such as **CVE ID** and **Remediation Steps**, appear below. You can leave them empty.
3. Check the **Name**. It starts as *`<finding>` on `<element>`*.
4. Choose a **Severity**. It is your judgement: the finding's score is shown for reference only.
5. Click **Create**. A message says that the issue is created. Click **View in Issues** in it.

The **Issues** page opens with your issue expanded: its fields, what it links to, and its log.

![The issue "JWT signature bypass (alg=none / alg-confusion) on API requests", expanded on the Issues page. Its row shows the class Vulnerability, High, the model, Open and 1 exposure. Below, its description and model are on the left; the Linked band, with the exposure, and the Log band, with a field for a note, are on the right. Along the bottom are Edit, Start, Put on hold, the Close as choices Fixed, Won't do and Duplicate of, and Delete.](images/first-model/issue-card.webp)

Later, click **Issues** in the left rail to come back. The page lists the unfinished issues, with search and filters above them. Here, the **Model** filter shows only this model's issues.

![The Issues page. At the top are the search field, the Status and Group by choices, and New issue; below them, the Model, Class, Severity and Owner filters, with Model set to E-commerce Platform, and a line that says how many issues the filters hide. The list has one issue, with its severity, status and links. The folded Issue counts panel is on the left.](images/first-model/issues-page.webp)

When somebody starts the work, click **Start** in the expanded row. When it is done, click **Fixed** next to **Close as**. Closing the issue doesn't change the finding: change the model, then recreate the report.

The five issue classes come from the platform's general module. A deployment with more modules installed may offer more. See [Where issue classes come from](ISSUE_MANAGEMENT_GUIDE.md#where-issue-classes-come-from).

> **Note:** The issue links to the finding, but **not** to the analysis that showed it. See [What gets linked](ISSUE_MANAGEMENT_GUIDE.md#what-gets-linked).

### Add another finding to the same issue

Related findings often belong on one issue. To add a finding to an issue that already exists:

1. Select the exposure and click **Add issue**.
2. In the dialog, click **Add to existing**.
3. Choose the issue and click **Add to issue**.

You stay on the report, so you can go on with the next finding. See [Add to an existing issue](ISSUE_MANAGEMENT_GUIDE.md#add-to-an-existing-issue).

Issues live on the platform. Dethernety ships with no tracker integration, so nothing you do here reaches Jira, GitHub, or any other tracker. See [Another issue tracker](ISSUE_MANAGEMENT_GUIDE.md#another-issue-tracker).

---

## Export and import your model

You can save a model as a portable ZIP archive, for a backup, to share with a colleague, or to keep under version control beside your code.

### Export a model

1. In the Browser, click the settings icon on the model's tile. The model dialog opens. (Opened from the editor, the dialog has no **Export**.)
2. Click **Export** in the title bar. The **Export model** dialog opens. With unsaved changes the button reads **Save and export**, and saves them first.
3. Click **Export**. Your browser saves `<model name>-export.zip`.

The archive holds the model as a set of JSON files:

```text
<model name>-export.zip
├── manifest.json        Model metadata and module references
├── structure.json       Boundary and component hierarchy
├── dataflows.json       Data flow connections
├── data-items.json      Data classification items
└── attributes/          Per-element configuration
    ├── boundaries/
    │   └── <id>.json
    ├── components/
    │   └── <id>.json
    ├── dataFlows/
    │   └── <id>.json
    └── dataItems/
        └── <id>.json
```

This is the same split-file format the [Dethereal plugin](dethereal/README.md) for Claude Code, Codex and OpenCode uses, so you can export a model, enrich it with the plugin (see [Discovery and enrichment](dethereal/DISCOVERY_AND_ENRICHMENT.md)), and import it again.

### Import a model

1. In the Browser, open the folder to import into. Click **New** and choose **Import model**. The title of the dialog names the folder.
2. Click **Choose file** and choose a `.zip` archive: an exported model, or a model folder of the Dethereal plugin that you compressed yourself. Compress the folder, not the files in it, so that the scope of the model comes along. An archive holds one model.
3. Check the **Model name** field. It is filled in with the model's name from the archive. If the folder already holds a model with that name, the field suggests the next free one, such as *`<name> (2)`* or *`<name> (3)`*, and a hint under the field says why. Only models in the same folder count. If the folder's models can't be listed, the field keeps the archive's name, and the hint says the name couldn't be checked. You can type a different name, but the field can't be empty.
4. Click **Import**. A progress bar steps through the eight stages of the import, and the dialog stays open until it finishes.
5. When the dialog says that the model is now in the folder, click **Open model** to open it in the editor, or **Close** to stay in the Browser.

The archive itself is never changed. If the import hits problems it can work around, the dialog lists them as warnings. If some parts could not be imported, it lists them in red and says that the model is there without them. If the import fails as a whole, it shows only the error, and **Import** can be clicked again.

---

## What you learned

You built a complete threat model and worked it through to a tracked issue. Along the way, you:

- created a model and recorded its compliance driver
- drew **boundaries**, nested one inside another, and placed each one in a **trust zone**
- added **components**, gave every element a **class**, and marked a **crown jewel**
- connected components with **data flows**, and saw the **exposures** the classes derived
- checked the model with the **Zoning overview**
- ran a **Threat Report** and read its exposures
- raised an **issue** from a finding
- learned how to **export and import** a model as a ZIP archive

## Next steps

- **[Finding a Control or Model](WORKING_WITH_SECURITY_CONTROLS.md#finding-a-control-or-model)**: find your model again by name from the search field in the Browser's header, whatever folder it is in.
- **[Boundary Trust Zones](BOUNDARY_TRUST_ZONES.md)**: declare which boundaries may talk to each other with approved channels, then see the result on the report's **Zone rules** tab.
- **[Managing Findings](MANAGING_FINDINGS.md)**: affirm the risks that are real and dispose of the ones that aren't.
- **[Working with Exposures](threat-report/EXPOSURES.md)**: decide on the exposures in the Threat Report.
- **[Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md)**: add the controls that counter your exposures.
- **[Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md)**: fill in class attributes and classify the data your components handle.
- **[Security Analysis Workflow](SECURITY_ANALYSIS_WORKFLOW.md)**: how analyses run, and what other analysis types can offer.
- **[Issue Management Guide](ISSUE_MANAGEMENT_GUIDE.md)**: find, track, and close issues with your team.
- **[Dethereal plugin](dethereal/README.md)**: build and enrich models in conversation with Claude Code, Codex or OpenCode.
