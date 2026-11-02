#!/usr/bin/env node
// Separate business E2E, not a replacement for web-smoke. Always a fresh run;
// an interrupted/failed mutation is unknown, never resumed or replayed.
import { constants, createReadStream } from 'node:fs'
import { access, mkdir, mkdtemp, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { launchBrowser } from './web-product-e2e-cdp.mjs'
import { runBusinessFlow, sampleName, sampleText } from './web-product-e2e-flow.mjs'
import { createFixtures, startDenyProxy, startOwnedServer, stopChild } from './web-product-e2e-server.mjs'

const sourceRoot = fileURLToPath(new URL('..', import.meta.url))
const usage = 'node scripts/web-product-e2e.mjs --bin <local-binary> --chrome <installed-browser> --report-dir <outside-source>'

export function parseArgs(argv) {
  const options = {}
  const flags = { '--bin': 'bin', '--chrome': 'chrome', '--report-dir': 'reportDir' }
  for (let index = 0; index < argv.length; index += 2) {
    const key = flags[argv[index]]
    const value = argv[index + 1]
    if (!key || options[key] || !value || value.startsWith('--')) throw new Error(usage)
    options[key] = resolve(value)
  }
  if (Object.keys(options).length !== 3) throw new Error(usage)
  return options
}

function outside(root, path) {
  const rel = relative(root, path)
  return rel !== '' && (rel === '..' || rel.startsWith('../') || isAbsolute(rel))
}

// Resolve an existing ancestor before mkdir: a report symlink must not cause
// even a preliminary write beneath source. Never reuse a fixture directory.
export async function reportPath(path, root = sourceRoot) {
  let parent = resolve(path)
  const suffix = []
  for (;;) {
    try {
      const physical = await realpath(parent)
      const target = join(physical, ...suffix)
      if (!outside(await realpath(root), target)) throw new Error('report directory must be outside source')
      return target
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      suffix.unshift(basename(parent))
      parent = dirname(parent)
    }
  }
}

export function redact(value, secrets = []) {
  let text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  for (const secret of secrets.filter(Boolean).slice().sort((a, b) => b.length - a.length)) {
    text = text.split(secret).join('[REDACTED]').split(encodeURIComponent(secret)).join('[REDACTED]')
  }
  return text.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED-JWT]')
    .replace(/(\/share\/)[A-Za-z0-9_%.-]+/g, '$1[REDACTED]')
    .replace(/(Bearer\s+)[^\s"'\\,]+/gi, '$1[REDACTED]')
    .replace(/("password"\s*:\s*")[^"]*/gi, '$1[REDACTED]')
    .replace(/((?:password|oidc_access_token)=)[^&#\s"]+/gi, '$1[REDACTED]')
}

export async function runStep(report, save, label, action, signal) {
  signal?.throwIfAborted()
  const entry = { label, status: 'started', startedAt: new Date().toISOString() }
  report.steps.push(entry)
  await save()
  try {
    const evidence = await action()
    Object.assign(entry, { status: 'complete', evidence })
    await save()
    return evidence
  } catch (error) {
    Object.assign(entry, { status: 'failed', outcome: 'inspect retained fixture; do not resume mutations', error: error.message })
    try { await save() }
    catch (saveError) { (report.evidenceErrors ??= []).push(saveError.message) }
    throw error
  }
}

async function scanFile(path, needles) {
  let tail = Buffer.alloc(0)
  const overlap = Math.max(...needles.map((needle) => needle.length))
  for await (const chunk of createReadStream(path)) {
    const bytes = Buffer.concat([tail, chunk])
    if (needles.some((needle) => bytes.includes(needle))) throw new Error('synthetic secret persisted in disposable browser profile')
    tail = bytes.subarray(Math.max(0, bytes.length - overlap))
  }
}

export async function scanProfile(root, secrets) {
  const needles = secrets.filter(Boolean).flatMap((secret) => [Buffer.from(secret), Buffer.from(secret, 'utf16le')])
  if (!needles.length) throw new Error('profile scan requires explicit synthetic secret fixtures')
  const pending = [root]
  let files = 0
  while (pending.length) {
    const directory = pending.pop()
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) pending.push(path)
      else if (entry.isFile()) { await scanFile(path, needles); files++ }
    }
  }
  return { scannedFiles: files, tokenOrPasswordPersisted: false }
}

async function executable(path) {
  const physical = await realpath(path)
  await access(physical, constants.X_OK)
  if (!(await stat(physical)).isFile()) throw new Error('executable must be a local file')
  return physical
}

function logBuffer() {
  let text = ''
  return { append(chunk) { text = (text + chunk).slice(-512 * 1024) }, text: () => text }
}

async function within(action, ms, label) {
  let timer
  try { return await Promise.race([Promise.resolve().then(action), new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} deadline exceeded`)), ms)
  })]) } finally { clearTimeout(timer) }
}

async function closeBrowser(browser) {
  // Browser.close is advisory, not proof of process exit. Preserve the CDP
  // command budget and the original two-second observation, then own-group stop.
  try {
    if (!browser.cdp.ended) await within(() => browser.cdp.send('Browser.close'), 20_000, 'browser close')
  } catch { /* pipe closure is expected; process outcome is observed below */ }
  const cancel = new AbortController()
  const errors = []
  try { await Promise.race([browser.state.closed, sleep(2000, undefined, { signal: cancel.signal })]) }
  catch (error) { errors.push(`pipe observation: ${error.message}`) }
  finally { cancel.abort() }
  let outcome
  try { outcome = await stopChild(browser.state) }
  catch (error) { outcome = { stopped: false, errors: [error.message] } }
  try { browser.cdp.close() }
  catch (error) { errors.push(`CDP release: ${error.message}`) }
  return { ...outcome, errors: [...outcome.errors, ...errors] }
}

export async function cleanupOwned(report, { browser, server, proxy }) {
  const outcomes = report.cleanup ??= []
  const actions = [
    ['browser', browser, () => closeBrowser(browser)],
    ['server', server, () => stopChild(server.state)],
    ['proxy', proxy, async () => {
      await within(() => proxy.close(), 2000, 'deny proxy close')
      return { stopped: true, errors: [] }
    }],
  ]
  for (const [resource, owned, action] of actions) {
    if (!owned) continue
    try { outcomes.push({ resource, ...await action() }) }
    catch (error) { outcomes.push({ resource, stopped: false, errors: [error.message] }) }
  }
  report.processesStopped = outcomes.filter((item) => item.resource !== 'proxy').every((item) => item.stopped === true)
  report.cleanupErrors = outcomes.flatMap((item) =>
    (item.errors?.length ? item.errors : item.stopped ? [] : ['cleanup outcome unknown']).map((error) => `${item.resource}: ${error}`))
  if (report.cleanupErrors.length) {
    report.status = 'failed'
    report.error ??= 'owned cleanup failed; see cleanupErrors'
  }
}

async function prepareRun(options) {
  const bin = await executable(options.bin)
  const chrome = await executable(options.chrome)
  const directory = await reportPath(options.reportDir)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const runDir = await mkdtemp(join(directory, 'run-'))
  const root = join(runDir, 'fixture')
  for (const child of ['profile', 'downloads', 'server']) await mkdir(join(root, child), { recursive: true, mode: 0o700 })
  await writeFile(join(root, sampleName), sampleText, { mode: 0o600, flag: 'wx' })
  return { bin, chrome, runDir, root }
}

export async function runE2E(options) {
  const run = await prepareRun(options)
  const fixtures = createFixtures()
  const secrets = Object.values(fixtures)
  const report = { status: 'running', fixture: run.root, steps: [], startedAt: new Date().toISOString(),
    boundaries: ['local synthetic HS256 only; NOT real OIDC/provider validation',
      'SQLite full startup Migrate + local FS; no external identity/storage/PG/Qdrant',
      'default bucket, unbound fixture; NOT Space/member authorization or production',
      'nested ASCII Key + exact UTF-8 content; escaped-Key upload is not covered',
      'off-the-record callback transport; app storage, real reload and offline profile scan checked',
      'fresh owned processes; no arbitrary target origin; no automatic mutation retry',
      'Linux private POSIX groups; observed absence retires ownership; no containment of deliberately escaped descendants'] }
  const save = () => writeFile(join(run.runDir, 'report.json'), redact(report, secrets) + '\n', { mode: 0o600 })
  const step = (label, action) => runStep(report, save, label, action, abort.signal)
  const serverLog = logBuffer(), chromeLog = logBuffer()
  const abort = new AbortController()
  let server, browser, proxy, page
  const interrupt = () => { abort.abort(new Error('interrupted; mutation outcome unknown')); browser?.cdp.close() }
  process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt)
  try {
    await save()
    server = await startOwnedServer(run.bin, join(run.root, 'server'), fixtures, (chunk) => serverLog.append(chunk), { signal: abort.signal })
    report.origin = server.origin
    proxy = await startDenyProxy()
    browser = await launchBrowser(run.chrome, join(run.root, 'profile'), server.origin, proxy.port, (chunk) => chromeLog.append(chunk))
    page = await browser.page(join(run.root, 'downloads'))
    await runBusinessFlow(page, fixtures, run.root, secrets, step)
    abort.signal.throwIfAborted()
    report.status = 'passed'
  } catch (error) {
    report.status = 'failed'
    report.error = error.message
    if (error.cause) report.errorCause = error.cause.message ?? String(error.cause)
    if (error.cleanup) (report.cleanup ??= []).push(error.cleanup)
    if (page && !browser.cdp.ended) report.pageText = await within(() => page.evaluate('document.body.innerText'),
      20_000, 'failure page observation').catch(() => 'unavailable')
  } finally {
    try { await cleanupOwned(report, { browser, server, proxy }) }
    catch (error) {
      report.status = 'failed'; report.processesStopped = false
      ;(report.cleanupErrors ??= []).push(`cleanup orchestration: ${error.message}`)
    } finally { process.off('SIGINT', interrupt); process.off('SIGTERM', interrupt) }
  }
  if (abort.signal.aborted) { report.status = 'failed'; report.error ??= abort.signal.reason.message }
  await finalizeRun(run, report, page, proxy, secrets, serverLog, chromeLog, save)
  return { ok: report.status === 'passed', reportDir: run.runDir }
}

async function finalizeRun(run, report, page, proxy, secrets, serverLog, chromeLog, save) {
  report.finishedAt = new Date().toISOString()
  report.proxyDenials = proxy?.counts.denied ?? 0
  report.responses = page?.exchanges ?? []
  report.browserFailures = page?.failures ?? []
  try { page?.assertClean() }
  catch (error) { report.status = 'failed'; report.observationError = error.message }
  try {
    if (!report.processesStopped) throw new Error('profile scan withheld: owned cleanup is uncertain')
    report.profile = await scanProfile(join(run.root, 'profile'), secrets)
  } catch (error) { report.status = 'failed'; report.profileError = error.message }
  for (const [name, log] of [['server.log', serverLog], ['chrome.log', chromeLog]]) {
    try { await writeFile(join(run.runDir, name), redact(log.text(), secrets), { mode: 0o600 }) }
    catch (error) { (report.evidenceErrors ??= []).push(`${name}: ${error.message}`) }
  }
  if (report.evidenceErrors?.length) report.status = 'failed'
  report.fixtureRetained = report.status !== 'passed'
  try { await save() }
  catch (error) {
    report.status = 'failed'; report.fixtureRetained = true
    ;(report.evidenceErrors ??= []).push(`report: ${error.message}`)
    // The other log writes were still attempted. Never discard the fixture or
    // replace the original business cause with a secondary evidence-write error.
    return
  }
  if (report.status === 'passed') {
    try { await rm(run.root, { recursive: true }) }
    catch (error) {
      report.status = 'failed'; report.fixtureRetained = true
      report.cleanupErrors.push(`fixture removal: ${error.message}`)
      await save()
    }
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const result = await runE2E(parseArgs(process.argv.slice(2)))
    console.log(`business E2E ${result.ok ? 'passed' : 'FAILED'}; redacted evidence: ${result.reportDir}`)
    process.exitCode = result.ok ? 0 : 1
  } catch (error) { console.error(redact(error.message)); process.exitCode = 2 }
}
