---
title: 'Checking the Zone Rules'
description: 'The Zone rules tab: which data flows break the rules of your trust zones, what mends each, and the list of all the rules'
category: 'documentation'
position: 7
navigation: true
tags: ['threat-report', 'zone-rules', 'trust-zones', 'approved-channels', 'boundaries']
---

# Checking the Zone Rules

Does data cross a boundary where it should not? The **Zone rules** tab lists the data flows that cross a boundary, and compares the trust zones at their two ends. The zones are the ones you set in the editor; see [Boundary Trust Zones](../BOUNDARY_TRUST_ZONES.md).

**The rules judge the drawing. They do not prove what your network lets through.**

You need a report first: see [Getting Started](./GETTING_STARTED.md).

![The Zone rules tab. The line at the top says "9 data flows break your zone rules." Two switches below it read "Data flows · 15" and "Zone settings · 4". The table shows the group "Breaks a rule", with six data flows under "Data goes to a partner with no approved channel" and more under "It skips a zone, from Public to Internal". Admin database session, from Ops bastion to Orders database, is selected. Its details show it as a dashed line on the map, and say what the rules say, what mends it, what it carries and which boundaries it crosses. Add issue and Add risk are at the bottom.](../images/threat-report/zone-rules.webp)

---

## Which data flows need a look?

| Group | What it holds |
|---|---|
| **Breaks a rule** | The rules do not allow the data flow as it is drawn. |
| **Worth a check** | The data flow is unusual, or an approved channel is missing. |
| **Other flows that cross a boundary** | The rules allow the flow, or say nothing on it. This does not make it safe. |

The last group is folded when there is something above it. Click **Show** to open it.

In each group, the data flows stand under what the rules say on them. Click a data flow to see where it runs, what the rules say, **What mends it**, what it carries, the boundaries it crosses, and its exposures.

### What does it carry?

**Carries** shows the highest sensitivity of the data.

- *Not classified*: data is named on the flow, but no sensitivity is set.
- *Nothing named*: no data item is named on the flow.

### Which zone is which?

The report uses the short words that the diagram shows on a boundary. The **Trust zone** field in the editor has longer ones:

| In the report | In the **Trust zone** field |
|---|---|
| **Untrusted** | Open internet |
| **Public** | Internet-facing |
| **DMZ** | Behind the front door (DMZ) |
| **Internal** | Internal |
| **Restricted** | Restricted |
| **Vendor** | Trusted external |

Click **What the zones mean** on the tab to read what each one stands for.

> **Tip:** Put external entities in a boundary with the zone **Open internet** or **Trusted external**. An external entity that stands straight on the canvas is read as Internal, so the zone rules do not see it as outside.

---

## What mends it?

Read **What mends it** in the details. First ask: is this data flow meant? Then see whether an approved channel can help, or whether the route or a zone has to change. [All the rules](#all-the-rules) says it for each rule.

**To approve a channel**, click the link under the text. It opens the zoning of the boundary the flow leaves. Then follow [Declare approved channels](../BOUNDARY_TRUST_ZONES.md#declare-approved-channels). An approved channel records what you mean to allow.

When you changed the model, click **Recreate** in the report to see the result.

### You cannot mend it right away?

Use the buttons at the bottom of the details:

- **Add issue**: work for someone to do. It starts with the rule and what mends it, and links to the data flow. See [Raise an issue](../ISSUE_MANAGEMENT_GUIDE.md#raise-an-issue).
- **Add risk**: a risk in the platform's risk register. Only the cause is filled in; the rest is your judgement. See [Managing Risks](../MANAGING_RISKS.md#add-a-risk).

A data flow that the rules allow does not have these buttons.

---

## All the rules

Your own zones go inwards from Public over DMZ and Internal to Restricted. **One step inwards is allowed, more is not.** Untrusted and Vendor are outside, and have rules of their own.

### From zone to zone

Find the zone where the data flow starts at the left, and the zone where it ends at the top:

| From | To Untrusted | To Vendor | To Public | To DMZ | To Internal | To Restricted |
|---|---|---|---|---|---|---|
| **Untrusted** | – | – | allowed | channel | **breaks** | **breaks** |
| **Vendor** | – | – | allowed | channel | channel | **breaks** |
| **Public** | – | channel | allowed | allowed | **breaks** | **breaks** |
| **DMZ** | – | channel | – | allowed | allowed | **breaks** |
| **Internal** | channel, check | channel | – | – | allowed | allowed |
| **Restricted** | channel, check | channel | check | check | check | allowed |

- **allowed**: the rules allow the flow.
- **breaks**: the flow breaks a rule, also with an approved channel.
- **channel**: the flow needs an approved channel. Without one, a flow to the outside breaks a rule, and a flow from the outside is worth a check.
- **channel, check**: the same, but with an approved channel the flow is still worth a check.
- **check**: the flow is worth a check.
- **–**: the rules say nothing on it.

The table is for two boundaries that share a business function, and for flows that are not [management flows](#what-the-rules-go-by). The lists below have the rules for the others too.

### What breaks a rule

| The report says | When | What mends it |
|---|---|---|
| *Data goes to a partner with no approved channel* | From any of your own zones to Vendor. | Approve the channel, or change the flow. |
| *Data goes from … straight to the internet with no approved channel* | From Internal or Restricted to Untrusted. | Approve the channel, or change the flow. With the channel, the flow moves to **Worth a check**. |
| *The internet comes straight into …* | From Untrusted to Internal or Restricted. | Change the route or the zones. An approved channel does not allow it. |
| *A partner comes straight into …* | From Vendor to Restricted. | Change the route or the zones. An approved channel does not allow it. |
| *It enters Restricted from another business function* | From any of your own zones to Restricted, also from another Restricted boundary, when the two boundaries share no business function. | Change the route or the zones. An approved channel does not allow it. |
| *It skips a zone, from … to …* | From Public to Internal, or from Public or DMZ to Restricted. **Admin database session** in the picture is an example. | Let the flow go through a component in the zone between, or correct a zone that is set wrong. An approved channel does not allow it. |

### What is worth a check

| The report says | When | What mends it |
|---|---|---|
| *Data goes from … to the internet through an approved channel* | From Internal or Restricted to Untrusted. | Check that this is meant. If it is, leave it. The report keeps listing it. |
| *The internet comes into … with no approved channel* | From Untrusted to DMZ. | Approve the channel, or change the flow. |
| *A partner comes into … with no approved channel* | From Vendor to DMZ or Internal. | Approve the channel, or change the flow. |
| *A management flow has no approved channel* | A [management flow](#what-the-rules-go-by) between two of your own zones, in any direction. | Approve the channel, or change the flow. |
| *It goes to another business function with no approved channel* | To the same zone or one step inwards, but not to Restricted, when the two boundaries share no business function. | Approve the channel, or change the flow. |
| *A management service in … reaches into Restricted* | A management flow goes to Restricted, and starts in a boundary with the role Management that is not Restricted. | Set that boundary to Restricted, or take its way in away. An approved channel alone does not end it. In Restricted, the flow then needs an approved channel. |
| *Something in Restricted opens a connection outwards* | From Restricted to another of your own zones, when it is not a management flow. | Check that this is meant. If it is, leave it. The report keeps listing it. |

### What the rules go by

- **Which boundaries.** The rules compare the two boundaries that the components stand directly in. A flow inside one boundary crosses nothing and is not listed.
- **Direction.** It is the direction of the data flow as you drew it.
- **No zone.** A boundary takes over the zone around it. If there is none, it is read as Internal.
- **Business function.** Two boundaries share one when both have the same name in **Business function**. A boundary without a business function counts as sharing every one.
- **Management flow.** One of the two boundaries has only the role **Management**, or both have it, also together with **Workload**. Between your own zones, the steps and the business functions do not count for such a flow. A flow to or from the outside always follows the rules for the outside, whatever the role.
- **Approved channel.** It counts in the direction it is approved for. It also covers the boundaries inside, at both ends. A business function and a role are not passed on in this way: set them on each boundary.

---

## Are the zones set well?

Above the table, two more lists can stand beside **Data flows**: **Approved channels** and **Zone settings**. Each appears only when there is something in it. Click one to see it in place of the table.

![The Zone rules tab with Zone settings chosen, 4 in all. Under the heading "Something valuable in an outer zone" stand four boundaries with their zones: Edge namespace and Operations subnet, both Public, and Orders namespace and Private DB subnet, both Internal.](../images/threat-report/zone-settings.webp)

**Approved channels** lists channels that do nothing for you: no drawn data flow uses them, or the rules never allow a flow between its two boundaries, so the channel does not help. Click **Open zoning** to change or remove one.

**Zone settings** lists boundaries whose zone is worth a look. Click a name to open its zoning:

| Heading | Why it is listed |
|---|---|
| **No zone is set** | No zone is set here or on a boundary around it, so it is read as Internal. |
| **Something valuable in an outer zone** | It holds a crown jewel or sensitive data, and by the data flows drawn, outside gets closer to it than that asks for. In the picture, **Private DB subnet** holds the crown jewel, and a data flow comes straight to it from **Operations subnet**, which is Public. |
| **Management in an outer zone** | Management runs here, in a zone that can be reached from outside. |
| **One business function over several zones** | It shares a business function with a boundary in another zone. |

For something valuable and for management in an outer zone, the report looks at the data flows you drew. A stricter zone alone does not take the boundary off the list: change what reaches it.

---

## Next Steps

- **[Following the Routes](./ROUTES.md)**: see where a data flow leads.
- **[Working with Exposures](./EXPOSURES.md)**: decide on the exposures of a data flow.
- **[Messages on the Zone rules tab](./REFERENCE.md#on-the-zone-rules-tab)**: what the warnings above the table mean.
- **[Guide Index](./README.md)**: all Threat Report guides.
