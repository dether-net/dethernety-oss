/**
 * plugins/index.ts
 *
 * Automatically included in `./src/main.ts`
 */

// Plugins
import vuetify from './vuetify'
import pinia from '../stores'
import router from '../router'

// Types
import type { App } from 'vue'
import { registerSharedComponents } from './sharedComponents'
import { ensureOverlayContainer } from './overlayContainer'

export function registerPlugins (app: App) {
  // Before any overlay can open: Vuetify reuses this container, so every overlay sits under its `nokey`.
  ensureOverlayContainer()
  app
    .use(vuetify)
    .use(router)
    .use(pinia)
    .use(registerSharedComponents)
}
