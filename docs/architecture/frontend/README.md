# Frontend Architecture Documentation

> Frontend architecture for the Dethernety platform

## Documentation Overview

This documentation provides a complete picture of the Dethernety frontend architecture, from high-level overviews to detailed implementation specifications.

---

## Quick Navigation

### Summary Documents

| Document | Audience | Description |
|----------|----------|-------------|
| [Technical Overview](./TECHNICAL_OVERVIEW.md) | Developers, Contributors | Technical overview |
| [Frontend Architecture](./FRONTEND_ARCHITECTURE.md) | Technical Leaders, Architects | Full architecture reference |
| [Design Language](./DESIGN_LANGUAGE.md) | Developers, Designers | The look every page and dialog follows: colour, type, page and dialog frames, controls, tables, states |

### Detailed Technical Documentation

| Document | Description |
|----------|-------------|
| [Data Architecture](./LLD/Data%20architecture/) | Data models and state management patterns |
| [Flow Store & Optimistic Updates](./LLD/FLOW_STORE.md) | Diagram store: optimistic updates, edit projection and link deltas, never-reject `updateNode`, boundary zoning getters |
| [Element Settings Window](./LLD/SETTINGS_WINDOW.md) | The settings window's tabs and shared table layout; the Data tab's link columns, the holding views and Data holdings (its Linked and Not linked views, and the store's holdings reading); a flow's connection answers; the Controls and Exposures tabs |

### Feature Areas

| Topic | Where |
|-------|-------|
| [Boundary Zoning](./FRONTEND_ARCHITECTURE.md#boundary-zoning) | Trust-tier classification, effective-zone inheritance, conduits, and the zoning components |

---

## Document Hierarchy

```
docs/architecture/frontend/
│
├── README.md                    ← You are here (Navigation Guide)
├── TECHNICAL_OVERVIEW.md        ← Technical overview
├── FRONTEND_ARCHITECTURE.md     ← Full architecture reference
├── DESIGN_LANGUAGE.md           ← The look every page and dialog follows
│
└── LLD/Data architecture/       ← Data architecture documentation
```

---

## Reading Guide

1. [Technical Overview](./TECHNICAL_OVERVIEW.md) - Architecture overview and key concepts
2. [Frontend Architecture](./FRONTEND_ARCHITECTURE.md) - Detailed architecture reference
3. [Data Architecture](./LLD/Data%20architecture/) - Data flow and state management

---

## Technology Stack

- **Framework**: Vue 3 with Composition API and TypeScript
- **UI**: Vuetify (Material Design)
- **State**: Pinia with persistence
- **Data**: Apollo Client (GraphQL)
- **Diagrams**: Vue Flow
- **Forms**: JSONForms
- **Build**: Vite

---

## Related Documentation

- [System Architecture](../README.md) - Full system overview (frontend, backend, AI)
- [Backend Architecture](../backend/) - Backend technical documentation
