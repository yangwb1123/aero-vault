import { afterEach, expect, it } from 'vitest'
import { fileLocationRoute, parseFileLocationRoute } from './pages/files/fileLocation'
import { objectRoute, parseObjectRoute, routeFromHash } from './router'

function roundTrip(route: string): string {
  window.history.replaceState(null, '', `#/${encodeURIComponent(route)}`)
  return routeFromHash('overview')
}
afterEach(() => { window.history.replaceState(null, '', '#/') })

  it('retains exact literal query, browse directory, view and recycle through an object route and hash', () => {
    for (const find of ['', 'Raw', ' Raw%2F+?#_ ', '团队/资料', '  ']) {
      for (const view of ['all', 'mine'] as const) {
        for (const deleted of [false, true]) {
          const location = { path: ' browse/%2F+?# /', view, deleted, find }
          const key = `${find}deep/ report%252F+?#.txt `
          const route = objectRoute(key, deleted, location)
          expect(parseObjectRoute(roundTrip(route))).toEqual({ key, deleted, returnTo: location })
          expect(parseFileLocationRoute(roundTrip(fileLocationRoute(location)))).toEqual(location)
          const payload = JSON.parse(route.slice('file-object/v1/'.length))
          expect(payload.returnTo).toBe(fileLocationRoute(location))
        }
      }
    }
  })

  it('never reparses legacy apparent find/query syntax or decodes percent sequences a second time', () => {
    for (const key of [' Raw%2F+?# ', 'a?find=other#mine', 'files/find/v1/{}']) {
      for (const deleted of [false, true]) {
        const route = objectRoute(key, deleted)
        expect(parseObjectRoute(roundTrip(route))).toEqual({ key, deleted })
      }
    }
    const location = { path: '%2F/', view: 'mine' as const, deleted: false, find: '%252F+?# ' }
    expect(parseFileLocationRoute(roundTrip(fileLocationRoute(location)))).toEqual(location)
  })

  it('whitelists internal return state without serializing cursors, result data or session values', () => {
    const location = { path: 'browse/', view: 'mine' as const, deleted: true, find: 'Case',
      token: 'secret-token', marker: 'private-cursor', objects: ['private-key'], bucket: 'other' }
    const route = objectRoute('Case/a', true, location)
    expect(parseObjectRoute(route)?.returnTo).toEqual({ path: 'browse/', view: 'mine', deleted: true, find: 'Case' })
    for (const secret of ['secret-token', 'private-cursor', 'private-key', 'other']) expect(route).not.toContain(secret)
  })

  it.each([
    'files/find/v2/{}', 'files/find/v1/{', 'files/find/v1/%7B%7D',
    'files/find/v1/{"path":"","view":"all","deleted":false,"find":1}',
    'files/find/v1/{"path":"","view":"all","deleted":false,"find":"a","marker":"b"}',
    'https://example.test/files/find/v1/{}', '//example.test/files',
  ])('rejects malformed or external find returns %s', (returnTo) => {
    const route = `file-object/v1/${JSON.stringify({ key: 'a', deleted: false, returnTo })}`
    expect(parseObjectRoute(route)).toBeUndefined()
    expect(roundTrip(route)).toBe('overview')
  })

  it('rejects an oversized combined object return before producing an unparseable navigation route', () => {
    const location = { path: `${'\u0000'.repeat(2016)}${'"'.repeat(2079)}/`, view: 'mine' as const,
      deleted: false, find: `${'\u0000'.repeat(2016)}${'"'.repeat(2080)}` }
    const route = fileLocationRoute(location)
    expect(parseFileLocationRoute(route)).toEqual(location)
    expect(() => objectRoute('\u0000'.repeat(4096), false, location)).toThrow('对象返回位置超出支持范围')
  })

  it('falls back for malformed direct find routes instead of trimming or interpreting them as legacy Keys', () => {
    for (const route of ['files/find/', 'files/find/v1/{', 'files/find/v1/{}']) {
      expect(roundTrip(route)).toBe('overview')
    }
  })
