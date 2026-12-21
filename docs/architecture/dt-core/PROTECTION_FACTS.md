# Protection Facts

## Table of Contents
- [Overview](#overview)
- [Exports](#exports)
- [A Data Item's Secrecy](#a-data-items-secrecy)
- [Two Copies](#two-copies)
- [Related Documentation](#related-documentation)

## Overview

Protection facts are the platform's own questions about how data is protected. Today there is one: how long a **data item** must stay secret. The answer varies with the item and with no class, so no class declares it, and no module contributes it.

How a stored copy or a connection is protected is asked elsewhere:

| Question | Asked by |
|----------|----------|
| How one holder protects its copy of an item | The link fields that modules declare on a holding (see [DTModule Interface → Link fields](../modules/DT_MODULE_INTERFACE.md#link-fields)) |
| How a connection is protected | The data flow's class (see [Connection questions of a data flow class](../modules/DEVELOPMENT_GUIDE.md#connection-questions-of-a-data-flow-class)) |

This module holds the definitions of the secrecy facts: field names, values, display text and guide entries. It is **pure data**: no I/O, no query, and every exported value is deeply frozen.

**Source:** `packages/dt-core/src/dt-link-values/protection-facts.ts`

It is served alone as the subpath `@dethernety/dt-core/protection-facts`, and also re-exported from the package root:

```typescript
import { SECRECY_PERIOD_FACT, SECRET_UNTIL_FACT } from '@dethernety/dt-core/protection-facts'
```

dt-module holds the same code and re-exports it from its root. See [Two Copies](#two-copies).

---

## Exports

| Export | Kind | Role |
|--------|------|------|
| `SecrecyPeriod` | type | The values of the secrecy period |
| `ProtectionFactValue`, `EnumFactDescriptor`, `YearFactDescriptor` | types | The shapes of the descriptors |
| `SECRECY_PERIOD_FACT` | `EnumFactDescriptor` | The item's secrecy, as a period |
| `SECRET_UNTIL_FACT` | `YearFactDescriptor` | The item's secrecy, as the last year |

---

## A Data Item's Secrecy

Secrecy is how long the content stays valuable to an attacker who records it, not how long it is kept. A data item records it in one of two ways:

- as a **period**, from today;
- as **the last year** it must stay secret, for a single document whose content does not change.

The two are exclusive: setting one clears the other.

Each has a descriptor: the field name (`field`), the name in a model file (`fileKey`), a title, a description, the values or bounds, and a guide entry keyed by `field`.

| Descriptor | `field` | `fileKey` | Values |
|------------|---------|-----------|--------|
| `SECRECY_PERIOD_FACT` | `secrecyPeriod` | `secrecy_period` | `not_secret`, `up_to_1y`, `up_to_5y`, `up_to_10y`, `up_to_25y`, `over_25y` |
| `SECRET_UNTIL_FACT` | `secretUntil` | `secret_until` | An integer year from `2000` to `2100` (`minimum`, `maximum`) |

Values are listed in select order.

**Where it is read and written:**

- **The API** carries it under `field`. Only `setDataProtectionFacts` writes it (see [Link Values → A data item's secrecy](../backend/LLD/LINK_VALUES.md#a-data-items-secrecy)).
- **A model file** carries it under `fileKey`, on the data item. How export, import and update treat it, a bad value included, is in [Import/Export → Protection Facts](./IMPORT_EXPORT.md#protection-facts).
- **Held-data rules** read it as `input.item.secrecy_period` and `input.item.secret_until` (see [DTModule Interface → The held input](../modules/DT_MODULE_INTERFACE.md#the-held-input-heldinput)).
- **The editor** shows it on the General tab of the Data dialog (see [Element Settings Window → A data item's secrecy](../frontend/LLD/SETTINGS_WINDOW.md#a-data-items-secrecy)).

---

## Two Copies

dt-module is CommonJS and cannot load ESM-only dt-core at run time, so it holds its own copy, `packages/dt-module/src/protection-facts.ts`. The two files must be **byte-identical**; change both together.

`packages/dt-module/src/__tests__/protection-facts.test.ts` enforces this. It compares the two sources byte for byte, so a change to one copy fails even against a stale dt-core build. It also compares the exported names and values, and the exported types. `link-fields.ts` follows the same rule.

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [Link Values](../backend/LLD/LINK_VALUES.md) | The values modules record on a holding, and the mutation that writes an item's secrecy |
| [DTModule Interface → Link fields](../modules/DT_MODULE_INTERFACE.md#link-fields) | How a module declares fields on a holding |
| [DTModule Interface → Held-data rules](../modules/DT_MODULE_INTERFACE.md#held-data-rules) | How an item's secrecy reaches a policy |
| [Held-Data Evaluation](../backend/LLD/HELD_EVALUATION.md) | The findings the platform derives about held data |
| [HOLDINGS.md](./HOLDINGS.md) | The pure holdings reader: which holders hold each data item |
| [Import/Export → Protection Facts](./IMPORT_EXPORT.md#protection-facts) | The facts in model files: validation, export, import and update |
| [dt-core Overview](./README.md) | Package overview |
