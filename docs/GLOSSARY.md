# Glossary

Domain terminology used throughout the Dethernety platform and documentation.

---

## Core modeling

**Compliance Driver** -- A regulatory or standards framework that scopes a model (e.g., `PCI-DSS`, `SOC2`, `ISO 27001`, `HIPAA`, `GDPR`). A model-level, free-text list set via the combobox on the General tab of the Model dialog, or during the AI scope-definition workflow. Distinct from a data item's [Regulatory Flag](#): compliance drivers declare the obligations the whole model is built against and steer the depth of AI enrichment prompts (D52 tiers); regulatory flags label individual data items. The set is extensible — any value is allowed — but a recommended set is suggested.

**Component** -- A system element in a threat model: server, service, database, user, external system, etc. Components are nodes in the graph. Each component has a class that determines its attributes and behavior.

**Connection Answers** -- A data flow's answers to the questions its class asks about how the connection is protected. They are class attributes, edited on the flow's **Attributes** tab; the class's layout marks which questions they are. The editor offers them to the other flows to the same server, and lists them under each holding of a data item the flow carries. See [Filling in the same connection answers on other flows](user/COMPONENT_CONFIGURATION_GUIDE.md#filling-in-the-same-connection-answers-on-other-flows), and for module authors, [Connection questions of a data flow class](architecture/modules/DEVELOPMENT_GUIDE.md#connection-questions-of-a-data-flow-class).

**Credential Flag** -- A data item's author-asserted answer to whether it is a credential (password, token, key, secret, certificate). Three states: yes, no, or unknown (unset). Set with the **Credential** select on the General tab of the Data dialog, or confirmed during AI enrichment, which proposes yes for items bound to a credential-like data class but never sets it on its own. An answered no is kept. Distinct from the credential attributes on data flows and stores, which describe which credentials a flow requires or a store yields.

**Crown Jewel** -- A component flagged as a high-value asset — the data or capability an attacker would most want to reach. Set via the crown toggle on the General tab of a component's settings dialog, or during the AI classify workflow; both write the same per-component flag. Analysis prioritizes crown jewels (e.g., a crown jewel without controls is a highest-priority gap).

**Data Flow** -- A directed connection between two components representing data movement. Data flows are edges in the graph. They carry data items and can have security attributes (encryption, authentication).

**Data Holdings** -- The view of every holding of a model, opened from the **Data holdings** button on the editor's left rail. It is there for every model; when a loaded module records holding details, it also shows and edits them. Its **Not linked** view lists the elements that send or receive a data item by a flow but are not linked to it. See [Review and set holdings across the model](user/data-items/DATA_HOLDINGS.md), and for how it is built, [Element Settings Window → Data holdings](architecture/frontend/LLD/SETTINGS_WINDOW.md#data-holdings).

**Data Item** -- A kind of information the system handles (e.g., credentials, PII, session tokens). It belongs to the model, and is attached to every element that handles it: the components and boundaries that hold it, and the data flows that carry it.

**Data Origin** -- A data item's author-asserted answer to who can write its content, on a seven-level scale from most to least trusted: Authenticated first party, Curated internal, Agent relayed, Model generated, Third party, Arbitrary public, Not assessed. The last three are untrusted. An item's origin is the least-trusted origin of what it holds — one public source makes the whole item Arbitrary public. Set with the **Origin** select on the General tab of the Data dialog or during AI enrichment. Left unset, the origin is unclassified, which is not the same as Not assessed. Not to be confused with the element where data enters the system. See the [canonical vocabulary](architecture/dethereal/THREAT_MODELING_WORKFLOW.md#canonical-data-origin-and-credential-vocabulary).

**Folder** -- An organizational container for models. Folders can be nested.

**Holder** -- An element that can hold a data item: a component of type store, process or external entity, or a security boundary. A data flow carries data items but is not a holder. See [Data Items](user/data-items/README.md#key-terms).

**Holding** -- One holder–data-item link: a data item attached to a holder (the `HANDLES` relationship). A module can ask for facts about a holding through link fields; the UI calls their values *holding details*. See [Data Items](user/data-items/README.md), and for the platform side, [Link Values](architecture/backend/LLD/LINK_VALUES.md).

**Holding Details** -- The values a module asks for about a holding, for example how the stored copy is encrypted, shown as columns on a holder's **Data** tab and edited in its expanded view and in Data holdings. They appear only when an installed module adds them. See [Record holding details for an element](user/data-items/HOLDING_DETAILS.md).

**Link Field / Link Value** -- A field a module declares on a holding rather than on an element, through `linkContributions` in its attribute contributions; a link value is its value on one holding. See [DTModule Interface → Link fields](architecture/modules/DT_MODULE_INTERFACE.md#link-fields).

**Model** -- A threat model containing components, data flows, security boundaries, and controls. The top-level unit of work.

**Regulatory Flag** -- A free-text compliance label on a data item recording which regime the data falls under (e.g., `PCI cardholder`, `PHI`, `GDPR personal`), kept separate from sensitivity. A data item can carry several. The set is extensible — any label is allowed — but the General tab of the Data dialog suggests a recommended set, and the AI enrichment path emits the same labels. Matched exactly and case-sensitively by compliance queries, so producers should use the recommended casing.

**Secrecy Period** -- How long a data item's content stays valuable to an attacker who records it today: not how long it is kept. Recorded on the General tab of the Data dialog as a period (**Must stay secret for**: not secret, up to 1, 5, 10 or 25 years, or more than 25 years) or, for a single document whose content does not change, as the last year it must stay secret (**Secret until**, 2000 to 2100). The two are exclusive: setting one clears the other. A platform protection fact on the data item; distinct from [Sensitivity](#), which never fills it in. See [Record how long it must stay secret](user/data-items/EDITING_DATA_ITEMS.md#record-how-long-it-must-stay-secret) and [Protection Facts → A Data Item's Secrecy](architecture/dt-core/PROTECTION_FACTS.md#a-data-items-secrecy).

**Security Boundary** -- A trust zone grouping components that share a trust level (e.g., "internal network", "DMZ", "public internet"). Boundaries can be nested. Also called "trust boundary" in some threat modeling methodologies.

**Sensitivity** -- A data item's author-asserted confidentiality classification on a four-level scale, lowest to highest: Public, Internal, Confidential, Restricted. Set on the General tab of the Data dialog or by the AI enrichment path. Left unset, the data item is unclassified, which is not the same as Public.

**Trust Level** -- A numeric value on a security boundary indicating how much the zone is trusted. Lower values mean less trust.

---

## Security elements

**Control** -- A reusable security measure, held in the Browser and assigned to any number of model elements (components, data flows, boundaries) or to a whole model. A control binds one or more control classes from modules and carries instantiation attributes for each; only a configured class generates countermeasures. See [Working with Security Controls](user/WORKING_WITH_SECURITY_CONTROLS.md).

**Countermeasure** -- A defensive action belonging to a control. Most are computed from the control's configured classes; users can also author their own on the Countermeasures tab of the control dialog. Every countermeasure carries identity relations — the ATT&CK [mitigations](#) and D3FEND techniques it implements — and module-generated ones may additionally state what they do to specific ATT&CK techniques: *mitigates*, *protects against*, *detects*, or *isolates*. See [Working with Security Controls](user/WORKING_WITH_SECURITY_CONTROLS.md).

**Exposure** -- A security weakness on a component, data flow, security boundary, or data item, based on its configuration and class. Most are computed by module rules (OPA/Rego policies or custom logic); users can also author their own. Exposures map to the MITRE ATT&CK techniques that exploit them.

**Held-Data Finding** -- An exposure about one or more data items a holder holds, derived by the item's data class rules from the holding details modules mark for it, such as how each copy is encrypted at that holder, and from the item's own facts. It sits on the holder, names the items it is about, and is kept up to date by the platform as those facts change. It can be dispositioned like any system-generated finding, except superseded. In the editor, a holder's **Exposures** tab names the items in an **About** column, and a data item's **Exposures** tab lists the findings about it on its holders. See [Held-Data Evaluation](architecture/backend/LLD/HELD_EVALUATION.md) and [Managing Findings → Findings about held data](user/MANAGING_FINDINGS.md#findings-about-held-data).

**Hidden Edge** -- An inferred attack path between two components that the model does not declare as a flow: for example, a credential held at one component that another accepts. The hidden-edges module proposes candidates from a model's exposures, their ATT&CK techniques and the model's structure, each with a kind (remote service, credential reuse, credential capture, host escape) and a tier saying how firmly the model's facts support it. An operator reviews them, and an accepted one is recorded as a data flow whose class is in the category `Hidden Edge`. Reachability and attack-path views include it and label it "via inferred edge"; flow hygiene, zoning and coverage leave it out. See [Dethernety Hidden Edges](architecture/dethernety-hidden-edges/README.md).

**Inferred Path (finding category)** -- The category of the exposures a hidden edge carries: one per path technique, emitted by its class's policy. They restate a route the findings it was inferred from already justify, so the threat report and coverage-tools set them apart from their totals and report one count instead: an exposure is set apart only when its category is `Inferred Path` and it sits on a data flow whose class is in the category `Hidden Edge`. An `Inferred Path` exposure anywhere else counts as usual. See the [analysis contract](architecture/dethernety-hidden-edges/analysis-contract.md).

**Issue** -- A unit of tracked remediation work, raised from an exposure, a countermeasure, or an analysis finding, or created by hand. Its status is strictly **open** or **closed**; richer lifecycle states (`in-progress`, `verified`, `accepted`) are attributes defined by the issue's class, a separate field that the open/closed flag does not track. An issue links whichever elements it was raised from — which varies by origin, and a model-raised issue links only the model, not its contents. See [Issue Management Guide](user/ISSUE_MANAGEMENT_GUIDE.md).

---

## Finding disposition

**Disposition** -- A recorded decision about a system-generated finding (an Exposure or a Countermeasure), with a kind and a written reason, instead of deleting it. A disposition persists across re-derivation and captures who set it and when. Dispositions apply only to system-generated findings; user-authored findings are edited or deleted directly.

**Disposition Kind** -- The structured argument for a disposition. Shared kinds: **Not Applicable** (the finding cannot or does not apply to this instantiation) and **False Positive** (the template fired this finding incorrectly for this kind of element). Exposure-only: **Compensating Control** (a control not formally linked already mitigates this) and **Risk Accepted** (the threat is real and unmitigated, and the residual risk is accepted). Countermeasure-only: **Waived** (a decision not to implement this control — a GRC control waiver). System-set: **Superseded** (the finding was replaced by a user-authored copy via the Supersede flow).

**Stale Disposition** -- A disposition flagged for review because an instantiation attribute of the finding's element changed after the disposition was set, or because a save (or a re-evaluation) changed the techniques or references linked to the system-generated finding. The decision is not dropped; the user re-affirms it (which clears the flag) or clears it.

**Re-affirm** -- Confirming a stale disposition still applies. Re-affirming re-stamps the author and timestamp and clears the stale flag. Surfaced in the UI as a "Review" action.

**Supersede (Fork)** -- Replacing a system-generated finding with an editable user-authored copy. The copy keeps its link to the same element (so it stays visible) but drops the class link (so re-derivation preserves it as a user finding); the original is dispositioned as Superseded. Deleting the user copy later flags the superseded original as stale.

**Re-evaluation** -- Deriving an element's system-generated findings again after a module update changed its class's policy, without anyone saving the element. The platform compares the policy hash each element recorded at its last save with its class's current `policyHash`, and saves each out-of-date element again in the background with no attribute changes. Findings the policy no longer emits are deleted with their dispositions. See [Managing Findings](user/MANAGING_FINDINGS.md#after-a-module-update).

---

## Risk register

**Risk** -- Something that may happen to the system a model describes, stated and judged by people: a risk statement, a likelihood and an impact someone assessed, a treatment decision, an owner and dates. A risk belongs to one model and is **open** or **closed**. It is not an issue (tracked work) and not a finding: an exposure's *Confirmed risk* lifecycle badge is the exposure's own state, not a risk in the register. See [Managing Risks](user/MANAGING_RISKS.md) and [Risk Register](architecture/backend/LLD/RISK_REGISTER.md).

**Risk Statement** -- A risk's text in three parts: *Because {cause}, {event} may occur, resulting in {impact}.*

**Assessed Likelihood / Assessed Impact** -- A person's ordinal judgement of a risk: likelihood **Rare**, **Possible**, **Likely** or **Almost certain**; impact **Low**, **Medium**, **High** or **Critical**; either may be left not assessed. Never computed, and not derived from an exposure's score.

**Treatment** -- The decision on a risk: **Undecided** (the default), **Accept**, **Mitigate**, **Transfer** or **Avoid**. It is the risk's own and separate from an exposure's disposition, *Risk Accepted* included.

**Reference ID** -- A risk's short handle, unique within its model, such as `DT-CS-250314-3`: a prefix, the UTC day the risk was created, and a sequence number. Minted by the platform and editable.

**Evidence (risk)** -- A link from a risk to what grounds it, identified by an evidence key. The platform's own evidence names an element (`element:<id>`) or an exposure (`exposure:<elementId>:<exposureId>`); a module can add evidence of its own key kinds, which it judges before the platform stores it.

**Live State** -- What the platform's own evidence says about the model now: **present**, **gone** (the element or exposure was deleted) or **dispositioned** (the exposure was muted). It is only shown: it never opens, closes or changes a risk.

---

## Classification system

**Class** -- A type definition provided by a module. Classes exist for components (`ComponentClass`), data flows (`DataFlowClass`), security boundaries (`SecurityBoundaryClass`), controls (`ControlClass`), data items (`DataClass`), analyses (`AnalysisClass`), and issues (`IssueClass`). A class defines available attributes, validation rules, and behavior.

**Instantiation** -- The act of assigning a class to a model element. When you set a component's class to "Web Server", you're instantiating that class.

**Instantiation Attributes** -- Configuration values set on a model element after class assignment. These are defined by the class schema (e.g., a "Web Server" class might define attributes for TLS version, authentication method, and exposed ports).

**Template** -- A pre-filled configuration for a class, provided by the module. Templates give users a starting point rather than requiring them to fill in every attribute from scratch.

**Guide** -- Documentation attached to a class by the module, displayed in the UI when a user selects that class. Guides explain what the class represents and how to configure it.

---

## Analysis and frameworks

**Analysis** -- A security assessment run against a model. Analyses are instances of an `AnalysisClass` provided by a module. The analysis engine can be query-based, rule-based (OPA/Rego), or AI-powered.

**Analysis Class** -- A type of analysis provided by a module. Each analysis class defines what kind of assessment it performs (e.g., attack scenario generation, compliance gap analysis).

**MITRE ATT&CK** -- A knowledge base of adversary tactics and techniques. Dethernety maps exposures to ATT&CK techniques so users can see which real-world attack methods apply to their model.

**MITRE D3FEND** -- A knowledge base of defensive techniques. Dethernety maps countermeasures to D3FEND techniques so users can see which defensive measures address identified threats.

**Tactic** -- A high-level adversary goal in ATT&CK (e.g., Initial Access, Lateral Movement, Exfiltration). Tactics group related techniques.

**Technique** -- A specific method an adversary uses to achieve a tactic. Techniques can have sub-techniques. Exposures map to techniques.

**Sub-technique** -- A more specific variant of a technique (e.g., "Phishing: Spearphishing Attachment" is a sub-technique of "Phishing").

**Mitigation** -- An ATT&CK mitigation describing a category of defensive action. Controls and countermeasures map to mitigations.

---

## Infrastructure

**Module** -- An executable JavaScript/TypeScript package that extends the platform. Modules provide classes, exposure rules, analysis logic, templates, and countermeasure generation. See [Module system overview](architecture/modules/README.md).

**Module Registry** -- The backend service (`ModuleRegistryService`) that discovers, loads, validates, and routes requests to modules at startup.

**dt-core** -- The shared TypeScript data access layer (`packages/dt-core`). Provides typed GraphQL operations used by the frontend, backend, and MCP server. See [dt-core overview](architecture/dt-core/README.md).

**Graph Database** -- The Bolt/Cypher-compatible database (Neo4j or Memgraph) storing all platform data as nodes and edges.

**Cypher** -- The graph query language used to read and write data. Shared by Neo4j and Memgraph.

**Bolt Protocol** -- The binary protocol used for client-database communication. Using Bolt (rather than a vendor API) allows switching between Neo4j and Memgraph.

**Policy engine** -- The evaluator that runs a module's Rego policies for exposure detection and countermeasure computation. It runs **in process** (Regorus, compiled to WebAssembly, in `packages/regorus-wasm`) — a deployment does not run a separate policy service.

**Embedding profile** -- A built-in definition of how the platform turns text into vectors for class and MITRE technique matching. It pins the model's weights (Hugging Face repository, revision, and each file's size and sha256), how the model runs (ONNX, pooling, normalisation, dimensions), the query and document prompts, and a calibrated similarity threshold per corpus. `EMBEDDING_MODEL` selects one by id; the default is `embeddinggemma-300m-retrieval-v1`, run **in process**. The profile id is what every embedded node stores as `embeddingModel`, so vectors of different profiles are never compared. See [ADR-013](architecture/decisions/013-in-process-embedding.md).

**Rego** -- The policy language the engine evaluates. Modules define security rules as Rego policies.

## Deployment

**BYODt deployment** -- A self-hosted Dethernety deployment: the graph database, platform, operator console, and front-door proxy, run from published images on your own machine or server. Delivered as a versioned bundle. See the [deployment guide](user/byodt/README.md) and its [architecture](architecture/byodt/README.md).

**Front door** -- The proxy that fronts a deployment on a single published port, serving the platform UI and API, and the operator console under `/console/`. It terminates TLS when a certificate is installed.

**Operator console** -- The deployment's management surface (`byodt-console`). Runs once before the platform starts to place the schema, install verified modules, and ingest reference data; then serves a web console reporting deployment state and applying configuration changes.

**Mode layer** -- The configuration file the console owns and rewrites: the small, fixed set of variables that switch a deployment between its standalone and cloud-connected postures. The platform reads it at startup, so a change takes effect when the stack is recreated.

**Deployment recipe** -- The block of configuration an operator pastes into the console to connect a deployment to cloud sign-in. Only a fixed, known set of variable names is accepted; anything else is refused.

**Content mount** -- A content package made available to a deployment through the console. The console writes a marker and stub into the modules directory; the platform loads it on the next start.

**Pin** -- The recorded version of a mounted content package, so the console can report when a newer version is available.
