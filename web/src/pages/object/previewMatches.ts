export const PREVIEW_MATCH_LIMIT = 200

export interface PreviewMatch {
  start: number
  end: number
}

function splitsSurrogatePair(text: string, index: number): boolean {
  const before = text.charCodeAt(index - 1)
  const after = text.charCodeAt(index)
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff
}

/** Literal, non-overlapping UTF-16 ranges; this does not perform grapheme segmentation. */
export function findPreviewMatches(text: string, query: string): { matches: PreviewMatch[]; hasMore: boolean } {
  const matches: PreviewMatch[] = []
  if (!query.length) return { matches, hasMore: false }
  let from = 0
  while (true) {
    const start = text.indexOf(query, from)
    if (start < 0) break
    const end = start + query.length
    if (splitsSurrogatePair(text, start) || splitsSurrogatePair(text, end)) {
      from = start + 1
      continue
    }
    if (matches.length === PREVIEW_MATCH_LIMIT) return { matches, hasMore: true }
    matches.push({ start, end })
    from = end
  }
  return { matches, hasMore: false }
}
