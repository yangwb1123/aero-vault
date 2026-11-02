// Owned, disposable local processes only. No inherited credentials or .env.
import { spawn } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { createServer as createTCPServer } from 'node:net'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'

export function createFixtures(now = Math.floor(Date.now() / 1000)) {
  const secret = randomBytes(48).toString('base64url')
  const sign = (scopes, roles = []) => {
    const claims = { sub: 'product-e2e-owner', ten: 'default', iss: 'product-e2e',
      scopes, roles, nbf: now - 1, exp: now + 3600 }
    const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const input = `${part({ alg: 'HS256', typ: 'JWT' })}.${part(claims)}`
    return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`
  }
  return { secret, privileged: sign(['read', 'write', 'share', 'vault.file.delete'], ['vault.file_admin']),
    restricted: sign(['read', 'write']), shareSecret: randomBytes(48).toString('base64url'),
    presignSecret: randomBytes(48).toString('base64url'), password: randomBytes(24).toString('base64url') }
}

export function isolatedEnvironment(home) {
  return { PATH: '/usr/bin:/bin', HOME: home, XDG_CONFIG_HOME: join(home, 'config'),
    XDG_CACHE_HOME: join(home, 'cache'), LANG: 'C.UTF-8' }
}

export function serverEnvironment(root, port, fixtures) {
  return { ...isolatedEnvironment(join(root, 'home')), GOMAXPROCS: '4', GOFLAGS: '-p=1',
    APP_ADDR: `127.0.0.1:${port}`, APP_LOG_LEVEL: 'info', DB_DRIVER: 'sqlite',
    DB_DSN: `file:${join(root, 'aero.db')}?_pragma=foreign_keys(1)`,
    STORAGE_BACKEND: 'local', STORAGE_LOCAL_ROOT: join(root, 'objects'),
    STORAGE_LOCAL_SIGN_KEY: fixtures.presignSecret, WEBUI_ENABLED: 'true', AI_INDEX_ENABLED: 'false',
    AUTH_JWT_SECRET: fixtures.secret, AUTH_JWT_ISSUER: 'product-e2e',
    AUTH_PRESIGN_SECRET: fixtures.presignSecret, ACCESS_CONTROL_ENABLED: 'true',
    ACCESS_DEFAULT_POLICY: 'tenant', ACCESS_DELETE_FAIL_CLOSED: 'true',
    ACCESS_SHARE_SECRET: fixtures.shareSecret }
}

export function assertLocalOrigin(origin) {
  const url = new URL(origin)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
      url.username || url.password || url.origin !== origin) throw new Error('only an owned IPv4 loopback origin is allowed')
  return url
}

export function localURL(origin, path) {
  assertLocalOrigin(origin)
  const url = new URL(path, origin)
  if (!path.startsWith('/') || path.startsWith('//') || url.origin !== origin ||
      url.username || url.password || url.hash) throw new Error('request must stay on the owned loopback origin')
  return url
}

// http.request never follows redirects, uses proxies, or retries a mutation.
export async function localRequest(origin, path, { method = 'GET', headers = {}, body, timeout = 10_000 } = {}) {
  const url = localURL(origin, path)
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers, agent: false }, (res) => {
      const chunks = []
      let size = 0
      res.on('data', (chunk) => {
        size += chunk.length
        if (size > 2 * 1024 * 1024) res.destroy(new Error('local response exceeds fixture budget'))
        else chunks.push(chunk)
      })
      res.once('error', reject)
      res.once('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    const timer = setTimeout(() => req.destroy(new Error('local request deadline exceeded')), timeout)
    req.once('close', () => clearTimeout(timer))
    req.once('error', reject)
    req.end(body)
  })
}

export async function unusedPort() {
  const socket = createTCPServer()
  await new Promise((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve) })
  const port = socket.address().port
  await new Promise((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()))
  return port
}

// Only spawn-created capabilities may address a group. trackChild (including
// old helpers/doubles) never promotes an arbitrary child/PID to group ownership.
const ownedGroups = new WeakMap()
const stopping = new WeakMap()
const termGraceMs = 5_000
const terminalMs = 2_000

function leaderIdentity(pid) {
  try {
    const text = readFileSync(`/proc/${pid}/stat`, 'utf8')
    const fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/)
    return { group: Number(fields[2]), session: Number(fields[3]), generation: fields[19] }
  } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error }
}

export function spawnOwned(bin, args, options, log, launch = spawn) {
  // Generation checks below depend on Linux procfs. Other platforms fail before
  // launching, rather than pretending POSIX groups are universal tree containment.
  if (process.platform !== 'linux' || !leaderIdentity(process.pid)) throw new Error('owned process groups require Linux procfs')
  const child = launch(bin, args, { ...options, detached: true })
  const owner = { pid: child.pid, retired: false }
  ownedGroups.set(child, owner) // capture immediately, before tracking/procfs/CDP/readiness
  const state = trackChild(child, log)
  if (child.pid) {
    try {
      const identity = leaderIdentity(child.pid)
      if (!identity || identity.group !== child.pid || identity.session !== child.pid) {
        throw new Error('private process-group identity could not be verified')
      }
      owner.generation = identity.generation
    } catch (error) { owner.error = state.ownershipError = error.message }
  }
  return state
}

export function trackChild(child, log) {
  const state = { child, done: false, exited: child.exitCode != null || child.signalCode != null,
    pipeClosed: false, error: undefined, code: undefined, signal: undefined }
  state.closed = new Promise((resolve) => {
    child.once('error', (error) => { state.error = error; state.done = true; resolve() })
    child.once('exit', (code, signal) => { Object.assign(state, { exited: true, code, signal }) })
    child.once('close', (code, signal) => {
      Object.assign(state, { done: true, exited: true, pipeClosed: true, code, signal }); resolve()
    })
  })
  child.stdout?.on('data', (chunk) => log(String(chunk)))
  child.stderr?.on('data', (chunk) => log(String(chunk)))
  return state
}

function groupPresent(owner) {
  if (owner.retired) return false
  if (owner.error) throw new Error(owner.error)
  const current = leaderIdentity(owner.pid)
  if (current && (current.generation !== owner.generation || current.group !== owner.pid || current.session !== owner.pid)) {
    owner.error = 'owned leader generation changed; refusing to signal a reused PID/group'
    throw new Error(owner.error)
  }
  // Linux reserves the PGID while members remain, even after the leader exits.
  // Permanently retire on first absence; never reuse this short-lived capability.
  // POSIX offers no atomic generation-targeted group signal: this is not a
  // durable PID handle or a sandbox for descendants that deliberately setsid().
  try { process.kill(-owner.pid, 0); return true }
  catch (error) {
    if (error.code !== 'ESRCH') throw error
    owner.retired = true
    return false
  }
}

async function observeUntil(check, ms) {
  const deadline = performance.now() + ms
  while (!check()) {
    if (performance.now() >= deadline) return false
    await sleep(Math.min(25, deadline - performance.now()))
  }
  return true
}

async function terminateChild(state) {
  const owner = ownedGroups.get(state.child)
  const result = { stopped: false, scope: owner ? 'owned-process-group' : 'direct-child', errors: [], escalated: false }
  // Unverified ownership fails closed for group signalling. The actual direct
  // ChildProcess can still be stopped, but that cannot prove group cleanup.
  const addressGroup = Boolean(owner?.pid && !owner.error)
  if (owner?.error) result.errors.push(owner.error)
  if (addressGroup) result.owner = { pid: owner.pid, generation: owner.generation }
  const present = () => addressGroup ? groupPresent(owner) : !state.exited && !state.done
  const signal = (name) => {
    if (!present()) return
    try {
      if (addressGroup) process.kill(-owner.pid, name)
      else if (state.child.kill(name) === false && present()) result.errors.push(`${name}: direct child did not accept signal`)
    } catch (error) {
      if (addressGroup && error.code === 'ESRCH') owner.retired = true
      else result.errors.push(`${name}: ${error.message}`)
    }
  }
  try {
    if (present()) {
      signal('SIGTERM')
      if (!await observeUntil(() => !present(), termGraceMs)) {
        signal('SIGKILL'); result.escalated = true
      }
    }
    await observeUntil(() => !present() && state.pipeClosed, terminalMs)
    result.groupGone = !present()
    result.pipeClosed = state.pipeClosed
    result.stopped = result.groupGone && result.pipeClosed && !owner?.error
    if (!result.groupGone) result.errors.push('owned process/group still present after terminal deadline (possibly unreaped)')
    if (!result.pipeClosed) result.errors.push('owned process pipes did not close before terminal deadline; escaped descendants are not contained')
  } catch (error) { result.errors.push(error.message) }
  // Release OUR pipe handles on uncertainty; doing so is not evidence of exit.
  if (!result.stopped) for (const pipe of state.child.stdio ?? []) {
    try { pipe?.destroy?.() } catch (error) { result.errors.push(`pipe release: ${error.message}`) }
  }
  return result
}

export async function stopChild(state) {
  if (!state) return { stopped: true, scope: 'not-started', errors: [] }
  let work = stopping.get(state.child)
  if (!work) { work = terminateChild(state); stopping.set(state.child, work) }
  return work
}

export async function waitReady(state, origin, fixtures, timeout, signal) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    signal?.throwIfAborted()
    if (state.error) throw state.error
    if (state.done || state.exited) throw new Error(`owned server exited before readiness (${state.code})`)
    const ready = await localRequest(origin, '/readyz', { timeout: 1000 }).catch(() => undefined)
    if (ready?.status === 200) return verifySession(origin, fixtures)
    await sleep(100)
  }
  throw new Error('owned server readiness deadline exceeded; fixture retained')
}

async function verifySession(origin, fixtures) {
  const headers = { Authorization: `Bearer ${fixtures.privileged}` }
  const response = await localRequest(origin, '/v1/session', { headers })
  if (response.status !== 200) throw new Error('owned server did not accept its synthetic fixture')
  const session = JSON.parse(response.body)
  if (session.authenticated !== true || session.subject_id !== 'product-e2e-owner' ||
      session.tenant_id !== 'default' || !session.scopes?.includes('vault.file.delete')) {
    throw new Error('server identity challenge failed; no mutations initiated')
  }
  const anonymous = await localRequest(origin, '/v1/session')
  if (anonymous.status !== 401) throw new Error('synthetic server must require authentication')
  const invalid = await localRequest(origin, '/v1/session', { headers: { Authorization: 'Bearer invalid-synthetic-token' } })
  if (invalid.status !== 401) throw new Error('synthetic server must reject invalid tokens')
}

export async function startOwnedServer(bin, root, fixtures, log, { launch = spawn, readyMs = 45_000, signal } = {}) {
  await mkdir(join(root, 'home'), { recursive: true, mode: 0o700 })
  const port = await unusedPort()
  const origin = `http://127.0.0.1:${port}`
  const state = spawnOwned(bin, [], { cwd: root, env: serverEnvironment(root, port, fixtures),
    stdio: ['ignore', 'pipe', 'pipe'] }, log, launch)
  try {
    if (state.ownershipError) throw new Error(state.ownershipError)
    await waitReady(state, origin, fixtures, readyMs, signal)
    signal?.throwIfAborted()
    if (state.done || state.exited) throw new Error('owned server stopped after readiness')
    await requireSQLite(join(root, 'aero.db'))
    return { state, origin, root }
  } catch (error) {
    try { error.cleanup = { resource: 'server', ...await stopChild(state) } }
    catch (cleanupError) { error.cleanup = { resource: 'server', stopped: false, errors: [cleanupError.message] } }
    throw error
  }
}

async function requireSQLite(path) {
  const file = await open(path, 'r')
  try {
    const header = Buffer.alloc(16)
    await file.read(header, 0, 16, 0)
    if (header.toString() !== 'SQLite format 3\0') throw new Error('fixture is not a physical SQLite database')
  } finally { await file.close() }
}

// Chrome's process-wide proxy never forwards or resolves anything. CDP adds a
// stricter, per-page owned-origin fence, including one-shot share-read permits.
export async function startDenyProxy() {
  const counts = { denied: 0 }
  const sockets = new Set()
  const proxy = createServer((_req, res) => { counts.denied++; res.writeHead(403); res.end() })
  proxy.on('connection', (socket) => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)) })
  proxy.on('connect', (_req, socket) => {
    counts.denied++
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
  })
  await new Promise((resolve, reject) => { proxy.once('error', reject); proxy.listen(0, '127.0.0.1', resolve) })
  return { port: proxy.address().port, counts, close: () => new Promise((resolve, reject) => {
    for (const socket of sockets) socket.destroy()
    proxy.closeAllConnections()
    proxy.close((error) => error ? reject(error) : resolve())
  }) }
}
