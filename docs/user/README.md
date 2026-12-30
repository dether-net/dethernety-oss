---
title: 'Dethernety User Documentation'
description: 'User guide for the Dethernety threat modeling platform'
category: 'documentation'
position: 1
navigation: true
tags: ['overview', 'index', 'navigation', 'reference']
---

# Dethernety User Documentation

For platform overview, installation, and architecture, see the [main README](../../README.md).

---

## Modeling and Analysis

| Guide | Description |
|-------|-------------|
| [Quick Start](QUICK_START.md) | Install the platform, draw a four-element model and read its first threat finding |
| [Building Your First Model](BUILDING_YOUR_FIRST_MODEL.md) | Step-by-step tutorial for creating a threat model |
| [Boundary Trust Zones](BOUNDARY_TRUST_ZONES.md) | Record each boundary's trust zone, domains, role, and approved channels — the declared design intent for segmentation |
| [Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md) | Component setup, class assignment, and attribute configuration; data classes, attributes and exposures |
| [The Element Settings Window](ELEMENT_SETTINGS.md) | A tour of an element's settings: its tabs, and the Data, Controls and Exposures tables |
| [Security Analysis Workflow](SECURITY_ANALYSIS_WORKFLOW.md) | Running analysis and interpreting results |
| [Managing Findings](MANAGING_FINDINGS.md) | Affirming findings as confirmed live risk or muting them (not applicable, false positive, waived, superseded); the pending/confirmed/disposed lifecycle |

## Data Items

The data your system handles, which elements hold it, and how. See the [Data Items guide](data-items/README.md):

| Guide | Description |
|-------|-------------|
| [Data Items](data-items/README.md) | Data items, holdings and holding details, and where to start |
| [Add and Attach Data Items](data-items/ATTACHING_DATA_ITEMS.md) | Create a data item from an element, and attach or detach it |
| [Edit, Classify and Delete a Data Item](data-items/EDITING_DATA_ITEMS.md) | Open a data item, change its details and class, assign controls, delete it |
| [Record Holding Details for an Element](data-items/HOLDING_DETAILS.md) | Fill in the holding details an installed module asks for, element by element |
| [Review and Set Holdings Across the Model](data-items/DATA_HOLDINGS.md) | Every holding of the model in one view; one value set on many at once (when an installed module adds holding details) |
| [When a Holding Shows Two Values](data-items/CONFLICTING_VALUES.md) | Why a holding detail can disagree with itself, and how to settle it (when an installed module adds holding details) |

## Security Controls and Modules

| Guide | Description |
|-------|-------------|
| [Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md) | Creating, configuring, and assigning security controls |
| [Understanding Modules](UNDERSTANDING_MODULES.md) | How the module system extends modeling and analysis |

## Issue Tracking

| Guide | Description |
|-------|-------------|
| [Issue Management Guide](ISSUE_MANAGEMENT_GUIDE.md) | Raising issues from exposures, elements, risks and findings, and what each one links; finding them on the Issues page; status, close reasons, the log and duplicates. Issues are tracked entirely on the platform — no external tracker integration ships |

## Risks

| Guide | Description |
|-------|-------------|
| [Managing Risks](MANAGING_RISKS.md) | Record risks on a model from an element, an exposure, a data item or the model; state cause, event and impact; assess likelihood and impact; decide a treatment; and review them on the Risks page and its matrix |

## Reporting — Threat Report

Where to look first in a model, its exposures, routes, zone rules and attack techniques. See the [Threat Report guide](threat-report/README.md):

| Guide | Description |
|-------|-------------|
| [Threat Report Overview](threat-report/README.md) | What the report is, what it does and does not tell you, and where to start |
| [Getting Started](threat-report/GETTING_STARTED.md) | Make a report, open it, and keep it up to date |
| [A First Review, Step by Step](threat-report/FIRST_REVIEW.md) | One real case, from the first look to a decision |
| [Where to Look First](threat-report/START_HERE.md) | The Start here tab: where the model stands, and the places to look at first |
| [Working with Exposures](threat-report/EXPOSURES.md) | The Exposures tab: find, read and decide |
| [Following the Routes](threat-report/ROUTES.md) | The Routes tab: to a crown jewel, between two components, and from one |
| [Checking the Zone Rules](threat-report/ZONE_RULES.md) | The Zone rules tab: what breaks a rule, what mends it, approved channels and zone settings |
| [Attack Techniques and What Helps](threat-report/TECHNIQUES.md) | The Techniques tab: gaps, linked controls, and what ATT&CK suggests |
| [Elements and Maps](threat-report/ELEMENTS_AND_MAPS.md) | The window of an element, and the maps |
| [Export and Share the Report](threat-report/EXPORT_AND_SHARE.md) | The printed report, PDF, data for scripts, and what to say to the people who get it |
| [Threat Report Reference](threat-report/REFERENCE.md) | Severity, size limits, messages and what to do, and who runs an element |

## AI and Automation — Dethereal (Plugin for Claude Code, Codex and OpenCode)

For comprehensive documentation on the Dethereal threat modeling plugin, see the [Dethereal documentation](dethereal/README.md):

| Guide | Description |
|-------|-------------|
| [Getting Started](dethereal/GETTING_STARTED.md) | Installation, authentication, first model |
| [Guided Workflow](dethereal/GUIDED_WORKFLOW.md) | The 11-step threat modeling process |
| [Command Reference](dethereal/COMMAND_REFERENCE.md) | All 17 slash commands |
| [Building a Model by Interview](dethereal/INTERVIEW.md) | A quick model from a conversation, in any language, saved to the platform as it grows |
| [Model Concepts](dethereal/MODEL_CONCEPTS.md) | Components, boundaries, flows, quality scoring |
| [Discovery and Enrichment](dethereal/DISCOVERY_AND_ENRICHMENT.md) | Infrastructure scanning, security attributes, MITRE |
| [Sync and Version Control](dethereal/SYNC_AND_VERSION_CONTROL.md) | Push/pull, git integration, conflict handling |
| [Review and Analysis](dethereal/REVIEW_AND_ANALYSIS.md) | Quality review, attack surface analysis |
| [Triaging Platform Findings](dethereal/TRIAGE.md) | Grouped disposition proposals for the platform's findings, your review, one gated apply |
| [Triage With and Without the Knowledge Graph](dethereal/TRIAGE_AND_THE_KNOWLEDGE_GRAPH.md) | What triage gives with and without the knowledge graph |
| [Agents and Architecture](dethereal/AGENTS_AND_ARCHITECTURE.md) | AI agents, MCP tools, lifecycle hooks |
| [Glossary](dethereal/GLOSSARY.md) | Plugin-specific terminology |

## Running a deployment — BYODt

Everything needed to run Dethernety on your own machine or server. See the
[BYODt deployment guide](byodt/README.md):

| Guide | Description |
|-------|-------------|
| [Overview](byodt/README.md) | What a BYODt deployment runs, what it needs, and how the pieces fit |
| [Installation](byodt/INSTALLATION.md) | Prerequisites, obtaining the bundle, first start, and verifying health |
| [Configuration](byodt/CONFIGURATION.md) | The `.env` settings reference, the generated secret, and database storage |
| [Operations](byodt/OPERATIONS.md) | The `byodt` commands: start, apply changes, logs, backup and restore, TLS, upgrade |
| [Cloud](byodt/CLOUD.md) | Connecting a deployment to cloud sign-in and content packages |
| [Troubleshooting](byodt/TROUBLESHOOTING.md) | Symptoms, causes, and fixes |

---

## Suggested reading order

**Platform (GUI):** [Building Your First Model](BUILDING_YOUR_FIRST_MODEL.md) -- then [Security Analysis Workflow](SECURITY_ANALYSIS_WORKFLOW.md) to run and interpret analysis -- then the [Threat Report](threat-report/README.md) to see where to look first, decide on the exposures, and export the result.

**Dethereal (plugin for Claude Code, Codex and OpenCode):**
1. [Getting Started](dethereal/GETTING_STARTED.md) -- install and create your first model
2. [Guided Workflow](dethereal/GUIDED_WORKFLOW.md) -- the complete 11-step process
3. [Command Reference](dethereal/COMMAND_REFERENCE.md) -- all available commands

**Going deeper:**
1. [Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md) -- create and assign controls
2. [Issue Management Guide](ISSUE_MANAGEMENT_GUIDE.md) -- track remediation work and close duplicates
3. [Component Configuration Guide](COMPONENT_CONFIGURATION_GUIDE.md) -- advanced component setup

**Modules:**
1. [Understanding Modules](UNDERSTANDING_MODULES.md) -- module system and extensibility
