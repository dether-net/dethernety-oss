---
title: 'Reachability and Flow Routes'
description: 'Exploring flow routes to crown-jewel assets and between any two elements — and what the analysis does and does not model'
category: 'documentation'
position: 5
navigation: true
tags: ['threat-report', 'reachability', 'flow-routes', 'crown-jewels']
---

# Reachability and Flow Routes

The **Reachability** tab helps you see how data moves through your model toward the things you care about most, and which threats sit along the way. Pick an origin and the tab traces the **flow routes** — directed paths that follow your modeled data flows — to your crown jewels, or between any two elements you choose. For each route it shows you how many hops it takes, where it crosses a security boundary, what data sensitivity it carries, and the worst live threat sitting on it.

Before you read any of that, read this once: **these are flow routes, not attack paths.** The tab models your topology — how flows connect — and nothing about how hard a real attacker would work to traverse them. Used with that framing, it is a sharp tool for validating your segmentation intent and spotting surprises. Used as an attack-path predictor, it will mislead you and anyone you brief. The whole of [How to Read This Correctly](#how-to-read-this-correctly) exists to keep you on the right side of that line, and the same caveat is printed at the top of the tab itself.

---

## Three Ways to Trace

The tab opens on a short caveat line and a three-button toggle:

| Mode | Button | Use it to |
|---|---|---|
| **Crown-jewel reachability** | `Crown-jewel reachability` | Rank your crown jewels by whether — and how directly — they can be reached from a chosen origin. |
| **Pick two** | `Pick two` | Trace and read the individual flow routes between any two elements you select. |
| **Blast radius** | `Blast radius` | Pick one node and see *everything* it can reach by modeled flows — the containment question: "if this were compromised, how far does it spread?" |

A faithful minimap of your model sits alongside all three modes. It paints the active route — or, in **Blast radius**, the whole reachable cone — so you can see it in the shape of your real diagram, and in **Pick two** it doubles as a way to choose your endpoints by clicking nodes.

> **Crown jewels come first.** A crown jewel is a component you have flagged as a high-value asset (the **Crown jewel** button on the **General** tab of a component's settings). If no component in the model is flagged, **Crown-jewel reachability** has nothing to rank — it tells you so and points you to **Pick two**, which traces routes between any elements regardless of flagging.

---

## Crown-Jewel Reachability

This mode answers one question for every crown jewel in the model: starting from a chosen origin, is there a modeled flow route to it — and if so, how direct is it?

![The Crown-jewel reachability mode of the Reachability tab. From is set to External entry-points. The summary reads "1 of 1 crown jewels reachable from external entry". Under it, Customer Database is reachable, with a shortest route of 3 hops and 4 crossings, and the worst finding on any route is Critical. The minimap on the left shows crown jewels in red and external entry-points in amber.](../images/threat-report/crown-jewel-reachability.webp)

### Choosing the origin

The **From** selector sets where routes start. It defaults to the model's external entry-points and lets you choose any single node instead.

| Origin | What it means |
|---|---|
| **External entry-points** (default) | Every external entity in the model becomes a starting point at once. This is the structural "from outside the model" view. |
| **A single node** (assumed-breach) | You pick one component and ask: if this node were the starting point, which crown jewels could be reached onward from it? The label reads `assuming <node> is breached`. |

> **"Assumed-breach" is a structural premise, not a verdict.** Choosing a node as the origin does not say that node is weak, untrusted, or compromised. It is simply a what-if: *start the trace here.* The tab never makes a trust judgment about any node.

If the model has no external entities, the default origin has nothing to start from. The tab reads `Crown-jewel reachability from external entry: not assessed — no external entry-points are modeled.` and invites you to pick a specific node as an assumed-breach origin instead. The **Posture** tab and the exports use the same words, and **Residual Risk** notes that no finding carries the crown-jewel route mark.

### Reading the per-jewel results

A summary line reports how many of your crown jewels are reachable from the chosen origin — for example `3 of 5 crown jewels reachable from external entry · 1 only via inferred edge · 2 unreachable (no modeled flow route)`. The last two parts appear only when they apply; the **Posture** tab and the exports use the same words. Below it, each crown jewel appears as a row:

| You see | It means |
|---|---|
| A filled dot and **reachable** | A route exists from the origin to this jewel. |
| `shortest route N hops · M crossings` | The fewest data-flow steps to reach it, and how many boundary crossings that shortest route makes. |
| `only via inferred edge (…)` | No modeled flow route reaches this jewel; only a route over an accepted inferred edge does. |
| `inferred edge (…) between` | An accepted inferred edge lies between the origin and this jewel. The shortest route may not use it. |
| `shortest route via inferred edge (…)` | Shown when the live threats on the routes were not computed: the shortest route rides an accepted inferred edge. |
| `· passes through a stand-in` | A component on the shortest route, between its two ends, stands in for another model. The routes inside that model are not shown. A jewel or origin that is itself a stand-in does not count. |
| `worst on any route: <band>` | The most severe live threat sitting on *any* route to this jewel (this may be a longer route than the shortest one). |
| An open dot and **no modeled flow route** | No directed flow route from the origin reaches this jewel in the model. When the model read left something out, the row says how much — for example `2 data flows left out of the model graph, so this result may be incomplete — see the scope banner`. |

A jewel name is clickable — it opens that element's **Component Profile**. Reachable jewels also offer **view strip** (open the shortest route as a readable strip in **Pick two**) and **show on map** (paint the route on the minimap).

> **Read "no modeled flow route" as exactly that — a statement about the model, not a guarantee.** It means the diagram contains no directed chain of data flows from the origin to this jewel. It does **not** mean the asset is segmented, isolated, or safe. The most common cause is an incomplete model. When a count reads `0 reachable`, the tab deliberately labels it a modeled-topology gap and points you to the report's scope banner — never a reassuring green.

On a very large model, the tab may show instead: `Crown-jewel reachability was not computed: the model is too large for the in-browser computation, which stopped at its step budget. Nothing is known about which crown jewels are reachable — this is not "no route".` The report stops rather than freezing your browser, and claims nothing about any jewel. The **Posture** tab and the exports say the same. See [Not computed](#not-computed-is-not-no-route).

The live threats on the routes are worked out separately, with their own allowance. On a model near the report's size limits with many crown jewels whose routes span most of the model — roughly a hundred or more — that part can run out while the rest finishes. The tab then still lists which jewels are reachable, with their hops and crossings, and says: `The live findings on the routes to each crown jewel were not computed: the model is too large for the in-browser computation, which stopped at its step budget. Which jewels are reachable, and how far, is complete; the worst threat and the risk-accepted findings on their routes are unknown, not "none".` Each reachable jewel reads `live threats on its routes not computed` in place of its worst band. A jewel whose shortest route rides an inferred edge still says `shortest route via inferred edge (…)`, and one that only an inferred edge reaches still says `only via inferred edge (…)`, named from its shortest route. Read that as unknown — never as "no threats on the route". The exports say the same, and the HTML export prints *not computed* in the on-route columns.

When a modeled route is as short as one that rides an inferred edge, **show on map** paints the modeled one.

### Tracing onward, step by step

Each node on a route carries an **onward** action. Clicking it re-anchors the origin to that node and recomputes the crown-jewel list from there. This lets you explore a model one step at a time — "starting from here, what's reachable next; and from there, what next" — without typing in new endpoints each time. It is a navigation aid for following the topology, nothing more.

---

## Pick Two

**Pick two** lists the shortest flow routes between any two components you choose and renders one of them as a readable strip.

### Choosing the endpoints

You have two ways to set the **Origin** and **Target**, and they stay in sync:

- **The autocompletes.** Type into the `Origin` and `Target` fields and choose from the list. Each is clearable.
- **The minimap.** Enlarge the map with its expand button (top-left corner), then click nodes directly: your first click sets the origin (it shows a dashed outline as a pending pick), the second sets the target, and a third click starts over. A **reset selection** link clears both.

The map hint below the minimap tells you which endpoint it's waiting for next.

### Reading the route strip

Once both endpoints are set, the tab lists the routes it found, shortest first; routes of the same length always come in the same order. Each route's header reads `Route N · H hops · C crossings`. Selecting a route draws it as a linear strip — like a transit line — that reads left to right from origin to target:

| Strip element | What it tells you |
|---|---|
| A node glyph and name | A component on the route. A crown jewel uses a distinct hexagon glyph. The name opens its **Component Profile**. |
| An italic flow name between nodes | The data flow making that hop. Click it to open the flow's profile. When several flows run between the same two components, they are **one hop**: the strip names up to three of them and counts the rest, for example `orders, refunds, audit (+2 more)`. Each name opens its own profile. Hover over or focus `(+2 more)` to see every flow of the hop. |
| `passes through a stand-in` (in the route header) | A component on the route, between the origin and the target, stands in for another model. The routes inside that model are not shown. An origin or target that is itself a stand-in does not count. |
| A sensitivity chip on a hop | The highest data **sensitivity** that flow carries (for example `Restricted`). `unclassified` means the flow carries data with no sensitivity set, which is not the same as Public. |
| `◂ EXIT <boundary>` / `▸ ENTER <boundary>` | A security-boundary crossing on that hop. The flow leaves one boundary (EXIT) or enters another (ENTER). Click it to open the boundary. |
| A colored dot | The worst live threat on that node or flow, by severity band (critical, high, medium, low). |

Each node also carries the same **onward** action as crown-jewel mode, so you can pivot from any point on a strip into a fresh trace.

### When there are many routes — or none

The route list is **bounded**: it shows the **25 shortest** routes of up to **6 hops**, and no component appears twice on a route. The tab is always honest about that boundary, and it keeps four different answers apart:

| You see | It means |
|---|---|
| `N flow routes found` | The full set fit within the limits — this is all of them. |
| `N routes found, only via inferred edges — no modeled flow route connects them.` | The two are connected only through accepted inferred edges. Under a capped list, the line `Only via inferred edges — no modeled flow route connects them.` says the same. |
| `Showing X of N routes.` | More routes exist than are shown; the X shortest are displayed out of N counted. |
| `X shown; more routes exist.` | The model is dense enough that counting stopped. The X shortest are still shown; the exact total is not claimed. |
| `Routes exist; the shortest is N hops, beyond the cap of 6.` | The two **are** connected, just not within six hops. It reads `Routes exist, only via inferred edges (no modeled flow route); …` when no modeled flow route connects them. When the choke-point analysis found the target reachable, the tab adds that it covers every route, of any length. |
| `No modeled flow route connects <origin> → <target> (respecting flow direction). This reflects the modeled topology, not a segmentation assessment — see the scope banner.` | No chain of data flows, of any length, leads from the origin to the target in the model. Read it as a statement about the model, never as "segmented". When the model read left something out, the line says how much in place of `see the scope banner`, and that the result may be incomplete. |
| `Routes were not computed: the in-browser computation stopped at its step budget. …` | The model is too large for this computation in the browser. Nothing is known about the routes between the two — this is **not** "no route". |
| `Origin and target are the same component — choose two different ones.` | Pick two different components. |

The hop limit is **6**. It bounds the list, not reality: a connection longer than six hops is reported as one, never as "no route".

The count line is persistent — it stays on screen. The tab never silently truncates a route list.

### Choke points — the node every route must pass through

Above the route list, whenever the target is reachable, **Pick two** answers the question the routes only imply: *of all the ways from origin to target, which node does **every** one of them go through?* That node is a **choke point** — controlling it severs every modeled flow route between the two. It is the defender's "where do I place one control" lever.

| You see | It means |
|---|---|
| `Every modeled route passes through: <node>` (`…, in order:` and a chain when there are several) | Each listed node sits on *every* origin→target route — an ordered sequence the routes share. Each chip opens its profile and shows its worst-threat band and the boundaries crossed to reach it. When some route between the two rides an accepted inferred edge, it reads `Every route (incl. inferred edges) passes through:` and names the inferred edge. |
| `A direct modeled flow connects <origin> → <target> — no intermediary to control.` | The origin flows straight to the target; there is no in-between node to harden. |
| `An inferred edge connects <origin> → <target> directly — no intermediary to control.` | No modeled flow joins the two directly, but an accepted inferred edge does. |
| `No single choke point — at least two internally disjoint routes exist` | The routes fan out enough that no one node is on all of them; controlling any single node leaves another route open. |
| `bypassed modeled-route choke point <node> is bypassed by inferred edge (…) <flow>` | A node every *modeled* route passes, which an accepted inferred edge goes around. The report knows the exact route that goes around it. |
| `Choke points were not computed: … this is not "no choke point".` | The model is too large for this computation in the browser. Nothing is known about the choke points. |

Two things make this trustworthy. First, it is computed over the whole model — **not** by intersecting the route list above — so it stays **complete even when the route list is capped** (the strip says so when that happens). Second, the caveat stays attached: a choke point sits on every *modeled* flow route only. Controlling it does **not** address unmodeled flows, shared credentials, or non-flow lateral movement, and "no single choke point" is **not** a verdict that the path is well-segmented. The number of choke points is never a risk score. When the model read left something out, the note under the choke points adds how much: a flow left out could go around a choke point.

---

## Blast Radius

Where the first two modes ask *"which flow routes lead to a specific target?"*, **Blast radius** asks the **containment** question: *if this one node were compromised, how much of the model is exposed?* You pick a node — its assumed-breach origin — and the tab shows every component reachable from it by following modeled flows, and accepted inferred edges, downstream.

### Choosing the node and the scope

The **Assume breached** selector picks the origin node — or click any node directly on the minimap (enlarge it with ⤢ for easier clicks); clicking another node re-anchors the radius. A two-button toggle sets how far the radius extends:

| Scope | What it shows |
|---|---|
| **Full radius** (default) | Every component transitively reachable downstream — the complete blast radius. Each node is labelled with how many hops away it is. |
| **Direct (1-hop)** | Only the immediate downstream neighbours — the nodes one flow away. |

The radius is **forward only**: it follows flow direction outward from the node to what its flows lead *to*, never backward toward it.

### Reading the radius

A summary line reports the triage signals — for example `Storefront reaches 5 of 6 other components · ⬢ 3 crown jewels in radius · worst in radius: Critical`. When the radius rides an accepted inferred edge, the line names it and adds how many nodes are `reached only that way`. Directly below it, a **containment row** lists the distinct trust boundaries the blast crosses — `Crosses 2 trust boundaries: DMZ, App` (each name clickable into its profile). If no modeled flow leaves the origin's own boundary, that row reads `No modeled flow leaves its boundary — a containment signal, not a segmentation guarantee` instead.

Below that, each reachable node is a row, ordered nearest-first:

| You see | It means |
|---|---|
| `⬢` before the name | This reachable node is a crown jewel — a high-value asset caught in the radius. |
| `N hops` | The fewest flow steps to reach it from the origin. |
| `· stands in for another model` | This node stands in for another model. What it reaches inside that model is not shown. |
| `first → <flow> [sensitivity]` | The **first hop out of the breached origin** on the shortest route to this node — the first flow along that route, and the data the hop carries *in motion* (distinct from the data the node handles at rest). The flow name opens its profile; `(+N more)` after it means N more flows run in parallel on that same hop; hover over or focus it to see every flow of the hop. For a direct (1-hop) neighbour this is simply the origin→node flow. `unclassified` means the flow carries data with no sensitivity set (not the same as Public). When that first hop is an accepted inferred edge rather than a modeled flow, it is marked `inferred edge (…)`. |
| `only via inferred edge (…)` | No modeled flow route within the scope reaches this node; it is in the radius only through an accepted inferred edge. |
| `shortest route via inferred edge (…)` | The shortest route to this node rides an accepted inferred edge, though a longer modeled route reaches it too. |
| `◂ EXIT` / `▸ ENTER` boundary chips | The **net** trust-boundary crossings from the breached origin to this node — which zones the blast leaves and enters to reach it (e.g. `◂ Web tier ▸ API tier`). Same vocabulary as **Boundary Crossings**; each chip opens that boundary's profile. This is the *net* origin→node delta, not a per-hop tally — so a node that sits back in the origin's own zone shows `· same zone as origin` rather than chips, even if it is several hops away. |
| A severity dot + band | The worst live threat sitting on that reachable node. |
| A sensitivity chip | Sensitive data that node handles. |
| **view strip** | Open the route(s) from the breached origin to this node in **Pick two** — the full flow-by-flow strip, with every hop's data and boundary crossings. |
| `▸ set as origin` | Re-anchor the radius to *that* node — trace its own blast radius, step by step outward. |

The whole reachable cone is painted on the minimap at once, so you can see the spread in the shape of your real diagram.

> **An empty radius is a containment result, not a clean bill of health.** If a node reaches nothing downstream, the tab says so plainly — and immediately adds that this is **not** a proof of isolation. Unmodeled flows, shared credentials, and non-flow vectors are all outside what this view can see. Read it as "no *modeled flow* spreads from here," never as "this node is safely contained." The blast radius is a reachability count, never a risk score. When the model read left something out, the message also says how much, and that the result may be incomplete.

On a very large model the tab may say `The blast radius of <node> was not computed … this is not "reaches nothing".` Nothing is known about what that node reaches.

---

## The Minimap and the Route Legend

The minimap is a small, faithful copy of your hand-laid diagram — it uses your real layout, not an auto-generated one. It serves all three modes:

- **Crown jewels** are drawn in red and **external entry-points** in amber, so you can spot them at a glance.
- The **active route** is painted in cyan — both the nodes and the exact flow edges along it — so you can see the route in the context of the whole model.
- The expand button opens a larger, labeled view. In **Pick two** that enlarged map is the primary place to click your two endpoints.

A **Route legend** appears beneath the minimap in **Pick two**, decoding the strip's glyphs: the component and crown-jewel markers, the flow-name connector, the `EXIT`/`ENTER` crossing signs, the worst-threat dots from critical to low, and the data-sensitivity chips. The legend reuses the strip's own colors, so what you see in the legend matches the strip exactly. The shared minimap and sensitivity vocabulary are described once in [Reading the Report](./READING_THE_REPORT.md).

---

## How to Read This Correctly

This is the part to internalize before you brief anyone. The tab is a **topological** view. It tells you how your modeled data flows connect — and deliberately models nothing about attacker behavior.

### Flow routes are not attack paths

A route here is a chain of *modeled data flows*, traced in the direction those flows run. It is not a sequence of exploits, and it makes no claim that an attacker could actually walk it. Two systems that exchange data are connected by a flow route whether or not that connection is exploitable.

### A hop count is proximity, not effort

`3 hops` means three data-flow steps along the diagram. It does **not** mean three steps of attacker work, three vulnerabilities, or "easy." A three-hop route across hardened, well-controlled systems is harder to abuse than a one-hop route across an unpatched one — and the tab cannot tell the difference, because effort is not what it measures.

### Route order is not likelihood

Routes are listed shortest first, and routes of the same length in a fixed order so the list reads the same every time. The first route is not the most likely one; the tab says nothing about likelihood.

### What the analysis does not model

The trace is purely structural. It does **not** account for:

- **Credential reuse or token theft** — moving by stealing an identity rather than by following a flow.
- **Exploit chaining** — stringing vulnerabilities together to pivot.
- **Controls as obstacles** — a route's hop count is unchanged by how well each node is defended.
- **Trust levels** — the origin set is external entities or a node you chose, never an "untrusted" classification.

The threat dots on a route tell you which *modeled findings* sit on those elements; they do not turn the route into an exploitability estimate.

### Inferred edges

A model can also hold **hidden edges**: attack paths, such as credential reuse, that someone reviewed and accepted with Dethereal and recorded as flows. The tab traces them like any flow but never passes one off as modeled: a route, jewel or radius that uses one says `via inferred edge (<tier>, grants <privilege>)`, and a modeled-route choke point that an inferred edge goes around is named as bypassed. When a hop has both a modeled flow and an inferred edge, it counts as a modeled hop, and the inferred edge is still named beside it. An inferred edge reachable only by passing through the crown jewel or target itself, or one leading back into the origin, is a loop, not a way there: it does not mark the jewel or pair `via inferred edge`, and the elements behind it are not counted as on the way. Their own findings, in category `Inferred Path`, are set apart from the report's totals and counted on their own, and **Boundary Crossings** leaves hidden-edge flows out and names them. See [Reviewing Hidden Edges](../dethereal/HIDDEN_EDGES.md).

### "No modeled flow route" is not "safe"

This is the easiest claim to get wrong. An unreachable crown jewel means the *model* contains no directed flow chain to it — most often because the model is incomplete, not because the asset is isolated. Always check the report's scope banner alongside it: if it says data flows or elements were left out of the model graph, this tab does not see them. Never report an unreachable jewel as "segmented" or "protected."

### "Not computed" is not "no route"

The tab computes in your browser, with a fixed amount of work per computation so a very large model cannot freeze the page. When a computation runs out, the tab says **not computed** — for crown-jewel reachability, the routes, the choke points or the blast radius — and states that nothing is known. It never turns that into "no route", "no choke point" or "reaches nothing". The live threats on the routes to the crown jewels have an allowance of their own: when only that runs out, the reachable jewels and their hops are still shown, and the threats on their routes read *not computed* — unknown, never "none" ([Reading the per-jewel results](#reading-the-per-jewel-results)). Likewise, a route longer than the six-hop cap is reported as `Routes exist; the shortest is N hops, beyond the cap of 6.`, never as no route.

### Language to use with stakeholders

> **Say this:** "In our model, customer records are reachable from external entry in two flow hops, crossing one boundary, with a high-severity finding on the route." This is precise and defensible.
>
> **Not this:** "An attacker can reach customer records in two steps." That over-claims — it converts a modeling statement into an attack prediction the tool never made.

---

## Common Uses

Within those limits, the tab earns its place in a review:

- **Validate segmentation intent.** You believe a sensitive store should only be reachable through a gateway. Set the store as a **Pick two** target (or check it in crown-jewel mode) and confirm every route passes through the boundary and node you expect. A route that skips them is a modeling finding worth investigating — either the model is wrong, or your segmentation is.
- **Spot unexpectedly short routes to crown jewels.** A crown jewel reachable from external entry in one hop is worth a second look. The hop count won't tell you it's exploitable, but a surprisingly direct *modeled* connection is exactly the kind of thing a design review should question.
- **Find sensitive data crossing boundaries.** Read the sensitivity chips and `EXIT`/`ENTER` signs along a route to see where `Restricted` or `Confidential` data leaves one boundary and enters another. That tells you where to focus controls and where to look harder in [Boundary Crossings](./READING_THE_REPORT.md).
- **Walk an assumed-breach what-if.** Pick a node as the origin and use **onward** to step through what the topology connects to from there — a structured way to explore reach *in the model*, framed honestly as topology rather than prediction.
- **Size a node's blast radius.** Use **Blast radius** to ask the containment question directly: if this node fell, how many components — and which crown jewels — does a modeled flow reach from it? A surprisingly wide radius is a segmentation prompt; a narrow one is a containment signal (not a safety guarantee). Use **set as origin** to walk the spread node by node.

---

## Next Steps

- **[Reading the Report](./READING_THE_REPORT.md)** — the shared minimap and data-sensitivity language, plus **Boundary Crossings**.
- **[Working with Findings](./WORKING_WITH_FINDINGS.md)** — the **Residual Risk** ledger and the **Component Profile** that route elements drill into.
- **[Understanding Coverage](./UNDERSTANDING_COVERAGE.md)** — the **Coverage & Gaps** MITRE ATT&CK matrix.
- **[Getting Started](./GETTING_STARTED.md)** — generate, refresh, and export the report.
- **[Guide Index](./README.md)** — the full Threat Report documentation set.
