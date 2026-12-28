// Pure mobile-UI decision policies for the shared App.vue (plan android-gui-mobile).
//
// The phone UI is the desktop three-pane layout verbatim; these three pure
// functions carry the only behavioural decisions of the mobile adaptation so
// they can be gated without a browser or a device (test-mobile-ui.ts).
//
// App.vue is shared with the desktop build: on desktop `isPhoneLayout` is
// false, so every function returns the historical behaviour unchanged.

export type ViewMode = 'split' | 'edit' | 'preview'
export type Theme = 'light' | 'dark'
export type ThemeMode = 'system' | 'light' | 'warm' | 'green' | 'dark' | 'black'

/**
 * D1 + D4: final view mode for this session.
 *
 * Rules, in priority order:
 *  1. On a phone layout (< 640px, D4) 'split' is never allowed: a stored
 *     'split' preference falls back to 'preview' (never a broken two-column
 *     phone layout), and so does an absent preference (D1: reading-first).
 *  2. A stored user choice other than 'split' always wins, on every platform.
 *  3. Desktop with no stored choice keeps the historical 'split' default.
 */
export function initialViewMode(input: {
  isPhoneLayout: boolean
  stored: string | null
}): ViewMode {
  const stored = input.stored
  if (input.isPhoneLayout) {
    if (stored === 'edit' || stored === 'preview') return stored
    return 'preview' // covers null, 'split', and any garbage value
  }
  if (stored === 'split' || stored === 'edit' || stored === 'preview') return stored
  return 'split'
}

/**
 * D4 companion: a live preference change must not be able to put a phone into
 * 'split' (e.g. a stored value restored before layout was measured, or a
 * stale localStorage from a tablet-width session). Non-split values pass
 * through untouched so the user's explicit choice is never overwritten.
 */
export function coerceViewModeForPhone(mode: ViewMode): ViewMode {
  return mode === 'split' ? 'preview' : mode
}

/**
 * D5: initial theme. Only when the user has never chosen (no stored value)
 * does the system preference apply; a stored choice always wins; the fallback
 * stays 'light' (historical behaviour) when neither is available.
 */
export function initialTheme(input: {
  stored: string | null
  systemPrefersDark: boolean | null // null = matchMedia unavailable
}): Theme {
  if (input.stored === 'dark') return 'dark'
  if (input.stored === 'light') return 'light'
  if (input.systemPrefersDark === true) return 'dark'
  return 'light'
}

/**
 * v0.3.1 theme mode: an explicit v0.3.1 choice wins; otherwise a v0.3.0 stored
 * manual choice is honoured; otherwise follow the system (the v0.3.0 default).
 */
export function initialThemeMode(input: {
  stored: string | null
  legacyStored?: string | null
  systemPrefersDark?: boolean | null
}): ThemeMode {
  if (input.stored === 'system' || input.stored === 'light' || input.stored === 'dark' ||
      input.stored === 'warm' || input.stored === 'green' || input.stored === 'black') return input.stored
  if (input.legacyStored === 'light' || input.legacyStored === 'dark') return input.legacyStored
  return 'system'
}

/** Effective light/dark theme for the CSS class, given the mode and system state. */
export function resolveTheme(mode: ThemeMode, systemPrefersDark: boolean): Theme {
  if (mode === 'light' || mode === 'warm' || mode === 'green') return 'light'
  if (mode === 'dark' || mode === 'black') return 'dark'
  return systemPrefersDark ? 'dark' : 'light'
}
