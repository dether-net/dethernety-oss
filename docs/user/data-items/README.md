---
title: 'Data Items'
description: 'Record which data your system handles, where it is held, and how each element holds it'
category: 'documentation'
position: 1
navigation: true
tags: ['data-items', 'holdings', 'index', 'overview']
---

# Data Items

A **data item** is a kind of information your system handles: customer records, payment card data, session tokens, audit logs. You create it once in a model, and then attach it to every element that handles it: the services that process it, the stores that keep it, the boundaries it lives in, the flows that carry it.

These pages show you how to add data items, keep them accurate, and, when an installed module asks for it, record how each element holds each item.

## Key terms

| Term | What it is | Example |
|------|------------|---------|
| **Data item** | One kind of information in the model, with a name, a description and a data class | *Customer records* |
| **Holder** | An element that can hold data items: a store, a process, an external entity or a boundary. A data flow carries data but is not a holder | *Customer database* |
| **Holding** | A data item attached to a holder | *Customer database* holds *Customer records* |
| **Holding detail** | A fact about one holding that a module asks for, such as how that store encrypts its copy of that item. It belongs to the holding, not to the element or the item alone | How *Customer database* keeps *Customer records* |

Data items and holdings are part of every model. Holding details exist only when an installed module asks for them. The **Dethernety General** module, which ships with the platform, asks how each stored copy is encrypted: see [How a stored copy is encrypted](./HOLDING_DETAILS.md#how-a-stored-copy-is-encrypted).

## Where to start

| I want to… | Read |
|------------|------|
| Add a data item, attach it to an element, or take it off | [Add and attach data items](./ATTACHING_DATA_ITEMS.md) |
| Rename a data item, pick its class, or delete it from the model | [Edit, classify and delete a data item](./EDITING_DATA_ITEMS.md) |
| Fill in the holding details a module asks for, element by element | [Record holding details for an element](./HOLDING_DETAILS.md) |
| See every holding in the model at once, or set one value on many | [Review and set holdings across the model](./DATA_HOLDINGS.md) |
| See how the flows that carry a data item protect it | [See the flows that carry the item](./HOLDING_DETAILS.md#see-the-flows-that-carry-the-item) |
| Understand why a holding shows two values, and settle it | [When a holding shows two values](./CONFLICTING_VALUES.md) |
| Find my way around an element's settings window | [The element settings window](../ELEMENT_SETTINGS.md) |

## Related guides

- [Component Configuration Guide → Classifying Data Items](../COMPONENT_CONFIGURATION_GUIDE.md#classifying-data-items): sensitivity, regulatory flags, origin and credential.
- [Component Configuration Guide → Configuring Data Attributes and Exposures](../COMPONENT_CONFIGURATION_GUIDE.md#configuring-data-attributes-and-exposures): what a data item's class asks, and the exposures it raises.
- [Threat Report → The element window](../threat-report/ELEMENTS_AND_MAPS.md#the-element-window): the window of an element shows the data it holds.
- [Understanding Modules](../UNDERSTANDING_MODULES.md): where classes, and holding details, come from.
