---
title: 'Component Configuration Guide'
description: 'Detailed guide on configuring different types of components and their security implications.'
category: 'advanced'
position: 13
navigation: true
tags: ['advanced', 'reference', 'detailed', 'components', 'configuration', 'technical', 'modules']
---

# Component Configuration Guide

*Detailed guide on configuring different types of components and their security implications.*

## Understanding Modules and Classes

Before configuring components, it's important to understand how Dethernety's [module system](UNDERSTANDING_MODULES.md) works:

### Where classes come from

**Modules** provide the component classes, data flow classes, boundary classes, data classes, and security analysis logic you configure against:
- **Installed, not assigned**: the class catalogue is deployment-wide — every class from every module installed on your Dethernety instance is offered to every model
- **Scoped by the element**: what you are actually offered is narrowed by the element you are classifying — a component class written for a **Store** is never offered to a **Process**
- **Security logic travels with the class**: each module carries the policies that turn a class's configured attributes into exposures

The OSS distribution ships six modules. `dethernety-general` contributes the classes you classify elements with, and `dethernety-hidden-edges` adds four data flow classes for recorded inferred attack paths; the other four supply framework data, reporting, coverage facts, and graph queries. Specialized modules add technology-, compliance-, or industry-specific classes. See [Understanding Modules](UNDERSTANDING_MODULES.md) for what each shipped module contributes and how one is built.

### Class Inheritance

**Component Classes** define:
- **Available Attributes**: What configuration options are available
- **Default Values**: Sensible defaults for common configurations  
- **Security Rules**: How the module calculates exposures
- **Validation Logic**: What combinations of settings are valid

## Marking Crown Jewels

A **crown jewel** is a high-value asset — a component holding the data or capability an attacker would most want to reach. Marking a component as a crown jewel tells the analysis to prioritize it: a crown jewel without adequate security controls is surfaced as a highest-priority gap.

### Where to find the crown button

The **Crown jewel** button is on the **General** tab of a component's settings window, under the description.

The button appears **only for components** — Process, Data Store, and External Entity. It does not appear for security boundaries, data flows, or data items, which have no crown-jewel field.

![The settings window of Customer Database on its General tab, with the Crown jewel button under the description switched on. On the canvas behind it, the Customer Database node has a gold outline.](images/first-model/crown-jewel.webp)

### Marking and unmarking a component

1. Open the component's settings window and stay on the **General** tab
2. Click **Crown jewel**, under the description:
   - **Off**: an outlined crown
   - **On**: a filled crown, on a gold tint
3. The change **persists immediately** — there is no separate Save step

Clicking the button again clears the flag and removes the visual treatment.

### What the gold treatment means

When a component is marked as a crown jewel, its node on the canvas receives a **discrete gold treatment** — a soft gold cast and a thin gold edge — so crown jewels stand out at a glance among ordinary components. Toggling the flag off restores the node's normal appearance.

**Note**: The **Crown jewel** button and the AI/classify workflow set the **same** underlying field on a component. Whether a crown jewel is declared during AI scope definition or toggled here by hand, it is the one crown-jewel mark on that component.

## Filling In the Same Connection Answers on Other Flows

Some data flow classes ask how the connection is protected. Flows to the same server often share those answers, so when you save them on one flow, you can fill them in on the others.

1. Open the flow's settings and its **Attributes** tab, and click the category that asks about the connection. In the dialog, change an answer, click **Save**, and close the dialog.
2. If other flows to the same element have no connection answers, an offer appears on the **Attributes** tab, above the table, for example *2 other flows to Ledger have no connection answers: Query, Import. Fill in the same answers?*
3. Click **Fill in** to save the answers on those flows, or **Not now** to leave them as they are.

The line then names the flows that were filled in. It also names any that could not be, and any that someone answered in the meantime, which are left as they are.

- **Which flows are offered.** Only flows whose class asks these questions and that have none of them answered. **Unknown** is an answer, so a flow with **Unknown** is not offered.
- **What is not copied.** An answer that depends on the caller, such as whether it checks the server's certificate. The offer names these questions: answer them on each flow.
- **When it closes.** The offer closes when you select another element. It comes back only after you change a connection answer and save again.

To compare the flows that carry one data item, see [See the flows that carry the item](data-items/HOLDING_DETAILS.md#see-the-flows-that-carry-the-item). To go from a flow's exposure to the question it comes from, see [Findings about a data flow's connection](MANAGING_FINDINGS.md#findings-about-a-data-flows-connection).

## Classifying Data Items

A data item can carry four pieces of classification context — **sensitivity**, **regulatory flags**, **origin**, and the **credential** flag — set on the **General** tab of the Data dialog (open a data item's settings and stay on the **General** tab). Sensitivity and regulatory flags feed security and compliance analysis; origin and the credential flag record who can write the content and whether it is a credential.

### Sensitivity

**Sensitivity** is your own assertion of how confidential the data is, on a four-level scale from lowest to highest:

- **Public**
- **Internal**
- **Confidential**
- **Restricted**

Pick a level from the **Sensitivity** dropdown. Leaving it blank marks the data item **Unclassified** — which is not the same as Public.

### Regulatory flags

**Regulatory flags** record which compliance regimes the data falls under — for example, cardholder data under PCI-DSS or health records under HIPAA. They are kept separate from sensitivity, and a data item can carry several at once.

The **Regulatory flags** field is a free-text tag input: type any label and press Enter to add it, and click a chip's close icon to remove it. The field also **suggests** a recommended set of flags, each shown with the framework it maps to:

| Flag | Framework |
|------|-----------|
| `PCI cardholder` | PCI-DSS |
| `PHI` | HIPAA |
| `GDPR personal` | GDPR |
| `PII` | general |
| `SOX financial` | SOX |
| `CCPA personal` | CCPA |

These are **suggestions, not a closed list** — you can type your own labels for any regime the suggestions don't cover. When you do match a recommended regime, prefer the suggested label exactly as written: flags are matched case-sensitively, so a custom variant like `pci cardholder` will not be picked up by compliance queries that look for `PCI cardholder`.

**Note**: Sensitivity and regulatory flags are the same fields the AI enrichment path populates. Whether you set them here by hand or let the AI workflow classify the data item, they read from one shared list of recommended flags, so the GUI suggestions and the AI output stay aligned.

### Origin

**Origin** is your own assertion of who can write the data item's content. Pick it from the **Origin** dropdown, which lists the levels from most to least trusted, each with a one-line meaning:

| Origin | Meaning |
|--------|---------|
| **Authenticated first party** | Written only by the operator's own authenticated users or systems |
| **Curated internal** | Internal content that passed a review or curation step |
| **Agent relayed** | Produced or forwarded by another agent; at most this trusted |
| **Model generated** | Written by a model and later read as input; at most this trusted |
| **Third party** | Written by a known external party under an agreement |
| **Arbitrary public** | Anyone can write it |
| **Not assessed** | Answered as not established; treated as untrusted |

The last three carry an **untrusted** chip in the list. Choose the **least-trusted** source of what the item holds: if any part of it comes from somewhere anyone can write, the item is **Arbitrary public**. Leaving the field blank shows **Unclassified** — nobody has answered yet, which is not the same as **Not assessed**. To clear a value, use the field's clear icon. For the full vocabulary, see the [canonical data-origin and credential vocabulary](../architecture/dethereal/THREAT_MODELING_WORKFLOW.md#canonical-data-origin-and-credential-vocabulary).

### Credential

The **Credential** dropdown records whether the data item is a credential — a password, token, key, secret, or certificate. Pick **Yes — a credential** or **No**; leaving it blank shows **Unknown**. **No** is a real answer and is kept as such.

**Note**: Origin and the credential flag are the same fields the AI enrichment path asks about. The AI workflow proposes them for you to confirm and never sets either on its own.

## How an Element Gets Its Class

Every element in a model — component, data flow, security boundary, and data item — is classified the same way: you **pick a class** from the catalogue your installed modules provide. You do not author classes in the model editor. If nothing in the catalogue fits, the answer is a module that supplies a class that does — see [Understanding Modules](UNDERSTANDING_MODULES.md).

### Where the class picker lives

| Element | Where the picker appears |
|---------|--------------------------|
| Component (Process, Store, External Entity) | **General** tab of the settings window, right-hand column |
| Security boundary | **General** tab of the settings window, right-hand column |
| Data flow | **General** tab of the settings window, right-hand column |
| Data item | **General** tab of the **Data** dialog, right-hand column |

Open a component, boundary, or data flow's settings window by double-clicking the node or the flow arrow on the canvas. The picker is a box. For components and boundaries, two buttons over it, **Class** and **Model**, choose what defines the element: with **Model**, the box holds [the model the element represents](#representing-a-model) instead. Switching between the two changes nothing until you pick something.

A node with no class and no model carries a warning marker on the canvas — hover it for *No class assigned. Open Settings to assign one.*

### Picking a class

1. **Open the search.** Without a class, the box shows a **Search classes** field with a list under it. If the element has a class, click **Change** at the foot of the box. **Keep the class**, or Esc in an empty search, goes back.
2. **Take a suggestion, or search.** While the search is empty, the list offers **Suggested for this element**, which follows the name and description as you type them, and **Recently used in this model**. When nothing suits the element, it lists **Classes of this type**. Type into the search to look through the catalogue: classes with a matching name come first, then **Similar** ones. Click a class to pick it.
3. **Or browse the whole catalogue.** Click **Browse all classes** at the foot of the box. A dialog titled **Choose a class** and the element's name opens, with what you typed already in its search. The search reads the name, category, module and description of every class. Narrow the list with the **Category** and **Module** filters: you can type into each, and tick several values. Click a row to read its description beside the list, then click **Select** — or double-click the row, or press Enter in the search.

   ![The Choose a class dialog of Web Server. On the left are the search field, the Category and Module filters, and the list of 16 classes, each with its category and module; Web Server is marked Current, and Reverse Proxy / WAF Appliance is selected. Its description is on the right. Cancel and Select are at the bottom right.](images/element-settings/class-chooser.webp)

   Under the matches, **Similar** lists up to ten more classes with a name like what you typed or, where the deployment has an embedding backend, a meaning like it.
4. **Confirm the change.** If the element already has a class (or represents a model), a confirmation appears first: *Changing the class will clear this element's attributes. Threats and exposures will be recomputed on the next analysis run.* When you also have unsaved name or description edits, it offers **Commit & change** and **Discard & change** alongside **Cancel**. An element with no class and no model yet is bound immediately, with no confirmation.
5. **Check the result.** The box shows the class's name, its category and module, and its description. The **Attributes** tab lists the categories of that class's questions: click one to answer them. The class's policies evaluate the answers you save (see [The element settings window → Attributes](ELEMENT_SETTINGS.md#attributes)).

### What the picker offers you

- **Component classes are type-scoped.** Every component class is written for exactly one type, so a class written for a **Store** is never offered to a **Process** — not in the suggestions, not in the search results, not in the **Choose a class** dialog. If a class you expect is missing, check the component's type first.
- **Suggestions read the element's name and description.** Write a real description before picking. With the description empty the picker says *Add a description to the element to get better suggestions.* and matches on the name alone. Once you type, only what you type is searched for.
- **Semantic matching needs an embedding backend.** On a deployment without one the picker says *Semantic search is unavailable on this deployment — showing name-based matches* and keeps working on names and descriptions.
- **Every row names its source.** Rows in the box and in the dialog are subtitled with the class's category and the module that provides it, so you can always tell where a class came from.

### Replacing and removing a class

Click **Change** and pick a different class at any time — the new pick replaces the old one, through the same confirmation as above.

To leave a component, boundary, or data flow unclassified, click **Remove** at the foot of the box. A data item's class can be changed, but not removed. Removing asks first: *Removing the class will delete its auto-generated exposures and clear this element's attributes. Exposures you created yourself are kept.*

If a module upgrade withdraws a class that is still in use, the element keeps pointing at it and the picker flags the break: over the search it shows **Unknown class** with a **retired** chip and the prompt *Pick a replacement.* Choose a live class to repair the binding.

### Representing a model

A component or a boundary can stand for another threat model instead of having a class. Use it to draw a large system as linked models.

1. Click **Model** over the box, then **Choose a model**.
2. The dialog lists all models from every folder, by name. Type in **Search name or folder**, or choose a **Folder**, to narrow the list.
3. Select a model to see its folder, its unfinished issues and open risks, and its description on the right, then click **Select**. The model you are editing is marked **This model** and can't be chosen; the one the element represents already is marked **Current**.

The box then shows the model's name and description, with three buttons at its foot:

- **Open** opens the model.
- **Change** picks another one.
- **Remove** takes the link away. The model itself is kept.

An element has a class or a model, never both. The first one you give it applies at once. Replacing or removing one asks first. When a model takes the place of a class, the class goes with its auto-generated exposures and the element's attributes; exposures you created yourself are kept.

### One class per element, several per control

An element carries **one** class at a time, which is why a pick is always a replacement and the dialog closes as soon as you select. Controls work differently: a control binds **several** control classes at once, so the same dialog, titled **Add classes**, stays open for repeat picks and marks the classes the control already has as **Added**. See [Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md).

## Answering Yes-or-No Attributes

In an attributes form — of a component, boundary, data flow, data item, control class, or issue — a yes/no attribute is a three-way choice: **Yes**, **No**, or **Not answered**.

- Click **Yes** or **No** to answer.
- To take an answer back, click **Not answered**. Saving then removes the stored answer; it is not kept as **No**.
- The same goes for other attributes: emptying a text field, clearing a choice, or removing an item from a list removes it when you save.

**Not answered is not the same as No.** Some policies treat a missing answer as a reason to raise a finding, so setting an attribute back to **Not answered** can change the analysis — just as an attribute you never answered always could.

## Operation & version

Once a component or a security boundary has a class, its attributes have a category the platform adds, whichever module the class comes from: **Operation & version** on a component, **Operation** on a boundary. It records who runs the element and which software it is. Click its row on the **Attributes** tab to fill it in. The **Guide** beside the fields explains each of them.

The category is missing where the class's attributes are not split into categories, for example when a read-only notice stands in place of them.

- Every field is optional. Clearing a field removes its value when you save, as with any attribute.
- The values belong to the element's class binding: replacing or removing the class clears them, together with the class's other attributes.
- The class's policies do not read these fields, so filling them in does not change the exposures the class raises.

**Exposures on a vendor-run element stay listed as pending.** An exposure nobody has reviewed stays [**Pending**](MANAGING_FINDINGS.md#the-finding-lifecycle) on the **Exposures** tab, and in the tab's count. Declaring who runs an element does not judge whose exposure it is.

A threat report freezes who runs each element when it is generated: see [Reading the Report](threat-report/READING_THE_REPORT.md#who-runs-an-element).

### Operated by

Choose **You (your organisation)** or **A vendor**. Nothing is preselected.

- **On a component**, it says who builds or runs the element's own software. Choose **A vendor** when a vendor builds and runs it and you hold only the settings it offers you, as with a hosted service you configure. Choose **You (your organisation)** when you build or run it, including when you build it on a vendor's platform.
- **On a security boundary**, it says who runs the execution environment — the hosts, the hypervisors or the platform runtime — of what is drawn directly inside it.

The two answers are separate: a boundary's answer is about the environment, a component's about its own software. Set each one on its own element.

### Drawing elements in the boundary that runs them

Draw each element **directly** inside the boundary that runs its execution environment, and set that boundary's **Operated by**. Only the boundary an element is drawn directly in speaks for its environment. The canvas itself, the **Default Boundary**, does not: an element drawn straight on the canvas has no boundary that says who runs its environment.

| What you model | The element's **Operated by** | The boundary it is drawn in |
|----------------|-------------------------------|-----------------------------|
| Your own application, running in your account at a cloud provider | **You (your organisation)** | A boundary for the provider's account, **Operated by** set to **A vendor** |
| A managed database service you configure | **A vendor** | The vendor's boundary, **Operated by** set to **A vendor** |
| A function or app you build on a vendor's platform | **You (your organisation)** | The vendor's boundary, **Operated by** set to **A vendor** |
| An application you run on your own servers | **You (your organisation)** | A boundary for your data centre, **Operated by** set to **You (your organisation)** |

### Product

The vendor and product name of the element's software or service, for example *PostgreSQL* or the name of the hosted service you use. Free text, up to 200 characters. Read it from the container image or package name, the deployment manifest, or the contract.

### Version

**Components only.** The version of the software you run, up to 64 characters. Read the exact version from the image tag, the lockfile or package manifest, the Helm chart's `appVersion`, or the Terraform lock file. A floating tag such as `latest`, or a version range, is not a version: record the version it resolves to.

The version is not asked for an element a vendor operates: while **Operated by** is **A vendor**, the **Version** field is hidden.

## Component Types Overview

Dethernety supports several component types, each with specific configuration options and security considerations:

### Process Components
- **Web Applications**: Frontend interfaces, APIs, microservices
- **Application Servers**: Business logic, middleware, backend services
- **System Services**: Operating system services, background processes

### Data Store Components
- **Databases**: SQL, NoSQL, graph databases
- **File Systems**: Local storage, network shares, cloud storage
- **Caches**: In-memory stores, distributed caches

### External Entities
- **Users**: End users, administrators, service accounts
- **Third-party Services**: APIs, SaaS platforms, partners
- **Systems**: External applications, legacy systems

## Process Components

### Web Applications

Web applications are the most common entry points into systems and require careful configuration.

#### Basic Configuration

**Component Properties (before class assignment):**
- **Name**: Descriptive name (e.g., "Customer Portal Web App")
- **Description**: Brief explanation of component purpose

**Configuration Type Selection:**
Components can be configured in two ways:

**Option 1: Class Assignment**
1. On the **General** tab of the component's settings window, keep **Class** selected over the box
2. Pick a component class from the catalogue your installed modules provide (e.g., "Web Server", "Relational Database") — the full workflow is in [How an Element Gets Its Class](#how-an-element-gets-its-class)

**Note**: The classes offered for a component are narrowed by the component's own type. Every component class is written for exactly one type, so a class written for a **Store** is never offered to a **Process** component: not in the suggestions, not in the search results, not in the **Choose a class** dialog, and not in the recently used list. If you don't see a class you expect, check whether it was written for this component's type (**Process**, **Store**, or **External Entity**), then whether the module that provides it is installed on your instance. A class written for a different type cannot be used on this component — choose one that matches its type instead.

**Option 2: Model Reference**
1. On the same tab, click **Model** over the box
2. Click **Choose a model** and select the model this component represents — see [Representing a model](#representing-a-model)

**Important**: Replacing a class with a model, or a model with a class, **clears the element's attributes and its auto-generated exposures**. Exposures you created yourself are kept.


#### Security Configuration (after class assignment or model reference)

**Class Assignment**: The component inherits the class's configuration template and available attributes
**Model Reference**: The component inherits properties and security characteristics from the referenced model

**Authentication Settings:**

```
Authentication Type: [Session-based | JWT | OAuth 2.0 | SAML]
Multi-Factor Authentication: [Enabled | Disabled]
Password Policy: [Strong | Medium | Weak | Custom]
Session Management: [Secure | Standard | Custom]
```

**Example - E-commerce Web App:**
- **Authentication**: Session-based with MFA for admin accounts
- **Password Policy**: Minimum 12 characters, complexity requirements
- **Session Timeout**: 30 minutes for regular users, 15 minutes for admins
- **Cookie Settings**: Secure, HttpOnly, SameSite=Strict

**Network Security:**

```
CORS Policy: [Restrictive | Permissive | Custom]
Rate Limiting: [Enabled | Disabled]
```

How a connection is encrypted belongs to the data flow that makes it, not to the web application. In the attributes of an **HTTP/S Request** flow, answer **Encryption in transit** first. **Optional** or **Required** opens the other questions: **Minimum version**, **Key exchange**, **Server certificate**, **Mutual TLS** and **HSTS**. **Ciphers** opens for any minimum version but TLS 1.3. To reuse the answers, see [Filling In the Same Connection Answers on Other Flows](#filling-in-the-same-connection-answers-on-other-flows).

**Input Handling:**

```
Input Validation: [Enabled | Partial | Disabled]
Sanitization: [Automatic | Manual | None]
File Upload Security: [Restricted | Standard | Permissive]
Content Security Policy: [Strict | Moderate | Disabled]
```

#### Advanced Configuration

**Security Headers:**
Enable these security headers for web applications:
- **HSTS**: Force HTTPS connections. Record it on the **HTTP/S Request** flow, not on the component
- **X-Frame-Options**: Prevent clickjacking
- **X-Content-Type-Options**: Prevent MIME sniffing
- **Referrer-Policy**: Control referrer information
- **Permissions-Policy**: Restrict browser features

**Error Handling:**
- **Error Messages**: Generic (recommended) vs. Detailed
- **Stack Traces**: Hidden in production
- **Logging Level**: ERROR and above in production

#### Understanding Security Exposures

**How Dethernety Determines Security Exposures**

After configuring component attributes, the **Dethernety General** module (`dethernety-general`) uses OPA/Rego policies to analyze your configuration and identify potential security exposures.

**Exposure Calculation Process:**

1. **Policy Evaluation**: The module evaluates component attributes against OPA/Rego policies
2. **Exposure Generation**: Applicable exposures are identified based on configuration weaknesses
3. **MITRE ATT&CK Mapping**: Each exposure includes direct links to attack techniques
4. **Real-Time Updates**: Exposures recalculate immediately when attributes change
5. **Display in UI**: Results appear in the "Exposures" section of the settings dialog

**Example: Web Server Exposure Analysis**

Consider a component with the **Web Server** class and these answers among its attributes:
```
Request Body Size Capped: No
Connection / Request Timeouts Hardened: Yes
Per-IP Rate / Connection Limit Set: No
Access and Error Logging Enabled: Yes
Logs Forwarded to SIEM: No
```

**Generated Exposures:**

These answers raise two exposures. Their definitions in the class's policy, shortened:

```rego
_request_handling_denial_of_service_def := {
    "name": "Request-handling denial of service",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {"label": "MitreAttackTechnique", "property": "attack_id", "value": "T1499.002"}  # Service Exhaustion Flood
    ]
}

_inadequate_access_error_logging_def := {
    "name": "Inadequate access/error logging",
    "criticality": "medium",
    "score": 5.3,
    "exploited_by": [
        {"label": "MitreAttackTechnique", "property": "attack_id", "value": "T1685"},  # Disable or Modify Tools
        {"label": "MitreAttackTechnique", "property": "attack_id", "value": "T1070"}  # Indicator Removal
    ]
}
```

**Multi-Condition Exposure Logic:**

Different answers can raise the same exposure. Any one of these three is enough for *Request-handling denial of service*:

```rego
request_handling_denial_of_service[_request_handling_denial_of_service_def] if {
    not input.request_body_size_capped
}

request_handling_denial_of_service[_request_handling_denial_of_service_def] if {
    not input.slowloris_timeouts_configured  # Connection / Request Timeouts Hardened
}

request_handling_denial_of_service[_request_handling_denial_of_service_def] if {
    not input.request_rate_limiting_enabled  # Per-IP Rate / Connection Limit Set
}

exposures contains _request_handling_denial_of_service_def if {
    count(request_handling_denial_of_service) > 0
}
```

Here, `not` is true for **No** and for a question that is not answered.

**Viewing and Understanding Exposures:**

**In the Component Settings Dialog:**
1. Configure your component attributes
2. Navigate to the **"Exposures"** tab
3. Review automatically calculated exposures
4. Each exposure shows:
   - **Name and Description**: What the security issue is
   - **Criticality Level**: Risk assessment (high, medium, low)
   - **Attack Techniques**: MITRE ATT&CK techniques that can exploit this exposure
   - **Recommendations**: Suggested configuration changes

**Dynamic Exposure Updates:**

Exposures are worked out again each time you save the attributes:

```
Example Improvement Sequence:
1. Per-IP Rate / Connection Limit Set: No → Yes
   └── "Request-handling denial of service" stays: the request body size is still not capped

2. Request Body Size Capped: No → Yes
   └── Removes "Request-handling denial of service"

3. Logs Forwarded to SIEM: No → Yes
   └── Removes "Inadequate access/error logging"
```

**Exposure-to-Graph Integration:**

Each calculated exposure is stored in the graph database with complete MITRE ATT&CK relationships:

```cypher
// Component exposures in the graph
(WebServer:Component {
  name: "Web server"
})-[:HAS_EXPOSURE]->(DenialOfService:Exposure {
  name: "Request-handling denial of service",
  criticality: "high"
})

// Direct link to the attack technique
(DenialOfService)-[:EXPLOITED_BY]->(Technique:MitreAttackTechnique {
  attack_id: "T1499.002",
  name: "Service Exhaustion Flood"
})
```

**Exposures About Encryption:**

An exposure appears on the element whose questions raise it. A web connection without encryption is therefore an exposure of the data flow, *Cleartext connection*, and not of the web server. See [Findings about a data flow's connection](MANAGING_FINDINGS.md#findings-about-a-data-flows-connection).

**Module-Specific Exposure Types:**

Different modules generate different types of exposures:

- **Web Application Modules**: Focus on web-specific vulnerabilities (XSS, CSRF, injection)
- **Database Modules**: Emphasize data protection and access control exposures
- **Network Modules**: Highlight network security and segmentation issues
- **Cloud Modules**: Address cloud-specific misconfigurations and service exposures

**Best Practices for Configuration:**

1. **Start with Secure Defaults**: Choose secure configuration options initially
2. **Monitor Exposure Changes**: Watch how different settings affect exposures
3. **Address High-Criticality First**: Focus on high and critical exposures immediately
4. **Understand MITRE Mappings**: Learn what attack techniques your exposures enable
5. **Iterative Improvement**: Make incremental configuration improvements and observe exposure changes

### APIs and Services

API components handle business logic and data processing between different system layers.

#### Basic Configuration

**API Properties:**
- **API Type**: REST, GraphQL, gRPC, SOAP
- **Documentation**: OpenAPI, schema definitions
- **Versioning Strategy**: URL path, header, query parameter

Whether a connection to the API is encrypted, and whether it uses mutual TLS, is asked on the data flow that makes it, for example an **API Call** flow.

#### Security Configuration

**Authentication and Authorization:**

```
Authentication Method: [API Keys | JWT | OAuth 2.0]
Authorization Model: [RBAC | ABAC | Custom]
Token Validation: [Local | Remote | Cached]
Scope Management: [Granular | Coarse | None]
```

**Example - Payment API:**
- **Authentication**: OAuth 2.0 with client credentials
- **Authorization**: Role-based access control (RBAC)
- **Scopes**: `payment:read`, `payment:write`, `payment:refund`
- **Token Lifetime**: 1 hour with refresh capability

**API Security:**

```
Rate Limiting: [Per IP | Per User | Per API Key]
Request Size Limits: [MB]
Response Filtering: [Enabled | Disabled]
CORS Configuration: [Specific origins | Wildcard | Disabled]
```

**Data Validation:**

```
Input Schema Validation: [Strict | Permissive | Disabled]
Output Schema Validation: [Enabled | Disabled]
Parameter Sanitization: [Automatic | Manual]
SQL Injection Protection: [Enabled | Disabled]
```

## Data Store Components

### Databases

Database components store and process sensitive information, making them critical security targets.

#### Basic Configuration

**Component Properties (before class assignment):**
- **Name**: Descriptive database name (e.g., "User Database")
- **Description**: Purpose and data types stored

**Class Assignment:**
1. Pick a store class from the catalogue your installed modules provide (e.g., "Relational Database", "Object Storage") — the full workflow is in [How an Element Gets Its Class](#how-an-element-gets-its-class)
2. The class determines available configuration attributes

**Database Properties (after class assignment):**
- **Database Type**: Inherited from class (PostgreSQL, MySQL, MongoDB, etc.)
- **Version**: Specific version number
- **Deployment Mode**: Standalone, cluster, managed service
- **Data Classification**: Public, Internal, Confidential, Restricted

#### Security Configuration

**Access Control:**

```
Authentication Method: [Username/Password | Certificate | IAM | LDAP]
Network Access: [Local only | Private network | Public with restrictions]
Connection Pooling: [Enabled | Disabled]
Maximum Connections: [Number]
```

How a connection to the database is encrypted is asked on the data flow that makes it, for example a **Database Query** flow.

**Example - User Database:**
- **Authentication**: Username/password with rotation policy
- **Network**: Private network only, no public access
- **Connection Pool**: Maximum 20 connections, 5-minute timeout
- **On each data flow to it**: **Encryption in transit** is **Required**, **Minimum version** is **TLS 1.3**
- **On the holding of each data item it keeps**: **Encryption at rest** is **Storage level (disk, TDE, SSE)**, **Backups** is **Encrypted**

**Data Protection:**

The **Relational Database** class asks who controls the key that encrypts the store, and how backups are protected from loss and misuse:

```
Key control: [Customer-managed (your own key, named by its full ID or held by you) |
              Customer-managed, named by an alias | Provider-managed (default key) |
              Not encrypted by this service | Unknown]
Point-in-Time Recovery Enabled: [Yes | No | Not answered]
Backup Access Restricted: [Yes | No | Not answered]
Backup Immutability Enabled: [Yes | No | Not answered]
```

How the stored data is encrypted is asked for each data item the database keeps, because two items in one database can be protected differently. Attach the item to the database, then answer **Encryption at rest** on its holding, and **Key protection**, **Key location** and **Backups** where they are asked. You reach the holding from the database's **Data** tab or from **Data holdings**: see [Record holding details for an element](data-items/HOLDING_DETAILS.md) and [Review and set holdings across the model](data-items/DATA_HOLDINGS.md).

**Audit and Monitoring:**

```
Query Logging: [All | DDL only | Failed attempts | Disabled]
Access Logging: [Enabled | Disabled]
Performance Monitoring: [Enabled | Disabled]
Alert Thresholds: [Custom settings]
```

#### Database-Specific Configurations

**PostgreSQL Security:**
- **SSL Mode**: `verify-full` on the clients, so that they check the server's certificate. Record it on the **Database Query** flow, as **Server certificate**
- **Row Level Security**: Enable for multi-tenant applications
- **Connection Limits**: Set `max_connections` appropriately
- **Logging**: Enable `log_statement = 'all'` for audit requirements

**MongoDB Security:**
- **Authentication**: Enable `--auth` flag
- **Authorization**: Use role-based access control
- **Network Binding**: Bind to specific interfaces, not `0.0.0.0`
- **Journaling**: Enable for data durability

### File Systems

File system components handle document storage, uploads, and file processing.

#### Basic Configuration

**Storage Properties:**
- **Storage Type**: Local file system, NFS, cloud storage
- **Access Method**: Direct access, API-based, mounted
- **Capacity**: Storage limits and quotas
- **Retention Policy**: Data lifecycle management

#### Security Configuration

**Access Control:**

```
File Permissions: [Restrictive (644/755) | Standard (664/775) | Permissive]
Directory Structure: [Controlled | Open]
User Access: [Service account only | Multiple users | Public]
```

The **File Storage / Shared Volume** class asks how its file-sharing protocols are protected, for example **SMB Signing Required**. How the traffic to a share is encrypted is asked on the data flow, for example a **File Share Access** flow. How the stored files are encrypted is asked on the holding of each data item, as for [databases](#databases).

**File Upload Security:**

```
File Type Restrictions: [Whitelist | Blacklist | None]
File Size Limits: [MB per file]
Virus Scanning: [Enabled | Disabled]
Content Inspection: [Deep scan | Basic | None]
Upload Quarantine: [Enabled | Disabled]
```

### Caches and Session Stores

Cache components improve performance but can expose sensitive data if misconfigured.

#### Basic Configuration

**Cache Properties:**
- **Cache Type**: Redis, Memcached, in-memory, distributed
- **Cache Size**: Memory allocation limits
- **Eviction Policy**: LRU, LFU, TTL-based
- **Persistence**: Disk backup, cluster replication

#### Security Configuration

**Access Control:**

```
Authentication: [Password | Certificate | None]
Network Binding: [Localhost | Private network | Public]
```

As for [databases](#databases), the encryption of a connection is asked on the data flow, and the encryption of a stored copy on the holding of the data item.

**Cache Security:**

```
Data Classification: [Sensitive | Non-sensitive | Mixed]
TTL Settings: [Short-lived | Standard | Long-lived]
Key Naming Strategy: [Predictable | Random | Hashed]
Access Patterns: [Read-heavy | Write-heavy | Balanced]
```

## External Entity Configuration

### User Entities

User entities represent different types of users accessing your system.

#### User Types

**End Users (Customers):**
- **Trust Level**: Untrusted
- **Access Method**: Web interface, mobile app
- **Authentication**: Standard login, social login, guest access
- **Data Access**: Personal data only

**Internal Users (Employees):**
- **Trust Level**: Trusted (with verification)
- **Access Method**: Internal systems, VPN
- **Authentication**: Corporate SSO, multi-factor authentication
- **Data Access**: Role-based access to business data

**Administrators:**
- **Trust Level**: Highly trusted
- **Access Method**: Secure administrative interfaces
- **Authentication**: Strong MFA, privileged access management
- **Data Access**: System-wide access with audit logging

**Service Accounts:**
- **Trust Level**: System-level trust
- **Access Method**: API keys, certificates
- **Authentication**: Non-interactive authentication
- **Data Access**: Specific service permissions

### Third-Party Services

External service entities represent integrations with external systems.

#### Service Configuration

**Service Properties:**
- **Provider**: Company/organization name
- **Service Type**: SaaS, API, data feed, infrastructure
- **Contract Type**: Paid subscription, free tier, partnership
- **Data Sharing Agreement**: Specific terms and conditions

**Security Assessment:**

```
Security Certification: [SOC 2 | ISO 27001 | PCI DSS | Custom]
Data Location: [US | EU | Global | Unknown]
Incident Response: [24/7 | Business hours | Limited]
```

Record how the connection to the service is encrypted on the data flow. If the service keeps a copy of a data item, you can record how that copy is encrypted on the item's holding.

**Example - Payment Gateway:**
- **Provider**: Stripe, PayPal, Square
- **Certification**: PCI DSS Level 1
- **Data Location**: US and EU (data residency compliance)
- **SLA**: 99.9% uptime, 24/7 support

## Best Practices by Component Type

### Web Applications
1. **Always use HTTPS** in production environments, and record it on the data flows to the application
2. **Implement input validation** for all user inputs
3. **Use security headers** to prevent common web attacks
4. **Enable proper session management** with secure cookies
5. **Implement rate limiting** to prevent abuse

### Databases
1. **Use encrypted connections** (TLS 1.2+) for all database communications, and record them on the data flows to the database
2. **Enable encryption at rest** for sensitive data, and record it on the holding of each data item the database keeps
3. **Implement proper backup encryption** and secure storage: record the encryption on the holding, under **Backups**, and the access to backups on the database
4. **Use connection pooling** to manage database resources
5. **Enable audit logging** for compliance requirements

### APIs
1. **Implement proper authentication and authorization** for all endpoints
2. **Use API gateways** for centralized security controls
3. **Validate all input data** against defined schemas
4. **Implement rate limiting** per client/user
5. **Log all API access** for monitoring and auditing

### File Storage
1. **Restrict file types** to only necessary formats
2. **Implement virus scanning** for all uploads
3. **Use appropriate file permissions** (principle of least privilege)
4. **Enable file integrity monitoring** for critical files
5. **Implement secure deletion** for sensitive files

### Caches
1. **Encrypt sensitive cached data** in transit and at rest, and record it on the data flows to the cache and on the holding of each data item it keeps
2. **Use appropriate TTL values** to minimize data exposure
3. **Implement cache invalidation** strategies
4. **Monitor cache hit rates** and performance
5. **Secure cache network access** (private networks only)

## Data Item Management

### Understanding Data Items

Data items represent the specific types of data that flow through, are processed by, or are stored within your system. Unlike components, which represent system elements, data items represent the information assets that need protection.

A data item belongs to the model, and you attach it to any element that handles it:
- **Processes**: Data processed, transformed, or validated
- **External Entities**: Data sent to or received from external parties
- **Data Stores**: Data persisted, cached, or archived
- **Security Boundaries**: Data associated with the boundary as a whole
- **Data Flows**: Data transmitted between components

Because a data item is one object in the model, the same item can be attached to many elements, and an edit to it shows everywhere it is attached.

### Working with Data Items

Adding, attaching, editing and deleting data items, and the holding details a module can ask for, have a guide of their own: [Data Items](data-items/README.md).

| Task | Page |
|------|------|
| Create a data item, attach it to an element, or detach it | [Add and attach data items](data-items/ATTACHING_DATA_ITEMS.md) |
| Open a data item, change its details or class, assign controls, delete it | [Edit, classify and delete a data item](data-items/EDITING_DATA_ITEMS.md) |
| Record how an element holds each item, when a module asks | [Record holding details for an element](data-items/HOLDING_DETAILS.md) |
| Review and set holding details across the whole model | [Review and set holdings across the model](data-items/DATA_HOLDINGS.md) |

The rest of this section covers what a data item's class means for it.

### Data Classes

A data item takes a single **data class**, picked from the catalogue your installed modules provide. The shipped **Dethernety General** module provides these:

```
Available Classes:
├── Authentication Tokens
├── Business Records
├── Customer & Personal Data
├── Local Account Credential
├── Security Logs
├── System Configuration
├── Token-Signing Key
├── User Credentials
├── User Input
└── Web Application Validation Key
```

Search, browse, and confirmation work the same as for every other element — see [How an Element Gets Its Class](#how-an-element-gets-its-class). If none of the available classes describes your data, the class you need has to come from a module: see [Understanding Modules](UNDERSTANDING_MODULES.md).

### Configuring Data Attributes and Exposures

Once the data item is saved and has a class, the **Attributes** tab lists the categories of that class's questions. Click one to open the [attributes dialog](ELEMENT_SETTINGS.md#attributes) and answer them. The attributes come from the class, so they differ from class to class. For example, the **Customer & Personal Data** class asks, among others:

```
Least Privilege Access Enforced: [Yes | No | Not answered]
Shared Admin Accounts: [Yes | No | Not answered]
Row Or Column Level Restriction: [Yes | No | Not answered]
Retention Schedule Enforced: [Yes | No | Not answered]
Secure Deletion Or Crypto-Shred: [Yes | No | Not answered]
Soft Delete Leaves Recoverable PII: [Yes | No | Not answered]
```

When you save the attributes, the class's OPA/Rego policies evaluate them, and the resulting exposures appear on the dialog's **Exposures** tab — the same mechanism as for components (see [Understanding Security Exposures](#understanding-security-exposures)). Two policies from the **Customer & Personal Data** class, shortened:

```rego
# Over-broad access to PII stores
_over_broad_access_to_pii_stores_def := {
    "name": "Over-broad access to PII stores",
    "criticality": "high",
    "exploited_by": [
        {"label": "MitreAttackTechnique", "property": "attack_id", "value": "T1213.006"}  # Databases
    ]
}

over_broad_access_to_pii_stores[_over_broad_access_to_pii_stores_def] if {
    not input.least_privilege_access_enforced
}

over_broad_access_to_pii_stores[_over_broad_access_to_pii_stores_def] if {
    input.shared_admin_accounts == true
}

exposures contains _over_broad_access_to_pii_stores_def if {
    count(over_broad_access_to_pii_stores) > 0
}

# Indefinite retention and unsafe deletion
_indefinite_retention_and_unsafe_deletion_def := {
    "name": "Indefinite retention and unsafe deletion",
    "criticality": "medium",
    "exploited_by": []
}

indefinite_retention_and_unsafe_deletion[_indefinite_retention_and_unsafe_deletion_def] if {
    not input.retention_schedule_enforced
}

indefinite_retention_and_unsafe_deletion[_indefinite_retention_and_unsafe_deletion_def] if {
    input.soft_delete_leaves_recoverable_pii == true
}

exposures contains _indefinite_retention_and_unsafe_deletion_def if {
    count(indefinite_retention_and_unsafe_deletion) > 0
}
```

These policies read only the attributes of the data item they belong to, and the element's own policies do not read them.

**Findings about stored copies appear on the element that keeps the item.** A **Dethernety General** data class also judges each copy of the item, from the answers on its holding: **Encryption at rest**, **Key protection**, **Key location** and **Backups**. For example, a **Customer & Personal Data** item kept in a database with **Encryption at rest** set to **None** raises *Readable from stolen media* (high) on the database, not on the item. Attaching an item can therefore add exposures to the element. A store or boundary shows *Stored copy answers not recorded* (low) until the questions are answered; on a process or an external entity they are optional. See [Findings about held data](MANAGING_FINDINGS.md#findings-about-held-data).

### Where Data Items Show Up in Analysis

Attaching data items records which elements handle which data. The [Threat Report](threat-report/README.md) reads this: an element's profile lists the **data handled** by that element, with each item's sensitivity and its own exposure counts — see [Working with Findings](threat-report/WORKING_WITH_FINDINGS.md). Keep attachments accurate so that view reflects how your system actually handles its data.

### Best Practices for Data Item Management

**Classification:**
1. **Set sensitivity and regulatory flags** on every data item — see [Classifying Data Items](#classifying-data-items)
2. **Use consistent terminology**: Keep one classification scheme across your models, and prefer the suggested regulatory flag labels
3. **Review periodically**: Reassess classifications as the system changes

**Attachment:**
1. **Full coverage**: Attach every relevant data item to the elements that handle it. A stored copy that is not attached is not assessed
2. **Accuracy**: Attachments should reflect how data is actually handled
3. **Flow consistency**: Data on a component should match the data on the flows that reach it — the **Related** view helps you check

**Attributes:**
1. **Answer the class's attributes**: Unanswered attributes can raise exposures, so fill in what you know — see [Answering Yes-or-No Attributes](#answering-yes-or-no-attributes)
2. **Least privilege and defence in depth**: Record the access restrictions and layered protections that actually apply to sensitive data

---

**Next Steps:**
- **[Security Analysis Workflow](SECURITY_ANALYSIS_WORKFLOW.md)**: Analyze your configured components
- **[Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md)**: Implement protective measures
- **[Understanding Modules](UNDERSTANDING_MODULES.md)**: Learn about Data Classes and policy evaluation
