// Reading preferences (v0.3.1): font family, body size, line height and line
// width. Pure parse/sanitize helpers so the App.vue bindings stay thin and the
// clamping rules are testable without a browser.

export type ReadingFont = 'system' | 'serif' | 'kai'

export interface ReadingSettings {
  font: ReadingFont
  fontSize: number
  lineHeight: number
  width: number
}

export const READING_SETTINGS_STORAGE_KEY = 'mdview.readingSettings'

export const DEFAULT_READING_SETTINGS: ReadingSettings = {
  font: 'system',
  fontSize: 16,
  lineHeight: 1.75,
  width: 760,
}

export const READING_LIMITS = {
  fontSize: { min: 13, max: 24, step: 1 },
  lineHeight: { min: 1.4, max: 2.2, step: 0.05 },
  width: { min: 480, max: 1200, step: 20 },
} as const

export const READING_FONTS: { id: ReadingFont; label: string; stack: string }[] = [
  { id: 'system', label: '系统默认', stack: '"Microsoft YaHei UI", "Segoe UI", "PingFang SC", sans-serif' },
  { id: 'serif', label: '宋体', stack: '"Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", SimSun, serif' },
  { id: 'kai', label: '楷体', stack: '"Kaiti SC", KaiTi, STKaiti, "Noto Serif CJK SC", serif' },
]

function clampNumber(value: unknown, min: number, max: number, fallback: number, decimals = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const clamped = Math.min(max, Math.max(min, value))
  const factor = 10 ** decimals
  return Math.round(clamped * factor) / factor
}

export function sanitizeReadingSettings(raw: unknown): ReadingSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const font = READING_FONTS.some((f) => f.id === src.font)
    ? (src.font as ReadingFont)
    : DEFAULT_READING_SETTINGS.font
  return {
    font,
    fontSize: clampNumber(src.fontSize, READING_LIMITS.fontSize.min, READING_LIMITS.fontSize.max, DEFAULT_READING_SETTINGS.fontSize),
    lineHeight: clampNumber(
      src.lineHeight,
      READING_LIMITS.lineHeight.min,
      READING_LIMITS.lineHeight.max,
      DEFAULT_READING_SETTINGS.lineHeight,
      2,
    ),
    width: clampNumber(src.width, READING_LIMITS.width.min, READING_LIMITS.width.max, DEFAULT_READING_SETTINGS.width),
  }
}

export function parseReadingSettings(json: string | null): ReadingSettings {
  if (!json) return { ...DEFAULT_READING_SETTINGS }
  try {
    return sanitizeReadingSettings(JSON.parse(json))
  } catch {
    return { ...DEFAULT_READING_SETTINGS }
  }
}

export function serializeReadingSettings(settings: ReadingSettings): string {
  return JSON.stringify(sanitizeReadingSettings(settings))
}

export function readingFontStack(font: ReadingFont): string {
  return READING_FONTS.find((f) => f.id === font)?.stack || READING_FONTS[0].stack
}

/** CSS custom properties consumed by .preview in App.vue. */
export function readingSettingsCssVars(settings: ReadingSettings): Record<string, string> {
  const safe = sanitizeReadingSettings(settings)
  return {
    '--reading-font': readingFontStack(safe.font),
    '--reading-font-size': `${safe.fontSize}px`,
    '--reading-line-height': String(safe.lineHeight),
    '--reading-width': `${safe.width}px`,
  }
}
