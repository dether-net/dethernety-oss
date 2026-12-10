---
title: 'Quick Start'
description: 'Install the Dethereal plugin, build your first threat model from a repository or by interview, and see it on the platform.'
category: 'getting-started'
position: 2
navigation: true
tags: ['dethereal', 'getting-started', 'quick-start', 'installation', 'tutorial', 'interview']
---

# Quick Start

This guide takes you from nothing to your first threat model on the platform. You install the plugin in your harness, sign in, and build a first model in conversation, in one of two ways: the assistant discovers it from **your repository**, or it builds it from **your answers** to plain-language questions. Either way the model ends up on the platform, where you run the **Threat Report**. It assumes a Dethernety platform is already running.

```mermaid
flowchart LR
  Repo["Your repository"] --> Plugin["Dethereal plugin<br/>in conversation"]
  Answers["Your answers"] --> Plugin
  Plugin --> Platform["Dethernety platform<br/>Threat Report"]
```

---

## What you will do

1. Install the plugin for your harness.
2. Sign in to the platform.
3. Build your first model, from a repository or by interview.
4. Put the model on the platform.
5. Open it on the platform and run the **Threat Report**.

**Time to allow.** From a repository: about 15 minutes, assuming the platform is already running. Most of that is the assistant's discovery-and-enrichment pass over your repository. By interview: one or two sittings; you can pause at the end of any part.

---

## Before you start

| You need | Details |
|---|---|
| **A running Dethernety platform** | On this machine (`http://127.0.0.1:3000`, the default) or on another host reachable over HTTPS ([set its URL](#install)). Don't have one? See the platform [Quick Start](../QUICK_START.md). |
| **Node.js 22.12.0 or later** | The plugin's server needs it; the plugin will not install or start on an older Node. |
| **One harness, at its minimum version** | Install the plugin into one of the harnesses below. |

| Harness | Status | Minimum version |
|---|---|---|
| Claude Code | Stable | 2.1.295 |
| Codex | Experimental | 0.157.0 |
| OpenCode | Preview | 1.18.32 |

The commands below use the Claude Code form `/dethereal:<command>`; on **Codex** type `$dethereal:<command>`, and on **OpenCode** `/dethereal-<command>`. So `/dethereal:threat-model` is `$dethereal:threat-model` on Codex and `/dethereal-threat-model` on OpenCode, and `/dethereal:interview` is `$dethereal:interview` and `/dethereal-interview`. Before you use OpenCode, read its [known issues](README.md#known-issues-on-opencode).

---

## Install

Install the plugin for one harness with the installer:

```bash
npx @dether.net/dethereal install --harness claude --scope user
```

For another harness, change the `--harness` value:

| Harness | `--harness` | Notes |
|---|---|---|
| Claude Code | `claude` | — |
| Codex | `codex` | Codex asks you to trust the plugin's hooks before they run |
| OpenCode | `opencode` | Read the [known issues](README.md#known-issues-on-opencode) first |

`--scope user` installs the plugin for all your projects; start a new session in the harness after installing. For all install options, see [install options](GETTING_STARTED.md#codex-and-opencode).

**Platform somewhere else?** The plugin uses `http://127.0.0.1:3000` by default. To use another platform, add `--platform-url <url>` to the install command (on a terminal, the installer asks for the URL if you leave the flag out). You can also set `DETHERNETY_URL` in the shell you start the harness from, then start a new session. It wins over the URL the install recorded. The URL must use HTTPS unless the host is `localhost`, `127.0.0.1` or `::1`. Sign-ins are kept per platform URL, so after you switch platforms, sign in again. See [Configuration](GETTING_STARTED.md#configuration).

```bash
npx @dether.net/dethereal install --harness claude --scope user --platform-url https://dethernety.example.com
# or, in the shell you start the harness from:
export DETHERNETY_URL=https://dethernety.example.com
```

---

## Sign in

Sign in for either path. The interview also runs without a sign-in, but then nothing gets a class or is saved to the platform until you sign in.

Run `/dethereal:login`. It opens a sign-in in your browser:

```
> /dethereal:login

Signed in (signed in).
Platform:     https://dethernety.example.com
Account:      user@example.com
Valid for:    60 minutes
```

If the sign-in window hadn't finished when the command returned, it prints a URL to open; open it, sign in, then run `/dethereal:login` again. (If the platform runs with auth disabled, no sign-in is needed.)

---

## Build your first model

Pick the path that fits you:

- **You have the code:** [threat-model a repository](#threat-model-a-repository). The assistant discovers the model from it.
- **You would rather describe the system** (no repository, a system that is only planned, or code you don't own): [build it by interview](#build-it-by-interview). The assistant builds the model from your answers.

Either way, your first model is a **quick model**: a shorter first pass you can deepen later with `--full`.

### Threat-model a repository

From inside a checked-out repository, run:

```
> /dethereal:threat-model
```

You can add a one-line system description after the command, but you don't need a model first — `threat-model` creates one, and its discovery pass scans the whole codebase. A newly created model is a quick model by default.

The assistant then walks you through a few checkpoints. You answer or correct each one:

- A **scope** question (free text): the system's crown jewels, what you trust, which adversaries to consider, anything out of scope, and compliance.
- The assistant scans the repository and shows the **discovered structure** — components, boundaries, data flows — for you to **confirm or adjust**.
- A few **class and boundary** questions to confirm.

When the model is ready to publish, the plugin asks for your consent:

```
Model passed Gate 2 and is ready to publish to <platformUrl>. Push to platform now? (push / skip)
```

Answer `push`. The plugin publishes the model and confirms:

```
Pushed "<model-name>" to platform.
  <N> boundaries, <M> components, <K> flows, <J> data items.
  Platform model ID: <id>

Server IDs written to local files.
Commit these changes to preserve sync state.
```

**Which repository?** There's no bundled sample, so use a repository of your own. A good first choice is a small service whose repo includes its infrastructure (Terraform, Kubernetes manifests, or a Dockerfile and compose file), so the discovery scan has something concrete to find.

### Build it by interview

From your project folder, run:

```
> /dethereal:interview
```

The model is written to `./threat-models/<name>/` inside the project. To choose the folder, give its path, for example `/dethereal:interview ./threat-models/web-shop`; it must be new or empty. The interview starts new models only.

What happens:

- **One question at a time.** The interview asks about your system in plain words, and you answer in your own words and in your own language. "I don't know" is always a good answer.
- **Part by part.** It goes through six parts: how the system is used, what would hurt, who else uses it, where things live, how each part is protected, and a final read-back. Each part ends with a short read-back for you to correct.
- **Saved after each part, if you agree.** Once you are signed in, it asks whether to save the model to the platform after each part. If you agree, each part is saved after its read-back, and your tool (Claude Code, Codex or OpenCode) asks you to approve each save, unless you have allowed it in the tool's settings. After the first save, the interview gives you a link to the model in the platform's editor, where you can check the picture and fix it.
- **A first draft to sign off.** At the end, it reads back what you built and what is still open, and asks you to sign off. The open questions are listed in `open-questions.md` in the model folder, for the colleagues who can answer them. When you sign off, the interview ends with:

  ```
  [done] Interview of "<name>" signed off: a first draft of the system; how it could be attacked is the next step.
  [next] When you're ready: /dethereal:threat-model --full <model-path> (check the model in full and take it further; or ask whoever set this up)
  ```

You can pause at the end of any part and go on later with `/dethereal:interview <model-path>`. For the six parts, the save question, pausing and everything else, see [Building a Model by Interview](INTERVIEW.md).

---

## See it on the platform

Open the platform in your browser (`http://127.0.0.1:3000`, or your platform URL) and find the model. From a repository, it's there once you answered `push`. From an interview, it's there once a save went through; if you chose to keep the model on this computer, ask the interview for a save first. Run the Threat Report on an interview model once you have signed it off: until then its description says `in progress: an interview not yet signed off`, so nobody analyses a half-built model by mistake.

Open the model, then run the **Threat Report**: click **Analyses** (the sparkle icon), **New Analysis**, **Threat Report**, **Run**, then **View results**.

For the details, see the platform [Quick Start — Run the Threat Report](../QUICK_START.md#run-the-threat-report) and [Reading the Report](../threat-report/READING_THE_REPORT.md).

---

## Next steps

- **Deepen the model:** a model from either path is a quick model. Run `/dethereal:threat-model --full` to take it further and run the full review (Gate 3); add the model's path when the project has more than one model, for example `/dethereal:threat-model --full ./threat-models/web-shop`. See [Deepening a Quick Model](GUIDED_WORKFLOW.md#deepening-a-quick-model).
- **See the attack surface:** run `/dethereal:surface` for components, trust-boundary crossings, exposures and control coverage (read-only).
- **Triage the findings:** once the platform has analysed the model, run `/dethereal:triage` to decide each exposure from AI-assisted proposals; nothing is written until you answer the apply question. See [Triaging Platform Findings](TRIAGE.md).
- **[Building a Model by Interview](INTERVIEW.md)** — the interview in full: its parts, saving, pausing and signing off.
- **[Getting Started](GETTING_STARTED.md)** — the complete install, authentication, and first-model reference.
- **[The 11-Step Guided Workflow](GUIDED_WORKFLOW.md)** — the full process from scope to sync.
