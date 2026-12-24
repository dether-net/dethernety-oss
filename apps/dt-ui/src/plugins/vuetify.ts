/**
 * plugins/vuetify.ts
 *
 * Framework documentation: https://vuetifyjs.com`
 */

// Styles. The licences of the icon font and the text font ship in public/licenses.
import '@mdi/font/css/materialdesignicons.css'
// The app's one text font, served from the bundle: no font CDN at runtime, and nothing for the user to install. A 600
// renders as 700, and the browser slants the regular face for italics. Vuetify is set to it in styles/settings.scss.
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@fontsource/jetbrains-mono/700.css'
import 'vuetify/styles'
import '@/styles/vuetify3-reset.css'
import '@/styles/vuetify3-grid.css'
import colors from 'vuetify/util/colors'
import { md2 } from 'vuetify/blueprints'

// Composables
import { createVuetify } from 'vuetify'
import * as components from 'vuetify/components'
import * as directives from 'vuetify/directives'

// Labs components
import { VTimePicker } from 'vuetify/components/VTimePicker'
import { VNumberInput } from 'vuetify/components/VNumberInput'
// import { VTreeview } from 'vuetify/labs/VTreeview'

// import colors from 'vuetify/util/colors'

// https://vuetifyjs.com/en/introduction/why-vuetify/#feature-guides
export default createVuetify({
  components: {
    ...components,
    ...directives,
    VTimePicker,
    VNumberInput,
    // VTreeview,
  },
  defaults: {
    global: {
      density: 'compact',
    },
    VTextField: {
      density: 'compact',
      dense: true,
    },
    VSelect: {
      density: 'compact',
      dense: true,
    },
    // Rows did not follow the global density in Vuetify 3; at the default density they keep Vuetify 3's 24px
    // gutters (styles/vuetify3-grid.css). A row's own `density` still applies.
    VRow: {
      class: 'py-0',
      density: 'default',
    },
    // The md2 blueprint makes buttons uppercase with a `text-uppercase` class, which a button's own `text-none`
    // cannot undo. $button-text-transform in styles/settings.scss makes them uppercase instead, as in Vuetify 3.
    // The blueprint also colours buttons, tabs and sliders `primary`: in the dark theme that is the slate meant for
    // title banners, which barely shows on the dark surfaces. Controls take `secondary`; a button on a title banner
    // sets `color="foreground"` to take the banner's text colour. A v-fab, and a button in a v-btn-toggle or
    // v-btn-group with no colour of its own, takes the VBtn default too.
    VBtn: {
      class: null,
      color: 'secondary',
    },
    VTabs: { color: 'secondary' },
    // A snackbar is coloured (success, error) or Vuetify's light grey, on which teal is 1.1:1 to 2:1. A button in it
    // with no colour of its own takes the snackbar's text colour, as the blueprint does for buttons in a toolbar.
    VSnackbar: {
      VBtn: { color: null },
    },
    // The md2 blueprint indents these controls' hints and messages; Vuetify 3 did not.
    VCheckbox: { indentDetails: false },
    VRadioGroup: { indentDetails: false },
    VSlider: { color: 'secondary', indentDetails: false },
    VRangeSlider: { indentDetails: false },
    VSwitch: { indentDetails: false },
    VField: {
      density: 'compact',
    },
    VAutoComplete: {
      density: 'compact',
    },
    VToolbar: {
      density: 'compact',
      dense: true,
      VToolbarTitle: {
        class: 'py-0 text-body-large',
      },
    },
    VWindow: {
      VCard: {
        VContainer: {
          class: 'pa-1',
          VField: {
            class: 'pa-2',
            density: 'compact',
          },
        },
      },
    },
  },
  blueprint: md2,
  // Vuetify 3's breakpoints; Vuetify 4 lowered md, lg, xl and xxl, which would switch the layouts at other widths.
  // Keep them equal to $grid-breakpoints in styles/settings.scss, which sets the CSS breakpoints.
  display: {
    thresholds: { md: 960, lg: 1280, xl: 1920, xxl: 2560 },
  },
  icons: {
    defaultSet: 'mdi',
  },
  theme: {
    defaultTheme: 'dark',
    themes: {
      light: {
        dark: false,
        colors: {
          background: colors.grey.lighten2,
          // background: colors.blueGrey.darken4,
          // surface: '#39603d',
          surface: colors.blueGrey.darken2,
          // surface: colors.grey.darken4,
          // 'surface-light': '#34495E',
          // 'surface-light': colors.blueGrey.darken2,
          primary: '#3c403d',
          secondary: '#3c403d',
          // Text on a filled warning: Vuetify picks white, 2.4:1 on its orange; this is 7.9:1. Its error is dark enough
          // for white.
          'on-warning': '#121212',
          // accent: colors.blueGrey.darken1,
          // error: colors.red.accent3,
          // 'nodecolor-1': '#a4c2f4',
          // 'nodecolor-2': '#5b8ad8',
          // 'nodecolor-3': '#3d6cb9',
          // 'nodecolor-selected-1': '#81a4e3',
          // 'nodecolor-selected-2': '#4a75c4',
          // 'nodecolor-selected-3': '#2c5aa5',
          'nodecolor-1': colors.blueGrey.lighten3,
          'nodecolor-2': colors.blueGrey.lighten2,
          'nodecolor-3': colors.blueGrey.lighten1,
          'nodecolor-selected-1': colors.blueGrey.darken1,
          'nodecolor-selected-2': colors.blueGrey.darken2,
          'nodecolor-selected-3': colors.blueGrey.darken3,
          // Crown-jewel gold (node treatment + settings toggle).
          crownjewel: '#FFC84B',
          // A selected component's flows on the canvas: into it, out of it. Kept clear of the crown-jewel gold and of
          // the red/orange that read as risk.
          'flow-in': '#3949ab',
          'flow-out': '#00796b',
        },
      },
      dark: {
        dark: true,
        colors: {
          background: '#2d3748',
          // background: colors.blueGrey.darken4,
          // surface: '#2C3E50',
          surface: colors.grey.darken4,
          // 'surface-light': '#34495E',
          // 'surface-light': colors.blueGrey.darken2,
          // primary: colors.cyan.darken4,
          // secondary: colors.cyan.darken1,
          primary: '#264653',
          secondary: '#2a9d8f',
          // Text on a filled secondary button or sheet. Vuetify would pick white, 3.3:1 on this teal; this is 5.6:1.
          'on-secondary': '#121212',
          // Text on a filled error or warning button, chip or alert. Vuetify picks white: 3.6:1 on the error, 2.4:1 on
          // the warning; this is 5.2:1 and 7.9:1.
          'on-error': '#121212',
          'on-warning': '#121212',
          tertiary: '#e9c46a',
          quaternary: '#f4a261',
          quinary: '#e76f51',
          // accent: colors.blueGrey.darken1,
          // error: colors.red.accent3,
          'nodecolor-1': '#70819e',
          'nodecolor-2': '#4a5568',
          'nodecolor-3': '#3a4455',
          'nodecolor-selected-1': '#505c6f',
          'nodecolor-selected-2': '#3a4455',
          'nodecolor-selected-3': '#2a3441',
          // Crown-jewel gold (node treatment + settings toggle).
          crownjewel: '#FFC84B',
          // A selected component's flows on the canvas (see the light theme).
          'flow-in': '#7aa2f7',
          'flow-out': '#2a9d8f',
        },
      },
    },
  },
})
