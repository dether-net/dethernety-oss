---
title: 'Boundary Trust Zones'
description: 'Record each security boundary''s trust zone, business domains, operational role, and approved channels to document how your system is meant to be segmented.'
category: 'modeling'
position: 9
navigation: true
tags: ['intermediate', 'guide', 'boundaries', 'trust-zones', 'zoning', 'segmentation', 'conduits', 'practical']
---

# Boundary Trust Zones

*Record each security boundary's trust zone, business domains, operational role, and approved channels to document how your system is meant to be segmented.*

Boundary zoning lets you place every security boundary on a **trust gradient** and declare which boundaries are *supposed* to talk to each other. It captures your **design intent** — the segmentation you meant to build — so later security analysis can judge the model against it.

> **What this does, and what it does not do.** Zoning and approved channels are *declared design intent*. The platform records them; it does **not** verify or enforce them in this version. Setting a zone does not block traffic, and declaring an approved channel does not validate that the channel exists. Enforcement and validation are left to security analysis. See [What zoning does and does not do](#what-zoning-does-and-does-not-do).

## Prerequisites

Before you start:

- A model open in the **Data Flow Editor** with at least one **security boundary** other than the default root boundary. To create boundaries, see [Building Your First Model](BUILDING_YOUR_FIRST_MODEL.md#set-up-security-boundaries).
- Editing rights on the model (the editor is in **Edit mode**, not **View mode**).

The **Zoning** tab is available on every boundary *except* the default root boundary.

## Terms

| Term | Meaning |
|------|---------|
| **Trust zone** | The tier you place a boundary on, from a fixed list (Internet-facing through Restricted, plus two external tiers). It describes who can reach the boundary. |
| **Zone inheritance** | A boundary with no zone set here takes the zone of its nearest ancestor boundary that has one. |
| **Not set** | A boundary with no zone set anywhere up its parent chain. It is read as the default **Internal** tier and is flagged for attention. The Zone rules tab of the Threat Report lists such boundaries under **No zone is set**. |
| **Domain** | A free-text tag naming a business function the boundary serves (for example `payments`, `erp`). |
| **Role (plane)** | Whether the boundary runs application **Workload**, **Management** (admin / control) infrastructure, or both. |
| **Approved channel (conduit)** | A peer boundary you intend this boundary to communicate with, in a chosen direction, with an optional justification. |

## Trust zones and the inheritance model

A **trust zone** answers one question: *who can reach this boundary?* You pick one from the **Trust zone** dropdown. The zones, grouped as **Your tiers** and **Outside**, are:

**Your tiers** (ordered outermost-first by exposure):

| Zone | Reachable by |
|------|--------------|
| **Internet-facing** | Reachable directly from the internet |
| **Behind the front door (DMZ)** | Reachable only through a public edge |
| **Internal** | Reachable only from trusted zones — no untrusted ingress |
| **Restricted** | CDE, secrets, domain controllers, regulated-data stores |

**Outside:**

| Zone | Reachable by |
|------|--------------|
| **Open internet** | Anonymous, hostile — the open internet |
| **Trusted external** | Vetted vendor / partner |

### Inheritance

You do not have to set a zone on every boundary. A boundary with no zone of its own **inherits** the zone of its nearest ancestor boundary that has one:

```
Edge Network        →  Internet-facing      (set here — "declared")
└── App Tier        →  Internal             (set here — "declared")
    └── Cache       →  Internal             (no zone set — inherited from App Tier)
        └── Worker  →  Internal             (no zone set — inherited from App Tier)
```

If nothing up the chain is set, the boundary's zone is **not set**: it is read as the default **Internal** tier, and the [Zoning overview](#use-the-zoning-overview) lists it under **Not set** so you can review it later. The **Trust zone** field on the Zoning tab always shows a zone. The boundary's own zone has a filled square. One it inherits, or the default, is in italics with a dashed square, and the line under the field says where it comes from: *Inherited from App Tier.* or *Not set, read as Internal*.

> **Structural containers span tiers — zone the leaves, not the wrapper.** A boundary that mainly *groups* other boundaries — a VPC, a Kubernetes cluster, a cloud account — usually spans several trust levels at once (a public front end and a restricted data store can live under the same VPC), so no single zone is correct for it. Model the trust on the **leaf** boundaries inside it, each of which maps to one trust level, and leave the structural wrapper unset — it stays transparent to inheritance, and its child segments carry the real classification. Declare a zone on such a container only when you deliberately want the whole subtree to inherit one.

### How zones appear on the canvas

Each boundary can show a small **pill** with its zone word (`Internet-facing` shows as **Public**, `Behind the front door (DMZ)` as **DMZ**, and so on):

- **Solid pill** — the zone is **declared** on this boundary.
- **Dimmed / outlined pill** — the zone is **inherited** from an ancestor.
- **No pill** — the zone is **not set** anywhere in the boundary's chain. Such boundaries stay uncluttered rather than carrying a default pill everywhere.

## Set a boundary's trust zone

1. In the **Data Flow Editor**, double-click the boundary to open its settings.
2. Click the **Zoning** tab (the shield icon) in the left tab rail.
3. Open the **Trust zone** dropdown and pick a tier. Each option shows its *reachable by* hint as a subtitle.
4. Read the line directly under the field — it restates the *reachable by* meaning of your choice.
5. Click **Save**.

![The Zoning tab of the boundary DMZ. On the left are Trust zone, set to Behind the front door (DMZ), Role, set to Undecided, and Business function, with the tag storefront. On the right, the Approved channels box has one channel, To Internal Network, with its zone and the reason "The web server calls the API". An orange dot beside the title and the tab marks unsaved changes.](images/trust-zones/zoning-tab.webp)

**Result:** the boundary now shows a solid zone pill on the canvas, and any child boundary without its own zone inherits this one.

To **take a zone away** and fall back to inheritance, pick **Inherit from the parent**, at the end of the list, and click **Save**. The field shows at once the zone the boundary inherits, or the default.

> **Tip — overriding an inherited zone.** When a boundary is inheriting a zone, the line under the field names the source (*Inherited from App Tier.*). Set a zone explicitly whenever a child is genuinely stricter than its parent — for example a **Restricted** data store nested inside an **Internal** app tier. Leaving it to inherit a coarser parent zone can understate the boundary's true exposure.

## Add domains and a role

Domains and role are optional tags that describe *what* a boundary is for, separate from *who can reach it*.

1. On the **Zoning** tab, under the trust zone, open **Role** and choose the boundary's operational plane. Each option has a short hint under it:
   - **Undecided** — not yet classified (the default; distinct from an affirmative "just workload").
   - **Workload** — runs application workload only.
   - **Management (admin / control)** — runs admin / control-plane infrastructure.
   - **Workload + Management** — runs both. The hint reads *Runs both; worth a second look* (see the Tip below).
2. In **Business function**, type one or more domain tags and press Enter after each — for example `payments`, `erp`. These are free-text; use whatever names your organization uses for business functions. The names already used on other boundaries of the model are offered as you type, each with the boundaries that have it. Pick one of them when you mean the same function: two boundaries count as sharing a function only when both use the same name.
3. Click **Save**.

> **Tip.** Treat **Workload** as the default and reserve **Management** for boundaries that genuinely run admin or control infrastructure. Mixing both (**Workload + Management**) on one boundary is worth a second look — it often signals an admin plane that should be segmented out.

## Declare approved channels

An **approved channel** (also called a *conduit*) records that this boundary is *meant* to communicate with a peer boundary, in a chosen direction, with an optional reason. You author channels on the boundary's **Zoning** tab, or for any boundary in the [Zoning overview](#add-or-remove-channels). Both open the same dialog.

1. On the **Zoning** tab, in the **Approved channels** box on the right, click **Add**, or **Add channel** when there is none yet. A dialog titled **Approved channels** and the boundary's name opens.
2. Find the peer boundary. Browse the hierarchy or use **Search boundaries** to filter by name. The current boundary is marked **This boundary** and cannot be selected. A peer that already has a channel is marked **Approved**, and **Approved**, above the list, shows only those; **All** brings the rest back. A row shows the peer's trust zone when it has one, its own or inherited.
3. Click the peer to select it. Its details appear beside the list, with its trust zone, role, business function and description.
4. Under **Directions**, tick one or both directions — you can author a two-way channel in a single step. Each is written with the two names, for example *Web tier → Payments*: the first boundary initiates to the second. For a peer with no channel yet, the direction from the current boundary to the peer is ticked for you.
5. (Optional) In **Why**, add a short justification — for example *card-data flow to the payments store*. If you ticked both directions, the same reason is recorded on each.

   ![The Approved channels dialog of the boundary DMZ. On the left is the list of boundaries, with the search field and All and Approved above it. Internal Network is selected; DMZ is marked This boundary. On the right, under Directions, DMZ to Internal Network is ticked, and the reason "The web server calls the API" is typed under Why, beside the trust zone, role, business function and description of Internal Network. Done and Add channel are at the bottom right.](images/trust-zones/channel-dialog.webp)

6. Click **Add channel**. The direction gets a tick mark and reads *Approved* with your reason, and the dialog stays open for more.
7. Click **Done**, then click **Save** in the settings window to commit.

**Result:** the **Approved channels** box on the tab has one row for each direction: **To** or **From** and the peer's name, the peer's trust zone when it has one, and your reason. Hover over a reason that is cut to read it in full. Click the peer's name to open the dialog on that peer.

**To remove a channel**, click the ✕ button of its row on the tab, or **Remove** beside the approved direction in the dialog. **To change a reason**, remove the channel and add it again. Both need a **Save** too.

If **Add channel** is disabled, the dialog says why, at the bottom: *Select a boundary*, *Tick a direction to add it*, or *Both directions are approved*.

### The nesting warning

If you pick a peer that **contains**, or is **contained by**, the current boundary, the dialog shows a note:

- **The peer contains this boundary.** The channel is probably not needed. Add it only if the two have different trust zones.
- **The peer is inside this boundary and has the same trust zone.** The channel is probably not needed.
- **The peer is inside this boundary and has a different trust zone.** If the traffic comes from somewhere else, model that source as its own boundary.

The note advises — it never stops you from adding the channel.

## Use the Zoning overview

The **Zoning overview** is a model-wide companion to the per-boundary tab. It lists every boundary in one table, where you can set zones, roles and approved channels one by one, or a zone on many boundaries at once. Nothing is stored until you click **Save**.

To open it, click the **shield** button (tooltip **Zoning overview**) on the left of the **Data Flow Editor**.

![The Zoning overview dialog. At the top are All, with 3, and Not set, with 0, and a search field. The table lists Internal Network, Database Zone nested under it, and DMZ, each with its trust zone, "This boundary" under Set by, the role Undecided, and Add under Channels.](images/first-model/zoning-overview.webp)

The boundaries are nested as on the canvas, all unfolded. Use the arrow beside a name to fold or unfold what is inside it.

| Column | What it shows |
|--------|---------------|
| **Boundary** | The name. Click it to close the overview and open the boundary's **Zoning** tab |
| **Trust zone** | The zone in force. A zone set on the boundary itself has a filled square; one it inherits, or the default, is in italics with a dashed square |
| **Set by** | Where the zone comes from: *This boundary*, *Inherited from* and the boundary's name, or *Not set, read as Internal* |
| **Role** | The boundary's [role](#add-domains-and-a-role) |
| **Channels** | How many approved channels the boundary has, or **Add** when it has none. Click it to [add or remove channels](#add-or-remove-channels) |

### Set a zone or a role

1. Click the **Trust zone** or the **Role** in the boundary's row, and pick a value. To take a boundary's own zone away, pick **Inherit from the parent**, at the end of the zones.
2. The row gets a coloured bar at its left, and the foot counts the *boundaries changed*. Boundaries that inherit from this one show the new zone at once.
3. Click **Save**. The overview stays open and says how many boundaries were saved.

**Revert** takes back everything that is not saved, channels too. If a boundary could not be saved, the foot says so, and the boundary stays marked as changed: click **Save** to try again.

Closing the overview, or clicking a boundary's name, with unsaved changes asks first: **Keep Editing**, **Discard**, or **Save & Close**.

### Set a zone on many boundaries at once

1. Tick the boundaries you want to change. The box in the header ticks every boundary shown. The number selected and **Set zone** appear at the top right.
2. Click **Set zone** and pick a zone, or **Inherit from the parent**. The ticks clear, and the rows are marked as changed.
3. Click **Save**.

### Add or remove channels

1. Click the number, or **Add**, under **Channels** in the boundary's row. The **Approved channels** dialog opens over the overview. From a number it opens on the boundaries that have a channel; click **All** to add one to another boundary.
2. Add or remove channels as in [Declare approved channels](#declare-approved-channels). The dialog shows the zones and roles you have set in the overview, saved or not.
3. Click **Done**, then **Save** in the overview.

A channel belongs to both its boundaries. It counts in both rows, and an unsaved one marks both as changed.

### Find the gaps

- **Not set**, at the top, counts the boundaries with no zone of their own and none to inherit. Click it to list only those. A boundary stays in this list until its new zone is saved. **All** brings the whole table back.
- **Search boundaries** finds boundaries by name.
- While the table is filtered or searched, it is a flat list. When it is nested, a folded boundary says how many inside it are *not set*, so folding never hides one.

## Worked example: a three-tier web application

Suppose your model has an edge, and behind it a web tier, an application tier, and a data tier, nested like this:

```
Edge Network                    Internet-facing               (declared)
└── Web Tier                    Behind the front door (DMZ)   (declared)
    └── Application Tier        Internal                      (declared)
        └── Data Tier           Restricted                    (declared)
            └── Backup Store    Restricted                    (inherited from Data Tier)
```

To build this out:

1. **Edge Network** — open its **Zoning** tab and set **Trust zone** to **Internet-facing**. It faces the public internet.
2. **Web Tier** — set **Trust zone** to **Behind the front door (DMZ)**. The internet reaches it only through the edge.
3. **Application Tier** — set **Trust zone** to **Internal**. It is reachable only from trusted zones, never directly from the internet.
4. **Data Tier** — set **Trust zone** to **Restricted**. It holds regulated data, so it is stricter than its **Internal** parent. Setting it explicitly is what keeps the data tier from silently inheriting the coarser **Internal** zone.
5. **Backup Store** (nested in Data Tier) — leave its zone unset. It **inherits Restricted** from the Data Tier, which is correct, so there is nothing to declare.

**Draw the data flows one step at a time:** from the edge to the web tier, from there to the application tier, and from there to the data tier. The [zone rules](threat-report/ZONE_RULES.md#all-the-rules) of the Threat Report allow one step inwards. A flow straight from **Edge Network** to **Application Tier** skips the DMZ. That breaks a rule, and no approved channel allows it.

Then declare the channels you intend:

- On **Edge Network**, approve *Edge Network → Web Tier*, with the reason *edge forwards requests to the web servers*.
- On **Web Tier**, approve *Web Tier → Application Tier*, with the reason *web servers call the application*.
- On **Application Tier**, approve *Application Tier → Data Tier*, with the reason *application reads/writes regulated records*.

The rules do not ask for these three channels, because each is one step inwards and no boundary names a business function. They are still useful: they record why the tiers talk to each other, and the Threat Report tells you when no drawn data flow uses one.

You can do all of this in the **Zoning overview** too. Open it to check the result. Under **Set by**, the first four boundaries read *This boundary* and **Backup Store** reads *Inherited from Data Tier*. The **Not set** count at the top is 0.

## What zoning does and does not do

**Zoning records declared design intent.** It documents how you *meant* to segment the system:

- Trust zones say which exposure tier each boundary belongs to.
- Domains and role say what each boundary is for.
- Approved channels say which boundaries are *supposed* to communicate, and why.

**Zoning does not verify or enforce anything in this version:**

- Setting a zone does **not** block, filter, or shape traffic.
- Declaring an approved channel does **not** confirm that the channel exists, nor does the absence of a channel prevent a flow from being modeled or analyzed.
- The nesting warning **advises**; it never blocks an action.

That judgement — whether the real or modeled flows match your declared intent — is the job of **security analysis**, which reads your zoning as the baseline of how things are *meant* to be. The Threat Report compares the data flows you drew with your zones; [All the rules](threat-report/ZONE_RULES.md#all-the-rules) lists what it judges, and what mends each. Keep your zones honest: an over-broad parent zone inherited by a sensitive child can understate risk in later analysis.

## Best practices

- **Declare the outer tiers first, then let the inside inherit.** Set zones on the boundaries that face the world (Internet-facing, DMZ) and on each tier where the trust level genuinely changes. Leave boundaries that share their parent's trust level unset and let inheritance do the work.
- **Always override when a child is stricter.** A Restricted store inside an Internal tier must be declared Restricted — inheritance would otherwise understate it.
- **Zone leaf segments, not structural containers.** A boundary that only nests other boundaries (a VPC, cluster, or account) spans several trust levels — classify the leaves inside it and leave the wrapper unset rather than forcing one zone onto the whole subtree.
- **Work through the boundaries that are not set.** Use the Zoning overview's **Not set** list as a worklist. When you are done, only the structural containers you leave unset on purpose should remain in it.
- **Write a reason on every approved channel.** The *Why* is what makes the declared intent reviewable later.
- **Heed, but don't fear, the nesting warning.** A flagged channel is usually redundant with inheritance — but it is allowed when a child genuinely overrides to a different tier.

## Next steps

- **[Building Your First Model](BUILDING_YOUR_FIRST_MODEL.md)** — create the boundaries you zone here.
- **[Security Analysis Workflow](SECURITY_ANALYSIS_WORKFLOW.md)** — run analysis that reads your declared zoning as its baseline.
- **[Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md)** — configure the components that live inside each boundary.
- **[Managing Findings](MANAGING_FINDINGS.md)** — record decisions on the exposures analysis surfaces.
