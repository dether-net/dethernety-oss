<p align="center">
  <img src="docs/assets/DT.png" alt="Dethernety" width="96">
</p>

<h1 align="center">Dethernety</h1>

<p align="center">
  <strong>Threat modeling built to analyze at the pace of change.</strong><br>
  Open source. See what can reach your crown jewels, and what is missing on the way.
</p>

<p align="center">
  <a href="https://github.com/dether-net/dethernety-oss/releases"><img src="https://img.shields.io/github/v/release/dether-net/dethernety-oss?color=2a9d8f&label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-2a9d8f" alt="License: AGPL-3.0"></a>
</p>

<p align="center">
  <a href="docs/user/QUICK_START.md">Quick start</a> · <a href="https://docs.dether.net">Documentation</a> · <a href="https://www.youtube.com/watch?v=0k337GVo1LU">Watch the demo</a> · <a href="https://dether.net">Website</a>
</p>

Draw your system, or let your coding agent draft it from your repository. Dethernety works out what is exposed, which routes lead to the assets you most need to protect, and where controls are missing, mapped to MITRE ATT&CK and D3FEND.

Rules compute the findings, not an AI: the same model and the same rules give the same result. The platform runs on your laptop, and keeps your models there.

![The editor with a model named OrderDesk: customers on the internet, a cloud network with a Kubernetes cluster, and three vendors. The Orders API is selected. Its data flows and the components at their other ends are bright, and the other components and flows are dimmed. Below, the settings window lists its exposures, such as server-side request forgery and broken access control, with their ATT&CK techniques. At the right is the palette of elements to draw with.](docs/assets/readme/editor.webp)

OrderDesk, a small online shop, in the editor. Select its Orders API, and you see what connects to it and how it is exposed, with the ATT&CK techniques that exploit it.

## Ask your model

A diagram shows what you drew. A Dethernety model is a graph, so you can ask it questions:

- [Which crown jewels can be reached from outside?](docs/user/threat-report/ROUTES.md#how-can-a-crown-jewel-be-reached)
- [Which component does every route pass through?](docs/user/threat-report/ROUTES.md#how-are-two-components-connected)
- [If this one falls, what else is within reach?](docs/user/threat-report/ROUTES.md#what-can-one-component-reach)
- [Which of the techniques I am exposed to have no control?](docs/user/threat-report/TECHNIQUES.md)

The **Threat Report**, which comes with the platform, answers all four. This is its answer to the first two, for OrderDesk:

![The Threat Report on OrderDesk. "Orders Database, your crown jewel, can be reached from 3 of 6 external entities, the nearest in 2 steps." A table lists the three with the components that every route passes. The customer is selected: a map shows the route from the browser through the Edge Load Balancer, the Edge Gateway and the Orders API to the database, and the text says that every drawn route passes these three.](docs/assets/readme/routes.webp)

Every route you drew from a customer to the database passes the Orders API, so one control there is on all of them. For the routes you did not draw, Dethernety proposes [hidden edges](docs/user/dethereal/HIDDEN_EDGES.md), such as a credential kept on one component that also opens another. If you accept one that goes around the Orders API, the report tells you.

## How it works

1. **Draw** the components, the data flows and the trust boundaries, and give each one a class, such as *Web Server* or *Relational Database*.
2. **Answer** the questions the class brings, each with a guide on how to check it. Most protections count as missing until you confirm them.
3. **Read** the exposures the rules raise, each with the techniques that exploit it. Affirm the real ones, and dispose of the others with a reason.
4. **Act**: assign controls, raise issues, record risks with an owner and a treatment. Then run the Threat Report to see what is left.

![The exposures of a customer database. SQL injection is selected, with a score of 9.8, its description, and the ATT&CK technique T1190 Exploit Public-Facing Application beside it. The buttons at the bottom customize, dispose or affirm it.](docs/user/images/first-model/exposures-dialog.webp)

## Why Dethernety

- **You can check the result.** Every computed exposure comes from a rule, and the rules that come with the platform are open [Rego policies](modules/dethernety-general/) you can read.
- **AI is a helper, not the judge.** It can draft a model and propose decisions for you to approve. Modeling, analysis and the report work without it.
- **It stays with you.** The platform runs on your own machine or server and does not send your models anywhere. If you use the coding agent plugin, your agent's AI provider sees what the agent reads.
- **It keeps up.** Models export to JSON files and import back, so they can live in Git beside the code, and a change to the architecture can be reviewed like any other change.
- **It is the whole platform.** The editor, the analysis, the report and the coding agent plugin are open source, not a trial. Packages for specific technologies, such as AWS or Kubernetes, and some further analyses are [sold separately](https://dether.net/editions).

**What it does not tell you.** There is no single risk score and no coverage percentage. A control in the model is not proof that it works in the real system. And a route shows how data can flow, not how hard an attack would be. The [Threat Report guide](docs/user/threat-report/README.md#what-it-does-not-tell-you) lists these limits in full.

## Try it

Not ready to install? [Watch the demo](https://www.youtube.com/watch?v=0k337GVo1LU).

You need Linux, macOS or WSL, Docker with the Compose plugin or Podman 4.1+ with a Compose provider, and Node.js 18+ for the installer. On Docker Desktop or a Podman machine, give the virtual machine more than 4 GB of memory.

```bash
npx @dether.net/byodt@0.23.0
```

Answer the questions, and say `y` to **Start the stack now?**. The first install downloads a few GB: allow 30 minutes to an hour, most of it unattended. Then open **<http://127.0.0.1:3000>**; the first time, it can take a few minutes to answer. There is no sign-in, and only your own machine can reach it.

The [Quick Start](docs/user/QUICK_START.md) takes you from an empty canvas to your first finding in about 10 minutes. Expect a long list at first, because most unanswered questions count as a missing protection. It gets shorter as you answer.

<details>
<summary><strong>Without Node.js: the <code>get-byodt.sh</code> installer</strong></summary>

Each release publishes a signed installer, `get-byodt.sh`. It downloads that release's
bundle, checks its SHA-256 and, when cosign is installed, its signature, unpacks it into
`./byodt`, and asks a few setup questions. It runs on Linux or macOS (on Windows,
inside WSL).

```bash
VERSION=0.23.0
curl --proto '=https' --tlsv1.2 -fsSL "https://github.com/dether-net/dethernety-oss/releases/download/v${VERSION}/get-byodt.sh" | sh
```

To verify the installer itself before you run it, download it with its signature:

```bash
BASE="https://github.com/dether-net/dethernety-oss/releases/download/v${VERSION}"
curl --proto '=https' --tlsv1.2 -fsSLO "${BASE}/get-byodt.sh"
curl --proto '=https' --tlsv1.2 -fsSLO "${BASE}/get-byodt.sh.bundle"
cosign verify-blob get-byodt.sh \
  --bundle get-byodt.sh.bundle \
  --certificate-identity "https://github.com/dether-net/dethernety-oss/.github/workflows/release.yml@refs/tags/v${VERSION}" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
sh get-byodt.sh
```

Setup asks `Start the stack now? [y/N]`. If you answer `n`, start it later with
`./byodt up` in the folder it installed into (`./byodt` unless you gave `--dir`).
Options such as `--dir` go after `sh -s --`; see
[Installation → Install with the installer](docs/user/byodt/INSTALLATION.md#install-with-the-installer).

</details>

<details>
<summary><strong>By hand: the release tarball</strong></summary>

Download `byodt-0.23.0.tar.gz` from the release, extract it somewhere durable — the
directory becomes the deployment — and start the stack:

```bash
VERSION=0.23.0
curl -fsSLO "https://github.com/dether-net/dethernety-oss/releases/download/v${VERSION}/byodt-${VERSION}.tar.gz"
tar xzf "byodt-${VERSION}.tar.gz"
cd "byodt-${VERSION}"
./byodt up
```

To verify the bundle's signature with cosign before you extract it, see
[Installation → Get the bundle](docs/user/byodt/INSTALLATION.md#get-the-bundle).

</details>

<details>
<summary><strong>From source, for development</strong></summary>

You need:

- Node.js 22.12+ and pnpm 9.13+; a current Node.js LTS (22, 24 or 26) is recommended, and
  running the test suite needs 22.22.2+ or 24.15+ (see
  [CONTRIBUTING](CONTRIBUTING.md#prerequisites))
- A running Neo4j or Memgraph instance; on Neo4j, APOC Core is required (see
  [Database](docs/CONFIGURATION_GUIDE.md#database-boltcypher))
- Python 3 with its `venv` module, for the MITRE loader
- Network access for the MITRE loader: its setup installs the Python packages in
  `modules/mitre-frameworks/requirements.txt` from PyPI (not version-pinned; they
  include PyTorch, a large download), and the loader downloads the pinned ATT&CK,
  ATLAS and D3FEND releases
- An OIDC provider, or run single-user without authentication

Configuration files (examples in the [Quick Start](docs/CONFIGURATION_GUIDE.md#quick-start)):

- **Backend**: `apps/dt-ws/.env`, not the repository root. `env.production.template`
  is for production; do not use it for development.
- **Frontend dev server**: `apps/dt-ui/.env.local` (see
  [Development](docs/CONFIGURATION_GUIDE.md#development)). Without authentication, set
  `VITE_ENABLE_NOAUTH=true` and leave `VITE_OIDC_ISSUER` unset.

Without authentication, anyone who can reach the backend has full access, and the dev
servers listen on all network interfaces. Use it only on a single-user machine on a
trusted network, or block ports 3003 and 3005 at the host firewall (see
[Auth-disabled mode](docs/CONFIGURATION_GUIDE.md#auth-disabled-mode-single-user--development)).

```bash
git clone https://github.com/dether-net/dethernety-oss.git
cd dethernety-oss
pnpm install

# Create apps/dt-ws/.env and apps/dt-ui/.env.local (see above)
grep -E '^NEO4J_(URI|USERNAME|PASSWORD)=' apps/dt-ws/.env > .env   # Database settings for the MITRE loader

# Start Neo4j or Memgraph
pnpm --filter mitre-frameworks run setup     # Once: the MITRE loader's Python environment
pnpm m-ingest                                # Load MITRE framework data

# Compile the backend, the frontend and the packages they use; package the modules
pnpm build --filter dt-ws --filter dt-ui --filter dethernety-general \
  --filter dethernety-coverage-tools --filter dethernety-threat-report \
  --filter dethernety-hidden-edges --filter dethernety-graph-tools

# Install the modules the release comes with
for m in dethernety-general dethernety-coverage-tools dethernety-threat-report \
         dethernety-hidden-edges dethernety-graph-tools; do
  ./scripts/module-manager.sh install modules/$m/dist/$m-*.tar.gz \
    --target apps/dt-ws/custom_modules \
    --state-file apps/dt-ws/custom_modules/installed-modules.json
done

pnpm dev --filter dt-ws --filter dt-ui       # Start the backend and frontend
```

`pnpm m-ingest` is never cached: it runs every time, so it also loads a new, empty
database.

Frontend: `http://localhost:3005` | GraphQL API: `http://localhost:3003/graphql`

**Production.** Running a source build in production requires configuring
authentication (OIDC), database, policy engine, and module installation. See the
[Configuration Guide](docs/CONFIGURATION_GUIDE.md) for the full setup.

</details>

Requirements, configuration and daily operation are in the [deployment guide](docs/user/byodt/README.md). Newer releases are on the [releases page](https://github.com/dether-net/dethernety-oss/releases).

## Stay in your coding agent

**Dethereal** is a plugin that builds and reviews threat models from inside Claude Code, with Codex (experimental) and OpenCode (preview) support.

```mermaid
flowchart LR
  Repo["Your repository"] --> D["Dethereal<br/>in your coding agent<br/>(JSON files in Git)"]
  Talk["Or your answers<br/>in an interview"] --> D
  D -->|"pushes the model"| P["Dethernety<br/>analysis and report"]
  P -->|"findings to triage"| D
```

It reads your code, infrastructure files and documents, and proposes the components, boundaries and flows. With no repository, it interviews you instead. When the platform has analyzed the model, it helps you triage the findings. You confirm the structure, and nothing goes to the platform until you say so. Details it finds in your files are filled in with their source.

It needs a running Dethernety platform and Node.js 22.12 or later:

```bash
npx @dether.net/dethereal install --harness claude --scope user
```

Start with the [Dethereal quick start](docs/user/dethereal/QUICK_START.md).

## What you get

| | |
|---|---|
| **Model** | A drag-and-drop editor for components, data flows, data items and boundaries, with [trust zones and approved channels](docs/user/BOUNDARY_TRUST_ZONES.md) |
| **Analyze** | Exposures from open rules, control coverage by technique, and the [Threat Report](docs/user/threat-report/README.md), which exports as JSON or a printable page |
| **Decide** | [Affirm findings, or dispose of them](docs/user/MANAGING_FINDINGS.md) with a reason, and see when a change makes a decision stale |
| **Track** | [Issues](docs/user/ISSUE_MANAGEMENT_GUIDE.md) raised from findings, and a [risk register](docs/user/MANAGING_RISKS.md) across your models |
| **Find what is not drawn** | [Hidden edges](docs/user/dethereal/HIDDEN_EDGES.md): possible attack paths that no drawn flow shows, reviewed in Dethereal |

## Extend it

Almost everything the platform knows arrives as a module, loaded when the server starts. A module is JavaScript or TypeScript code, so it can add classes, rules, analyses and report views of its own, or connect to another system. The [base library](packages/dt-module/) takes care of registration, schemas and lifecycle, and [Dethernety General](modules/dethernety-general/) is a working example. Start with the [development guide](docs/architecture/modules/DEVELOPMENT_GUIDE.md).

Six modules come with the platform: the class library, the MITRE ATT&CK, ATLAS and D3FEND data, the Threat Report, the coverage facts it reads, hidden edges, and graph queries. See [Understanding Modules](docs/user/UNDERSTANDING_MODULES.md).

## Architecture

```mermaid
flowchart LR
  UI["dt-ui<br/>editor in the browser<br/>(Vue 3)"] -->|GraphQL| WS
  D["Dethereal<br/>coding agent plugin<br/>(MCP)"] -->|GraphQL| WS
  WS["dt-ws<br/>backend<br/>(NestJS)"] -->|"Bolt / Cypher"| DB[("Neo4j or<br/>Memgraph")]
  M["Modules<br/>classes, rules, analyses"] --> WS
```

The editor and the plugin use the same API and the same models. Rules are evaluated with OPA/Rego. Sign-in uses OpenID Connect, or none on a single-user machine.

<details>
<summary><strong>Project structure</strong></summary>

```
dethernety-oss/
├── apps/
│   ├── dt-ui/                     Vue 3 frontend (Vuetify + Vue Flow)
│   ├── dt-ws/                     NestJS backend (GraphQL + Bolt/Cypher)
│   ├── dethereal/                 Plugin for Claude Code, Codex and OpenCode (skills, agents, MCP server) for AI-assisted threat modeling
│   └── byodt-console/             Operator console for the BYODt deployment (Go + Vue 3)
├── packages/
│   ├── dt-core/                   Shared TypeScript interfaces and utilities
│   ├── dt-module/                 Module system base classes
│   ├── eslint-config/             Shared ESLint configuration
│   └── typescript-config/         Shared TypeScript configuration
├── modules/
│   ├── dethernety-general/        The class library, with the rules that raise exposures
│   ├── mitre-frameworks/          MITRE ATT&CK, ATLAS and D3FEND data pack (no runtime code)
│   ├── dethernety-threat-report/  The "Threat Report" analysis type and the report it renders
│   ├── dethernety-coverage-tools/ Backend-only; the coverage facts the Threat Report reads
│   ├── dethernety-hidden-edges/   Proposes attack paths that no drawn flow shows
│   └── dethernety-graph-tools/    Backend-only; reach, routes and choke points as API queries
├── docs/                          Documentation
├── deploy/compose/                The BYODt deployment bundle (compose + control script)
├── pkg/                           Shared Go packages (module verification, extraction)
└── scripts/                       Build scripts and module-manager CLI
```

</details>

## Documentation

The guides are also at [docs.dether.net](https://docs.dether.net).

| Use it | Build on it |
|---|---|
| [Quick Start](docs/user/QUICK_START.md) | [Architecture overview](docs/architecture/README.md) |
| [Building Your First Model](docs/user/BUILDING_YOUR_FIRST_MODEL.md) | [Module development](docs/architecture/modules/DEVELOPMENT_GUIDE.md) |
| [Security Controls](docs/user/WORKING_WITH_SECURITY_CONTROLS.md) | [GraphQL API](docs/architecture/backend/GRAPHQL_API_REFERENCE.md) |
| [Threat Report](docs/user/threat-report/README.md) | [Decision records](docs/architecture/decisions/README.md) |
| [Dethereal](docs/user/dethereal/README.md) | [Configuration](docs/CONFIGURATION_GUIDE.md) |
| [All user guides](docs/user/README.md) | [Security model](docs/SECURITY_MODEL.md) |
| [Glossary](docs/GLOSSARY.md) | |

## Contributing

We welcome contributions. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting pull requests. By participating, you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

All contributors must sign the [Contributor License Agreement](CLA.md).

## Security

To report vulnerabilities, see [SECURITY.md](SECURITY.md). Do not open public issues for security reports.

## License

[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only).

Copyright 2025-2026 dether-net.
