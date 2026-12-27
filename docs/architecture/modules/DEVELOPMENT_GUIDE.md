# Module Development Guide

## Table of Contents
- [Overview](#overview)
- [Project Setup](#project-setup)
- [Implementation Patterns](#implementation-patterns)
- [Module Registration](#module-registration)
- [Writing Rego Policies](#writing-rego-policies)
- [Configuration Templates](#configuration-templates)
- [Analysis Modules](#analysis-modules)
- [Schema Extensions](#schema-extensions)
- [Custom Resolvers](#custom-resolvers)
- [Judging Risk Evidence (Optional)](#judging-risk-evidence-optional)
- [Testing and Debugging](#testing-and-debugging)

## Overview

A Dethernety module is a TypeScript/JavaScript package that implements the `DTModule` interface. Modules extend the platform by providing component classes, security controls, exposure detection rules, configuration templates, and analysis capabilities.

For the full interface reference, see [DT_MODULE_INTERFACE.md](./DT_MODULE_INTERFACE.md). For base class details, see [BASE_CLASSES.md](./BASE_CLASSES.md).

---

## Project Setup

### Directory Structure

Create a new module under the `modules/` directory:

```
modules/my-module/
├── src/
│   └── MyModule.ts          # Main module class (must export default)
├── data/                     # Cypher ingestion scripts (optional)
│   ├── 01-module.cypher      # Module node creation
│   └── 02-classes.cypher     # Class definitions
├── package.json
├── tsconfig.json
└── dist/                     # Compiled output
    └── my-module/
        └── MyModule.js
```

### package.json

```json
{
  "name": "my-module",
  "version": "1.0.0",
  "main": "dist/my-module/MyModule.js",
  "scripts": {
    "build": "tsc"
  },
  "dependencies": {
    "@dethernety/dt-module": "workspace:*",
    "@nestjs/common": "^12.0.0"
  },
  "devDependencies": {
    "typescript": "^5.0.0"
  }
}
```

### tsconfig.json

```json
{
  "compilerOptions": {
    "outDir": "./dist",
    "rootDir": "./src",
    "module": "commonjs",
    "target": "ES2020",
    "declaration": true,
    "esModuleInterop": true
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

### Build and Deploy

After building, copy the compiled output to the backend's `custom_modules/` directory:

```bash
pnpm build
cp -r dist/my-module/ apps/dt-ws/custom_modules/my-module/
```

The `ModuleRegistryService` discovers modules in `custom_modules/` at startup. Each subdirectory must contain a file ending in `Module.js` with a default export that implements `DTModule`.

---

## Implementation Patterns

### Pattern 1: File-Based Module (Recommended)

Extend `DtFileOpaModule` for modules that load class definitions from the file system and use Rego for policy evaluation. Policies evaluate in-process via the vendored Regorus WASM engine — there is no policy server to run. This is the default policy-evaluating base class and the pattern used by the built-in `dethernety-general`.

```typescript
import { DtFileOpaModule } from '@dethernety/dt-module';

class MyModule extends DtFileOpaModule {
  constructor(driver: any) {
    super('./custom_modules', 'my-module', driver);
  }
}

export default MyModule;
```

With this pattern, `getMetadata()`, `getClassTemplate()`, `getExposures()`, and `getCountermeasures()` are all implemented by the base class. You only need to provide the class definitions on disk.

File-based modules read class metadata from a directory structure:

```
custom_modules/my-module/data/my-module/
├── module.json
├── component/
│   └── web-server/
│       ├── class.json
│       ├── schema.json
│       └── policies.rego        # Rego policies
└── dataFlow/
    └── http-flow/
        ├── class.json
        └── schema.json
```

### Pattern 2: Direct Implementation

For full control, implement `DTModule` directly:

```typescript
import { DTModule, DTMetadata, Exposure } from '@dethernety/dt-module';
import { Logger } from '@nestjs/common';

class MyModule implements DTModule {
  constructor(
    private readonly driver: any,
    private readonly logger: Logger
  ) {}

  async getMetadata(): Promise<DTMetadata> {
    return {
      name: 'my-module',
      description: 'Custom module',
      version: '1.0.0',
      componentClasses: [
        {
          name: 'Custom Component',
          type: 'PROCESS',
          category: 'Custom'
        }
      ]
    };
  }

  async getExposures(id: string, classId: string): Promise<Exposure[]> {
    // Custom exposure evaluation logic
    return [];
  }
}

export default MyModule;
```

### Content Hash: Skipping Unchanged Installs

At startup the platform skips installing a module whose content hash matches the one stored from its last complete install. What you need to do depends on the pattern:

- **File-based module.** Ship the hash in `module.json` as `contentHash`. `scripts/hash-module.mjs` computes it from `data/<name>/` and writes it (`node ../../scripts/hash-module.mjs .`; add `--check` to verify a committed hash in CI). Re-run it whenever the module's data changes. Without it the module is installed on every start.
- **Module written in code (Pattern 2).** Nothing — leave `contentHash` out of `getMetadata()`. The platform computes a hash from your `getMetadata()` result and the platform version, and reinstalls the module when either changes: any class, any class field, or the module `version`. A platform upgrade also reinstalls it once, since the hash covers the platform version too. Templates, exposures, countermeasures, guides and policies are not part of the install — the platform asks your module for them when they are used — so changing only those needs no reinstall.
- **Module written in code that implements `getEmbedding()`.** Pre-computed vectors come from somewhere the metadata does not show, so the platform computes no hash for such a module and installs it on every start. Ship your own `contentHash` in `getMetadata()` if you want it skipped, and change that hash whenever the vectors or the metadata change.

Whatever the pattern, a change of the embedding model or its dimensions, or switching embedding on or off, reinstalls every module at the next start so its classes are embedded again; the platform records the embedder on each install, so this needs nothing from you. `MODULE_LOAD_FORCE=1` reinstalls every module regardless of its hash. For the mechanism, see [ModuleManagementService → Content-hash skip gate](../backend/LLD/MODULE_MANAGEMENT_SERVICE.md#content-hash-skip-gate).

### Constructor Signature

The `ModuleRegistryService` instantiates modules with two arguments:

```typescript
const module = new ModuleClass(driver, logger);
```

- `driver` — Bolt/Cypher compatible driver instance (Neo4j or Memgraph)
- `logger` — NestJS `Logger` instance

All module constructors must accept these two parameters.

---

## Module Registration

### Cypher Ingestion Scripts

For database-backed modules, class definitions are stored in the graph database. The recommended approach is to use Cypher scripts that run during module installation:

**data/01-module.cypher** — Create the module node:

```cypher
MERGE (module:DTModule {name: 'my-module'})
SET module.description = 'My custom module',
    module.version = '1.0.0',
    module.author = 'My Team',
    module.icon = 'shield';
```

**data/02-classes.cypher** — Create class definitions:

```cypher
MATCH (module:DTModule {name: 'my-module'})

MERGE (module)-[:MODULE_PROVIDES_CLASS]->(cc:DTComponentClass {id: 'my-web-server'})
SET cc.name = 'Web Server',
    cc.type = 'PROCESS',
    cc.category = 'Web',
    cc.description = 'A web server component',
    cc.template = $template;
```

Rego policies are never stored on graph nodes: they ship as `policies.rego` files in
the module's class directories and are evaluated in-process from disk. Only a policy's
sha256 is stored, as the class node's `policyHash`, so the platform can re-evaluate the
elements whose findings came from an older version of the policy.


### Graph Database Schema

The module system uses these graph relationships:

```
(DTModule {name}) -[:MODULE_PROVIDES_CLASS]-> (DTComponentClass)
(DTModule {name}) -[:MODULE_PROVIDES_CLASS]-> (DTDataFlowClass)
(DTModule {name}) -[:MODULE_PROVIDES_CLASS]-> (DTSecurityBoundaryClass)
(DTModule {name}) -[:MODULE_PROVIDES_CLASS]-> (DTControlClass)
(DTModule {name}) -[:MODULE_PROVIDES_CLASS]-> (DTDataClass)
(DTModule {name}) -[:MODULE_PROVIDES_CLASS]-> (DTIssueClass)
(DTModule {name}) -[:MODULE_PROVIDES_CLASS]-> (AnalysisClass)
```

Each class node stores its metadata, templates, and policies as properties.

---

## Writing Rego Policies

Rego policies evaluate element attributes to determine exposures and countermeasures. They are evaluated in-process by the vendored Regorus WASM engine.

### Policy Structure

```rego
package mymodule.webserver

# Exposures: conditions that indicate security weaknesses
exposures[exposure] {
  not input.authentication_enabled
  exposure := {
    "name": "Missing Authentication",
    "description": "Authentication is not enabled on the web server",
    "criticality": "high",
    "type": "vulnerability",
    "category": "access_control",
    "attack_vector": "NETWORK",
    "exploited_by": ["T1078"]
  }
}

exposures[exposure] {
  not input.tls_enabled
  exposure := {
    "name": "Unencrypted Communication",
    "description": "TLS is not enabled",
    "criticality": "high",
    "type": "vulnerability",
    "category": "data_protection",
    "attack_vector": "NETWORK",
    "exploited_by": ["T1557"]
  }
}

# Countermeasures: conditions that indicate security controls in place
countermeasures[countermeasure] {
  input.tls_enabled
  countermeasure := {
    "name": "TLS Encryption",
    "description": "Transport layer security is enabled",
    "criticality": "medium",
    "type": "encryption",
    "category": "data_protection",
    "responds_with": ["D3-NI"]
  }
}
```

### How Policies Are Evaluated

1. When `getExposures(id, classId)` is called, the base class retrieves the element's attributes from the `IS_INSTANCE_OF` relationship
2. The class's Rego policy (registered at module load into its own in-process Regorus engine) is looked up
3. The `exposures` (or `countermeasures`) rule is evaluated with the attributes as `input`
4. Matching rules produce `Exposure[]` or `Countermeasure[]` results. Evaluation is fail-loud — an engine error throws rather than yielding an empty result

### MITRE Framework Mapping

Exposures can reference MITRE ATT&CK techniques via `exploited_by`, and countermeasures can reference MITRE D3FEND techniques via `responds_with`. These are rendered in the UI when the MITRE frameworks module is installed.

A reference links only if its node is in the loaded MITRE data and its kind is allowed for the field (see [Allowed targets](DT_MODULE_INTERFACE.md#mitreref)). Anything else is not linked: the platform marks it on the finding as unlinked and still saves. To catch these before release, run the [module reference check](../../../modules/mitre-frameworks/README.md#module-reference-check) over your module.

Exposures can also include an `attack_vector` field (CVSS v3.1-aligned: `"NETWORK"`, `"ADJACENT"`, `"LOCAL"`, `"PHYSICAL"`). When omitted, the platform defaults to `"UNSPECIFIED"`. This field enables boundary-aware analysis and attack path constraints.

---

## Configuration Templates

Modules provide JSON Schema templates that the frontend renders as configuration forms using JSONForms.

### Module Template

Optionally returned by `getModuleTemplate()` to define module-wide settings. `DtFileOpaModule` does **not** implement it — in-process Rego evaluation needs no configuration, so the platform's template resolver returns its documented fallback for these modules. Implement it only if your module has genuine module-wide settings to expose:

```json
{
  "schema": {
    "type": "object",
    "properties": {
      "report_verbosity": {
        "type": "string",
        "title": "Report Verbosity",
        "enum": ["summary", "detailed"]
      }
    }
  },
  "uischema": {
    "type": "VerticalLayout",
    "elements": [
      {
        "type": "Control",
        "scope": "#/properties/report_verbosity"
      }
    ]
  }
}
```

### Class Template

Returned by `getClassTemplate(id)`. Defines per-instance configuration for a class. For database-backed modules, this is stored as the `template` property on the class node.

```json
{
  "schema": {
    "type": "object",
    "properties": {
      "authentication_enabled": {
        "type": "boolean",
        "title": "Authentication Enabled"
      },
      "tls_enabled": {
        "type": "boolean",
        "title": "TLS Enabled"
      },
      "tls_version": {
        "type": "string",
        "title": "TLS Version",
        "enum": ["1.2", "1.3"]
      }
    }
  },
  "uischema": {
    "type": "VerticalLayout",
    "elements": [
      { "type": "Control", "scope": "#/properties/authentication_enabled" },
      { "type": "Control", "scope": "#/properties/tls_enabled" },
      { "type": "Control", "scope": "#/properties/tls_version" }
    ]
  }
}
```

When users configure component instances in the UI, attribute values are stored on the `IS_INSTANCE_OF` relationship between the element and its class. These attributes are what Rego policies evaluate.

### Connection questions of a data flow class

Two `options` in a data flow class's `uischema` tell the editor which questions are about the connection:

| Option | On | Effect |
|--------|----|--------|
| `"block": "connection"` | A `Category` | Its controls are the class's connection questions. The editor offers their saved answers to the other flows to the same server that have none, and shows them under each holding of a data item the flow carries |
| `"perCaller": true` | A `Control` in that category | The answer depends on the caller, so it is never copied to another flow |

```json
{
  "type": "Category",
  "label": "Connection",
  "options": { "block": "connection" },
  "elements": [
    { "type": "Control", "scope": "#/properties/tls_version" },
    {
      "type": "Control",
      "scope": "#/properties/server_certificate",
      "options": { "perCaller": true }
    }
  ]
}
```

- **One block per class.** The editor reads the first such category it finds.
- **Scopes and values.** Scope each control to a top-level property (`#/properties/<key>`) that is a string with a list of values: `enum`, or `oneOf` with titles. Answers of any other kind are neither shown nor copied.
- **Follow-up questions.** Put a `rule` on the control, or on a layout around it. An answer whose control is hidden by either is neither shown nor copied.
- **Same keys across classes.** An answer is copied to a flow of another class only when that class's block has the same key and value.
- **Findings.** Set the exposure's `question_key` to the property's key. The editor then shows the finding with the flow under a holding, and the finding's **Open the connection answers**, among the flow's exposures, opens that question in the flow's attributes dialog.
- **The class's own layout only.** The category of a [contributed field](#contributing-fields-to-other-modules-classes) is served without its `options`, so it cannot be the block.

How the editor uses them is in [Element Settings Window → A flow's connection answers](../frontend/LLD/SETTINGS_WINDOW.md#a-flows-connection-answers).

### Contributing fields to other modules' classes

A module can add attribute fields to the classes of every loaded module, for the class types it names, by implementing `getAttributeContributions()`. The platform serves the fields with each class's own template and guide, and stores their values with the class attributes. No class policy reads them. The full contract is in [DTModule interface → Contributed attribute fields](./DT_MODULE_INTERFACE.md#contributed-attribute-fields).

A contributing module with the prefix `example`, adding two fields to component and data flow classes:

```typescript
import { AttributeContributions, DtFileOpaModule } from '@dethernety/dt-module';

class ExampleModule extends DtFileOpaModule {
  // constructor as usual

  // async: the DtFileOpaModule method it overrides returns a Promise. A module that also has a
  // link-fields.json must call super.getAttributeContributions() and merge the answers, or the file is ignored.
  async getAttributeContributions(): Promise<AttributeContributions> {
    return {
      prefix: 'example',
      contributions: [
        {
          classTypes: ['component', 'dataFlow'],
          properties: {
            dtx_example_level: {
              type: 'string',
              title: 'Example level',
              description: 'The level recorded for this element.',
              oneOf: [
                { const: 'LOW', title: 'Low' },
                { const: 'HIGH', title: 'High' },
              ],
            },
            dtx_example_note: {
              type: 'string',
              title: 'Example note',
              maxLength: 200,
            },
          },
          category: {
            type: 'Category',
            label: 'Example',
            elements: [
              { type: 'Control', scope: '#/properties/dtx_example_level' },
              {
                type: 'Control',
                scope: '#/properties/dtx_example_note',
                rule: { effect: 'HIDE', condition: { scope: '#/properties/dtx_example_level', schema: { const: 'LOW' } } },
              },
            ],
          },
          guide: [
            {
              option_name: 'dtx_example_level',
              option_description: 'The level recorded for this element.',
              security_impact: 'Read by the contributing module only; it does not change findings.',
              how_to_obtain: [
                { type: 'note', instruction: 'Ask the team that owns the element.', command: null, file_path: null, navigation: null, expected_output: null },
              ],
              typical_values: ['LOW', 'HIGH'],
              value_type: 'enum',
            },
          ],
        },
      ],
    };
  }
}
```

**Rules.** The registry accepts a module's answer whole or rejects it whole:

- **Prefix.** 2 to 16 characters: a lowercase letter, then lowercase letters or digits (`CONTRIBUTION_PREFIX_PATTERN`). It must be unique: a prefix two modules claim is rejected for both.
- **Keys.** Every key is `dtx_<prefix>_<name>`, the name being 1 to 64 lowercase letters, digits or underscores. One key is given to a class type once.
- **Class types.** `component`, `securityBoundary`, `dataFlow`, `data` and `control` (`CONTRIBUTABLE_CLASS_TYPES`). Issue classes are not offered.
- **Properties.** JSON Schema objects. Use `oneOf` with titles for an enumeration. At no depth a key named `default`, `$ref`, `$dynamicRef`, `$recursiveRef`, `$id`, `$anchor`, `$dynamicAnchor`, `$schema`, `$defs` or `definitions`: the registry matches the name at any position, so a nested property named `default` is refused too.
- **Well-formed schema keywords.** At every schema position: `type` one or more of JSON Schema's seven types; the length, item and property counts (`minLength`, `maxItems`, …) non-negative integers; `required` a list of strings; `enum` a list; `items` a schema object or a boolean, not a list; every subschema an object or a boolean; `pattern` and each `patternProperties` key a string that compiles as a JavaScript `RegExp` with the `u` flag. The full list is in [Validation](./DT_MODULE_INTERFACE.md#what-the-registry-accepts).
- **Size.** At most 10000 values (objects, lists and primitives, a shared subobject counted each time it is reached) and 262144 characters in the whole answer.
- **Category.** One `Category` with a non-empty `label` and `elements`, and no other key. Every scope is a plain `#/properties/<key>` chain starting at one of the contribution's own keys, and every rule condition reads only such scopes. No `Label` elements, no empty layouts, no `Control` without a scope.
- **Guide.** Entries only for the contribution's own keys. Do not write the closing "Leave this field empty until you know the answer…" sentence: the platform appends it to every contributed entry.
- **Plain, static data.** Only JSON values, and the same answer for every caller while the module version is loaded. The platform reads it once, after loading the module.
- **Local modules only.** A remote module's answer is not forwarded.

A class gets the fields only when its template has `schema.properties` and a root `Categorization`, so the `VerticalLayout` example above would get none. The contributed properties appear after the class's own, and each contribution adds one category before the class's own categories (on a component or boundary class, before the operation category too), so the form lists it first.

**Compile your contributions with JSONForms' `createAjv` in your own tests.** The registry checks the keywords above, not JSON Schema's meta-schema in full, so a schema mistake outside them can pass the registry and still break the form in dt-ui. Add `@jsonforms/core` as a dev dependency; compiling each contribution's properties as one object schema must not throw:

```typescript
import { createAjv } from '@jsonforms/core';

// exampleModule: an instance of your module, constructed as in your other tests
it('compiles every contribution as JSONForms does', async () => {
  const { contributions } = await exampleModule.getAttributeContributions();
  for (const { properties } of contributions) {
    expect(() => createAjv().compile({ type: 'object', properties })).not.toThrow();
  }
});
```

**Checking it.**

1. Start dt-ws and read its log. A rejected answer is logged as a warning, `Attribute contributions rejected`, with the module name, the prefix and the reason. A hook that throws or does not answer within the module load timeout is logged the same way. Fix the reason and reload the module or restart.
2. Read a class template of one of the class types, for example the `template` and `guide` fields of a `ComponentClass` in the GraphQL API. The template holds the contributed properties after the class's own and the contributed category first; the guide holds the contributed entries, each ending with the platform's sentence.

### Contributing link fields

A class field records a fact about one element. Some facts belong to neither element alone but to the **holding**: one holder–data-item link, such as how one store keeps one data item. For those, a module declares **link fields** on the holding, whose values the UI calls holding details. A holder is a component of type `STORE`, `PROCESS` or `EXTERNAL_ENTITY`, or a security boundary. Link fields go in the same `getAttributeContributions()` answer, as `linkContributions`. The full contract and every registry rule are in [DTModule interface → Link fields](./DT_MODULE_INTERFACE.md#link-fields).

**Which one to use:**

| The fact is about | Declare | Where the value lives |
|-------------------|---------|-----------------------|
| One element (a component, boundary, flow, data item or control) | A class field (`contributions`) | The element's class binding |
| How one holder holds one data item | A link field (`linkContributions`) | The holder's `HANDLES` edge to the item |
| One data item, but people should see it beside its holdings | A data class field with `holdingFields: true` | The item's class binding; the holding views show it (see [A data item's own fields in the holding views](./DT_MODULE_INTERFACE.md#a-data-items-own-fields-in-the-holding-views)) |

**A minimal link contribution** is the `handling` example in [DTModule interface → Example](./DT_MODULE_INTERFACE.md#example). It has the prefix `example`, one enumeration shown as a column titled **Kept as**, a gap on stores, and a note that shows only for one value. The code below uses the same `handling`.

**A file module needs no code for it.** A `DtFileOpaModule` reads link fields from `data/<module name>/link-fields.json`, an object of exactly `prefix` and `linkContributions` (the `handling` object, as JSON). No file means no contributions; a file that cannot be read, does not parse, or has another member, is logged as rejected. The file counts in the module's content hash, so re-run `scripts/hash-module.mjs` after changing it. Class fields still need the hook in code, and an override must call `super.getAttributeContributions()` and merge the answers, or the file is ignored. See [DTModule interface → Link fields from a file module's data](./DT_MODULE_INTERFACE.md#link-fields-from-a-file-modules-data).

Once the module loads, dt-ui adds a **Kept as** column to the Data tab of every holder (see [Element Settings Window → Link columns](../frontend/LLD/SETTINGS_WINDOW.md#link-columns)). A ticked item on a store with no value reads *Not recorded*, and the editor's holding views offer the form. Nothing else is needed in the module's frontend.

**Things to get right:**

- **`weakestFirst` decides conflicts.** One holder and one item can be joined by more than one edge, and the edges can disagree. A read then shows the weakest recorded value, so list each enumeration's values from the weakest, least safe reading to the strongest.
- **Short labels are cell text,** at most 24 code points. The field's `title` is the column heading and the form label.
- **`gapHolderTypes` is where a missing value matters.** On other holders the cell shows *Not recorded* with a dashed border, with your `optionalHint` as its tooltip, or *Nothing recorded* without one.
- **Every text is checked as display text:** no control or invisible characters, within its code-point limit. The limits are in [What the registry accepts on a link](./DT_MODULE_INTERFACE.md#what-the-registry-accepts-on-a-link).
- **`showWhen` rules are one level deep.** The key a rule names must have no rule of its own; several rules may name the same key. A key with a rule counts only while the key its rule names holds a listed value (`hiddenLinkKeys`). `setLinkValues` refuses a value for a key that does not count (`INCONSISTENT_VALUE`), and clears a stored one that no longer counts when the write names its rule's key.

**Reading values in your own Cypher.** A value is a property of the `HANDLES` edge, named by its key, with `dethernety_recorded__<key>` beside it (`recordedAtKey(key)`). Read every edge of the holding and aggregate them with the same helpers the platform uses, all exported by `@dethernety/dt-module`:

```typescript
import { aggregateLinkEdges, linkHolderTypeOf, linkValueGap, linkValueIncomplete } from '@dethernety/dt-module';

// One row per holding: the holder, its type, and the properties of every HANDLES edge from it to the item
const rows = await tx.run(`
  MATCH (:Model {id: $modelId})-[:CONTAINS]->(d:Data)
  MATCH (h)-[r:HANDLES]->(d)
  WHERE h:Component OR h:SecurityBoundary
  RETURN h.id AS holderId, h:SecurityBoundary AS isBoundary, h.type AS componentType,
         d.id AS dataItemId, collect(properties(r)) AS edges`, { modelId });

for (const row of rows.records) {
  const link = aggregateLinkEdges(row.get('edges'), [handling]);     // { values, recordedAt, conflicts, edgeCount }
  const holderType = linkHolderTypeOf({ isBoundaryNode: row.get('isBoundary'), componentType: row.get('componentType') });
  const gaps = linkValueGap(link.values, holderType, handling);       // column keys missing where they count as a gap
  const incomplete = linkValueIncomplete(link.values, handling);      // incompleteWhen entries the link meets
}
```

- **`aggregateLinkEdges`** reads the edges as one value per key, and lists the keys whose edges disagree in `conflicts`.
- **`linkHolderTypeOf`** answers `null` for a holder that is none of the four types: leave it out and count it.
- **`linkValueAbsent`** is the one test for "not recorded": absent, `null`, or text that is blank once normalised.
- **Match from the model's data items.** A data flow's `HANDLES` edge carries no link values, so match holders as components or boundaries only.

**Writing values.** Write through `setLinkValues` (from a frontend or a script, `DtLinkValues` in `@dethernety/dt-core`), not with your own Cypher. It checks the key, the value and the holding, writes every edge of the holding at once, and keeps the recorded times. See [Link Values](../backend/LLD/LINK_VALUES.md).

**Linking to the editor.** A module page that lists holdings can open the editor on a holder's holdings, or on the model-wide **Data holdings** view, through `editorLinks.linkValues`, and can open one data item's Data dialog through `editorLinks.dataItem`; check each member before calling it (see [Module System → Editor links](../frontend/LLD/MODULE_SYSTEM.md#editor-links)). If a data item has no class yet, `classifyDataItem` opens the platform's classification dialog for it (see [Module System → Exposed Services](../frontend/LLD/MODULE_SYSTEM.md#exposed-services)).

**Checking it.** A rejected answer is logged as for class fields, `Attribute contributions rejected`, with the reason, and one problem in a link contribution rejects the whole answer. Once accepted, the `linkFieldContributions` query serves your contribution.

---

## Analysis Modules

Modules can provide AI-powered analysis capabilities by extending `DtLgModule` or implementing the analysis methods of `DTModule` directly.

### Using DtLgModule

`DtLgModule` is one way to implement analysis -- it integrates with an external LangGraph server to run analysis workflows. For the engine-agnostic approach, see [Direct Analysis Implementation](#direct-analysis-implementation) below.

`DtLgModule` connects to a LangGraph server to run analysis workflows:

```typescript
import { DtLgModule, LgAnalysisConfig } from '@dethernety/dt-module';
import { Logger } from '@nestjs/common';

const analysisConfig: LgAnalysisConfig = {
  graphs: {
    'threat_analysis': {
      description: 'Threat analysis for system models',
      type: 'model_analysis',
      category: 'threat',
      input: async (scope, analysisId, driver) => {
        // Query model data and build input payload
        return { model_id: scope };
      }
    }
  }
};

class MyAnalysisModule extends DtLgModule {
  constructor(driver: any, logger: Logger) {
    super('my-analysis', driver, logger, {
      analysisConfig,
      metadata: {
        description: 'Custom threat analysis',
        version: '1.0.0',
        author: 'My Team'
      }
    });
  }
}

export default MyAnalysisModule;
```

For details on `LgAnalysisConfig`, `DtLgAnalysisOps`, and `DtLgDocumentOps`, see [BASE_CLASSES.md](./BASE_CLASSES.md) and [UTILITY_CLASSES.md](./UTILITY_CLASSES.md).

### Analysis Lifecycle

1. **Registration**: At startup, `getMetadata()` returns `analysisClasses`. For `DtLgModule`, these are derived from LangGraph assistants.
2. **Creation**: Users create an `Analysis` object scoped to a model element via the GraphQL API
3. **Execution**: `runAnalysis()` starts the analysis workflow, streaming results via `pubSub`. `DtLgModule` delegates this to the LangGraph server.
4. **Interaction**: Users can chat via `startChat()` or resume interrupted analyses via `resumeAnalysis()`
5. **Results**: Streamed to clients via GraphQL subscriptions (`streamResponse`)

For direct implementations, the same lifecycle applies but the module handles execution and storage itself.

### Direct Analysis Implementation

You can implement the analysis methods directly on `DTModule` for full control over execution and storage:

```typescript
import { DTModule, DTMetadata, ExtendedPubSubEngine } from '@dethernety/dt-module';
import { AnalysisSession, AnalysisStatus } from '@dethernety/dt-core';

class MyAnalysisModule implements DTModule {
  constructor(private driver: any, private logger: any) {}

  async getMetadata(): Promise<DTMetadata> {
    return {
      name: 'my-analysis',
      version: '1.0.0',
      analysisClasses: [{
        name: 'Custom Analysis',
        type: 'security',
        category: 'threat'
      }]
    };
  }

  async runAnalysis(
    id: string,
    analysisClassId: string,
    scope: string,
    pubSub: ExtendedPubSubEngine,
    additionalParams?: object
  ): Promise<AnalysisSession> {
    // Implement analysis logic
    // Stream results via pubSub.publish('streamResponse', ...)
    return { sessionId: id };
  }

  async getAnalysisStatus(id: string): Promise<AnalysisStatus> {
    return {
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: 'idle',
      interrupts: null,
      messages: [],
      metadata: {}
    };
  }
}

export default MyAnalysisModule;
```

### Reading attribute bags

An element's attributes for a class (its attribute bag, on the `IS_INSTANCE_OF` binding) can hold fields other modules contributed, keyed `dtx_<prefix>_<name>`. Contributed keys belong to the module that contributed them. When an analysis, a report or any other code reads attribute bags for its own purpose, skip every key that starts with `dtx_` (`CONTRIBUTED_ATTRIBUTE_PREFIX`), unless your module contributed it and is reading its own `dtx_<prefix>_` keys. The platform's model export is the exception: it round-trips the whole bag (see [DTModule interface → Reading attribute bags](./DT_MODULE_INTERFACE.md#reading-attribute-bags)). A module that evaluates its class attributes itself, rather than through `DtFileOpaModule` or `DtRemoteModule`, skips every `dtx_` key in its evaluation input (`withoutPlatformAttributes` does it): a save that changes only contributed fields may not evaluate again, so findings that read one would stay derived from its earlier value (see [DTModule interface → Evaluation input](./DT_MODULE_INTERFACE.md#evaluation-input)). See [DTModule interface → Reading attribute bags](./DT_MODULE_INTERFACE.md#reading-attribute-bags) and [Contributing fields to other modules' classes](#contributing-fields-to-other-modules-classes).

---

## Schema Extensions

Modules can extend the platform's GraphQL schema by providing a `schema.graphql` file. At startup, `ModuleRegistryService` calls `getSchemaExtension()` on each module, and `SchemaService` merges all valid fragments into the base schema.

### Creating a Schema Extension

Place a `schema.graphql` file in your module's root directory (next to `manifest.json`):

```
modules/my-module/
├── src/
│   └── MyModule.ts
├── schema.graphql          # GraphQL schema extension
├── manifest.json
└── package.json
```

The packaging script copies `schema.graphql` into the compiled output directory alongside the `.Module.js` file.

### Writing schema.graphql

Define new types using standard GraphQL SDL:

```graphql
type ThreatIntel {
  id: ID!
  name: String!
  severity: String
  source: String
  discoveredAt: DateTime
}

type ComplianceMapping {
  id: ID!
  framework: String!
  controlId: String!
  description: String
}
```

**Rules:**
- Define new types only. You **must not** redefine existing platform types (see `apps/dt-ws/schema/schema.graphql` for the base schema).
- Each fragment is validated with `graphql.parse()` at startup. Invalid fragments are skipped with a warning logged to the console.

### How It Works

1. `DtLgModule` provides a default `getSchemaExtension()` that reads `schema.graphql` from the compiled module directory using the `readSchemaExtension(__dirname)` utility.
2. For other base classes or direct implementations, implement `getSchemaExtension()` on your module class:

```typescript
import { readSchemaExtension } from '@dethernety/dt-module';

class MyModule implements DTModule {
  getSchemaExtension(): string | undefined {
    return readSchemaExtension(__dirname);
  }

  // ... other methods
}
```

3. `ModuleRegistryService` stores the returned SDL string in `ModuleEntry.schemaFragment`.
4. `SchemaService` merges the base schema with all module fragments and passes the combined schema to `Neo4jGraphQL`.

### Verifying Schema Extensions

After the backend starts, you can introspect the schema to confirm your types are available:

```graphql
{
  __type(name: "ThreatIntel") {
    name
    fields {
      name
      type { name }
    }
  }
}
```

If the type does not appear, check the backend logs for schema validation warnings.

---

## Custom Resolvers

Schema extensions (above) add new types to the GraphQL schema, and Neo4j GraphQL auto-generates Cypher-backed resolvers for them. But some operations cannot be expressed as Cypher queries — external API calls, procedural logic, policy evaluation, etc. Custom resolvers let modules provide the resolver functions to back those fields.

### Prerequisites

Your module must implement `getSchemaExtension()` (see above). Custom resolvers are only collected for modules that have a non-empty schema fragment.

### Implementing getResolvers()

Add `getResolvers()` to your module class. It receives a `ModuleResolverContext` at startup and returns a `ResolverMap`:

```typescript
import {
  DtFileOpaModule,
  ModuleResolverContext,
  ResolverMap,
} from '@dethernety/dt-module';

class MyModule extends DtFileOpaModule {
  constructor(driver: any) {
    super('./custom_modules', 'my-module', driver);
  }

  async getResolvers(context: ModuleResolverContext): Promise<ResolverMap> {
    const { driver, logger, databaseName } = context;

    return {
      Query: {
        myCustomQuery: async (_parent, args, gqlContext, _info) => {
          // Call an external API, run procedural logic, etc.
          const response = await fetch('https://api.example.com/data');
          return response.json();
        },
      },
      Mutation: {
        myCustomMutation: async (_parent, args, gqlContext, _info) => {
          // Use the driver for database operations
          const session = driver.session({ database: databaseName });
          try {
            const result = await session.executeWrite(async (tx) => {
              return tx.run('CREATE (n:MyNode {name: $name}) RETURN n', {
                name: args.name,
              });
            });
            return true;
          } finally {
            await session.close();
          }
        },
      },
    };
  }
}

export default MyModule;
```

### Matching schema.graphql

The resolver map must match the fields declared in your `schema.graphql`. Resolvers for undeclared fields are rejected at startup.

**schema.graphql:**

```graphql
type MyQueryResult {
  data: JSON
}

extend type Query {
  myCustomQuery: MyQueryResult @authentication
}

extend type Mutation {
  myCustomMutation(name: String!): Boolean @authentication
}
```

### SDL Rules

Your `schema.graphql` must follow these rules when providing custom resolvers:

| Rule | Correct | Incorrect |
|------|---------|-----------|
| Use `extend type` for root types | `extend type Query { ... }` | `type Query { ... }` |
| Add `@authentication` to fields | `myField: String @authentication` | `myField: String` |
| Do not redefine platform directives | _(don't include directive definitions)_ | `directive @authentication on FIELD_DEFINITION` |
| Do not define `schema` blocks | _(omit entirely)_ | `schema { query: MyQuery }` |
| No Subscription resolvers | _(Query and Mutation only)_ | `extend type Subscription { ... }` |
| Do not declare a platform field | _(fields of your own only)_ | `extend type Query { riskRegister(modelId: ID!): String }` |

**Why `@authentication`?** The platform enforces auth on module resolvers as defense-in-depth (even without the directive), but adding `@authentication` is the correct practice. It ensures the field is protected at the Neo4j GraphQL schema level, not just by the resolver wrapper.

### How the Platform Processes Resolvers

1. `ModuleRegistryService` calls `getSchemaExtension()` → stores SDL fragment
2. `ModuleRegistryService` calls `getResolvers(context)` → validates and stores resolver map
3. **SDL safety validation**: rejects directive redefinitions, bare root types, schema definitions
4. **Schema coverage check**: each resolver must map to a field declared in the SDL
5. **Wrapping**: each resolver is wrapped with auth enforcement, 30s timeout, logging, error sanitization
6. **Merging**: module resolvers are merged after hardcoded platform resolvers (platform wins on conflict)
7. **Ordering**: if two modules resolve the same field, the alphabetically-first module wins

### Resolver Function Signature

```typescript
async (parent: any, args: any, context: GraphQLContext, info: any) => any
```

- `parent` — the parent object (for nested resolvers)
- `args` — the GraphQL arguments passed by the client
- `context` — the per-request GraphQL context containing `token`, `jwt`, `driver`, `sessionConfig`
- `info` — the GraphQL resolve info (field name, return type, etc.)

The `context` here is the per-request context, not the `ModuleResolverContext` from `getResolvers()`. Use `ModuleResolverContext` to capture shared resources at startup; use the per-request `context` for auth-scoped operations.

### Verifying Custom Resolvers

After starting the backend, check the logs for resolver registration:

```
[Module:my-module] Module provided custom resolvers { types: ['Query', 'Mutation'], fieldCount: 2 }
```

Then query the field via GraphQL (with a valid JWT):

```graphql
query {
  myCustomQuery {
    data
  }
}
```

### Common Issues

| Issue | Cause | Solution |
|-------|-------|----------|
| Resolver not registered | Field not declared in `schema.graphql` | Ensure resolver keys match SDL field names exactly |
| `UNAUTHENTICATED` error | Missing JWT in request | Add Authorization header with valid Bearer token |
| `MODULE_RESOLVER_TIMEOUT` | Resolver takes > 30 seconds | Optimize the operation or return partial results |
| Resolver silently skipped | SDL has bare `type Query` instead of `extend type Query` | Change to `extend type Query { ... }` |
| All resolvers rejected | SDL redefines a protected directive | Remove directive definitions from `schema.graphql` |
| Every module's types missing; the log shows the schema fell back to the base schema | SDL declares a platform root field with another return type | Remove the field from `schema.graphql` |

For the full architecture and security model, see [MODULE_CUSTOM_RESOLVERS.md](../backend/LLD/MODULE_CUSTOM_RESOLVERS.md).

---

## Judging Risk Evidence (Optional)

The platform's risk register links each risk to evidence. A module can contribute evidence of its own kinds (keys `<kind>:<rest>`, such as `ex:item-1`) and risk origins of its own. Three steps:

1. **Declare** the key kinds and origins: implement `getRiskEvidenceDeclaration()`, returning a static `{ keyKinds, origins }`. Kinds and origins are words (`[A-Za-z][A-Za-z0-9-]{0,31}`), not `element`, `exposure` or `manual`, and not declared by any other loaded module.
2. **Judge** each piece of evidence: implement `validateRiskEvidence(evidence, ctx)`. Check the module values in `evidence.values` and return every value you accept, or throw to refuse. Synchronous and pure.
3. **Run the contract suite** with your own accepted and refused cases:

```typescript
import { runRiskEvidenceContractSuite } from '@dethernety/dt-module/testing'
import { riskEvidenceContext, riskEvidenceInput } from '@dethernety/dt-module/testing/risk-evidence'

runRiskEvidenceContractSuite({
  module: new MyModule(),
  accepts: [{ name: 'a valid link', evidence: riskEvidenceInput({ /* your key, kind, source, values */ }), ctx: riskEvidenceContext() }],
  refuses: [{ name: 'a missing value', evidence: riskEvidenceInput({ /* … */ values: {} }), ctx: riskEvidenceContext() }],
})
```

Implement both members or neither: a module with only one, or with a kind another module also declares, judges nothing. Do not add GraphQL fields for the register: the platform serves them. The full contract, a reference judge and what the platform checks are in [DTModule Interface → Risk evidence](./DT_MODULE_INTERFACE.md#risk-evidence).

---

## Pre-computed Embeddings (Optional)

Modules can ship pre-computed embedding vectors alongside their class
definitions. At install time, the platform prefers a shipped vector over
embedding the class itself, when the vector is filed under the platform's
active **embedding profile** (by default `embeddinggemma-300m-retrieval-v1`),
has its dimensions and can be stored (finite values, a non-zero norm).
Without shipped vectors, the platform embeds your classes at install, on the
deployment's own machine.

**Authoritative spec:** [PRE_COMPUTED_EMBEDDINGS_SPEC.md](./PRE_COMPUTED_EMBEDDINGS_SPEC.md).

### When to use

- A large module (hundreds of classes) installs fast, without running the
  embedder for those classes.
- The vectors are pinned to the exact text and profile they were made from,
  so similarity scores stay reproducible across installs.

### Making the vectors

`module-manager embed` embeds each class in process with the platform's own
embedder: the same profile, document prompt (the class name as the title),
truncation and normalisation as the platform's install. Wire it into your
module's `package.json`, as `modules/dethernety-general` does:

```json
{
  "scripts": {
    "embed": "../../scripts/module-manager.sh embed ."
  }
}
```

Full round-trip:

```bash
# 0. Once: build the embedder package the producer runs
pnpm --filter @dethernety/embedder... build

# 1. Make the vectors (writes embeddings/<profile id>.json under each class dir);
#    --download fetches the profile's weights into the directory when they are missing
cd modules/my-module
pnpm embed --models-dir ~/models --download

# 2. Package, so the embeddings/ directories end up in the tarball
pnpm build

# 3. Install into the platform's module directory; --target and --state-file
#    default to custom_modules/ and installed-modules.json in the current
#    directory (here, the module's folder)
../../scripts/module-manager.sh install dist/my-module-1.0.0.tar.gz \
  --target ../../apps/dt-ws/custom_modules \
  --state-file ../../apps/dt-ws/custom_modules/installed-modules.json
```

To do every module under one or more roots in one embedder session:

```bash
./scripts/module-manager.sh embed-all modules --models-dir ~/models
```

### What `module-manager embed` does

1. Reads `manifest.json` for the module name, then walks the class
   directories under `<module-path>/data/<name>/`: `component/`, `dataFlow/`,
   `securityBoundary/`, `control/`, `data/` and `issue/`, each class with a
   `class.json`.
2. Composes each class's text with the **same** helper the platform uses at
   install (`classEmbeddingText` in `@dethernety/dt-module/embedding`) and
   hashes it (sha256) as the `contentHash`.
3. Leaves alone a class whose file already holds the profile, its weights
   revision and the current text hash; only new or edited classes are
   embedded. Delete a file to make it again. When nothing needs a vector,
   the embedder is not started and no weights are needed.
4. Embeds the rest as documents through
   `packages/embedder/bin/embed-documents.mjs`, and refuses to write when the
   embedder runs another profile, weights revision or dimensions.
5. Writes each vector to `{classDir}/embeddings/{profile id}.json` as
   `{ "profile", "revision", "contentHash", "vector" }`. The platform reads
   `vector` and `contentHash`; the hash lets it detect, and re-embed, a
   vector left stale by a text edit.

### CLI flags

| Flag | Default | Description |
|------|---------|-------------|
| `--models-dir <dir>` | `EMBEDDING_MODEL_DIR` | Directory holding the profile's weights. Required when a class needs a vector. |
| `--profile <id>` | the platform's default | Embedding profile to make vectors for. |
| `--download` | off | Fetch missing weights at the profile's pinned revision, verified by sha256. |
| `--batch-size <n>` | 16 | Classes per embedder request. |
| `--exclude <path>` | none | `embed-all` only, repeatable: a module to leave out. |

An HTTP embedding endpoint cannot reproduce the profile's prompt or model, so
the producer has no `--url`, `--model` or `--api-key`.

### The CI check

`scripts/check-module-embeddings.mjs <modules-root>... [--exclude <path>]...`
fails when a class has no vector file, the file is for another profile or
weights revision, the vector is not the profile's length (768) of finite,
unit-norm values, its `contentHash` no longer matches the class text (the
class was edited without running `pnpm embed`), or any other embeddings file
exists. It needs Node's type stripping (Node 22.18 or later):

```bash
node scripts/check-module-embeddings.mjs modules
```

### Packager support

`scripts/package-module.js` copies the entire `data/` tree
recursively, so `embeddings/` directories are included automatically in
the resulting tarball. Legacy cypher/csv modules are **not** supported
(see [Packaging](./PRE_COMPUTED_EMBEDDINGS_SPEC.md#packaging)).

### Install without running the embedder

With every class embedded for the active profile, installation does not run
the embedder. Partial coverage is fully supported: classes without a
pre-computed vector are embedded on the fly during install. While the
platform's embedder is still downloading or loading its model, shipped
vectors are not used either: the module installs with the vectors it already
has, and is reinstalled when the embedder is ready.

## Testing and Debugging

### Local Development

1. Build your module: `pnpm build`
2. Copy to `custom_modules/`: `cp -r dist/my-module/ apps/dt-ws/custom_modules/my-module/`
3. Start the backend: `cd apps/dt-ws && pnpm dev`
4. Check the backend logs for module loading messages

### Verifying Module Registration

After the backend starts, check that your module was loaded:

```graphql
query {
  modules {
    name
    description
    version
  }
}
```

### Verifying Class Registration

Check that your classes appear in the class listings:

```graphql
query {
  componentClasses {
    id
    name
    type
    category
  }
}
```

### Debugging Rego Policies

- Policies are evaluated in-process — there is no policy server to reach or inspect.
- A malformed or non-self-contained policy fails **at module load**: check the backend logs from `getMetadata()` for `Rego policies failed to register`. Such a class then throws on every evaluation rather than answering from a stale engine.
- Check backend logs for Rego evaluation errors during `getExposures()` / `getCountermeasures()`. Evaluation is fail-loud — an engine error surfaces as a thrown error, never as silent empty findings.
- To validate a policy against the reference Rego dialect outside the platform, run it through the `opa` CLI (the same binary the package-time lint and CI parity gate use).

### Common Issues

| Issue | Cause | Solution |
|-------|-------|----------|
| Module not loaded | Missing or incorrect default export | Ensure the main file has `export default MyModule` |
| Module not loaded | File doesn't end with `Module.js` | Rename your compiled output file |
| Classes not appearing | Missing `MODULE_PROVIDES_CLASS` relationships | Check Cypher ingestion scripts |
| Empty exposures | Rego policy package name mismatch | Verify the package name in your policy matches the expected path |
| Template not rendering | Invalid JSON Schema | Validate your template JSON against the JSON Schema spec |
| Analysis not running (DtLgModule) | LangGraph server unreachable | Check `LANGGRAPH_API_URL` environment variable |

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [README.md](./README.md) | Module system architecture overview |
| [DT_MODULE_INTERFACE.md](./DT_MODULE_INTERFACE.md) | Core DTModule contract and all metadata interfaces |
| [BASE_CLASSES.md](./BASE_CLASSES.md) | Base class implementations (Rego, LangGraph) |
| [UTILITY_CLASSES.md](./UTILITY_CLASSES.md) | Helper classes (DbOps, LangGraph ops) |
| [MODULE_PACKAGE_DESIGN.md](./MODULE_PACKAGE_DESIGN.md) | Module packaging and deployment system |
| [MODULE_CUSTOM_RESOLVERS.md](../backend/LLD/MODULE_CUSTOM_RESOLVERS.md) | Custom resolver architecture (LLD) |
