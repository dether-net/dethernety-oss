# Frontend Architecture

> Frontend architecture for the Dethernety platform

## Overview

The Dethernety frontend is a Vue 3 single-page application providing an interactive threat modeling interface. It features a visual data flow editor, real-time AI analysis integration, and a dynamic module system for extensibility.

---

## Technology Stack

### Core Framework

| Technology | Purpose |
|------------|---------|
| **Vue 3** | Reactive UI framework with Composition API |
| **TypeScript** | Type-safe development |
| **Vite** | Build tool with HMR and optimized bundling |
| **Vue Router** | File-based routing with auto-generation |

### UI Components

| Technology | Purpose |
|------------|---------|
| **Vuetify** | Material Design component library |
| **Vue Flow** (`@xyflow/vue`) | Node-based diagram editor |
| **JSONForms** | Dynamic form generation from JSON Schema |
| **Chart.js** | Data visualization |

### State & Data

| Technology | Purpose |
|------------|---------|
| **Pinia** | Composition API-based state management |
| **Apollo Client** | GraphQL client with caching |
| **graphql-ws** | WebSocket subscription transport |
| **graphql-sse** | SSE subscription transport |

### Authentication

| Technology | Purpose |
|------------|---------|
| **OIDC/OAuth2** | Enterprise identity integration |
| **jwt-decode** | Token parsing and validation |
| **PKCE Flow** | Secure authorization code exchange |

---

## Application Structure

```
apps/dt-ui/src/
│
├── main.ts                      # Application entry point
├── App.vue                      # Root component
│
├── pages/                       # Auto-routed page components
│   ├── index.vue               # Dashboard
│   ├── dataflow.vue            # Data flow editor
│   ├── browser.vue             # Model browser
│   ├── issues.vue              # Issue management
│   ├── risks.vue               # Risk register
│   ├── modules.vue             # Module configuration
│   ├── analysisresults.vue     # Analysis results viewer
│   └── auth/                   # Authentication routes
│
├── components/                  # Reusable components
│   ├── DataFlow/               # Data flow editor components
│   │   ├── DataFlow.vue        # Main editor
│   │   ├── Nodes/              # Node type renderers
│   │   └── SettingsTabs/       # Property panel tabs
│   └── Dialogs/                # Dialog components by feature
│
├── stores/                      # Pinia state stores
│   ├── authStore.ts            # Authentication state
│   ├── flowStore.ts            # Diagram state
│   ├── analysisStore.ts        # Analysis execution
│   ├── modelsStore.ts          # Model CRUD
│   ├── modulesStore.ts         # Module management
│   ├── controlsStore.ts        # Security controls
│   ├── issuesStore.ts          # Issue reads and writes
│   ├── issueEditorStore.ts     # Opens the app-level issue dialog
│   ├── riskRegisterStore.ts    # Risk register reads and writes
│   ├── riskDialogStore.ts      # Opens the app-level risk dialog
│   └── mitreDialogStore.ts     # Opens the MITRE dialog for a module's view
│
├── plugins/                     # Vue plugins
│   ├── apolloClient.ts         # GraphQL client setup
│   └── vuetify.ts              # UI framework config
│
├── styles/                      # Vuetify settings, Vuetify 3 reset and grid, app styles (see its README)
├── composables/                 # Reusable composition functions
├── services/                    # Service classes
├── reporting/                   # Report kit for module exports
├── config/                      # Configuration management
├── layouts/                     # Page layouts
├── types/                       # TypeScript definitions
└── utils/                       # Utility functions
```

---

## Core Modules

### 1. Data Layer (Pinia Stores)

Pinia stores are the **single point of backend integration** for all data operations. All GraphQL queries, mutations, and subscriptions flow through stores—whether the data is persisted as application state or retrieved ephemerally for immediate use.

**Shared Query Classes**: All GraphQL operations are implemented as reusable classes in `@packages/dt-core`, not as inline queries. Pinia stores exclusively use these shared classes for all backend communication. The same query implementations are used by the UI, CLI tool, and MCP server.

This centralized approach provides:
- **Consistent API access patterns** across all components and interfaces
- **Single source of truth** for GraphQL operations (`@packages/dt-core`)
- **Unified error handling and loading states**
- **Automatic cache management** where appropriate
- **Clear separation** between UI components and data fetching logic

#### Store Overview

| Store | Purpose | Key Capabilities |
|-------|---------|------------------|
| **AuthStore** | Authentication & OIDC | PKCE flow, token refresh, multi-provider support (Cognito, Keycloak, Auth0, Zitadel) |
| **FlowStore** | Data flow diagram | Node/edge management, optimistic updates, undo/redo, Vue Flow integration |
| **AnalysisStore** | AI analysis | Analysis execution, real-time result streaming via subscriptions, status tracking |
| **ModelsStore** | Threat model CRUD | Model listing, creation, deletion, metadata management |
| **FolderStore** | Folder hierarchy | Folder tree management, model organization, navigation state, the content index behind the [Browser search](#browser-search) and the [model and control chooser](#choosing-a-model-or-controls) (`fetchContentIndex`) |
| **IssuesStore** | Issues | The issue list, one issue's log, the issue classes, and every issue write (revision-guarded). See [Issues page](#12-issues-page) |
| **IssueEditorStore** | Issue dialog | Opens the app-level `IssueEditorDialog` to create an issue, add something to one, or edit one; the call settles with what happened |
| **RiskRegisterStore** | Risk register | The Risks page's cross-model rows, each held model's rows with evidence, and every register write (revision-guarded, never optimistic). See [Risks page](#11-risks-page) |
| **RiskDialogStore** | Risk dialog | Opens the app-level `RiskDialog` to add or edit a risk; `open(args)` settles with what happened |
| **ControlsStore** | Security controls | Control management, countermeasure handling, MITRE D3FEND integration |
| **ModulesStore** | Module management | Available modules, module metadata, class definitions, class-identity admin actions (`fetchModulesWithIdentity`, `migrateClassId`, `reviveOrphanedClass`, `deleteOrphanedClass`, `runIdentityMigration`) |
| **ClassIdentityStore** | Class-identity event log | In-memory event ring buffer (rebind / rebind-conflict / collision / orphan / revive); polling lifecycle for the Operations tab |

> **Note**: Detailed store documentation including state interfaces, actions, and implementation patterns is available in the [LLD documentation](./LLD/).

### 2. GraphQL Client (Apollo)

Centralized GraphQL client configuration with authentication and subscription support.

```typescript
// apolloClient.ts - Key Configuration

const apolloClient = new ApolloClient({
  link: ApolloLink.from([
    authLink,       // Injects Bearer token
    errorLink,      // Handles errors globally
    splitLink       // Routes to HTTP or subscription transport
  ]),
  cache: new InMemoryCache({
    typePolicies: { /* Custom merge policies */ }
  })
});
```

**Subscription Transport Selection:**

```typescript
// SSE (default) - CDN/CloudFront compatible
const sseLink = new SSELink({
  url: '/graphql',
  headers: () => ({ Authorization: `Bearer ${token}` })
});

// WebSocket - On-premise deployments
const wsLink = new GraphQLWsLink(
  createClient({ url: wsUrl, connectionParams: { token } })
);
```

**Error Handling:**

```typescript
const handleRefusal = createRefusalHandler({ auth: () => useAuthStore(), leave: leaveForOnce, basePath: BASE_URL });

const errorLink = new ErrorLink(({ error, operation, forward }) => {
  if (CombinedGraphQLErrors.is(error)) {
    // UNAUTHENTICATED is what the API says to every refused credential.
    // refusalAction() decides: sign in, refresh and retry once, or not admitted.
    return handleRefusal({ error, operation, forward });
  } else if (error.statusCode === 401 || error.statusCode === 403) {
    authStore.clearState(); leaveForOnce(`${BASE_URL}login`);
  }
});
```

A refusal of a token the browser believes current is answered with a forced token refresh and one retry: a failed refresh ends the session (`/login`), a successful retry shows nothing, and only a **freshly issued token that is refused again** means the deployment does not admit the account (see `DEPLOYMENT_ALLOWLIST` in the [Configuration guide](../../CONFIGURATION_GUIDE.md#deployment-access-multi-tenant-idp)). Then the SPA leaves for `/auth/not-admitted` — never `/login`, which would loop through the identity provider. A stale or absent token gets the ordinary sign-in without a retry. Details in [LLD/APOLLO_CLIENT.md → Error Link](./LLD/APOLLO_CLIENT.md#error-link).

### 3. Data Flow Editor

Interactive diagram editor built on Vue Flow.

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         Data Flow Editor                                │
├─────────────────────────────────────────────────────────────────────────┤
│    ┌─────────────────────────────────────────────┐  ┌───────────────┐   │
│    │              Canvas                         │  │   Palette     │   │
│    │                                             │  │               │   │
│    │   ┌─────┐         ┌─────┐                   │  │  [Process]    │   │
│    │   │ P1  │─────────│ S1  │                   │  │  [Store]      │   │
│    │   └─────┘         └─────┘                   │  │  [ExtEntity]  │   │
│    │                                             │  │  [Boundary]   │   │
│    │   ┌─────────────────────────────────────┐   │  │               │   │
│    │   │        Trust Boundary               │   │  └───────────────┘   │
│    │   │   ┌─────┐                           │   │                      │
│    │   │   │ P2  │                           │   │                      │
│    │   │   └─────┘                           │   │                      │
│    │   └─────────────────────────────────────┘   │                      │
│    └─────────────────────────────────────────────┘                      │
│                                                                         │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │                    Properties Panel (JSONForms)                 │    │
│  │  Name: [___________]  Type: [Process ▼]  MITRE: [T1190 ▼]       │    │
│  └─────────────────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────────────┘
```

**Node Types:**

| Node Type | Component | Visual |
|-----------|-----------|--------|
| Process | `ProcessNode.vue` | Circle |
| Store | `StoreNode.vue` | Cylinder |
| External Entity | `ExtEntNode.vue` | Rectangle |
| Trust Boundary | `BoundaryNode.vue` | Dashed container |

**Key Features:**
- Drag-and-drop from palette
- Edge creation via connection handles
- Multi-select with Shift+Click
- Nested boundaries with parent-child relationships
- Real-time property editing with JSONForms
- Neighbourhood highlight on selection (see [Neighbourhood highlight](#neighbourhood-highlight))
- Search the canvas by name with Ctrl/⌘F (see [Canvas search](#canvas-search))
- View mode and edit mode behind a padlock on the canvas rail (see [Edit lock](#edit-lock))

#### Edit lock

The canvas is either in view mode (locked) or edit mode, held in `flowStore.editMode` and toggled by the padlock button on the canvas rail. A model with elements opens locked; an empty model opens unlocked, since the only thing to do with it is add to it. Locked, the canvas does not move, connect or reroute elements, Backspace deletes nothing, and boundaries show no resize handles.

- Dropping an element from the palette onto a locked canvas turns edit mode on, creates the element and says so in a snackbar ("Edit mode is on. Click the padlock to lock the canvas again."). It is the drop that unlocks, not opening the palette or starting the drag, so a cancelled drag changes nothing.
- A drag let go over the palette itself is taken back, locked or not: a drop there would put the element where the panel hides it.
- Anything else dragged onto a locked canvas, a file from the desktop say, is refused.
- The palette's drag state ends with the drag, dropped or not (`useDragAndDrop` clears it on the document's `drop` and `dragend`), so a later drag from outside the page is never taken for one from the palette.

**Source:** `apps/dt-ui/src/stores/flowStore.ts` (`editMode`, `openedEmpty`, set in `fetchData`); padlock in `components/DataFlow/DataFlowBackground.vue`; the lock-bound Vue Flow props and the drop in `components/DataFlow/DataFlow.vue` (`handleDragOver`, `onCanvasDrop`); resize handles in `components/DataFlow/Nodes/BoundaryNode.vue`; drag state in `utils/dataFlowUtils.ts` (`useDragAndDrop`). Tests: `components/DataFlow/__tests__/DataFlow.paletteDrop.test.ts`, `utils/__tests__/dataFlowUtils.dragAndDrop.test.ts`.

#### Neighbourhood highlight

Selecting a component (process, store or external entity) brings its neighbourhood forward: its inbound flows draw in the `flow-in` colour and its outbound flows in `flow-out`, both thicker and with an arrowhead of the same colour, and the components at their other ends are outlined. Selecting a data flow draws that flow thicker in the foreground colour and outlines its two ends. Everything else on the canvas dims.

- Boundaries never dim: they show which flows cross a trust boundary.
- Dimmed elements keep the pointer, so clicking one moves the highlight to it.
- A selected boundary, the empty canvas (which selects the default boundary) or no selection gives no highlight.
- A flow from a component to itself counts as outbound.
- The highlight follows `flowStore.selectedItem` (a single selection) and is read from the current `nodes` and `edges`, not the selected object, so a deleted element clears it and a rerouted or reloaded one updates it.

**Mechanism.** `neighbourhood()` computes the focus, its inbound and outbound flow ids and its neighbouring components; `neighbourhoodCss()` turns that into rules that name the lit elements by Vue Flow's `data-id` attribute. `DataFlow.vue` writes the rules into one `<style data-dt-flow-focus>` element in the document head (through `textContent`, never markup), drops it when there is no highlight and removes it on unmount, and sets the `dt-flow-focus` class on the VueFlow root while a highlight is active. The same element and class carry the [canvas search](#canvas-search)'s matches while it has a query: `canvasCss` picks the search's rules or the neighbourhood's.

- Nothing is written to the store's elements or to `node.class`, which the [crown-jewel class](./LLD/FLOW_STORE.md#crown-jewel-node-class) and the drag-intersection feedback already use. The drag feedback is not stored state either: `DataFlow.vue` keeps the target boundary in an `intersectingId` ref and marks it only on the nodes it hands to the canvas (`canvasNodes`, a computed over the store's nodes).
- Ids are escaped as CSS string values, so an unexpected id cannot end the attribute string or the rule.
- The static dimming in `main.css` sits at `:where()` specificity, so the per-selection rules win whatever order the two stylesheets load in.
- The arrowheads are two markers of their own (`FLOW_ARROW_IN`, `FLOW_ARROW_OUT`) in a hidden SVG `<defs>`: an edge's Vue Flow arrowhead keeps the colour of its marker definition, not the line's stroke. Their size is fixed in canvas units (`markerUnits="userSpaceOnUse"`), so a thicker line does not grow its arrow.
- The two colours are the `flow-in` and `flow-out` theme tokens, defined in both the light and dark themes.

**Source:** `apps/dt-ui/src/utils/flowNeighbourhood.ts` (`neighbourhood`, `neighbourhoodCss`, `searchCss`, `FLOW_ARROW_IN`, `FLOW_ARROW_OUT`), applied in `components/DataFlow/DataFlow.vue` (`focus`, `canvasCss`); dimming in `components/DataFlow/Style/main.css` ("Neighbourhood focus"); colours in `plugins/vuetify.ts`.

#### Canvas search

Ctrl+F (⌘F on macOS) or the magnifier button at the top of the canvas rail opens a search field next to the rail. Typing lights every component, boundary and data flow whose name contains the text, and dims the rest: matched components and boundaries are outlined, matched flows drawn thicker in the foreground colour. A list under the field shows the best matches, each with its type and where it is: the boundary that holds it, or a flow's two ends ("web → db"). Picking a result selects it, frames it as an [element link](#linking-to-an-element) does, and closes the search. Esc or the close icon closes it and leaves the selection as it was.

- Matching ignores case, accents and repeated whitespace. The whole name ranks first, then the name's start, then a word's start inside it, then anywhere; within a rank by name, then components before boundaries before flows.
- An element with no name is never found, and neither is the model's default boundary, which is not a canvas node; its name is the context of what sits at the root.
- The list shows at most 50 results; the canvas lights every match. A query with no matches shows "No matches" and dims nothing.
- While the search has a query, its matches replace the selection's neighbourhood on the canvas; with the query emptied or the search closed, the neighbourhood shows again.
- Leaving the field hides the list only: the query and the lit matches stay while the canvas is panned or a match is clicked, and clicking back into the field shows the list again.
- The arrow keys move through the list and wrap; Enter picks the active result. Esc goes no further than the search.
- The shortcut takes the F key by letter or by position, so a non-Latin layout works. It stands down while typing in another input, text area or editable text, and while a dialog or menu is open (a tooltip or snackbar does not count), leaving the browser's find to them; inside the search's own field it stays the search's. Asking for the search while it is open puts the cursor back in the field.
- The search starts empty each time it opens, and closes when the editor switches to another model.

**Mechanism.** `searchCanvas()` compares the query with node labels and flow labels, both folded by `normalise()`, and returns every match, ranked. `CanvasSearch.vue` is a text field with a result list of its own rather than `v-autocomplete`, which clears its search text on blur and sets it to the picked value, while here the query must outlive the field's focus. It emits every match while it is open with a query (`matches`, `null` otherwise) and the picked result (`pick`), and exposes `focus()`.

- `DataFlow.vue` keeps `searchOpen` and `searchMatches`. `canvasCss` uses `searchCss()` while there is a match list and `neighbourhoodCss()` otherwise, in the same per-selection stylesheet as the [Neighbourhood highlight](#neighbourhood-highlight); an empty match list gives no rules, so nothing dims.
- A pick resolves through `resolveEditorLink`, and `selectAndFrame`, shared with the element link, selects it in the store and in Vue Flow and fits the view on it: a node on itself, a flow on its two ends. A result no longer on the canvas selects nothing.
- `openSearch` serves both the shortcut (`onSearchShortcut`, a document `keydown` listener from mount to unmount) and the rail button (`open-search` from `DataFlowBackground.vue`), and always refocuses the field.

**Source:** `apps/dt-ui/src/utils/flowSearch.ts` (`searchCanvas`, `CanvasSearchResult`) and `components/DataFlow/CanvasSearch.vue`; name matching in `utils/nameMatch.ts` (`normalise`, `rankName`), shared with the [Browser search](#browser-search); lighting in `utils/flowNeighbourhood.ts` (`searchCss`); wired in `components/DataFlow/DataFlow.vue` (`canvasCss`, `openSearch`, `onSearchShortcut`, `selectAndFrame`); rail button in `components/DataFlow/DataFlowBackground.vue`.

#### Boundary Zoning

Boundary **zoning** lets the modeller classify each security boundary by a trust tier and record how
it connects to its peers. A boundary carries four zoning fields in `node.data`:

| Field | Shape | Meaning |
|-------|-------|---------|
| `zone` | `Zone \| null` | Declared trust tier (`PUBLIC`, `EXPOSED`, `INTERNAL`, `RESTRICTED`, `UNTRUSTED`, `VENDOR`). `null` means "inherit". |
| `domains` | `string[]` | Free-form business-function tags (e.g. `payments`, `erp`). |
| `planes` | `Plane[]` | Operational role, projected to/from a 4-state `Role` (`UNDECIDED` / `WORKLOAD` / `MANAGEMENT` / `BOTH`). |
| `conduits` | `Conduit[]` | Directed "approved channels" to peer boundaries (a declared, justified connection). |

Zoning records **declared design intent, not a verified verdict.** The frontend computes no legality
or compliance result — it captures what the modeller asserts and presents it for review. A prospective
"does this channel hold up" verdict is deliberately left unimplemented in this surface.

**Effective zone and inheritance.** A boundary with `zone === null` inherits the nearest ancestor's
declared zone by walking the containment chain (`node.parentId`). With no ancestor declaring a zone,
it resolves to a default of `INTERNAL`. The resolution is a pure tree walk — no backend call:

```
Resolution of a boundary's effective zone (walk node.parentId upward):

  default boundary  ──────────────  no zone declared anywhere
        │                                  ↓
   ┌────┴─────────┐               source = 'default'  → INTERNAL  (pill hidden)
   │  "Corp net"  │  zone = INTERNAL
   │              │               source = 'declared' → INTERNAL  (solid pill)
   │   ┌──────────┴──┐
   │   │ "App tier"  │  zone = null
   │   │             │            source = 'inherited' from "Corp net" → INTERNAL  (dimmed pill)
   │   │   ┌─────────┴──┐
   │   │   │ "CDE"      │  zone = RESTRICTED
   │   │   │            │         source = 'declared' → RESTRICTED  (solid pill)
   │   │   └────────────┘
   │   └─────────────────┘
   └──────────────────────┘
```

`resolveEffectiveZone` returns `{ zone, source: 'declared' | 'inherited' | 'default', from? }`, where
`from` names the ancestor for an `'inherited'` result. The walk is depth-capped (`MAX_DEPTH = 50`) and
cycle-guarded, mirroring the server-side containment traversal ceiling.

**Supporting pure utilities.** The read-side logic lives in framework-free, unit-testable modules under
`apps/dt-ui/src/utils/`, so the components stay thin consumers:

| Module | Key exports | Role |
|--------|-------------|------|
| `effectiveZone.ts` | `resolveEffectiveZone`, `EffectiveZone`, `DEFAULT_ZONE` (`INTERNAL`), `MAX_DEPTH` | Inheritance walk over the boundary graph. |
| `boundaryTree.ts` | `buildBoundaryTree`, `flattenBoundaryTree`, `isAncestorBoundary` | Flat `Node[]` → containment forest; pre-order flatten with depth; cycle-safe ancestor test. |
| `zoneColor.ts` | `ZONE_LABEL`, `ZONE_PILL_WORD`, `ZONE_HINT`, `ZONE_COLOR`, `zonePill`, `ZONE_CHOICES`, `INHERIT`, `zoneOfChoice`, `Role`, `ROLE_LABEL`, `ROLE_HINT`, `planesToRole` / `roleToPlanes` | Display vocabulary: plain-language labels, short pill words, "reachable by" hints, the colour ramp, the pill decision, the choices of the zone field (with "Inherit from the parent" for no zone of its own), the roles with a hint each, and the `planes` ↔ `Role` mapping. |

Colour is **reinforcement only** — the pill always shows a word, so the encoding stays colourblind-safe.

**Components.** Zoning is authored, reviewed, and rendered through four surfaces, all reading the store's
[zoning getters](./LLD/FLOW_STORE.md#boundary-zoning-getters) (`boundaryById`, `allBoundaries`,
`effectiveZone`):

| Component | File | Role |
|-----------|------|------|
| **Zone pill** | [`DataFlow/Nodes/BoundaryNode.vue`](../../../apps/dt-ui/src/components/DataFlow/Nodes/BoundaryNode.vue) | Renders the effective zone on the boundary in the diagram via `zonePill`: solid for `declared`, dimmed + italic for `inherited`, hidden for `default`. |
| **Zoning tab** | [`DataFlow/SettingsTabs/SettingsZoningTab.vue`](../../../apps/dt-ui/src/components/DataFlow/SettingsTabs/SettingsZoningTab.vue) | Buffered authoring of `zone` / `domains` / role / conduits for one boundary; the parent owns the buffer and commits via the boundary's existing **Save**. See [Element Settings Window → The Zoning tab](./LLD/SETTINGS_WINDOW.md#the-zoning-tab). |
| **Zone field** | [`DataFlow/BoundaryZoning/ZoneSelect.vue`](../../../apps/dt-ui/src/components/DataFlow/BoundaryZoning/ZoneSelect.vue) | The trust zone as a field, in the Zoning tab and in each row of the overview. It always shows a zone: the boundary's own with a filled square, an inherited or default one in italics with a dashed square. |
| **Channel dialog** | [`DataFlow/BoundaryPicker/ChannelDialog.vue`](../../../apps/dt-ui/src/components/DataFlow/BoundaryPicker/ChannelDialog.vue) | Approves and removes the directed conduits of one boundary, on the shared [choosing dialog](./DESIGN_LANGUAGE.md#choosing-one-out-of-many). The Zoning tab and the Zoning overview both open it. It stays open and hands each change to its host at once (`add`, `remove`), which keeps it until Save. It filters the peers by **All** / **Approved**, shows a peer's resolved zone, role and domains, and warns (never blocks) on a structurally-nested pick. |
| **Zoning overview** | [`DataFlow/BoundaryZoning/BoundaryZoningOverview.vue`](../../../apps/dt-ui/src/components/DataFlow/BoundaryZoning/BoundaryZoningOverview.vue) | Model-wide table of the boundaries, nested, or flat while filtered or searched: buffered editing of zones, roles and channels (the channel count, or **Add**, opens the channel dialog over it), a zone set on all the ticked rows, where each zone comes from, an **All** / **Not set** filter with counts, and a "not set" count on a folded parent. A boundary's name closes it and opens the boundary's Zoning tab. Opened from the canvas toolbar's shield button in [`DataFlow/DataFlowBackground.vue`](../../../apps/dt-ui/src/components/DataFlow/DataFlowBackground.vue). |

The tab and the overview are both **buffered**: edits accumulate and are written on Save, through the store's
`updateNode`. The tab's buffer holds one boundary; the overview's holds what changed on each boundary of the model
(`composables/useZoningEdits.ts`). See [Implementation Patterns — Boundary zoning](./LLD/Data%20architecture/IMPLEMENTATION_PATTERNS.md#4-boundary-zoning--two-buffered-surfaces)
for how each works.

### 4. Dynamic Module System

Runtime-extensible architecture for frontend plugins. A module frontend is a bundle plus a manifest naming the component keys it registers. No module frontend is fetched before the app mounts; a module's bundle loads the first time one of its keys is needed.

```
┌─────────────────────────────────────────────────────────────────────────┐
│                      Module Loading Flow                                │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  1. App Startup                                                         │
│     └─→ initializeApolloClient(), authStore.initializeAuthMode()        │
│     └─→ ModuleLoader.exposeHostDependencies()                           │
│         └─→ window.__HOST_DEPENDENCIES__                                │
│     └─→ app.mount('#app')            (no module frontend fetched)       │
│                                                                         │
│  2. First Use                                                           │
│     └─→ moduleLoader.ensure(key)                                        │
│         ├─→ getFrontendModuleManifest (once): key → owning module       │
│         └─→ GET /module-bundles/<name>/<sha256>/bundle.js (once each)   │
│                                                                         │
│  3. Module Installation                                                 │
│     ├─→ Check the bytes against the hash, if crypto.subtle exists       │
│     ├─→ Dynamic import(blobUrl)                                         │
│     └─→ module.install(hostDependencies)                                │
│         └─→ componentRegistry scoped to the module's own keys           │
│                                                                         │
│  4. Render                                                              │
│     └─→ Reactive registry lookup renders the component                  │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

**Host Dependencies:**

```typescript
// Exposed to modules via window.__HOST_DEPENDENCIES__ (services/ModuleLoader.ts)
interface HostDependencies {
  useHostContext: typeof useHostContext;
  services: {
    componentRegistry: typeof componentRegistry; // install() gets a scoped view
  };
  __VUE__?: any;                // the host's Vue runtime
  __JSONFORMS__?: {             // the host's JSONForms engine, no renderers
    core: typeof JsonFormsCore;
    vue: typeof JsonFormsVue;
  };
  __APP_CONTEXT__?: any;        // the host app context
  reporting?: ReportingKit;     // the report kit (optional; see 9. Report Kit)
}

// The version of this shape and of the host's Vuetify (1: Vuetify 3, 2: Vuetify 4);
// a module's manifest names the range it supports.
const HOST_API_VERSION = 2;
```

The loading flow, failure handling and scoped registry are in [Dynamic Module System](./LLD/MODULE_SYSTEM.md).

### 5. Authentication Flow

OIDC/OAuth2 implementation with PKCE.

```
┌─────────────────────────────────────────────────────────────────────────┐
│                      Authentication Flow                                │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  1. User clicks Login                                                   │
│     └─→ authStore.login()                                               │
│         ├─→ Generate state, nonce, code_verifier                        │
│         ├─→ Store in sessionStorage                                     │
│         └─→ Redirect to OIDC provider                                   │
│                                                                         │
│  2. Provider redirects back with code                                   │
│     └─→ /auth/callback route                                            │
│         └─→ authStore.handleCallback()                                  │
│             ├─→ Validate state parameter                                │
│             ├─→ Exchange code for tokens (with code_verifier)           │
│             └─→ Store tokens, decode user info                          │
│                                                                         │
│  3. Authenticated requests                                              │
│     └─→ Apollo authLink                                                 │
│         └─→ Injects Authorization: Bearer {token}                       │
│                                                                         │
│  4. Token refresh (before expiration)                                   │
│     └─→ authStore.ensureValidToken()                                    │
│         └─→ If token expires in < 5 min                                 │
│             └─→ authStore.refreshToken()                                │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

**Supported Providers:**

| Provider | Configuration |
|----------|---------------|
| AWS Cognito | Hosted UI with custom domain support |
| Keycloak | Realm-based endpoints |
| Auth0 | Tenant URL configuration |
| Zitadel | Standard OIDC discovery |
| Generic OIDC | Manual endpoint configuration |

### 6. Modules Page

[`pages/modules.vue`](../../../apps/dt-ui/src/pages/modules.vue) hosts two tabs:

| Tab | Audience | Surface |
|-----|----------|---------|
| **Configuration** | All authenticated users | [`ModuleConfigList`](../../../apps/dt-ui/src/components/Modules/ModuleConfigList.vue): the modules that declare a settings template first, each unfolding to its [`ModuleSettingsForm`](../../../apps/dt-ui/src/components/Modules/ModuleSettingsForm.vue) (save + reset), then the others as plain rows. A save also loads the module again on the server; a failed save keeps what was typed |
| **Operations** | Admin role only — gated client-side via `authStore.hasRole('admin')`, defence-in-depth in front of the server-side `requireAdmin(ctx)` gate | Class-identity diagnostics + reconciliation |

The Operations tab is the UI for the backend class-identity admin surface. It shows one of its four parts at a time (module health, orphaned classes, identity events, identity migration), under the warning about class ids. Its components live in [`components/Modules/`](../../../apps/dt-ui/src/components/Modules/) and [`components/Dialogs/Module/`](../../../apps/dt-ui/src/components/Dialogs/Module/):

| Component | Purpose |
|-----------|---------|
| [`BlockedInstallsBanner`](../../../apps/dt-ui/src/components/Modules/BlockedInstallsBanner.vue) | Top-of-tab alert when one or more modules have `rebindConflicts`. Click-through opens `ConflictResolutionDialog` for the affected module |
| [`ModuleHealthTable`](../../../apps/dt-ui/src/components/Modules/ModuleHealthTable.vue) | Per-module row with `lastInstallStatus`, `lastAttemptedInstall`, `idRebindPolicy`, `constraintsHealthy` and the conflict count. The conflict count opens the identity events filtered by the module |
| [`OrphanedClassesPanel`](../../../apps/dt-ui/src/components/Modules/OrphanedClassesPanel.vue) | One table of `Module.orphanedComponentClasses` + the six sibling lists over all modules, grouped by kind. Per-row revive / delete actions emit events that the page wires to the store actions |
| [`IdentityEventTimeline`](../../../apps/dt-ui/src/components/Modules/IdentityEventTimeline.vue) | Renders `ClassIdentityEvent[]` (rebind / rebind-conflict / collision / orphan / revive). Polls the server on a 10-second interval when enabled; visibility-aware (paused when the tab is hidden) |
| [`IdentityMigrationPanel`](../../../apps/dt-ui/src/components/Modules/IdentityMigrationPanel.vue) | Wraps `runIdentityMigration` with a dry-run / apply toggle and renders the returned `IdentityMigrationReport.details` |
| [`ConflictResolutionDialog`](../../../apps/dt-ui/src/components/Dialogs/Module/ConflictResolutionDialog.vue) | The classes in `Module.rebindConflicts` with both ids. Updates the picked ones to the module's id, one after the other, with `migrateClassId(newId: moduleDeclaredId)`; what failed or was stopped can be tried again |
| [`CascadeDeleteDialog`](../../../apps/dt-ui/src/components/Dialogs/Module/CascadeDeleteDialog.vue) | Confirms hard-delete of an orphaned class. Says from `incomingInstancesByType` what is deleted with it and what is left damaged, asks for the class name when something uses the class, and refuses more than the server deletes at once (1000) |

The page lazily loads admin data the first time the Operations tab is opened (`fetchModulesWithIdentity` + `fetchEvents`), and again after a save or a reset on the Configuration tab, which reads the module list without the identity data. The event timeline supports opt-in 10-second polling, which runs only while the events are on show in a visible window.

### 7. Finding Disposition Surface

Users can record a structured decision on a SYSTEM-generated finding (an Exposure or a Countermeasure) instead of deleting it. The same surface renders in two venues: an element's or a data item's exposures, and a control's countermeasures. Each venue is a compact table and a full view, a dialog over it. The two share their logic (a composable) and their parts (components), so they cannot drift.

| Piece | File | Role |
|-------|------|------|
| Composable | [`composables/useFindingDisposition.ts`](../../../apps/dt-ui/src/composables/useFindingDisposition.ts) | Provenance icon matrix, kind label (incl. `WAIVED`), active-before-disposed sort (`partitionAndSort`), stale `rowClass`, dialog-state shape + opener, shared `ERROR_MESSAGES` |
| Dialog | [`components/Dialogs/Exposure/DispositionDialog.vue`](../../../apps/dt-ui/src/components/Dialogs/Exposure/DispositionDialog.vue) | Shared dialog; `findingType: 'EXPOSURE' \| 'COUNTERMEASURE'` prop drives pickable kinds, title, and Save/Clear dispatch |
| Full view | [`components/Disposition/FindingsView.vue`](../../../apps/dt-ui/src/components/Disposition/FindingsView.vue) | The body and the foot of both full views: the list with its **All** / **Pending** filter, the details of the selected finding, and its actions. It changes nothing itself: each action is an event for the venue |
| Table cells | [`components/Disposition/FindingNameCell.vue`](../../../apps/dt-ui/src/components/Disposition/FindingNameCell.vue), [`TechniquesCell.vue`](../../../apps/dt-ui/src/components/Disposition/TechniquesCell.vue) | The name (provenance icon, link, lifecycle badge), and the first MITRE id with `+N` for the rest |
| Row helpers | [`utils/findingRows.ts`](../../../apps/dt-ui/src/utils/findingRows.ts) | A finding's name in words (`findingName`), its facts (`findingFacts`), and its MITRE entries as `MitreRow`s: in titled groups for the full view's `mitreOf` prop (`groupsOfExposure`, `groupsOfCountermeasure`), and as one list for the table (`techniquesOfExposure`, `entriesOfCountermeasure`) |
| Exposure venue | [`components/DataFlow/ExposuresPanel.vue`](../../../apps/dt-ui/src/components/DataFlow/ExposuresPanel.vue) | The table in the Exposures tab and the full view in `ExposuresDialog.vue`, with the exposure writes. See [The Exposures tab](./LLD/SETTINGS_WINDOW.md#the-exposures-tab) |
| Countermeasure venue | [`components/Dialogs/Control/CountermeasuresTab.vue`](../../../apps/dt-ui/src/components/Dialogs/Control/CountermeasuresTab.vue) | The table in the control dialog's Countermeasures tab, the full view `Countermeasures of <control>`, and the countermeasure writes |

**Actions by state.** The tables have no actions on their rows. The foot of the full view has them, by `isUserAuthored(item)` and the finding's state. USER findings (including Supersede clones) have **Edit** and **Delete**. SYSTEM findings cannot be edited or deleted: a stale one has **Review**, a pending one **Dispose** and **Affirm**, a confirmed one **Add note**, a disposed one **Edit disposition**, and a live one also **Customize** (Supersede). A venue adds its own buttons through the `start` and `first` slots, as the exposures do with **Add issue** and **Add risk**; the countermeasures add none.

**The countermeasures' venue.** `ControlDialog.vue` reads the list, passes it to `CountermeasuresTab.vue`, and reads it again when the tab emits `changed`.

- When the list cannot be read, the tab says so with **Try again** (the `failed` prop), in place of *No countermeasures yet*.
- Each decision is written at once and does not make the control dialog dirty.
- The tab is mounted `eager`, so the **Undo** in its message still works while another tab shows.
- The full view lists the techniques the countermeasure acts on first, in a group for each action (**Mitigates**, **Detects** and so on), each with the link's `justification` (`MitreRow.reason`), in full, or else the technique's description. **Puts in place** follows: the ATT&CK mitigations, the D3FEND techniques, then the ATLAS mitigations. As for exposures, MITRE's own descriptions are cut to four lines; the MITRE dialog has all of the text. The table's **Technique** column has the same order, each entry once.
- Creating or customizing a finding sets the filter back to **All** (`showAll`), as one of the person's own is never pending. The exposures' venue does the same.

**Staleness.** Each venue has a stale count (`dispositionStale === true`) and a pending count, shown as `(N)` badges on its tab: `ControlDialog.vue` computes them for the Countermeasures tab, and `ExposuresPanel.vue` emits `update:staleCount` and `update:pendingCount`. Stale rows render with a `row-stale` left-border treatment via the shared `rowClass` helper.

**Unlinked references.** [`components/Disposition/UnresolvedReferencesBadge.vue`](../../../apps/dt-ui/src/components/Disposition/UnresolvedReferencesBadge.vue) renders a finding's read-only `unresolvedReferences` as an outlined warning chip, "N unlinked", with the references listed in a tooltip. It sits after the technique ids in both tables (`TechniquesCell.vue`), and over the MITRE entries in the full view. It renders nothing when every reference linked. The backend sets the marker; see [Reference resolution](../backend/LLD/SET_INSTANTIATION_ATTRIBUTES.md#reference-resolution).

**Supersede (Fork) flow.** **Customize** calls `flowStore.supersedeExposure` / `controlsStore.supersedeCountermeasure`, which delegate to the pure dt-core orchestrators (`executeSupersedeFlow` / `executeSupersedeCountermeasureFlow`). The flow clones the SYSTEM finding into an editable USER copy and disposes the original as `SUPERSEDED`. If the disposal half fails after the copy is created, the venue shows a `warning` snackbar with a **Retry** action. Stores are thin passthroughs to dt-core; the venue refetches after a successful write. See [Implementation Patterns — Shared Surface Patterns](./LLD/Data%20architecture/IMPLEMENTATION_PATTERNS.md#shared-surface-patterns) for the composable / dialog / passthrough / partial-failure mechanics, and the [dt-core disposition operations](../dt-core/GRAPHQL_OPERATIONS.md#disposition-operations) for the result-envelope contract.

### 8. MITRE Technique Picker

An inline picker, with a dialog to browse all entries, for attaching MITRE techniques, defenses, or mitigations to a finding. It blends instant local matching with server-side semantic search, and degrades gracefully when the semantic tier is unavailable.

| Piece | File | Role |
|-------|------|------|
| Wrapper | [`components/Mitre/TechniquePicker/TechniquePicker.vue`](../../../apps/dt-ui/src/components/Mitre/TechniquePicker/TechniquePicker.vue) | Multi-bind `v-model: string[]` of `mitreId`s; composes chips + inline input + browse dialog; pushes recents on commit |
| Inline input | [`components/Mitre/TechniquePicker/TechniquePickerInline.vue`](../../../apps/dt-ui/src/components/Mitre/TechniquePicker/TechniquePickerInline.vue) | Typeahead with synchronous local tier and 300 ms-debounced vector tier; exposes `seedSearch()` for "Suggest matches" |
| Result rows | [`components/Mitre/TechniquePicker/TechniquePickerResults.vue`](../../../apps/dt-ui/src/components/Mitre/TechniquePicker/TechniquePickerResults.vue) | The dropdown's rows: monospace ID + name + tactic + one-line description; 3-dot similarity meter for `VECTOR_SIMILARITY` |
| Browse dialog | [`components/Mitre/TechniquePicker/TechniqueChooserDialog.vue`](../../../apps/dt-ui/src/components/Mitre/TechniquePicker/TechniqueChooserDialog.vue) | All entries of one kind, searched and filtered by tactic, with the selected one's description and a link to its MITRE page; stays open for several. See [Browsing all entries](#browsing-all-entries) |
| Tactic facets | [`components/Mitre/TechniquePicker/tacticFacets.ts`](../../../apps/dt-ui/src/components/Mitre/TechniquePicker/tacticFacets.ts) | The order of the browse dialog's **Tactic** filter, that of the matrix: ATT&CK and ATLAS by each entry's `tacticOrder`, D3FEND by its own fixed order; a tactic without a position goes last; no facets for mitigation kinds |
| Store | [`stores/techniqueSuggestionsStore.ts`](../../../apps/dt-ui/src/stores/techniqueSuggestionsStore.ts) | Vector-tier match results + locally hydrated catalog, keyed by `MitreKind` (all five kinds, ATLAS included); tracks `vectorAvailable` + `vectorDisabledReason` |
| Recents | [`composables/useRecentTechniques.ts`](../../../apps/dt-ui/src/composables/useRecentTechniques.ts) | Auth-scoped, model + kind scoped localStorage MRU list (max 8) |

**Two-tier matching.** The inline input runs a synchronous scan over the store's hydrated catalog for the deterministic tiers (`EXACT_ID` / `PREFIX_ID` / `NAME_MATCH` / `DESCRIPTION_MATCH`), giving instant feedback. When the query is at least 4 characters and has no local exact-ID hit, it also fires a debounced server call to the vector tier (`VECTOR_SIMILARITY`) through `techniqueSuggestionsStore.matchTechniques` → `DtMitre.matchTechniques`. Vector results that duplicate a local row are suppressed.

**The exposure dialog's tabs.** `ExposureDialog.vue` has a tab for each framework, **ATT&CK Techniques** and **ATLAS Techniques**. Each is a [`TechniqueTab.vue`](../../../apps/dt-ui/src/components/Mitre/TechniquePicker/TechniqueTab.vue): the picker for one kind, with **Suggest matches** over it. The ATLAS links are written only when that selection changed, so an exposure can be saved where the ATLAS data is not loaded.

**The countermeasure dialog's tabs.** [`CounterMeasureDialog.vue`](../../../apps/dt-ui/src/components/Dialogs/Control/CounterMeasureDialog.vue) has a tab for each of the five kinds.

- **ATT&CK Mitigations**, **D3FEND Techniques** and **ATLAS Mitigations** are each a `TechniqueTab.vue`.
- **ATT&CK Techniques** and **ATLAS Techniques** are each a [`TechniqueActsTab.vue`](../../../apps/dt-ui/src/components/Mitre/TechniquePicker/TechniqueActsTab.vue): a `TechniqueTab.vue` with its chips off and, in its slot, a line for each technique with a menu of what the countermeasure does to it. A new one starts as `mitigates`, and a technique always keeps at least one action.
- [`utils/countermeasureActs.ts`](../../../apps/dt-ui/src/utils/countermeasureActs.ts) has the labels, the hints and `COVERAGE_GROUPS`, how the coverage counts each action. Only the ATT&CK tab shows those groups, as ATLAS techniques are not in the coverage.
- A save looks up only the kinds whose selection changed, so the MITRE data of the others need not be loaded. When an entry picked cannot be found, nothing is saved and a message says so.

**Suggest matches.** `TechniqueTab.vue` has a **Suggest matches** button, off until the finding's description has 20 characters, that calls the picker's `seedSearch()` with the finding's description. This seeds the vector tier directly — bypassing the keystroke debounce — and widens the per-query budget (`topN = 10`) because description-seeded queries are diffuse and the genuinely relevant technique can rank below the typed-input default of 3.

**Graceful degradation.** When the server reports `vectorAvailable: false`, the picker keeps the deterministic tiers working and shows a caption explaining why semantic search is unavailable — one of four messages mapped from `vectorDisabledReason` (`EMBEDDING_DISABLED`, `NO_VECTORS`, `MODEL_MISMATCH`, `EMBEDDER_BUSY`). For `EMBEDDING_DISABLED` (the embedder is off or not ready, or the database cannot run vector search) it reads *Semantic search is unavailable on this deployment right now — showing name-based matches.* For `EMBEDDER_BUSY` (the embedder was too busy to embed that request's query in time) it reads *Semantic search is busy right now — showing name-based matches. Try again in a moment.* The catalog is hydrated through the `DtMitreAttack` / `DtMitreDefend` / `DtMitreAtlas` surfaces; `DtMitre` is used only for the vector tier. For ATT&CK and ATLAS techniques each catalog entry carries its earliest tactic by `matrix_order`, with that position as `tacticOrder`, which the tactic facets sort by. See the [dt-core `DtMitre` operations](../dt-core/GRAPHQL_OPERATIONS.md#dtmitre) and the [MITRE technique matching types](../dt-core/DOMAIN_MODEL.md#mitre-technique-matching).

**ATLAS links.** The exposures' table and full view show the ATLAS techniques that exploit an exposure, and the countermeasures' ones the ATLAS techniques a countermeasure acts on and the ATLAS mitigations it implements. An ATLAS entry opens in the MITRE dialog, as the others do. Both dialogs edit these links.

#### Browsing all entries

The MITRE picker and the class picker each offer "Browse all", which opens a dialog with the whole catalogue: `TechniqueChooserDialog.vue`, and [`DataFlow/ClassPicker/ClassChooserDialog.vue`](../../../apps/dt-ui/src/components/DataFlow/ClassPicker/ClassChooserDialog.vue), which a control's **Add class** opens too. Both, the approved-channel dialog and the [model and control chooser](#choosing-a-model-or-controls) are built on the shared [`ChooserDialog.vue`](../../../apps/dt-ui/src/components/Dialogs/General/ChooserDialog.vue); see [Design Language → Choosing one out of many](./DESIGN_LANGUAGE.md#choosing-one-out-of-many).

- **The whole catalogue is read and searched in the browser.** The classes come, each time the dialog opens, from `classSuggestionsStore.loadClasses`, which reads every page of `listClasses`; the MITRE entries from the hydrated catalog. [`utils/chooser.ts`](../../../apps/dt-ui/src/utils/chooser.ts) ranks the matches (`bestFirst`: name, then the line under it, then the description) and counts the filters' values (`filterOptions`).
- **Similar ones** come from the server, a moment after the typing stops ([`composables/useSimilar.ts`](../../../apps/dt-ui/src/composables/useSimilar.ts)): at most ten that are not matches already, under the heading **Similar**. Classes come from `matchClasses`, by name or meaning, for a search of two characters or more. MITRE entries come from the vector tier, for four or more; the server uses that tier only when no text matches.
- **One or several.** For an element, choosing a class closes the dialog. For a control's classes (`multiple`) and for MITRE entries it stays open, and what was added can be removed there too (`remove-request`).
- **Events.** Both pickers emit `picker:browse-open`, with the search it opens with, and `picker:browse-close`.

#### The MITRE dialog

[`components/Dialogs/Mitre/MitreDialog.vue`](../../../apps/dt-ui/src/components/Dialogs/Mitre/MitreDialog.vue) shows one entry of the MITRE data: a technique or a mitigation of ATT&CK (`kind`: `technique`, `mitigation`) or ATLAS (`atlas-technique`, `atlas-mitigation`), or a D3FEND technique (`defend`), by its `mitreId`. It opens from the exposures (`ExposuresPanel.vue`), a control's countermeasures (`CountermeasuresTab.vue`), the picker's selected chips (`TechniquePickerChips.vue`) and the countermeasure dialog's technique lines (`TechniqueActsTab.vue`), and from a module's view through [`openMitreDialog`](LLD/MODULE_SYSTEM.md#exposed-services) (`mitreDialogStore`, mounted in `layouts/default.vue`). The host mounts it anew for each entry, and gives focus back to what opened it.

- **What it shows** is worked out by [`utils/mitreEntry.ts`](../../../apps/dt-ui/src/utils/mitreEntry.ts): what the entry is, its tactics, its description, and the entries it is related to.

  | Kind | Related entries |
  |------|-----------------|
  | ATT&CK technique | The technique it is part of, its sub-techniques, its mitigations |
  | ATLAS technique | The same, from ATLAS, and the ATT&CK techniques it cites (**Related ATT&CK techniques**) |
  | ATT&CK or ATLAS mitigation | The techniques it works against |
  | D3FEND technique | The technique it is part of, its sub-techniques |

- **A related entry** opens in the same dialog, and **Back to `<id>`** returns to the one before. Only the latest read counts, so a slow one of an entry already left changes nothing.
- **Open on attack.mitre.org** (or **atlas.mitre.org**, or **d3fend.mitre.org**) opens the public page in a new tab. In [`utils/mitreUrl.ts`](../../../apps/dt-ui/src/utils/mitreUrl.ts), `mitreUrl` builds an ATT&CK or ATLAS address from the id. A D3FEND page is named after the technique's `uri`, so `defendUrl` needs the entry read first.
- **A failed read** says so in place of the description, with **Try again**.

### 9. Report Kit

`src/reporting/` is the report kit that module views use to export a report. The host exposes one kit per page, as `window.__HOST_DEPENDENCIES__.reporting` and as `useHostContext().reporting`. It frames a module's sections into one self-contained, printable HTML document with the installation's brand (or the default Dethernety brand), draws the model diagram from a report's stored graph, reads an analysis's report details, and saves the file.

| File | Role |
|------|------|
| `index.ts` | The `ReportingKit` interface and the page's one kit (`getReportingKit`) |
| `frame.ts`, `frame.css.ts` | `buildReport`: cover, sections, footer, print stylesheet, `FrameStrings` |
| `diagram.ts` | `renderModelDiagram`: the stored model graph as SVG |
| `brand.ts` | `brand()`: the brand from `/config`, or the default Dethernety brand when it carries none, with the logo inlined as a data URI |
| `reportDetails.ts` | `reportDetails.get()`, and the read, suggestion and save the Report details dialog uses through `reportDetailsStore`; all three go through dt-core's `DtReportDetails`, which holds the GraphQL documents |
| `user.ts`, `userName.ts` | `currentUser()`: the signed-in user's display name, never an opaque id |
| `escape.ts` | `escapeHtml`, and the CSS string escaping the page margins use |
| `download.ts` | `download()`: the only code that knows the output format |

The frame, the diagram and escaping are pure functions: strings and data in, a string out. Only three members read anything: `brand()` fetches `/config` and the logo (the installation's, or the default's `img/DT.png` from dt-ui's own origin) once per page load, `reportDetails.get()` runs one GraphQL query through dt-core's `DtReportDetails`, and `currentUser()` reads the auth store. `download()` is the one function that touches the DOM.

The analysis results page (`pages/analysisresults.vue`) hosts the **Report details** dialog (`components/Dialogs/Analysis/ReportDetailsDialog.vue`), so no module builds its own editor. The module contract, its rules and an example are in [Dynamic Module System → Report Kit](./LLD/MODULE_SYSTEM.md#report-kit).

The dialog edits the client, the author and the project, each with a counter, and up to ten custom fields: rows of a label and a value with a remove button, added with **Add field**.

- **It mirrors the server's rules** (see [ReportDetailsResolverService](../backend/LLD/CUSTOM_RESOLVER_SERVICES_DOCUMENTATION.md#10-reportdetailsresolverservice)): lengths counted in code points, a label with a visible letter or digit, labels unique as a reader sees them, and the 4 KiB size of the stored details, so a form with every field within its limit can still be too large in total. It does not check for control or text-direction characters; the server refuses them, and the dialog shows the message for the code. A row's problem shows once the user moves out of one of its fields. The limits, the label rules and the message for each server error code are in `utils/reportDetailsInput.ts`; the server stays the one that enforces them.
- **Save sends only the keys the user changed,** so it leaves what another editor set in other keys. A changed custom-field list is sent whole.
- **The suggestion** (`suggestReportDetails`) is offered only when the form is entirely empty, as a one-line summary. **Use these details** fills every field from it; nothing is saved until **Save**.

### 10. Browser

`pages/browser.vue` (`/browser?dir=<folder id>`, `dir=root` for Home) shows one folder: its subfolders, then its models and controls as tiles. The header holds the [folder path](#folder-path) with the folder's own buttons after it, then the [Browser search](#browser-search) and the **New** menu. The folder shown is also `folderStore.selectedFolder`, which is persisted, so the left rail's **Browser** link, which names no `dir`, returns to it.

Each tile has a line of facts, built in `utils/browserFacts.ts` and drawn by `components/Browser/FactsLine.vue`. A model's facts come from `composables/useModelFacts.ts`, which the [model chooser](#choosing-a-model-or-controls) uses too. When the page opens, it reads the issue list and the whole risk list (`issuesStore.fetchAll()`, `riskRegisterStore.fetchAll()`) and counts each model's unfinished issues and open risks from them. A list that failed, was cut short or covers only some models gives no counts. When a model was last opened comes from `useRecentModels`, which keeps the last 8 models the user opened in this browser. What a folder holds comes from the folder list, which is read again after a model or control is created, moved or deleted.

#### Browser search

A field in the header, between the folder buttons and the **New** menu (placeholder "Search models and controls"), finds models and controls by name in every folder. Folders themselves are not searched. A list under the field shows up to 50 results, each with its kind (Model or Control) and its folder path. Enter or a click opens a result: a model in the data flow editor, a control in its dialog over the Browser. Alt+Enter or the row's folder icon (**Show in folder**) goes to the result's folder, scrolls its tile into view and outlines it for 2.5 seconds.

- Matching is the [canvas search](#canvas-search)'s: case, accents and repeated whitespace are ignored, and the whole name ranks first, then the name's start, then a word's start inside it, then anywhere. Within a rank: by name, then models before controls, then by folder path. An item with no name is never found.
- A path longer than four entries shows as Home / … / the last two, as the [folder path](#folder-path) does; the row's tooltip has the full path.
- The arrow keys move through the list and wrap. Esc clears the query; with the field empty, Esc leaves it. The field's clear button empties it. Leaving the field hides the list and keeps the query.
- Below a window width of 1100px the field is a magnifier button. The field it opens folds back into the button when it loses the focus with nothing typed. A window narrowed while the field is in use keeps the field open.
- Until the first index arrives the list reads "Searching…". If that fetch fails it reads "The search is unavailable right now. Click into the field to try again."

**Mechanism.** The content index is the id, name and folder id of every model and control. `DtFolder.getContentIndex()` reads it in one light query (`GET_CONTENT_INDEX`, `network-only`), and `folderStore.fetchContentIndex()` passes it on without keeping it in the store's state, resolving `null` on failure. `BrowserSearch.vue` fetches it, and the folder list with it (`folderStore.fetchFolders({ quiet: true })`, which leaves the page's loading and error state alone), each time the field gains the focus, so items and folders created, renamed or moved since, here or elsewhere, are found and placed. The last index stays in use while the next loads or if it fails, and an earlier fetch that answers late is dropped. Matching runs in the browser: `searchContent()` folds and ranks names with `normalise()` and `rankName()` from `utils/nameMatch.ts`, the functions the canvas search uses, and builds each path from the store's folder list with `folderAncestors()`, the walk the folder path uses.

- Like `CanvasSearch.vue`, the field is a text field with a list of its own (the combobox pattern), so the query outlives the focus.
- The list is teleported to the app root (`.v-application`, so the theme applies) and placed under the field with `position: fixed`, from the field's box, again on resize and on any scroll while it shows. Inside the header it would be clipped by the header card, which is also translucent and painted over by the content below it.
- Opening a model (`openFromSearch`) first sets `folderStore.selectedFolder` to the model's folder and replaces the Browser's URL with that folder's `dir`, then pushes `/dataflow?id=<model>`. Back and the rail's **Browser** link then return to the model's folder. A flag (`leavingForModel`) stops that interim navigation from fetching the folder's models and controls. If the editor navigation is refused or throws (a guard, or the editor's code failing to load), the flag is cleared and the page loads the folder its URL now names.
- Show in folder (`showInFolder`) pushes the folder's `dir` when it is not the one shown and sets `foundId`. Once models and controls have loaded, the tile whose `data-browser-item` is that id scrolls into view and carries `tile-found` until the timer clears it.
- A control from another folder is not in `controlsStore.controls`, which holds the folder shown; `ControlDialog` then takes its title from the name the control was last saved with.

**Source:** `apps/dt-ui/src/components/Browser/BrowserSearch.vue`; matching in `utils/browserSearch.ts` (`searchContent`, `pathText`, `BrowserSearchResult`) and `utils/nameMatch.ts` (`normalise`, `rankName`); wired in `pages/browser.vue` (`openFromSearch`, `showInFolder`, `compactSearch`); index in `stores/folderStore.ts` (`fetchContentIndex`) and dt-core's `DtFolder.getContentIndex` (see [DtFolder](../dt-core/GRAPHQL_OPERATIONS.md#dtfolder)). Tests: `components/Browser/__tests__/BrowserSearch.test.ts`, `pages/__tests__/browser.search.test.ts`, `utils/__tests__/browserSearch.test.ts`, `utils/__tests__/nameMatch.test.ts`.

#### Folder path

The header's breadcrumbs show the path from Home to the folder shown. A trail of more than four entries, Home included, shows Home, a "…" button and the last two folders; the button opens a menu of the folders in between. Each name is cut with an ellipsis after 180px, with the full name as its tooltip. The trail takes the room the folder buttons, the search and the **New** menu leave, and gives way first.

**Source:** `apps/dt-ui/src/utils/breadcrumbs.ts` (`folderAncestors`, `collapseTrail`, both also used for the search's paths), applied in `pages/browser.vue` (`buildBreadcrumbs`, `trail`). Tests: `utils/__tests__/breadcrumbs.test.ts`, `pages/__tests__/browser.search.test.ts`.

#### Choosing a model or controls

`components/Dialogs/Browser/ContentChooserDialog.vue` chooses out of all models or all controls (`kind`), whatever folder they are in. It is built on the shared `ChooserDialog.vue`; see [Design Language → Choosing one out of many](./DESIGN_LANGUAGE.md#choosing-one-out-of-many).

| Opened from | Title | Takes |
|---|---|---|
| Home, **Open model** (`pages/index.vue`) | *Open a model* | One model (`select`), and opens it in the editor |
| An element's General tab, **Choose a model** or **Change** (`SettingsGeneralTab.vue`) | *Choose a model: &lt;element&gt;* | One model (`select`). `ownModelId`, the model being edited, cannot be picked |
| A Controls tab, **Add control** (`SettingsControlsTab.vue`: an element, a data item, a model) | *Add controls* | Several controls (`add`) |

- **What it reads.** On opening, the content index and the folder list. A model or a control itself is read only when its row has been selected for 150 ms, for the details, and when it is added.
- **A model's facts.** The details show the same line of facts as the model's [tile in the Browser](#10-browser): unfinished issues, open risks and when it was opened. A row shows only when it was opened, at the end of its folder line (`lineEnd` of `ChooserRow`). With `link-facts`, which only Home sets, the issues and the risks are links to [`/issues?model=<id>`](#linking-to-the-issues-page) and [`/risks?model=<id>`](#linking-to-the-risks-page). In the editor they are plain text, as a link would leave it with unsaved edits.
- **Search and folder.** The search goes through the name and the folder path (`bestFirst`: names first). `components/ListPage/FolderFilter.vue` offers the folders that hold a match, counted with the folders inside them (`countByFolder` in `utils/folderTree.ts`); `HOME_ONLY` stands for what is in no folder.
- **Several controls are handed over together.** The hosts save at once, and one save at a time, so the added controls go out in one `add` when the dialog closes, in whatever way. Taking back a control the host had before is a `remove-request`, which the host handles as an untick.
- **New control** creates one in the chosen folder, or in Home, and opens it in `ControlDialog.vue`. When that closes, the list is read again with the new control selected. It is not added by itself.

**Source:** as above. Tests: `components/Dialogs/Browser/__tests__/ContentChooserDialog.test.ts`, `components/ListPage/__tests__/FolderFilter.test.ts`.

### 11. Risks page

The UI of the platform's [risk register](../backend/LLD/RISK_REGISTER.md): the **Risks** page (nav item before Issues), the app-level risk dialog, and the **Add risk** buttons. What users see is in [Managing Risks](../../user/MANAGING_RISKS.md).

**Data.** `riskRegisterStore` is the only path to the register, through dt-core's `DtRiskRegister`:

- `summaries` holds the page's cross-model rows (`riskRegisterAll`, with the Model filter's ids, or none for every model); `registers` holds each model's full rows with evidence (`riskRegister`), read when a row is expanded, when the dialog opens on a model's element or exposure, or when an Add risk button needs its counts.
- Writes are never optimistic. Each carries the revision it read, and the store reads the model again after it, so no server rule is copied into the UI.
- Failures are told apart by `RiskRegisterRequestError.code`, never by message. A write answers `{ ok: false, reason }`, and the caller shows `riskErrorMessage(reason)` from `riskCopy.ts`. A `false` answer to a revision-guarded write is `stale` (*changed elsewhere*), offered with **Reload**.

**Dialog.** `RiskDialog` is mounted once in `layouts/default.vue`; `riskDialogStore.open(args)` opens it to add a risk on a subject (a model, an element or an exposure) or to edit a row, and settles with what happened, or `null` on cancel. The dialog owns the write path. In add mode on an element or exposure it can also link the subject to an existing open risk of the model instead of creating one.

**Add risk buttons** (`components/Risks/AddRiskButton.vue`) open the dialog for their subject:

| Where | Subject |
|-------|---------|
| Exposures dialog, at the left of the foot | The exposure |
| Element settings window, at the left of the foot, after Add issue (not before the element is saved) | The element |
| Data item dialog, at the left of the foot, after Add issue (an existing item only) | The data item, as an element |
| Model dialog, at the left of the foot, after Add issue | The model (no evidence is linked) |

The button is a labelled `secondary` text button, at the size and case of its neighbours. On an element or exposure it reads its model's rows once and counts the open risks whose evidence names the element (`anchorIds`). The count is never drawn on the button: it is said in words, in the button's tooltip and accessible name. With nothing to count there is no tooltip, and the label is the name.

**Page layout.** `pages/risks.vue` is one card over the canvas, filled with the page's `background` at 85% so only the fill lets the dotted page through (see [Design language](DESIGN_LANGUAGE.md) §3; the light theme keeps the surface, §1), with the table's sticky header on the solid `background`. It is as tall as the window leaves under the app bar (`100dvh` less `--v-layout-top`, `--v-layout-bottom` and its margins, ending 16px above the window's foot), so the document itself never scrolls; the confirm dialogs' roots are `display: contents`, taking no room beside it. Inside: the filter bar on top, then a bordered split with the matrix as a 300px column beside one native `<table>` with a sticky header and one `<tbody>` per group, so the columns line up across the groups. The CSS sizes it by content, with no pixel widths, so it follows the table's font: `table-layout: auto`; ref, rating, treatment, due and the expand chevron on one line at their content's width (the ref never cut; only an "Almost certain" rating may wrap, after its "·": the copy's no-break spaces keep each label whole); owner and model cut at `14ch` with their tooltips; the evidence count breaking only between its parts, one part per line when it has several (the statement's `width: 100%` keeps the other columns at their least width); and the statement cells at `width: 100%; max-width: 0; min-width: 16ch`, so the statement takes the rest and is cut, the floor on the cell itself (on its content the cell's `max-width` would clamp it). When the columns need more than the box, the table is wider than its box, which scrolls sideways; the Model column shows only when the list holds more than one model and the table is not grouped by model. A change of grouping opens every folded group. Only the matrix column and the table scroll. The page owns whether the column is open (`v-model:open` on `RiskMatrix`, kept in `localStorage` as `dt-ui:risks:matrix-open`): collapsed, the column is a 40px rail holding one button that brings it back, and the table takes the width. Below 960px the column stacks above the table, and starts collapsed, as a strip across. Collapsed or not, the matrix cell filter stays on, with its chip in the filter bar. A row's reference id is a button, the row's one tab stop, that expands it (`aria-expanded`); the row keeps its pointer click. The table sorts by ref within each group until a column heading is chosen (`sortRiskRows`).

**Page parts:** `components/Risks/RiskFilterBar.vue` (two rows: search, status and grouping as `SegmentedControl`s, and the actions; then the compact selects, the toggle chips with their counts, the matrix cell's chip and Clear), `RiskMatrix.vue`, `RiskTable.vue` (the table: one column list gives its headings, their order and the span of the group and expanded rows; then the group rows and the expanded rows), `RiskDetail.vue` (the expanded row: the statement and fields, the model's name among them, beside an Evidence section, the actions under both; **Open model** shows only when no evidence row opens an element, which includes an evidence read that failed) and `RiskEvidenceList.vue` (an evidence row's title opens its element or exposure only while it is in the model; otherwise it is plain text). The pure logic is in `utils/riskRegister/`: `riskFilters.ts` (filters, search, grouping, sort, overdue), `riskMatrix.ts`, `riskEvidence.ts` (evidence rows, live-state lines, and `evidenceElementLink`, the element a row opens), `riskForm.ts` (the dialog's form and what it sends), `riskActor.ts` (who did something, as a line names them: the signed-in user, from the auth store, as "you", anyone else by the first eight characters of their id with the whole id in the line's title), `riskStatement.ts`, `risksDeepLink.ts` and `riskCopy.ts`, which holds every user-visible string. The copy names no module: evidence a module judged shows only the source stored with it.

### 12. Issues page

The UI of the platform's [issue service](../backend/LLD/ISSUE_RESOLVER.md): the **Issues** page, the app-level issue dialog, and the **Add issue** buttons. What users see is in the [Issue Management Guide](../../user/ISSUE_MANAGEMENT_GUIDE.md).

```mermaid
graph LR
  P[Issues page] --> S[issuesStore]
  B[Add issue buttons] --> E[issueEditorStore]
  M[Modules, through the host context] --> E
  E --> D[IssueEditorDialog]
  D --> S
  S --> C[dt-core DtIssues]
  C --> G[GraphQL issue fields]
```

**Data.** `issuesStore` is the only path to the issues, through dt-core's `DtIssues`. Failures are told apart by `IssueRequestError.code`, never by message. A write that fails gives a reason, and the caller shows `issueErrorMessage(reason)` from `issueCopy.ts`. A `false` answer to a revision-guarded write means that someone else changed the issue.

**Dialog.** `IssueEditorDialog` is mounted once in `layouts/default.vue`. `issueEditorStore` opens it:

| Call | Opens |
|------|-------|
| `openNew` | A new issue from the Issues page, with an optional model |
| `openFor(subject)` | A new issue about a subject, or the subject added to an existing issue |
| `openEdit` | An existing issue |

The dialog owns the write path and tells the outcome itself, with a link to the Issues page. It links the subject's finding when that names something in the graph, and its element otherwise.

**Add issue buttons** (`components/Issues/AddIssueButton.vue`) open the dialog for their subject:

| Where | Subject |
|-------|---------|
| Exposures dialog, at the left of the foot | The exposure |
| Element settings window, at the left of the foot, after Delete (not before the element is saved) | The element |
| Data item dialog, at the left of the foot, after Delete (an existing item only) | The data item |
| Model dialog, at the left of the foot, after Delete where it is shown | The model |
| Attributes dialog, in each guide entry | The element, with the attribute in the issue's name |
| Risk detail, the **Issues** section | The risk |

The button is built like the Add risk button. It says how many unfinished issues are there already, in words, in its tooltip and accessible name only.

**Parts.** `components/Issues/` holds the page's filter bar, table, expanded row and its bands, and the close-as-duplicates dialog. `IssueClassFields.vue` renders a class's own fields from its template. The pure logic is in `utils/issues/`:

| File | Holds |
|------|-------|
| `issueFilters.ts` | Filters, search, grouping, sort, overdue, live exposures |
| `issueLinks.ts` | The links' order, summary, state lines, and where a link opens |
| `issueText.ts` | Status and log lines, attribute lines, the check of an external link |
| `issueForm.ts` | The dialog's form, what it sends, and the merge after a stale save |
| `issueClassForm.ts` | Reading a class's template into form sections |
| `issueDuplicates.ts` | Which issue can stay |
| `issueCopy.ts` | Every string a user sees |

---

## Build Configuration

### Vite Configuration

```typescript
// vite.config.mts - Key settings

export default defineConfig({
  plugins: [
    vue(),
    vuetify({ autoImport: true }),
    VueRouter({ /* auto-routes from pages/ */ }),
    AutoImport({ /* Vue composables */ }),
    Components({ /* auto-register components */ }),
  ],

  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-vue': ['vue', 'vue-router', 'pinia'],
          'vendor-apollo': ['@apollo/client', 'graphql'],
          'vendor-ui': ['vuetify'],
          'xyflow': ['@xyflow/vue', ...],
          'json-forms': ['@jsonforms/core', '@jsonforms/vue', ...],
        }
      }
    }
  },

  server: {
    host: '0.0.0.0',
    port: 3005,
    proxy: {
      '/graphql': { target: 'http://localhost:3003/graphql', ws: true },
      '/module-bundles': { target: 'http://localhost:3003', changeOrigin: true },
      // Anchored: a plain key matches by prefix and would take a route such as /configuration
      '^/config$': { target: 'http://localhost:3003', changeOrigin: true },
      '^/branding/': { target: 'http://localhost:3003', changeOrigin: true }
    }
  }
});
```

### Chunk Strategy

| Chunk | Contents | Caching Strategy |
|-------|----------|------------------|
| `vendor-vue` | Vue, Router, Pinia | Long-term (framework) |
| `vendor-apollo` | Apollo, GraphQL | Long-term (stable) |
| `vendor-ui` | Vuetify | Long-term (UI framework) |
| `xyflow` | Diagram library | Medium-term |
| `json-forms` | Form library | Medium-term |
| `app` | Application code | Short-term (frequent updates) |

---

## Configuration Management

### Environment Variables

```typescript
// config/environment.ts

interface FrontendConfig {
  // Application
  nodeEnv: 'development' | 'production';
  appUrl: string;
  appBaseUrl: string;

  // API
  apiBaseUrl: string;
  graphqlUrl: string;
  subscriptionTransport: 'sse' | 'ws';
  graphqlWsUrl?: string;

  // Authentication
  oidcIssuer: string;
  oidcClientId: string;
  oidcRedirectUri: string;
  oidcProvider: 'cognito' | 'keycloak' | 'auth0' | 'zitadel' | 'generic';

  // Features
  debugAuth: boolean;
  enableDevTools: boolean;

  // The installation's brand for reports; null or absent when it has no brand of its own
  branding?: BrandingConfig | null;
}
```

**Branding.** `/config` carries the installation's brand as `branding`. `src/config/branding.ts` (`parseBrandingConfig`) checks it again on the client: a brand needs a name, the URL must be https with no user name or password, and a logo is kept only at its `/branding/logo/<sha256>` path with both dimensions. Anything else is dropped. A development build reads its config from the `VITE_` variables and leaves `branding` null; there the report kit reads `/config` itself, through the dev server's proxy. When the config carries no brand, the report kit prints the default Dethernety brand; only a config it cannot read leaves a report unbranded.

### Configuration Loading

```typescript
// Async loading with provider auto-detection
const config = await getConfig();

// Provider detection from issuer URL
if (issuer.includes('cognito')) provider = 'cognito';
else if (issuer.includes('keycloak')) provider = 'keycloak';
// ...
```

---

## Routing

### File-Based Routes

Routes auto-generated from `pages/` directory:

| File | Route | Auth Required |
|------|-------|---------------|
| `pages/index.vue` | `/` | Yes |
| `pages/dataflow.vue` | `/dataflow?id=<model>&element=<id>&tab=<name>`: `id` opens the model; `element` and `tab` are optional, see [Linking to an element](#linking-to-an-element) | Yes |
| `pages/browser.vue` | `/browser?dir=<folder>`: `dir` is a folder id, or `root` for Home; without it the remembered folder opens, see [Browser](#10-browser) | Yes |
| `pages/issues.vue` | `/issues?model=<id>&severity=<level>&issue=<id>`: all optional, see [Linking to the Issues page](#linking-to-the-issues-page) | Yes |
| `pages/risks.vue` | `/risks?model=<id>&risk=<riskId>`: both optional, see [Linking to the Risks page](#linking-to-the-risks-page) | Yes |
| `pages/modules.vue` | `/modules` | Yes |
| `pages/login.vue` | `/login` | No |
| `pages/auth/callback.vue` | `/auth/callback` | No |
| `pages/auth/logout.vue` | `/auth/logout` | No |
| `pages/auth/not-admitted.vue` | `/auth/not-admitted` | No — reached *while* signed in, when the deployment refuses a freshly issued token (see [Error Handling](#2-graphql-client-apollo)); under `/auth/` so the guard lets a signed-in person reach it without a loop through the identity provider |

### Linking to an element

`/dataflow?id=<model>&element=<id>` selects that component, boundary or data flow once the model has loaded, and centres it on the canvas. A data flow is framed on its two endpoints. The model's default (root) boundary is selected as a click on the empty canvas selects it.

`&tab=<name>` also opens the element's settings window on that tab. The names are the settings window's own: `general`, `zoning`, `attributes`, `data`, `controls`, `exposures`. Zoning shows only for a boundary other than the default one. The window itself is described in [Element Settings Window](./LLD/SETTINGS_WINDOW.md).

- An unknown tab, or a tab the element does not show, only selects, without a message.
- An id that is one of the loaded model's data items opens that item's **Data** dialog over the model, with nothing selected, as the item link `view=item&dataItem=<id>` does (see [Editor links](./LLD/MODULE_SYSTEM.md#editor-links)). With `&tab=exposures` the dialog opens on its **Exposures** tab; any other tab opens it on its default tab, **General**.
- An id that is not one of the loaded model's components, boundaries, data flows or data items (another model's element, a deleted one) selects nothing and shows a short warning: "The linked element is not in this model."
- Each parameter must appear once, as a plain string; a repeated parameter is ignored. An `element` that is missing, repeated, empty or not a plain string shows no warning.
- The link is read when the editor page opens, as `id` is, and is one attempt, on the first load of the linked model. If that load fails or is overtaken by another, the link is dropped, and a later load of the model does not apply it.

**Source:** `apps/dt-ui/src/utils/editorLink.ts` (`resolveEditorLink`, `resolveLinkedDataItem`, `isSettingsTabShown`), applied in `components/DataFlow/DataFlow.vue`.

**A link survives the sign-in.** A link opened in a tab that is not signed in goes to `/login`, and once the tab is signed in it returns to the linked address, not the home page:

- **What qualifies is the router's call.** The address must be one the router resolves to one of the app's pages: never a sign-in route (`login`, `auth-callback`, `auth-logout`, `auth-not-admitted`) and never the catch-all. It must be a plain path under this origin (no `//`, no backslash or control character, at most 2,048 characters).
- **Anything else goes home**, as does an address kept more than ten minutes, or one kept when storage is not available.
- **Per tab, taken once.** The address is kept in the tab's `sessionStorage`, as the sign-in is per tab, and a later signed-out request replaces it. The callback takes it once the sign-in succeeds, checks it again (anything in the origin can write that storage), and redirects to the parsed address, never the stored string. A failed sign-in does not take it, so a retry still returns there. Clearing the session (`clearState`) clears it.

**Not covered yet:** a session that ends in an open tab, an expired session or a refused token, still returns home after signing in again.

**Source:** `apps/dt-ui/src/router/returnPath.ts` (`rememberReturnPath`, `takeReturnPath`, `isReturnPath`), `router/guard.ts` (`createAuthGuard`), and `stores/authStore.ts` (`handleCallback`).

### Linking to the Issues page

The home page's **Unfinished issues** card and its **Open a model** dialog, the issue dialog's **View in Issues** and a risk's list of issues link into the Issues page with three optional parameters, alone or together.

- `/issues?model=<id>` opens the page filtered to that model (it sets the Model filter).
- `/issues?severity=<critical|high|medium|low>` opens the page filtered to that severity. The value is not case-sensitive; any other value is ignored.
- With a model or a severity, every other filter goes to its default, so the list shows unfinished issues.
- `/issues?issue=<id>` opens the page with that issue expanded and scrolled into view. When the filters hide it, a closed issue for example, they are widened and the page says so. When the list does not hold it, the page reads the issue by its id. A deleted issue shows a message.
- An id, of a model or an issue, that is empty or longer than 128 characters is ignored. A repeated parameter uses its first value.
- The link is applied once, when the page opens or when a link is followed while it is open. The parameters are then removed from the address, valid or not, so a reload shows the page's default view and a later filter change does not bring them back.
- The page's own filters are not in the address.

**Source:** `apps/dt-ui/src/utils/issuesDeepLink.ts` (`parseIssuesDeepLink`, `hasIssuesDeepLink`), applied by `applyDeepLink` in `pages/issues.vue`.

### Linking to the Risks page

The risk dialog's **View in Risks** action links to a risk, and Home's **Open a model** dialog to a model's risks, with two optional parameters:

- `/risks?model=<id>` reads that model's risks only (it sets the Model filter).
- `&risk=<riskId>` opens that risk's row and scrolls it into view, when it is in the list. A closed risk switches the Status filter from Open to All so that its row shows.
- An id that is empty or longer than 128 characters is ignored. A repeated parameter uses its first value.
- The link is applied once, when the page opens. Both parameters are then removed from the address, valid or not. The risk opens only from the page's own first read, and only when that read succeeded and no later read started meanwhile.

**Source:** `apps/dt-ui/src/utils/riskRegister/risksDeepLink.ts` (`parseRisksDeepLink`, `hasRisksDeepLink`), applied in the `onMounted` of `pages/risks.vue`.

### Navigation Guard

The guard is `createAuthGuard` in `router/guard.ts`, registered in `router/index.ts`:

```typescript
// router/index.ts
setRouteResolver((to) => router.resolve(to))   // what returnPath.ts asks
const authGuard = createAuthGuard()
router.beforeEach((to) => authGuard(to, useAuthStore()))

// router/guard.ts
export function createAuthGuard() {
  let authInitialized = false
  return async function authGuard(to, authStore): Promise<true | string> {
    if (!authInitialized) {
      await authStore.initializeAuthMode()   // once, before the first navigation
      authInitialized = true
    }
    if (authStore.authDisabled) return true  // no-auth: every route opens
    if (to.path === '/login' || to.path.startsWith('/auth/')) return true
    if (!authStore.isAuthenticated) {
      rememberReturnPath(to.fullPath)        // the address the sign-in returns to
      return '/login'
    }
    return true
  }
}
```

After a successful callback, `handleCallback` redirects to `takeReturnPath(BASE, window.location.origin) ?? ROUTES.HOME`.

---

## Performance Optimizations

### Code Splitting

- **Lazy Routes**: Pages loaded on-demand via dynamic imports
- **Vendor Chunks**: Framework code cached separately from app code
- **Component Auto-Import**: Tree-shaking removes unused components

### State Persistence

```typescript
// stores/index.ts
const pinia = createPinia();
pinia.use(piniaPluginPersistedstate);

// Individual store configuration
export const useAuthStore = defineStore('auth', () => {
  // ...
}, {
  persist: {
    paths: ['token', 'refreshToken', 'user']
  }
});
```

### Apollo Cache

```typescript
const cache = new InMemoryCache({
  typePolicies: {
    Query: {
      fields: {
        models: {
          merge(existing = [], incoming) {
            return [...existing, ...incoming];
          }
        }
      }
    }
  }
});
```

---

## Development Workflow

### Commands

```bash
# Development server with HMR
pnpm dev

# Type checking
vue-tsc --noEmit

# Production build
pnpm build:production

# Docker build
pnpm build:docker
```

### Development Server

- **Port**: 3005
- **Proxy**: `/graphql`, `/module-bundles`, `/config` and `/branding/` → `localhost:3003`
- **HMR**: Full hot module replacement
- **Source Maps**: Enabled for debugging

---

## Summary

### Architecture Highlights

- **Vue 3 + TypeScript**: Modern reactive framework with full type safety
- **Pinia Stores**: Composition API-based state management with persistence
- **Apollo Client**: Production GraphQL with dual subscription transports
- **Vue Flow**: Interactive diagram editor for threat modeling
- **JSONForms**: Dynamic form generation from module schemas
- **Dynamic Modules**: Runtime-extensible component system
- **OIDC Authentication**: Enterprise identity with multi-provider support

### Key Design Decisions

1. **Single Backend Integration Layer**: All backend communication flows through Pinia stores using shared query classes from `@packages/dt-core`, so the same queries run across UI, CLI, and MCP server
2. **SSE Default**: Server-Sent Events as default subscription transport for CDN compatibility
3. **Optimistic Updates**: UI updates immediately while GraphQL operations complete
4. **File-Based Routing**: Automatic route generation from page components
5. **Chunk Splitting**: Vendor code separated for optimal caching
6. **Host Dependencies**: Vue runtime exposed to dynamically loaded modules, whose frontends load on first use
7. **Persistent State**: Auth tokens and UI state survive page reloads

This architecture provides a responsive, real-time threat modeling interface while maintaining extensibility through the dynamic module system and flexibility through multi-provider authentication support.
