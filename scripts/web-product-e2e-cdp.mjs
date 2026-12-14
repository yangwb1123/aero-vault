// Zero-dependency CDP over owned Chrome pipes; no remote-debugging HTTP port.
import { EventEmitter } from 'node:events'
import { StringDecoder } from 'node:string_decoder'
import { setTimeout as sleep } from 'node:timers/promises'
import { assertLocalOrigin, isolatedEnvironment, spawnOwned, stopChild } from './web-product-e2e-server.mjs'

export function allowedBrowserURL(origin, value) {
  assertLocalOrigin(origin)
  if (value === 'about:blank') return true
  if (value.startsWith(`blob:${origin}/`)) return true
  try {
    const url = new URL(value)
    return url.origin === origin && !url.username && !url.password
  } catch { return false }
}

export function createNetworkPolicy(origin) {
  assertLocalOrigin(origin)
  const permits = new Map()
  return {
    permitShare(value, method) {
      const url = new URL(value)
      if (!allowedBrowserURL(origin, value) || !['GET', 'HEAD'].includes(method) ||
          !/^\/share\/[A-Za-z0-9_-]+$/.test(url.pathname) || url.hash ||
          !['', '?download=1'].includes(url.search)) throw new Error('invalid explicit share-read permit')
      const key = `${method} ${url.href}`
      permits.set(key, (permits.get(key) ?? 0) + 1)
    },
    inspect(value, method) {
      if (!allowedBrowserURL(origin, value)) return false
      const url = new URL(value)
      let path
      try { path = decodeURIComponent(url.pathname) } catch { return false }
      if (!path.startsWith('/share/')) return true
      const key = `${method} ${url.href}`
      const remaining = permits.get(key) ?? 0
      if (!remaining) return false
      permits.set(key, remaining - 1)
      return true
    },
  }
}

export function chromeArgs(profile, proxyPort) {
  return ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`,
    '--password-store=basic', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-component-update', '--disable-background-networking',
    '--disable-sync', '--disable-quic', '--disable-domain-reliability', '--disable-default-apps',
    '--disable-dev-shm-usage', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
    '--disable-features=Translate,OptimizationHints,MediaRouter,AutofillServerCommunication',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--proxy-server=http://127.0.0.1:${proxyPort}`, '--proxy-bypass-list=<-loopback>;127.0.0.1',
    '--window-size=1440,1000', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank']
}

function capturesOriginalResponse(request, status) {
  if (status === 204 || status < 200 || status > 206 || request.method === 'HEAD') return false
  const url = new URL(request.url)
  if (url.pathname === '/v1/shares') return request.method === 'POST'
  if (url.pathname.startsWith('/v1/file-content/')) return request.method === 'PUT'
  if (!url.pathname.startsWith('/v1/files/')) return false
  return request.method === 'PUT' || url.searchParams.get('representation') === 'content'
}

export class CDP extends EventEmitter {
  constructor(input, output, timeout = 20_000) {
    super()
    Object.assign(this, { input, output, timeout, nextId: 0, pending: new Map(), buffer: '', ended: false, decoder: new StringDecoder('utf8') })
    output.on('data', (chunk) => this.dispatch(chunk))
    output.on('end', () => this.close())
    output.on('error', () => this.close())
    input.on('error', () => this.close())
  }

  dispatch(chunk) {
    this.buffer += this.decoder.write(chunk)
    let boundary
    while ((boundary = this.buffer.indexOf('\0')) >= 0) {
      const raw = this.buffer.slice(0, boundary)
      this.buffer = this.buffer.slice(boundary + 1)
      if (raw) {
        try { this.message(JSON.parse(raw)) }
        catch { this.close(); return }
      }
    }
  }

  message(message) {
    if (!message.id) { this.emit(message.method, message.params ?? {}, message.sessionId); return }
    const slot = this.pending.get(message.id)
    if (!slot) return
    clearTimeout(slot.timer)
    this.pending.delete(message.id)
    if (message.error) slot.reject(new Error(`CDP ${slot.method}: ${message.error.message}`))
    else slot.resolve(message.result)
  }

  send(method, params = {}, sessionId) {
    if (this.ended) return Promise.reject(new Error('CDP pipe closed', { cause: this.closeCause }))
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP ${method} deadline exceeded; command not retried`))
      }, this.timeout)
      this.pending.set(id, { resolve, reject, method, timer })
      this.input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`)
    })
  }

  close(cause) {
    this.ended = true
    this.closeCause ??= cause
    for (const slot of this.pending.values()) {
      clearTimeout(slot.timer)
      slot.reject(new Error(`CDP pipe closed during ${slot.method}; outcome unknown`, { cause: this.closeCause }))
    }
    this.pending.clear()
  }
}

export async function waitFor(check, label, timeout = 20_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await sleep(75)
  }
  throw new Error(`timed out observing ${label}; no action retried`)
}

export class BrowserPage {
  constructor(cdp, sessionId, origin) {
    Object.assign(this, { cdp, sessionId, origin, policy: createNetworkPolicy(origin),
      exchanges: [], requests: new Map(), bodies: new Map(), failures: [], downloads: [], expectedErrors: new Set() })
  }

  async enable(downloadPath) {
    this.listen()
    for (const domain of ['Page', 'Runtime']) await this.send(`${domain}.enable`)
    await this.send('Network.enable', { maxTotalBufferSize: 8 * 1024 * 1024, maxResourceBufferSize: 2 * 1024 * 1024 })
    await this.send('Network.setCacheDisabled', { cacheDisabled: true })
    await this.send('Network.setBypassServiceWorker', { bypass: true })
    await this.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' },
      { urlPattern: this.origin + '/v1/*', requestStage: 'Response' }] })
    await this.cdp.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath,
      browserContextId: this.browserContextId, eventsEnabled: true })
  }

  listen() {
    const on = (event, handler) => this.cdp.on(event, (data, from) => {
      if (from !== this.sessionId) return
      Promise.resolve().then(() => handler(data)).catch((error) => this.failures.push(error.message))
    })
    on('Fetch.requestPaused', (event) => this.intercept(event))
    on('Network.requestWillBeSent', (event) => this.request(event))
    on('Network.responseReceived', (event) => {
      const item = this.requests.get(event.requestId)
      if (item) Object.assign(item, { status: event.response.status, mime: event.response.mimeType,
        ...(event.response.status === 204 ? { finished: true, noContent: true } : {}) })
    })
    on('Network.loadingFinished', ({ requestId }) => {
      const item = this.requests.get(requestId)
      if (item) item.finished = true
    })
    on('Network.loadingFailed', (event) => this.loadingFailed(event))
    on('Runtime.exceptionThrown', () => this.failures.push('uncaught browser exception'))
    on('Runtime.consoleAPICalled', ({ type }) => {
      if (type === 'error') this.failures.push('browser console.error')
    })
    this.cdp.on('Browser.downloadWillBegin', (event) => {
      if (!event.url.startsWith(`blob:${this.origin}/`)) this.failures.push('unexpected download origin')
      this.downloads.push({ guid: event.guid, filename: event.suggestedFilename })
    })
    this.cdp.on('Browser.downloadProgress', (event) => {
      const item = this.downloads.find((item) => item.guid === event.guid)
      if (item) Object.assign(item, { state: event.state, bytes: event.receivedBytes })
    })
  }

  loadingFailed({ requestId, errorText, canceled }) {
    const item = this.requests.get(requestId)
    // Chromium terminates bodyless 204 fetches with ERR_ABORTED. The actual
    // response status, not this event or an invented body, proves completion.
    if (item?.status === 204 && canceled && errorText === 'net::ERR_ABORTED') {
      item.noContentAbort = true
      return
    }
    this.failures.push(`network failed: ${errorText}`)
  }

  async intercept({ requestId, networkId, request, responseStatusCode }) {
    if (responseStatusCode !== undefined) {
      await this.captureBody(requestId, networkId, request, responseStatusCode)
      await this.send('Fetch.continueRequest', { requestId })
      return
    }
    const allowed = this.policy.inspect(request.url, request.method)
    if (!allowed) this.failures.push('blocked non-owned origin or uninitiated share content request')
    await this.send(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest',
      allowed ? { requestId } : { requestId, errorReason: 'BlockedByClient' })
  }

  async captureBody(requestId, networkId, request, status) {
    if (!capturesOriginalResponse(request, status)) return
    if (!networkId) throw new Error('original response has no network identity; no content retry')
    const result = await this.send('Fetch.getResponseBody', { requestId })
    const body = Buffer.from(result.body, result.base64Encoded ? 'base64' : 'utf8')
    if (body.length > 2 * 1024 * 1024) throw new Error('captured response exceeds fixture budget')
    this.bodies.set(networkId, body)
  }

  request({ requestId, request, redirectResponse }) {
    if (redirectResponse) this.failures.push('unexpected HTTP redirect')
    if (!allowedBrowserURL(this.origin, request.url)) this.failures.push('non-owned browser request')
    const url = new URL(request.url)
    const headers = Object.keys(request.headers).map((name) => name.toLowerCase())
    const item = { id: requestId, method: request.method, path: `${url.pathname}${url.search}`,
      authorization: headers.includes('authorization'), passwordHeader: headers.includes('x-aero-share-password') }
    if (url.pathname.startsWith('/share/') && (item.authorization || headers.includes('cookie'))) {
      this.failures.push('ordinary credentials leaked to a share content read')
    }
    this.requests.set(requestId, item)
    this.exchanges.push(item)
  }

  send(method, params = {}) { return this.cdp.send(method, params, this.sessionId) }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
    if (result.exceptionDetails) throw new Error(`browser evaluation: ${result.exceptionDetails.text}`)
    return result.result?.value
  }

  async navigate(url) {
    if (!allowedBrowserURL(this.origin, url)) throw new Error('navigation outside owned origin')
    const result = await this.send('Page.navigate', { url })
    if (result.errorText) throw new Error(`navigation failed: ${result.errorText}`)
  }

  async freshDocument(url) {
    // A fragment-only Page.navigate would retain the previous React session.
    await this.navigate('about:blank')
    await this.wait(`location.href === 'about:blank'`, 'old document discarded')
    await this.navigate(url)
  }

  wait(expression, label) { return waitFor(() => this.evaluate(expression), label) }

  async response(after, method, path, status) {
    const item = await waitFor(() => this.exchanges.slice(after).find((item) =>
      item.method === method && item.path === path && item.finished), `${method} response`)
    if (item.status !== status) throw new Error(`${method} response was ${item.status}, expected ${status}`)
    if (status >= 400) this.expectedErrors.add(item.id)
    return item
  }

  async responseBody(item) {
    const body = this.bodies.get(item.id)
    if (!body) throw new Error('original response bytes unavailable; no content retry')
    return body
  }

  async upload(path) {
    const { root } = await this.send('DOM.getDocument')
    const { nodeId } = await this.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type="file"]' })
    if (!nodeId) throw new Error('upload input is missing')
    await this.send('DOM.setFileInputFiles', { nodeId, files: [path] })
  }

  assertClean() {
    const unexpected = this.exchanges.filter((item) => item.status >= 400 && !this.expectedErrors.has(item.id))
    if (unexpected.length) throw new Error(`unexpected HTTP errors: ${unexpected.map((item) => item.status).join(',')}`)
    if (this.failures.length) throw new Error(this.failures.join('; '))
  }
}

export async function launchBrowser(bin, root, origin, proxyPort, log) {
  const state = spawnOwned(bin, chromeArgs(root, proxyPort), { cwd: root, env: isolatedEnvironment(root),
    stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'] }, log)
  const child = state.child
  let cdp
  try {
    if (state.ownershipError) throw new Error(state.ownershipError)
    cdp = new CDP(child.stdio[3], child.stdio[4])
  }
  catch (error) {
    try { error.cleanup = { resource: 'browser', ...await stopChild(state) } }
    catch (cleanupError) { error.cleanup = { resource: 'browser', stopped: false, errors: [cleanupError.message] } }
    throw error
  }
  child.once('error', (error) => cdp.close(error))
  child.once('close', () => cdp.close())
  // Return ownership before any fallible CDP commands so finally always owns it.
  return { state, cdp, async page(downloadPath) {
    if (state.error) throw state.error
    // Off-the-record transport prevents Chrome's own History/UKM from saving
    // callback-fragment fixtures. App storage and reload are still checked.
    const { browserContextId } = await cdp.send('Target.createBrowserContext')
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId })
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    const page = new BrowserPage(cdp, sessionId, origin)
    page.browserContextId = browserContextId
    await page.enable(downloadPath)
    return page
  } }
}
