# Styles

This directory is for configuring the styles of the application.

| File | What it holds | Loaded by |
|------|---------------|-----------|
| `settings.scss` | Vuetify's Sass variables: Vuetify 3's breakpoints, Vuetify 3's sizes for the type classes the app renamed to Vuetify 4's, and Vuetify 3's text on buttons, list item titles and alert titles | `vite.config.mts` (the Vuetify plugin's `styles.configFile`) |
| `vuetify3-reset.css` | The parts of Vuetify 3's element reset that Vuetify 4 dropped, in Vuetify's reset layer | `plugins/vuetify.ts`, after `vuetify/styles` |
| `vuetify3-grid.css` | Vuetify 3's grid: Vuetify's own grid legacy-mode rules in the `vuetify-overrides` layer, and Vuetify 3's centring `fill-height` container | `plugins/vuetify.ts`, after `vuetify3-reset.css` |
| `main.scss` | The app's own global styles | `main.ts` and `layouts/default.vue` |

The comments in each file explain its values. Two more pieces belong with them:

- `index.html` declares Vuetify's cascade-layer order before any stylesheet loads, so the reset stays below the components and the utilities above them.
- `plugins/vuetify.ts` sets `display.thresholds` to the same breakpoints as `settings.scss`, for what `useDisplay` reports, and sets the component defaults that go with these files (rows at the default density for Vuetify 3's gutters, buttons without the blueprint's `text-uppercase` class, no indented details on checkboxes, radio groups, sliders and switches).

In Vuetify 4 the utility and theme classes (`pa-0`, `bg-primary`, the type classes) are not `!important`: they sit in the `vuetify-utilities` layer, so any unlayered style here overrides them. Don't set a property in `main.scss` or a component's own styles that a utility class on the same element sets, unless you mean to override it.

Module frontends render with these styles too; see the Host Vuetify section of `docs/architecture/frontend/LLD/MODULE_SYSTEM.md`.
