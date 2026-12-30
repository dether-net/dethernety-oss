---
title: 'Quick Start'
description: 'Install Dethernety on your own machine, draw a four-element model and read its first threat finding.'
category: 'getting-started'
position: 2
navigation: true
tags: ['getting-started', 'quick-start', 'installation', 'tutorial', 'threat-report']
---

# Quick Start

This guide takes you from nothing to your first threat finding. You install the platform on your own machine, open it, draw a small online store, run the **Threat Report**, and read its first finding.

---

## What you will do

1. Install the platform with one command.
2. Open it in your browser.
3. Draw a store: four elements in one boundary.
4. Run the **Threat Report**.
5. Read the first finding, then see what removes it.

**Time to allow.** The first install downloads a few GB: the container images, then an embedding model of about 1.26 GB in the background. Allow 30 minutes to an hour for a first install, most of it unattended download time. Drawing the model and reading its first finding then takes about 10 minutes.

---

## Before you start

| You need | Details |
|---|---|
| **A container engine** | **Docker** with the Compose plugin, or **Podman 4.1+** with a Compose provider. On macOS, the Podman machine must be running. |
| **Linux or macOS** | On Windows, run everything inside WSL. |
| **Node.js 18 or later** | Only to run the installer with npx. The deployment itself never needs it. Without Node.js, use [`get-byodt.sh`](#without-nodejs) instead. |
| **Memory** | The database runs with a 4 GB memory limit, and the embedding model adds about 0.9 GB. On Docker Desktop or a Podman machine, the virtual machine's memory is what counts. If it is capped at 4 GB or less, raise it first. |
| **Disk** | Several GB free in the folder you install into. |
| **Internet access** | On the first start, to download the images, modules and model. See [Network access for the first start](byodt/INSTALLATION.md#network-access-for-the-first-start). |

---

## Install the platform

Open a terminal in the folder where the deployment should live, such as your home folder. Run:

```sh
npx @dether.net/byodt@0.23.0
```

The installer asks a few questions. Answer them like this:

1. npx may ask `Ok to proceed?`. Answer `y`.
2. The installer shows a third-party notice and asks `Continue? [y/N]`. Answer `y`. Nothing is downloaded before you do.
3. It downloads the release, checks it, and unpacks it into a new folder, `./byodt`. You see these lines among others:

   ```
   ==> SHA-256 matches the release (…).
   ==> Unpacked release 0.23.0 into ./byodt.
   ```

   If [cosign](https://github.com/sigstore/cosign) is installed, it also verifies the signature and prints `==> Signature verified: the release workflow of dether-net/dethernety-oss at v0.23.0 signed it.` Without cosign, it warns that *the bundle's integrity was checked, its authenticity was not* and goes on; install cosign to check who published it too.

4. Setup asks for your settings. Press Enter to keep each default, **except the last one**:

   | Question | Answer |
   |---|---|
   | `Graph database, memgraph or neo4j [memgraph]:` | Enter |
   | `Keep the database in the engine's named volume? [Y/n]` (Docker Desktop or a Podman machine only) | Enter |
   | `Reach the console and the platform from other machines too (binds 0.0.0.0)? [y/N]` | Enter |
   | `Port [3000]:` | Enter |
   | `Does this machine reach the internet only through an HTTPS proxy? [y/N]` | Enter. If you are behind a proxy, see [Behind an outbound proxy](byodt/INSTALLATION.md#behind-an-outbound-proxy). |
   | `Start the stack now? [y/N]` | **`y`** |

   > **Important:** The default for **Start the stack now?** is No. If you pressed Enter, setup ends with `==> Ready. Start with: ./byodt/byodt up`. Run `./byodt/byodt up` to start it.

   > **Warning:** If you answer `y` to reach the platform from other machines, it is served over plain HTTP. Before you expose it, set up HTTPS with `./byodt/byodt tls`. See [TLS at the front door](byodt/OPERATIONS.md#tls-at-the-front-door).

5. When the stack has started, the installer prints:

   ```
   ==> Up. Console: http://127.0.0.1:3000/console/
   ```

   That address is the deployment's operator console. The platform itself is at `http://127.0.0.1:3000`.

### Without Node.js

Run the same install with `get-byodt.sh` from the release:

```sh
VERSION=0.23.0
curl --proto '=https' --tlsv1.2 -fsSL "https://github.com/dether-net/dethernety-oss/releases/download/v${VERSION}/get-byodt.sh" | sh
```

It asks the same questions. To check the installer's signature before you run it, and for every other option, see [With `get-byodt.sh` from the release](byodt/INSTALLATION.md#with-get-byodtsh-from-the-release).

These commands use the current release; newer releases are listed on the [releases page](https://github.com/dether-net/dethernety-oss/releases).

---

## Open the platform

The installer returns before the platform is ready. On the first start, the deployment installs its modules and loads the MITRE reference data first, and only then starts the platform.

1. Browse to <http://127.0.0.1:3000>. For the first few minutes, the browser may refuse to connect. Wait and reload. To check progress, see [Verify the deployment is healthy](byodt/INSTALLATION.md#verify-the-deployment-is-healthy).
2. The home page loads. A header carries the **New model**, **Open model** and **Browse** buttons. On a fresh install, below it, a **Create your first model** panel offers **New model** and **Import**.

There is no sign-in. A fresh install runs in standalone mode: it is reachable only from this machine, and anyone using this machine has full access to it.

> **Note:** The embedding model keeps downloading in the background. Until it is ready, the class picker shows *Semantic search is unavailable on this deployment — showing name-based matches.* Typing the class name still finds it. The suggestions get better once the model has downloaded.

---

## Draw the model

You draw **Storefront**: a small online store. A customer browses a web app and places orders through an API. The API stores orders in a database. The web app, the API and the database sit inside one company network.

```mermaid
flowchart LR
  Customer[Customer]
  subgraph Net["Company network"]
    Web((Web app))
    API((Orders API))
    DB[(Orders DB)]
  end
  Customer -- Browse --> Web
  Customer -- Order --> API
  Web -- Catalog --> API
  API -- SQL --> DB
```

### Create the model

1. In the left rail, click **Browser**.
2. Click **New** at the right end of the Browser's header, then **Model** in the menu. The model dialog opens on the **General** tab.
3. In **Name**, type `Storefront`.
4. Click **Save and open** in the dialog's title bar. It saves the model and opens the empty canvas. The palette on the right lists **Process**, **Store**, **External Entity** and **Boundary**.

### Add the boundary

1. Drag **Boundary** from the palette onto the canvas. Its properties panel opens on the **General** tab.
2. In the box on the right, type `Network Segment` in **Search classes** and click **Network Segment** in the list.
3. Replace the **Name** with `Company network`, then click **Save**.
4. Drag a corner handle of the boundary to make it big enough for three components.

> **Tip:** **Pick the class first**, then edit the name, then save. If you change the name and then pick a class before saving, the class pick can be lost.

> **Note:** Skip the boundary's **Zoning** tab for this quick start. The report's **Zone rules** tab then has two notes on **Company network** under **Zone settings**: no zone is set, and it holds something valuable (the crown jewel) in a zone that can be reached too easily. That's fine. [Boundary Trust Zones](BOUNDARY_TRUST_ZONES.md) explains zones.

### Add the components

| Name | Palette type | Class | Drop it |
|---|---|---|---|
| **Customer** | External Entity | End User | On the canvas, outside **Company network** |
| **Web app** | Process | Web Server | Inside **Company network** |
| **Orders API** | Process | Application Service | Inside **Company network** |
| **Orders DB** | Store | Relational Database | Inside **Company network** |

For each row:

1. Drag the palette type to where the table says. The properties panel opens.
2. Type the class name in **Search classes** and click the class in the list.
3. Enter the **Name**, then click **Save**.

### Mark the crown jewel

A **crown jewel** is an asset an attacker would most want to reach. Here, that's the database.

1. Select **Orders DB**.
2. On the **General** tab, click **Crown jewel**, under the description.

The node gets a gold outline.

### Connect the data flows

A data flow's direction is the direction the data travels in.

| From | To | Name | Class |
|---|---|---|---|
| Customer | Web app | `Browse` | HTTP/S Request |
| Customer | Orders API | `Order` | API Call |
| Web app | Orders API | `Catalog` | API Call |
| Orders API | Orders DB | `SQL` | Database Query |

For each row:

1. Point at the source component. Small round connection handles appear on its edges.
2. Drag from a handle on the source to a handle on the target, and release. The flow's properties panel opens.
3. Under **Class**, search for the class from the table and click it.
4. Enter the **Name**, then click **Save**.

> **Tip:** Name every flow. A new flow gets a placeholder name such as *New Data Flow*, and the report lists flows by name.

Your model is finished:

![The finished Storefront model in the data flow editor. Customer, outside the boundary on the left, sends "Browse" to Web app and "Order" to Orders API. Inside the Company network boundary, Web app sends "Catalog" to Orders API, and Orders API sends "SQL" to Orders DB, which has the gold outline of a crown jewel.](images/quick-start/model-complete.webp)

---

## Why the model already has findings

You haven't answered any of the classes' questions. That is enough for findings. For most questions, no answer counts as the protection being absent, so the class's rules fire. This is by design: nothing is assumed safe until you say so.

Have a look:

1. Select **Orders API** and open its **Attributes** tab. The table has a row for each category of questions, such as **Authentication & Access** and **Application Security**, with the answers given and how many are **Not answered**.
2. Click **Application Security**. The dialog *Attributes of Orders API* opens at that category, with its questions beside a guide. Most are yes-or-no questions that offer **Yes**, **No** and **Not answered**. **Parameterized Queries Used** is **Not answered**.
3. Click **Cancel** to close the dialog, and open the **Exposures** tab. It shows how many exposures the class derived.

Don't answer anything yet. You come back to this in [Try it: answer the questions](#try-it-answer-the-questions).

---

## Run the Threat Report

1. In the editor, click **Analyses** (the sparkle icon). A dialog titled *Analyses of Storefront* opens.
2. Click **New analysis**, then **Threat Report**.
3. A row appears with the status **Ready**. Click **Run**.
4. The status changes to **Done**. Click **View results**.

The report opens on its **Start here** tab. The first line says how many exposures are open. Expect **67** for this model, **9 critical** and **44 high** among them. Your numbers may differ with the module versions on your deployment.

Below it, **Places to look at first** lists the components to begin with, and says why.

The severity of an exposure comes from its score; [Severity](threat-report/REFERENCE.md#severity) gives the ranges.

---

## Read the first finding

Open the **Exposures** tab and type `Injection (SQLi` in the search field. One exposure is left: **Injection (SQLi / NoSQLi / OS command / LDAP)**. Its details are beside the table:

| The details say | Meaning |
|---|---|
| *Critical · score 9.8* | The severity, and the score it comes from. |
| *over the network* | How an attacker gets to it. |
| *raised by the platform* | A rule of the class raised it. No person added it. |
| *On the component Orders API* | The element it is on. |
| *Lies between the outside and Orders DB* | The Orders API is on the way to your crown jewel. |
| *No control is recorded on it* | The model has no security control on the Orders API. |

![The Exposures tab of the Threat Report, for another model, OrderDesk. Search and filters are at the top. The list is limited to the component Webhook receiver. The first exposure, Injection, critical with score 9.8, is selected. Its details say that the component lies between the outside and Orders database, that no control is recorded on it, what the exposure is, and which two attack techniques it opens the way for. The buttons Add issue, Add risk, Customize, Dispose and Affirm are at the bottom.](images/threat-report/review-6-exposures.webp)

The picture shows the same exposure in another model.

Further down, **Techniques it opens the way for** names two MITRE ATT&CK techniques: *T1059 Command and Scripting Interpreter* and *T1190 Exploit Public-Facing Application*. Click one to read what it is.

### What it means

The application builds queries or shell commands from input it hasn't validated. An attacker can then read or change the stored data, or run commands on the host. Parameterized statements, running commands with an argument array, and server-side allow-list validation defeat it.

### Why it fired

The **Application Service** class raises this finding when any of these is true:

- **Parameterized Queries Used** is not Yes.
- **OS Commands Avoided Or Arg-Array Used** is not Yes.
- **Server-Side Allowlist Validation Applied** is not Yes.
- **Dynamic Query-String Concatenation Used**, **User Input In Shell Command String**, **Validation Is Client-Side Only** or **Denylist Filtering Used** is Yes.

The first three are **Not answered**, so it fires.

### How it reaches your data

Open the **Routes** tab. It says that **Orders DB**, your crown jewel, can be reached from outside in 2 steps. Outside means the model's external entities: here, **Customer**.

The table has one row, for **Customer**. Under **Every route passes**, it names **Orders API**, the element with the injection finding.

Click **All routes between the two**, at the end of the details, to see both routes:

- The shortest route is **Customer → Orders API → Orders DB**.
- The second route also goes through **Web app**.

![The Routes tab of the Threat Report, for another model, OrderDesk, on "To a crown jewel". The line at the top says "Orders database, your crown jewel, can be reached from 3 of 5 external entities, the nearest in 2 steps." The table lists On-call engineer, Payment vendor and Customer, with their steps and the components that every route passes. On-call engineer is selected. Beside the table, its route is drawn on the map, with what every route passes and the shortest route step by step.](images/threat-report/routes.webp)

The picture shows another model.

A route is a chain of the data flows you drew, not an attack. [Following the Routes](threat-report/ROUTES.md) explains how to read it.

---

## Try it: answer the questions

Tell the platform that the Orders API is protected against injection.

1. Go back to the editor: click the diagram icon at the top right of the report. A model you reopen opens in view mode, so click the padlock on the left to edit.
2. Select **Orders API**, open its **Attributes** tab and click **Application Security**. In the dialog, set exactly these three questions to **Yes**:
   - **Parameterized Queries Used**
   - **OS Commands Avoided Or Arg-Array Used**
   - **Server-Side Allowlist Validation Applied**
3. Leave every other question as it is, and click **Save**. You can save with questions left unanswered. The dialog stays open: click **Cancel** to close it.

> **Important:** Some questions in **Application Security** describe a weakness, such as **Denylist Filtering Used**. For those, **Yes** makes the finding fire. Answer only the three above.

The platform evaluates the class again and removes the **Injection** finding.

> **Important:** Here you only claim the protections, to see how answers drive findings. On a real model, answer **Yes** only for a protection you have checked is in place. A **Yes** that isn't true removes the finding from the report, not the risk. For a finding that doesn't apply, record why instead: see [Managing Findings](MANAGING_FINDINGS.md).

The report is a snapshot, so it doesn't change by itself. Open it again (**Analyses**, then **View results**): its header now says **The model changed since**. Click **Recreate**. The report now counts 66 open exposures, 8 of them critical, and the search on the **Exposures** tab no longer finds *Injection (SQLi / NoSQLi / OS command / LDAP)*.

---

## Stop and start the deployment

From the folder you ran the installer in:

```sh
./byodt/byodt down    # stop; everything on disk is kept
./byodt/byodt up      # start again
```

Later starts take well under a minute.

---

## Next steps

- **[Building Your First Model](BUILDING_YOUR_FIRST_MODEL.md)**: a fuller model, with trust zones and issues.
- **[Threat Report guide](threat-report/README.md)** and **[A First Review, Step by Step](threat-report/FIRST_REVIEW.md)**: what each tab tells you, and how a team works with the report.
- **[Following the Routes](threat-report/ROUTES.md)**: routes to your crown jewels.
- **[Managing Findings](MANAGING_FINDINGS.md)**: affirm the findings that are real and dispose of the ones that aren't.
- **[Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md)**: answer attributes and classify the data your components handle.
- **[Installing the BYODt Deployment](byodt/INSTALLATION.md)**: every install option.
- **[Dethereal plugin](dethereal/README.md)**: build models in conversation with Claude Code, Codex or OpenCode, from a repository, or by [interview](dethereal/INTERVIEW.md) with no repository needed.
