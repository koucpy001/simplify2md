// Pure mapping from bridge rejection tokens to user-facing remedies (plan todo 9c2).

export const ENCODING_UNMAPPABLE = 'encoding-unmappable'

export type EncodingRemedy = 'save-as-utf8' | 'none'

/** True when a bridge rejection message carries the `encoding-unmappable` token. */
export function isEncodingUnmappable(message: unknown): boolean {
  return typeof message === 'string' && message.includes(ENCODING_UNMAPPABLE)
}

/** Maps a rejection message to the remedy the UI must offer. */
export function remedyForToken(message: unknown): EncodingRemedy {
  return isEncodingUnmappable(message) ? 'save-as-utf8' : 'none'
}
