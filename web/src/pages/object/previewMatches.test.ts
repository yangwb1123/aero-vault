import { describe, expect, it, vi } from 'vitest'
import { findPreviewMatches, PREVIEW_MATCH_LIMIT } from './previewMatches'

describe('literal preview matching', () => {
  it('does not match an empty query or infer one from whitespace', () => {
    expect(findPreviewMatches('anything', '')).toEqual({ matches: [], hasMore: false })
    expect(findPreviewMatches('', '')).toEqual({ matches: [], hasMore: false })
    expect(findPreviewMatches('', 'x')).toEqual({ matches: [], hasMore: false })
    expect(findPreviewMatches('x', 'longer')).toEqual({ matches: [], hasMore: false })
    expect(findPreviewMatches('x a x a ', ' a ')).toEqual({
      matches: [{ start: 1, end: 4 }, { start: 5, end: 8 }], hasMore: false,
    })
  })

  it('treats regex characters as plain text and preserves exact case', () => {
    const query = '.*+?^${}()|[]\\'
    const text = `${query} X ${query}`
    expect(findPreviewMatches(text, query)).toEqual({
      matches: [{ start: 0, end: query.length }, { start: query.length + 3, end: text.length }], hasMore: false,
    })
    expect(findPreviewMatches('A a A a', 'a')).toEqual({
      matches: [{ start: 2, end: 3 }, { start: 6, end: 7 }], hasMore: false,
    })
    expect(findPreviewMatches('a%2Fb a/b', 'a/b')).toEqual({ matches: [{ start: 6, end: 9 }], hasMore: false })
  })

  it('preserves CR/LF source text and permits an exact newline query', () => {
    const text = 'line1\nline2\r\nline3'
    expect(findPreviewMatches(text, '\r\n')).toEqual({ matches: [{ start: 11, end: 13 }], hasMore: false })
    expect(findPreviewMatches(text, '\n')).toEqual({ matches: [{ start: 5, end: 6 }, { start: 12, end: 13 }], hasMore: false })
    expect(text).toBe('line1\nline2\r\nline3')
  })

  it('finds complete Unicode queries with UTF-16 indices without normalizing their text', () => {
    const text = '😀中文😀é e\u0301'
    expect(findPreviewMatches(text, '😀')).toEqual({ matches: [{ start: 0, end: 2 }, { start: 4, end: 6 }], hasMore: false })
    expect(findPreviewMatches(text, '中文')).toEqual({ matches: [{ start: 2, end: 4 }], hasMore: false })
    expect(findPreviewMatches(text, 'é')).toEqual({ matches: [{ start: 6, end: 7 }], hasMore: false })
    expect(findPreviewMatches(text, 'e\u0301')).toEqual({ matches: [{ start: 8, end: 10 }], hasMore: false })
  })

  it('uses left-to-right non-overlapping matches including matches at both source boundaries', () => {
    expect(findPreviewMatches('aaaaa', 'aa')).toEqual({
      matches: [{ start: 0, end: 2 }, { start: 2, end: 4 }], hasMore: false,
    })
    expect(findPreviewMatches('abab', 'ab')).toEqual({
      matches: [{ start: 0, end: 2 }, { start: 2, end: 4 }], hasMore: false,
    })
    expect(findPreviewMatches('aaa', 'aa')).toEqual({ matches: [{ start: 0, end: 2 }], hasMore: false })
  })

  it('does not split a valid surrogate pair while still finding isolated surrogates literally', () => {
    const text = '😀 \ud83d x \ude00'
    expect(findPreviewMatches(text, '\ud83d')).toEqual({ matches: [{ start: 3, end: 4 }], hasMore: false })
    expect(findPreviewMatches(text, '\ude00')).toEqual({ matches: [{ start: 7, end: 8 }], hasMore: false })
    expect(findPreviewMatches('A😀 A\ud83d', 'A\ud83d')).toEqual({ matches: [{ start: 4, end: 6 }], hasMore: false })
    expect(findPreviewMatches('😀Z \ude00Z', '\ude00Z')).toEqual({ matches: [{ start: 4, end: 6 }], hasMore: false })
    expect(findPreviewMatches('😀😀', '\ud83d')).toEqual({ matches: [], hasMore: false })
  })
})

describe('bounded match output and source integrity', () => {
  it.each([0, 1, 200, 201])('retains at most 200 ranges and detects one additional match for %s occurrences', (count) => {
    const result = findPreviewMatches('word|'.repeat(count), 'word')
    expect(PREVIEW_MATCH_LIMIT).toBe(200)
    expect(result.matches).toEqual(Array.from({ length: Math.min(count, PREVIEW_MATCH_LIMIT) }, (_, index) => ({ start: index * 5, end: index * 5 + 4 })))
    expect(result.hasMore).toBe(count > PREVIEW_MATCH_LIMIT)
    expect(result).not.toHaveProperty('total')
  })

  it('stops after the first extra match rather than enumerating a large repeated source', () => {
    const text = 'needle|'.repeat(100000)
    const indexOf = vi.spyOn(String.prototype, 'indexOf')
    let result: ReturnType<typeof findPreviewMatches>
    let searches: number
    try {
      result = findPreviewMatches(text, 'needle')
      searches = indexOf.mock.calls.filter(([query]) => query === 'needle').length
    } finally {
      indexOf.mockRestore()
    }
    expect(result.matches).toHaveLength(PREVIEW_MATCH_LIMIT)
    expect(result.hasMore).toBe(true)
    expect(searches).toBe(PREVIEW_MATCH_LIMIT + 1)
  })

  it('does not count a surrogate-splitting candidate as an additional highlight beyond the cap', () => {
    const result = findPreviewMatches('\ud83d '.repeat(PREVIEW_MATCH_LIMIT) + '😀', '\ud83d')
    expect(result.matches).toHaveLength(PREVIEW_MATCH_LIMIT)
    expect(result.hasMore).toBe(false)
  })

  it('returns independent ranges that reconstruct the exact original source without rewriting it', () => {
    const text = ' 前缀\r\n😀.*+?😀\n.*+? 后缀 '
    const result = findPreviewMatches(text, '.*+?')
    const pieces: string[] = []
    let previous = 0
    for (const match of result.matches) {
      expect(match.start).toBeGreaterThanOrEqual(previous)
      expect(text.slice(match.start, match.end)).toBe('.*+?')
      pieces.push(text.slice(previous, match.start), text.slice(match.start, match.end))
      previous = match.end
    }
    pieces.push(text.slice(previous))
    expect(pieces.join('')).toBe(text)
    const repeated = findPreviewMatches(text, '.*+?')
    expect(repeated).toEqual(result)
    expect(repeated.matches).not.toBe(result.matches)
    expect(repeated.matches[0]).not.toBe(result.matches[0])
  })
})
