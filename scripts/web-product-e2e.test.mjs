import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { BrowserPage, CDP, allowedBrowserURL, chromeArgs, createNetworkPolicy } from './web-product-e2e-cdp.mjs'
import { exactBytes } from './web-product-e2e-flow.mjs'
import { parseArgs, redact, reportPath, runStep, scanProfile } from './web-product-e2e.mjs'

const origin = 'http://127.0.0.1:32109'

test('browser fence accepts only the owned literal loopback origin', () => {
  for (const url of [origin + '/ui/', origin + '/v1/files?prefix=x', 'about:blank', `blob:${origin}/id`]) {
    assert.equal(allowedBrowserURL(origin, url), true, url)
  }
  for (const url of ['https://example.invalid/', 'http://192.0.2.1/', 'http://localhost:32109/',
    'http://127.0.0.1:32110/', 'http://user:pass@127.0.0.1:32109/', 'file:///etc/passwd',
    'data:text/html,secret', 'blob:https://example.invalid/id', 'ws://127.0.0.1:32109/']) {
    assert.equal(allowedBrowserURL(origin, url), false, url)
  }
  assert.throws(() => allowedBrowserURL('https://example.invalid', origin), /loopback/)
})

test('share content reads need a one-shot explicit permit, including HEAD', () => {
  const policy = createNetworkPolicy(origin)
  const share = `${origin}/share/synthetic-capability`
  assert.equal(policy.inspect(share, 'GET'), false, 'link presence is not a content-read grant')
  assert.equal(policy.inspect(share, 'HEAD'), false, 'HEAD must be explicitly initiated too')
  policy.permitShare(share, 'HEAD')
  assert.equal(policy.inspect(share, 'GET'), false, 'HEAD permit cannot authorize GET')
  assert.equal(policy.inspect(share, 'HEAD'), true)
  assert.equal(policy.inspect(share, 'HEAD'), false, 'permit cannot be replayed')
  policy.permitShare(share + '?download=1', 'GET')
  assert.equal(policy.inspect(share, 'GET'), false, 'query is part of the permitted target')
  assert.equal(policy.inspect(share + '?download=1', 'GET'), true)
  assert.equal(policy.inspect(share + '?download=1', 'GET'), false)
  assert.equal(policy.inspect(origin + '/v1/shares?key=x', 'GET'), true, 'management listing is not content')
  assert.equal(policy.inspect(origin + '/s%68are/synthetic-capability', 'GET'), false, 'encoded aliases do not bypass the read fence')
})

test('share permits cannot authorize an external URL or a mutation', () => {
  const policy = createNetworkPolicy(origin)
  assert.throws(() => policy.permitShare('https://example.invalid/share/token', 'GET'))
  assert.throws(() => policy.permitShare(origin + '/share/token', 'DELETE'))
  assert.throws(() => policy.permitShare(origin + '/v1/files/x', 'GET'))
  assert.throws(() => policy.permitShare(origin + '/share/token?password=secret', 'GET'))
  assert.throws(() => policy.permitShare(origin + '/share/token#secret', 'GET'))
})

test('Chrome uses disposable pipes and a deny-only proxy, not host/browser settings', () => {
  const args = chromeArgs('/fixture/profile', 32110)
  assert.ok(args.includes('--remote-debugging-pipe'))
  assert.ok(args.includes('--user-data-dir=/fixture/profile'))
  assert.ok(args.includes('--proxy-server=http://127.0.0.1:32110'))
  assert.ok(args.includes('--proxy-bypass-list=<-loopback>;127.0.0.1'))
  assert.ok(args.includes('--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'))
  assert.ok(args.includes('--disable-quic'))
  assert.ok(args.includes('--force-webrtc-ip-handling-policy=disable_non_proxied_udp'))
  assert.ok(!args.some((arg) => arg.startsWith('--remote-debugging-port')))
})

function pipeClient(timeout = 1000) {
  const input = new PassThrough()
  const output = new PassThrough()
  return { input, output, cdp: new CDP(input, output, timeout) }
}

test('CDP correlates split pipe responses and session events without a WebSocket dependency', async () => {
  const { input, output, cdp } = pipeClient()
  const events = []
  cdp.on('Page.loadEventFired', (data, from) => events.push([data.timestamp, from]))
  const result = cdp.send('Runtime.evaluate', { expression: '1' }, 'session-1')
  const command = JSON.parse(input.read().toString().replace(/\0$/, ''))
  assert.equal(command.method, 'Runtime.evaluate')
  assert.equal(command.sessionId, 'session-1')
  output.write('{"id":1,"res')
  output.write('ult":{"value":1}}\0{"method":"Page.loadEventFired","params":{"timestamp":2},"sessionId":"session-1"}\0')
  assert.deepEqual(await result, { value: 1 })
  assert.deepEqual(events, [[2, 'session-1']])
  assert.equal(cdp.pending.size, 0)
  cdp.close()
})

test('CDP timeout and closure reject once and never replay a command', async () => {
  const { input, output, cdp } = pipeClient(30)
  let writes = 0
  input.on('data', () => writes++)
  await assert.rejects(cdp.send('Runtime.evaluate'), /not retried/)
  assert.equal(writes, 1)
  const pending = cdp.send('Page.navigate')
  output.end()
  await assert.rejects(pending, /outcome unknown/)
  assert.equal(writes, 2)
  await assert.rejects(cdp.send('Page.navigate'), /closed/)
  assert.equal(writes, 2)
})

test('paused original response bytes are captured exactly without a content retry', async () => {
  const calls = []
  const body = Buffer.from([0, 255, 195, 169, 10])
  const cdp = { async send(method, params) {
    calls.push([method, params.requestId])
    if (method === 'Fetch.getResponseBody') return { body: body.toString('base64'), base64Encoded: true }
    return {}
  } }
  const page = new BrowserPage(cdp, 'session', origin)
  await page.intercept({ requestId: 'paused-1', networkId: 'original-1',
    request: { url: origin + '/v1/files/x?representation=content', method: 'GET' }, responseStatusCode: 206 })
  assert.deepEqual(await page.responseBody({ id: 'original-1' }), body)
  assert.deepEqual(calls, [['Fetch.getResponseBody', 'paused-1'], ['Fetch.continueRequest', 'paused-1']])
  await assert.rejects(page.responseBody({ id: 'different-version-or-read' }), /unavailable; no content retry/)
  assert.equal(calls.length, 2)
  await assert.rejects(page.captureBody('paused-2', undefined,
    { url: origin + '/v1/files/x?representation=content', method: 'GET' }, 200), /no network identity/)
  assert.equal(calls.length, 2)
})

test('only a real bodyless 204 can explain Chromium no-content aborts', () => {
  const page = new BrowserPage({}, 'session', origin)
  const empty = { status: 204 }
  page.requests.set('empty', empty)
  page.requests.set('denied', { status: 403 })
  page.loadingFailed({ requestId: 'empty', errorText: 'net::ERR_ABORTED', canceled: true })
  assert.equal(empty.noContentAbort, true)
  assert.equal(page.failures.length, 0)
  page.loadingFailed({ requestId: 'denied', errorText: 'net::ERR_ABORTED', canceled: true })
  page.loadingFailed({ requestId: 'missing', errorText: 'net::ERR_ABORTED', canceled: true })
  page.loadingFailed({ requestId: 'empty', errorText: 'net::ERR_CONNECTION_RESET', canceled: false })
  assert.equal(page.failures.length, 3, 'permission, missing and connection errors remain fatal')
})

test('switching synthetic sessions discards the old document instead of reusing model/page memory', async () => {
  const actions = []
  const page = new BrowserPage({}, 'session', origin)
  page.navigate = async (url) => actions.push(['navigate', url])
  page.wait = async (_expression, label) => actions.push(['observe', label])
  await page.freshDocument(origin + '/ui/#synthetic-callback')
  assert.deepEqual(actions, [['navigate', 'about:blank'], ['observe', 'old document discarded'],
    ['navigate', origin + '/ui/#synthetic-callback']])
})

test('CLI has no arbitrary target, resume, credentials or ambiguous duplicate options', () => {
  const valid = ['--bin', '/fixture/bin', '--chrome', '/fixture/chrome', '--report-dir', '/fixture/reports']
  assert.deepEqual(parseArgs(valid), { bin: '/fixture/bin', chrome: '/fixture/chrome', reportDir: '/fixture/reports' })
  for (const extra of [['--base-url', origin], ['--target', origin], ['--resume', 'last-run'],
    ['--token', 'host-token'], ['--bin', '/other/bin']]) assert.throws(() => parseArgs([...valid, ...extra]), /--bin/)
  assert.throws(() => parseArgs(valid.slice(0, -1)))
  assert.throws(() => parseArgs([]))
})

async function fixtureDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), 'aero-product-policy-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('reports reject source paths and symlink escapes before creating directories', async (t) => {
  const directory = await fixtureDirectory(t)
  const source = join(directory, 'source')
  await mkdir(source)
  await symlink(source, join(directory, 'alias'))
  await assert.rejects(reportPath(source, source), /outside source/)
  await assert.rejects(reportPath(join(source, 'new', 'reports'), source), /outside source/)
  await assert.rejects(reportPath(join(directory, 'alias', 'new'), source), /outside source/)
  assert.equal(await reportPath(join(directory, 'reports', 'new'), source), join(directory, 'reports', 'new'))
})

test('reports redact process-local secrets, bearer values, callback fragments and share capabilities', () => {
  const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmaXh0dXJlIn0.signature'
  const password = 'synthetic p@ss+%#'
  const report = { token, password, url: origin + '/share/capability?password=' + encodeURIComponent(password),
    error: 'Bearer other-credential', fragment: '#oidc_access_token=' + token }
  const text = redact(report, [token, password])
  for (const secret of [token, password, encodeURIComponent(password), 'capability', 'other-credential']) {
    assert.equal(text.includes(secret), false)
  }
  assert.match(text, /REDACTED/)
  assert.doesNotThrow(() => JSON.parse(text), 'redacted evidence must remain valid JSON')
})

test('failed steps journal unknown outcomes and never retry or silently continue', async () => {
  const report = { steps: [] }
  let calls = 0, saves = 0
  await assert.rejects(runStep(report, async () => { saves++ }, 'UI-upload', async () => {
    calls++
    throw new Error('connection dropped after send')
  }), /connection dropped/)
  assert.equal(calls, 1)
  assert.equal(saves, 2)
  assert.equal(report.steps.length, 1)
  assert.equal(report.steps[0].status, 'failed')
  assert.match(report.steps[0].outcome, /do not resume mutations/)
  const abort = new AbortController()
  abort.abort(new Error('cancelled, not rolled back'))
  await assert.rejects(runStep(report, async () => {}, 'next mutation', async () => { calls++ }, abort.signal), /not rolled back/)
  assert.equal(calls, 1)
  assert.equal(report.steps.length, 1)
})

test('byte oracle rejects same-length, Unicode and binary corruption, not just a handoff', () => {
  const original = Buffer.from('exact UTF-8 资料\\n')
  const result = exactBytes(original, original, 'preview')
  assert.equal(result.bytes, original.length)
  assert.match(result.sha256, /^[0-9a-f]{64}$/)
  assert.throws(() => exactBytes(Buffer.from('EXACT UTF-8 资料\\n'), original, 'download'), /bytes differ/)
  assert.throws(() => exactBytes(Buffer.from([0, 255]), Buffer.from([0, 254]), 'binary'), /bytes differ/)
})

test('offline disposable-profile scan catches UTF-8 and UTF-16 token persistence', async (t) => {
  const root = await fixtureDirectory(t)
  await writeFile(join(root, 'Preferences'), '{}')
  assert.equal((await scanProfile(root, ['synthetic-token'])).tokenOrPasswordPersisted, false)
  for (const encoding of ['utf8', 'utf16le']) {
    await writeFile(join(root, 'session'), Buffer.from('prefix synthetic-token suffix', encoding))
    await assert.rejects(scanProfile(root, ['synthetic-token']), /secret persisted/)
  }
  await assert.rejects(scanProfile(root, []), /explicit synthetic/)
})

// Appended process-only faults; these are not browser/business acceptance runs.
import { spawn as faultSpawn } from 'node:child_process'
import { readFile as faultRead } from 'node:fs/promises'
import { setTimeout as faultSleep } from 'node:timers/promises'
import { launchBrowser } from './web-product-e2e-cdp.mjs'
import { stopChild as faultStop } from './web-product-e2e-server.mjs'
import { cleanupOwned, runE2E } from './web-product-e2e.mjs'
import { trackChild as faultTrack } from './web-product-e2e-server.mjs'

async function processProbe(pid) {
  try {
    const stat = await faultRead(`/proc/${pid}/stat`, 'utf8')
    const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/)
    return { pid, state: fields[0], parent: Number(fields[1]), group: Number(fields[2]), generation: fields[19] }
  } catch (error) { if (!['ENOENT', 'ESRCH'].includes(error.code)) throw error }
}

async function probeLive(probe) {
  const current = probe && await processProbe(probe.pid)
  return Boolean(current && current.generation === probe.generation && !['Z', 'X'].includes(current.state))
}

async function processWait(check, label, ms = 2500) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await faultSleep(15)
  }
  throw new Error(`owned-fixture watchdog: ${label}`)
}

async function processBound(work, ms = 10_500) {
  let timer
  try { return await Promise.race([work, new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('independent process/evidence watchdog expired')), ms)
  })]) } finally { clearTimeout(timer) }
}

async function killProbe(probe) {
  if (await probeLive(probe)) process.kill(probe.pid, 'SIGKILL')
  if (probe) await processWait(async () => !await probeLive(probe), 'exact fixture stopped')
}

async function faultExecutable(t, { pipes = true, resistant = false, escaped = false, server = false } = {}) {
  const root = await fixtureDirectory(t)
  const worker = `const fs = require('node:fs');
    ${resistant ? `process.on('SIGTERM', () => fs.writeFileSync(${JSON.stringify(join(root, 'term'))}, String(Date.now())));` : ''}
    process.send({ pid: process.pid, parent: process.ppid });
    setInterval(() => {}, 1000); setTimeout(() => process.exit(97), 14_000)`
  const code = `const { spawn } = require('node:child_process'); const fs = require('node:fs');
    const worker = spawn(process.execPath, ['-e', ${JSON.stringify(worker)}], {
      env: {}, detached: ${escaped}, stdio: ['ignore', '${pipes ? 'inherit' : 'ignore'}', '${pipes ? 'inherit' : 'ignore'}', 'ipc'] });
    worker.once('message', message => {
      fs.writeFileSync(${JSON.stringify(join(root, 'identity'))}, JSON.stringify({ ...message, leader: process.pid }));
      ${server ? `const [host, port] = process.env.APP_ADDR.split(':');
        console.error('Bearer ' + process.env.AUTH_JWT_SECRET);
        require('node:http').createServer((req, res) => res.end(req.url === '/readyz' ? 'ok' : '{"authenticated":false}'))
          .listen(Number(port), host);` : 'process.exit(24);'}
    }); setTimeout(() => process.exit(96), 14_000)`
  const bin = join(root, 'owned-fault.cjs')
  await writeFile(bin, `#!${process.execPath}\n${code}\n`, { mode: 0o700 })
  return { root, bin, async record() {
    return processWait(async () => faultRead(join(root, 'identity'), 'utf8').then(JSON.parse)
      .catch((error) => { if (error.code !== 'ENOENT') throw error }), 'actual child/grandchild handshake')
  } }
}

async function independentSentinel() {
  const child = faultSpawn(process.execPath, ['-e',
    'process.send("ready"); setInterval(() => {}, 1000); setTimeout(() => process.exit(95), 14_000)'],
  { detached: true, env: {}, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
  const closed = new Promise((resolve) => child.once('close', resolve))
  try {
    await processBound(new Promise((resolve, reject) => { child.once('message', resolve); child.once('error', reject) }), 2500)
    return { identity: await processProbe(child.pid), closed }
  } catch (error) { child.kill('SIGKILL'); await processBound(closed); throw error }
}

for (const fault of [
  { label: 'inherited pipes', pipes: true },
  { label: 'ignored stdio', pipes: false },
  { label: 'TERM resistance', pipes: true, resistant: true },
]) test(`owned Chrome group survives leader exit: ${fault.label}`, { timeout: 16_000 }, async (t) => {
  const fixture = await faultExecutable(t, fault)
  const sentinel = await independentSentinel()
  let browser, descendant
  try {
    browser = await launchBrowser(fixture.bin, fixture.root, origin, 32110, () => {})
    const record = await fixture.record()
    assert.equal(record.parent, browser.state.child.pid)
    descendant = await processProbe(record.pid)
    assert.ok(await probeLive(descendant))
    await processWait(() => browser.state.child.exitCode === 24, 'Chrome fixture leader exited')
    t.diagnostic(JSON.stringify({ fault: fault.label, descendant, sentinel: sentinel.identity }))
    // Mutating public PID fields cannot retarget the spawn-captured capability.
    const leaderPID = browser.state.child.pid
    browser.state.child.pid = sentinel.identity.pid
    try { await processBound(faultStop(browser.state)) }
    finally { browser.state.child.pid = leaderPID }
    assert.equal(await probeLive(descendant), false, 'owned Chrome descendant must not survive cleanup')
    assert.equal(await probeLive(sentinel.identity), true, 'independent owned sentinel is untouched')
    if (fault.resistant) assert.ok(Date.now() - Number(await faultRead(join(fixture.root, 'term'), 'utf8')) >= 4900)
  } finally {
    try {
      if (!descendant) descendant = await fixture.record().then((record) => processProbe(record.pid)).catch(() => undefined)
      t.diagnostic(JSON.stringify({ phase: 'before-fixture-finally', fault: fault.label,
        descendantLive: await probeLive(descendant), sentinelLive: await probeLive(sentinel.identity) }))
      await killProbe(descendant)
      if (browser) { browser.cdp.close(); await processBound(faultStop(browser.state), 2500) }
    } finally {
      await killProbe(sentinel.identity); await processBound(sentinel.closed, 2500)
      t.diagnostic(JSON.stringify({ phase: 'fixture-finally-complete', fault: fault.label,
        descendantLive: await probeLive(descendant), sentinelLive: await probeLive(sentinel.identity) }))
    }
  }
})

test('escaped inherited pipe is bounded, failed evidence retained and cleanup uncertainty is truthful',
  { timeout: 16_000 }, async (t) => {
    const fixture = await faultExecutable(t, { escaped: true, server: true })
    const sentinel = await independentSentinel()
    let descendant, leader, work
    try {
      work = runE2E({ bin: fixture.bin, chrome: process.execPath, reportDir: join(fixture.root, 'reports') })
      const record = await fixture.record()
      descendant = await processProbe(record.pid)
      leader = await processProbe(record.leader)
      assert.ok(await probeLive(descendant))
      assert.notEqual(descendant.group, leader.group, 'fixture deliberately escaped its launcher group')
      const result = await processBound(work)
      assert.equal(result.ok, false)
      const report = JSON.parse(await faultRead(join(result.reportDir, 'report.json'), 'utf8'))
      assert.equal(report.status, 'failed')
      assert.match(report.error, /identity challenge/, 'preserve original business/startup error')
      assert.equal(report.processesStopped, false, 'an unclosed inherited pipe is not proof of stopped processes')
      assert.equal(report.fixtureRetained, true)
      assert.ok(report.cleanupErrors.length > 0, 'cleanup uncertainty is separately recorded')
      assert.match(await faultRead(join(result.reportDir, 'server.log'), 'utf8'), /Bearer \[REDACTED\]/)
      assert.equal(await faultRead(join(report.fixture, 'round03.txt'), 'utf8').then(Boolean), true)
      assert.equal(await probeLive(descendant), true, 'cleanup must not chase a deliberately escaped group')
      assert.equal(await probeLive(sentinel.identity), true)
      t.diagnostic(JSON.stringify({ reportDir: result.reportDir, descendant, leader,
        processesStopped: report.processesStopped, cleanupErrors: report.cleanupErrors }))
    } finally {
      try {
        const record = await fixture.record().catch(() => undefined)
        if (!descendant && record) descendant = await processProbe(record.pid)
        if (!leader && record) leader = await processProbe(record.leader)
        t.diagnostic(JSON.stringify({ phase: 'before-escaped-fixture-finally',
          descendantLive: await probeLive(descendant), sentinelLive: await probeLive(sentinel.identity) }))
        await killProbe(descendant); await killProbe(leader)
        await processBound(work?.catch(() => {}), 2500)
      } finally {
        await killProbe(sentinel.identity); await processBound(sentinel.closed, 2500)
        t.diagnostic(JSON.stringify({ phase: 'escaped-fixture-finally-complete',
          descendantLive: await probeLive(descendant), sentinelLive: await probeLive(sentinel.identity) }))
      }
    }
  })

test('a failed browser pipe observation cannot skip real owned process cleanup or later resources',
  { timeout: 12_000 }, async (t) => {
    const sentinel = await independentSentinel()
    const child = faultSpawn(process.execPath, ['-e', 'setInterval(() => {}, 1000); setTimeout(() => process.exit(94), 10_000)'],
      { env: {}, stdio: ['ignore', 'pipe', 'pipe'] })
    const state = faultTrack(child, () => {})
    const identity = await processProbe(child.pid)
    let proxyClosed = 0, cdpClosed = 0
    const report = { status: 'failed', error: 'original UI mutation error', errorCause: 'original cause' }
    try {
      assert.ok(await probeLive(identity))
      state.closed = Promise.reject(new Error('injected pipe observation failure'))
      await cleanupOwned(report, { browser: { state, cdp: { ended: true, close() { cdpClosed++ } } },
        proxy: { close() { proxyClosed++; throw new Error('injected proxy close failure') } } })
      t.diagnostic(JSON.stringify({ child: identity, childLive: await probeLive(identity),
        sentinelLive: await probeLive(sentinel.identity), report }))
      assert.equal(await probeLive(identity), false, 'failed observation still requires real process termination')
      assert.equal(await probeLive(sentinel.identity), true)
      assert.equal(cdpClosed, 1)
      assert.equal(report.processesStopped, true, 'process exit is observed even though other cleanup failed')
      assert.equal(proxyClosed, 1, 'later cleanup is always attempted')
      assert.equal(report.status, 'failed')
      assert.equal(report.error, 'original UI mutation error')
      assert.equal(report.errorCause, 'original cause')
      assert.ok(report.cleanupErrors.some((error) => error.includes('pipe observation')))
      assert.ok(report.cleanupErrors.some((error) => error.includes('proxy close')))
    } finally {
      try { await killProbe(identity) }
      finally { await killProbe(sentinel.identity); await processBound(sentinel.closed, 2500) }
    }
  })

test('Chrome spawn failure preserves its cause, closes commands and remains safely stoppable', async (t) => {
  const root = await fixtureDirectory(t)
  const browser = await launchBrowser(join(root, 'missing-chrome'), root, origin, 32110, () => {})
  try {
    await assert.rejects(browser.page(root), (error) => {
      assert.equal((error.cause ?? error).code, 'ENOENT')
      return true
    })
    assert.equal(browser.state.error.code, 'ENOENT')
    assert.equal(browser.cdp.pending.size, 0)
    const result = await processBound(faultStop(browser.state), 2500)
    assert.equal(result.stopped, true)
    assert.equal(result.pipeClosed, true)
    assert.equal(browser.cdp.ended, true)
  } finally { browser.cdp.close(); await processBound(faultStop(browser.state), 2500) }
})

test('a failed evidence save preserves the original action error and its cause without replay', async () => {
  const cause = new Error('original transport cause')
  const original = new Error('original UI failure', { cause })
  const report = { steps: [] }
  let saves = 0, actions = 0
  await assert.rejects(runStep(report, async () => {
    if (++saves === 2) throw new Error('injected report write failure')
  }, 'single-mutation', async () => { actions++; throw original }), (error) => error === original && error.cause === cause)
  assert.equal(actions, 1)
  assert.equal(saves, 2)
  assert.equal(report.steps[0].status, 'failed')
  assert.deepEqual(report.evidenceErrors, ['injected report write failure'])
})
