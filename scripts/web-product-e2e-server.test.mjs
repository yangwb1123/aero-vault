import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { assertLocalOrigin, createFixtures, isolatedEnvironment, localRequest, localURL,
  serverEnvironment, startDenyProxy, startOwnedServer, stopChild, trackChild } from './web-product-e2e-server.mjs'

async function temporary(t) {
  const root = await mkdtemp(join(tmpdir(), 'aero-product-e2e-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

async function listening(t, handler) {
  const server = createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }))
  return `http://127.0.0.1:${server.address().port}`
}

function decodeToken(token, secret) {
  const [header, claims, signature] = token.split('.')
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), { alg: 'HS256', typ: 'JWT' })
  assert.equal(createHmac('sha256', secret).update(header + '.' + claims).digest('base64url'), signature)
  return JSON.parse(Buffer.from(claims, 'base64url'))
}

test('synthetic HS256 fixtures are random, tenant-pinned and independently grant delete', () => {
  const fixtures = createFixtures(1000)
  const privileged = decodeToken(fixtures.privileged, fixtures.secret)
  const restricted = decodeToken(fixtures.restricted, fixtures.secret)
  assert.equal(privileged.sub, restricted.sub, 'restricted writer is still the real object owner')
  assert.equal(privileged.ten, 'default')
  assert.equal(restricted.ten, 'default')
  assert.equal(privileged.iss, 'product-e2e')
  assert.equal(privileged.nbf, 999)
  assert.equal(privileged.exp, 4600)
  assert.deepEqual(privileged.scopes, ['read', 'write', 'share', 'vault.file.delete'])
  assert.deepEqual(privileged.roles, ['vault.file_admin'])
  assert.deepEqual(restricted.scopes, ['read', 'write'])
  assert.deepEqual(restricted.roles, [])
  assert.notEqual(fixtures.secret, createFixtures(1000).secret)
  assert.notEqual(fixtures.password, createFixtures(1000).password)
  assert.ok(Buffer.from(fixtures.secret, 'base64url').length >= 32)
})

test('server uses only existing isolated configuration with physical SQLite, FK and fail-closed deletes', () => {
  const fixtures = createFixtures()
  const env = serverEnvironment('/fixture/server', 32101, fixtures)
  assert.equal(env.APP_ADDR, '127.0.0.1:32101')
  assert.equal(env.DB_DRIVER, 'sqlite')
  assert.equal(env.DB_DSN, 'file:/fixture/server/aero.db?_pragma=foreign_keys(1)')
  assert.equal(env.STORAGE_BACKEND, 'local')
  assert.equal(env.STORAGE_LOCAL_ROOT, '/fixture/server/objects')
  assert.equal(env.ACCESS_CONTROL_ENABLED, 'true')
  assert.equal(env.ACCESS_DELETE_FAIL_CLOSED, 'true')
  assert.equal(env.ACCESS_DEFAULT_POLICY, 'tenant')
  assert.equal(env.AUTH_JWT_SECRET, fixtures.secret)
  assert.equal(env.WEBUI_ENABLED, 'true')
  assert.equal(env.GOMAXPROCS, '4')
  assert.equal(env.GOFLAGS, '-p=1')
  for (const name of ['AUTH_KEYS', 'AUTH_JWKS_ENDPOINT', 'AUTH_OIDC_CLIENT_ID', 'AWS_SECRET_ACCESS_KEY',
    'DATABASE_URL', 'HTTP_PROXY', 'HTTPS_PROXY', 'NODE_OPTIONS', 'TMPDIR', 'OTEL_EXPORTER_OTLP_ENDPOINT']) {
    assert.equal(Object.hasOwn(env, name), false, name)
  }
  assert.deepEqual(Object.keys(isolatedEnvironment('/fixture/profile')).sort(),
    ['PATH', 'HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'LANG'].sort())
  assert.ok(!Object.keys(env).some((name) => /PRAGMA|SYNC|CONNECTION/.test(name)))
})

test('all Node requests require a literal owned loopback origin and same-origin absolute path', () => {
  const origin = 'http://127.0.0.1:32100'
  assert.equal(localURL(origin, '/readyz').href, origin + '/readyz')
  for (const bad of ['http://localhost:32100', 'http://192.0.2.1:32100', 'https://127.0.0.1:32100',
    origin + '/', origin + '/v1', 'http://user:pass@127.0.0.1:32100', origin + '#token']) {
    assert.throws(() => assertLocalOrigin(bad))
  }
  for (const bad of ['//example.invalid/x', 'https://example.invalid/x', '/\\example.invalid/x',
    '/ui/#token', 'relative/path']) assert.throws(() => localURL(origin, bad))
})

test('local requests return actual bytes and never follow redirects', async (t) => {
  const calls = []
  const origin = await listening(t, (req, res) => {
    calls.push(req.url)
    if (req.url === '/redirect') { res.writeHead(302, { Location: 'https://example.invalid/forbidden' }); res.end(); return }
    res.end(Buffer.from([0, 255, 13, 10, 195, 169]))
  })
  const response = await localRequest(origin, '/bytes')
  assert.equal(response.status, 200)
  assert.deepEqual(response.body, Buffer.from([0, 255, 13, 10, 195, 169]))
  assert.equal((await localRequest(origin, '/redirect')).status, 302)
  assert.deepEqual(calls, ['/bytes', '/redirect'])
  await assert.rejects(localRequest(origin, '//example.invalid/x'), /loopback/)
  assert.equal(calls.length, 2)
})

test('a disconnected mutation is attempted once, not blindly resumed', async (t) => {
  let attempts = 0
  const origin = await listening(t, (req) => { attempts++; req.socket.destroy() })
  await assert.rejects(localRequest(origin, '/v1/files/fixture', { method: 'PUT', body: 'bytes' }), /socket hang up/)
  assert.equal(attempts, 1)
})

test('request deadline bounds a non-responsive loopback peer', async (t) => {
  let attempts = 0
  const origin = await listening(t, () => { attempts++ })
  await assert.rejects(localRequest(origin, '/stalled', { timeout: 40 }), /deadline/)
  assert.equal(attempts, 1)
})

test('owned child cleanup awaits process closure and is idempotent', async (t) => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: {}, stdio: ['ignore', 'pipe', 'pipe'] })
  const state = trackChild(child, () => {})
  t.after(() => stopChild(state))
  await stopChild(state)
  assert.equal(state.done, true)
  assert.ok(state.signal === 'SIGTERM' || state.signal === 'SIGKILL')
  await stopChild(state)
  assert.throws(() => process.kill(child.pid, 0), /ESRCH/)
})

test('wrong readiness identity fails before mutations, stops the owned process and retains state', async (t) => {
  const root = await temporary(t)
  await writeFile(join(root, 'retained-sentinel'), 'failed fixture')
  let state
  const launch = (_bin, _args, options) => {
    // Lifecycle fault double only, never business/SQLite acceptance evidence.
    const program = `const http = require('node:http');
      const [host, port] = process.env.APP_ADDR.split(':');
      http.createServer((req, res) => {
        if (req.method !== 'GET') process.exit(9);
        res.end(req.url === '/readyz' ? '{"ok":true}' : '{"authenticated":false}');
      }).listen(Number(port), host)`
    const child = spawn(process.execPath, ['-e', program], options)
    state = trackChild(child, () => {})
    return child
  }
  t.after(() => stopChild(state))
  await assert.rejects(startOwnedServer('/unused-by-double', root, createFixtures(), () => {}, { launch, readyMs: 2000 }), /identity challenge/)
  assert.equal(state.done, true)
  assert.equal(await readFile(join(root, 'retained-sentinel'), 'utf8'), 'failed fixture')
})

test('owned binary startup failure is terminal, never a relaunch', async (t) => {
  const root = await temporary(t)
  let launches = 0, state
  const launch = (_bin, _args, options) => {
    launches++
    const child = spawn(process.execPath, ['-e', 'process.exit(7)'], options)
    state = trackChild(child, () => {})
    return child
  }
  await assert.rejects(startOwnedServer('/unused-by-double', root, createFixtures(), () => {}, { launch, readyMs: 2000 }), /exited before readiness/)
  assert.equal(launches, 1)
  assert.equal(state.code, 7)
  assert.equal(state.done, true)
})

test('process-wide deny proxy rejects HTTP and CONNECT without any forwarding', async (t) => {
  const proxy = await startDenyProxy()
  t.after(() => proxy.close())
  const response = await localRequest(`http://127.0.0.1:${proxy.port}`, '/blocked')
  assert.equal(response.status, 403)
  const result = await new Promise((resolve, reject) => {
    const socket = connect(proxy.port, '127.0.0.1')
    socket.once('error', reject)
    socket.once('connect', () => socket.write('CONNECT example.invalid:443 HTTP/1.1\r\nHost: example.invalid\r\n\r\n'))
    socket.once('data', (data) => { resolve(data.toString()); socket.destroy() })
  })
  assert.match(result, /^HTTP\/1.1 403 Forbidden/)
  assert.equal(proxy.counts.denied, 2)
})

// Appended lifecycle regressions: inspect only fixture-recorded PIDs/generations.
import { randomUUID } from 'node:crypto'
import { setTimeout as fixtureSleep } from 'node:timers/promises'

async function fixtureIdentity(pid) {
  try {
    const text = await readFile(`/proc/${pid}/stat`, 'utf8')
    const fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/)
    return { pid, state: fields[0], parent: Number(fields[1]), group: Number(fields[2]),
      session: Number(fields[3]), generation: fields[19] }
  } catch (error) { if (!['ENOENT', 'ESRCH'].includes(error.code)) throw error }
}

async function fixtureLive(identity) {
  const current = await fixtureIdentity(identity.pid)
  return Boolean(current && current.generation === identity.generation && !['Z', 'X'].includes(current.state))
}

async function fixtureObserve(check, label, ms = 2500) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await fixtureSleep(15)
  }
  throw new Error(`fixture watchdog: ${label}`)
}

async function fixtureBound(work, ms = 10_500) {
  let timer
  try { return await Promise.race([work, new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('independent cleanup watchdog expired')), ms)
  })]) } finally { clearTimeout(timer) }
}

async function fixtureKill(identity) {
  if (identity && await fixtureLive(identity)) {
    process.kill(identity.pid, 'SIGKILL')
    await fixtureObserve(async () => !await fixtureLive(identity), 'owned fixture no longer executing')
  }
}

async function fixtureSentinel() {
  const child = spawn(process.execPath, ['-e', 'process.send("ready"); setInterval(() => {}, 1000); setTimeout(() => process.exit(98), 14_000)'],
    { detached: true, env: {}, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
  const closed = new Promise((resolve) => child.once('close', resolve))
  try {
    await fixtureBound(new Promise((resolve, reject) => {
      child.once('message', resolve); child.once('error', reject)
    }), 2500)
    return { child, closed, identity: await fixtureIdentity(child.pid) }
  } catch (error) { child.kill('SIGKILL'); await fixtureBound(closed); throw error }
}

function descendantProgram(root, { pipes, resistant, escaped }) {
  const nonce = randomUUID()
  const worker = `const fs = require('node:fs');
    ${resistant ? `process.on('SIGTERM', () => fs.writeFileSync(${JSON.stringify(join(root, 'term'))}, String(Date.now())));` : ''}
    process.send({ pid: process.pid, parent: process.ppid, nonce: ${JSON.stringify(nonce)} });
    setInterval(() => {}, 1000); setTimeout(() => process.exit(99), 14_000)`
  return { nonce, code: `const { spawn } = require('node:child_process'); const fs = require('node:fs');
    const worker = spawn(process.execPath, ['-e', ${JSON.stringify(worker)}], {
      env: {}, detached: ${Boolean(escaped)}, stdio: ['ignore', '${pipes ? 'inherit' : 'ignore'}', '${pipes ? 'inherit' : 'ignore'}', 'ipc'] });
    worker.once('message', message => {
      fs.writeFileSync(${JSON.stringify(join(root, 'identity'))}, JSON.stringify({ ...message, leader: process.pid }));
      process.exit(23);
    });` }
}

for (const fault of [
  { label: 'inherited pipes after leader exit', pipes: true },
  { label: 'ignored stdio after leader exit', pipes: false },
  { label: 'TERM-resistant descendant after leader exit', pipes: true, resistant: true },
]) test(`owned server group cleanup: ${fault.label}`, { timeout: 16_000 }, async (t) => {
  const root = await temporary(t)
  const sentinel = await fixtureSentinel()
  const program = descendantProgram(root, fault)
  let child, identity, work
  const launch = (_bin, _args, options) => {
    child = spawn(process.execPath, ['-e', program.code], options)
    return child
  }
  try {
    work = startOwnedServer('/fixture-only', root, createFixtures(), () => {}, { launch, readyMs: 1500 })
      .then(() => { throw new Error('fault unexpectedly ready') }, (error) => error)
    const record = await fixtureObserve(async () => {
      try { return JSON.parse(await readFile(join(root, 'identity'), 'utf8')) }
      catch (error) { if (error.code !== 'ENOENT') throw error }
    }, 'recorded child handshake')
    assert.equal(record.nonce, program.nonce)
    assert.equal(record.leader, child.pid)
    assert.equal(record.parent, child.pid, 'real Node child/grandchild relationship')
    identity = await fixtureIdentity(record.pid)
    assert.ok(await fixtureLive(identity), 'descendant is actually executing before shutdown')
    await fixtureObserve(() => child.exitCode === 23, 'leader exited independently of its open pipes')
    const result = await fixtureBound(work)
    assert.match(result.message, /readiness|exited/)
    assert.equal(await fixtureLive(identity), false, 'cleanup must stop the surviving owned descendant')
    assert.equal(await fixtureLive(sentinel.identity), true, 'independently owned sentinel must not be signalled')
    if (fault.resistant) {
      const term = Number(await readFile(join(root, 'term'), 'utf8'))
      assert.ok(Date.now() - term >= 4900, 'original five-second TERM grace must not be shortened')
    }
    t.diagnostic(JSON.stringify({ fault: fault.label, leader: child.pid, descendant: identity,
      descendantLive: await fixtureLive(identity), sentinelLive: await fixtureLive(sentinel.identity) }))
  } finally {
    if (!identity) {
      const record = await readFile(join(root, 'identity'), 'utf8').then(JSON.parse).catch(() => undefined)
      if (record) identity = await fixtureIdentity(record.pid)
    }
    t.diagnostic(JSON.stringify({ phase: 'before-fixture-finally', fault: fault.label,
      descendant: identity, descendantLive: identity && await fixtureLive(identity), sentinelLive: await fixtureLive(sentinel.identity) }))
    try {
      await fixtureKill(identity)
      if (child?.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await fixtureBound(work?.catch(() => {}), 2500)
    } finally {
      await fixtureKill(sentinel.identity)
      await fixtureBound(sentinel.closed, 2500)
      t.diagnostic(JSON.stringify({ phase: 'fixture-finally-complete', fault: fault.label,
        descendantLive: identity && await fixtureLive(identity), sentinelLive: await fixtureLive(sentinel.identity) }))
    }
  }
})

import { EventEmitter } from 'node:events'

test('terminal cleanup bounds a helper with no exit/close event without claiming stopped', { timeout: 10_000 }, async () => {
  const child = new EventEmitter()
  const signals = []
  child.kill = (signal) => { signals.push({ signal, at: Date.now() }); return false }
  const state = trackChild(child, () => {})
  const result = await fixtureBound(stopChild(state), 8500)
  assert.deepEqual(signals.map((item) => item.signal), ['SIGTERM', 'SIGKILL'])
  assert.ok(signals[1].at - signals[0].at >= 4900, 'keep the original TERM grace even with a stalled helper')
  assert.equal(result.stopped, false)
  assert.equal(result.pipeClosed, false)
  assert.ok(result.errors.length > 0)
  assert.equal(state.done, false, 'a deadline is not a manufactured close event')
  assert.equal(await stopChild(state), result, 'uncertain cleanup is cached; no later stale-PID retry')
  assert.equal(signals.length, 2)
})

test('server spawn errors keep the original ENOENT and observed cleanup without retry', async (t) => {
  const root = await temporary(t)
  let launches = 0
  const launch = (bin, args, options) => { launches++; return spawn(bin, args, options) }
  await assert.rejects(startOwnedServer(join(root, 'missing-binary'), root, createFixtures(), () => {}, { launch, readyMs: 1500 }),
    (error) => {
      assert.equal(error.code, 'ENOENT')
      assert.equal(error.cleanup.resource, 'server')
      assert.equal(error.cleanup.stopped, true)
      assert.equal(error.cleanup.pipeClosed, true)
      return true
    })
  assert.equal(launches, 1)
})

test('tracking a detached child never grants arbitrary group ownership', { timeout: 8000 }, async (t) => {
  const root = await temporary(t)
  const sentinel = await fixtureSentinel()
  const program = descendantProgram(root, { pipes: false })
  const child = spawn(process.execPath, ['-e', program.code], { detached: true, env: {}, stdio: ['ignore', 'pipe', 'pipe'] })
  const state = trackChild(child, () => {})
  let descendant
  try {
    const record = await fixtureObserve(async () => readFile(join(root, 'identity'), 'utf8').then(JSON.parse)
      .catch((error) => { if (error.code !== 'ENOENT') throw error }), 'unregistered detached fixture handshake')
    descendant = await fixtureIdentity(record.pid)
    await fixtureBound(state.closed, 2500)
    const result = await stopChild(state)
    assert.equal(result.scope, 'direct-child')
    assert.equal(result.stopped, true, 'only the direct child is observed stopped')
    assert.equal(await fixtureLive(descendant), true, 'trackChild must not infer ownership of a negative-PID target')
    assert.equal(await fixtureLive(sentinel.identity), true)
  } finally {
    try {
      if (!descendant) {
        const record = await readFile(join(root, 'identity'), 'utf8').then(JSON.parse).catch(() => undefined)
        if (record) descendant = await fixtureIdentity(record.pid)
      }
      await fixtureKill(descendant)
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await fixtureBound(state.closed, 2500)
    } finally { await fixtureKill(sentinel.identity); await fixtureBound(sentinel.closed, 2500) }
  }
})

test('a failed TERM attempt still gives the owned child its original grace and attempts KILL', { timeout: 10_000 }, async () => {
  const sentinel = await fixtureSentinel()
  const child = spawn(process.execPath, ['-e',
    'process.send("ready"); setInterval(() => {}, 1000); setTimeout(() => process.exit(93), 14_000)'],
  { env: {}, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  const state = trackChild(child, () => {})
  const kill = child.kill.bind(child)
  let identity
  const signals = []
  try {
    await fixtureBound(new Promise((resolve, reject) => { child.once('message', resolve); child.once('error', reject) }), 2500)
    identity = await fixtureIdentity(child.pid)
    child.kill = (signal) => {
      signals.push({ signal, at: Date.now() })
      if (signal === 'SIGTERM') throw new Error('injected TERM failure')
      return kill(signal)
    }
    const outcome = await fixtureBound(stopChild(state), 8500)
    assert.equal(await fixtureLive(identity), false, 'a signalling error must not skip terminal cleanup')
    assert.deepEqual(signals.map((item) => item.signal), ['SIGTERM', 'SIGKILL'])
    assert.ok(signals[1].at - signals[0].at >= 4900)
    assert.equal(outcome.stopped, true)
    assert.ok(outcome.errors.some((error) => error.includes('injected TERM failure')))
    assert.equal(await fixtureLive(sentinel.identity), true)
  } finally {
    try { kill('SIGKILL'); await fixtureBound(state.closed, 2500) }
    finally { await fixtureKill(sentinel.identity); await fixtureBound(sentinel.closed, 2500) }
  }
})
