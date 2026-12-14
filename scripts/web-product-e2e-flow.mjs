// Business actions use the real UI. Supplementary browser fetches observe the
// real local permission/share endpoints, never a fabricated recipient page.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { waitFor } from './web-product-e2e-cdp.mjs'

export const sampleText = 'Hermetic authenticated Aero Vault business fixture.\n资料 + % ? # — exact UTF-8 bytes.\n'
// This bounded business loop does not claim escaped-Key upload coverage.
export const sampleDirectory = 'e2e/docs/'
export const sampleName = 'round03.txt'
const key = sampleDirectory + sampleName
const filePath = '/v1/files/' + key.split('/').map(encodeURIComponent).join('/')
const readPath = filePath + '?representation=content'
const writePath = '/v1/file-content/' + key.split('/').map(encodeURIComponent).join('/')
const sharesPath = '/v1/shares?' + new URLSearchParams({ bucket: 'default', key })
const q = JSON.stringify

export function exactBytes(actual, expected, label) {
  if (!Buffer.from(actual).equals(Buffer.from(expected))) throw new Error(`${label}: bytes differ`)
  return { bytes: actual.length, sha256: createHash('sha256').update(actual).digest('hex') }
}

function rowExpression(objectKey) {
  return `Array.from(document.querySelectorAll('tbody tr')).find(el => el.querySelector('strong')?.textContent === ${q(objectKey)})`
}

function buttonExpression(label, objectKey) {
  const root = objectKey ? `(${rowExpression(objectKey)})` : 'document'
  return `(() => {
    const root = ${root}; if (!root) throw new Error('action row missing')
    const matches = Array.from(root.querySelectorAll('button')).filter(el =>
      el.textContent.replace(/\\s+/g, ' ').trim() === ${q(label)} && el.getClientRects().length)
    if (matches.length !== 1 || matches[0].disabled) throw new Error('action not uniquely enabled')
    matches[0].click(); return true
  })()`
}

async function click(page, label, objectKey) {
  await page.evaluate(buttonExpression(label, objectKey))
}

async function confirmClick(page, label, objectKey, message) {
  let observed = false
  const handler = (dialog, session) => {
    if (session !== page.sessionId) return
    observed = true
    const accept = dialog.message === message && dialog.type === 'confirm'
    if (!accept) page.failures.push('unexpected confirmation dialog')
    page.send('Page.handleJavaScriptDialog', { accept }).catch((error) => page.failures.push(error.message))
  }
  page.cdp.on('Page.javascriptDialogOpening', handler)
  try { await click(page, label, objectKey); assert.ok(observed, 'explicit confirmation must appear') }
  finally { page.cdp.off('Page.javascriptDialogOpening', handler) }
}

async function fill(page, selectorExpression, value) {
  await page.evaluate(`(() => {
    const input = ${selectorExpression}; if (!input) throw new Error('input missing')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${q(value)})
    input.dispatchEvent(new Event('input', { bubbles: true })); return true
  })()`)
}

function labelInput(label) {
  return `Array.from(document.querySelectorAll('label.access-field')).find(el => el.querySelector('span')?.textContent === ${q(label)})?.querySelector('input')`
}

async function go(page, route) {
  await page.evaluate(`location.hash = '#/' + encodeURIComponent(${q(route)}); true`)
}

async function waitRow(page, present = true) {
  await page.wait(`Boolean(${rowExpression(key)}) === ${present}`, present ? 'exact object row' : 'object absent from current view')
}

async function assertContext(page, hash, deleted) {
  assert.equal(await page.evaluate('location.hash'), hash, 'contextual return must preserve the entire route')
  assert.equal(await page.evaluate(`document.querySelector('input[placeholder="目录路径，例如 team/docs/"]')?.value`), sampleDirectory)
  assert.equal(await page.evaluate(`Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === '我的文件')?.getAttribute('aria-pressed')`), 'true')
  const checked = await page.evaluate(`(() => {const el = document.querySelector('.deleted-toggle input, .deleted-toggle [role="switch"]'); return el?.checked ?? (el?.getAttribute('aria-checked') === 'true')})()`)
  assert.equal(checked, deleted, 'recycle scope must be preserved')
}

export async function browserRequest(page, path, { method = 'GET', token, password, status = 200 } = {}) {
  const after = page.exchanges.length
  if (path.startsWith('/share/')) page.policy.permitShare(page.origin + path, method)
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(password ? { 'X-Aero-Share-Password': password } : {}) }
  const result = await page.evaluate(`(async () => {
    const response = await fetch(${q(path)}, { method: ${q(method)}, headers: ${q(headers)},
      credentials: 'omit', cache: 'no-store', redirect: 'error' })
    const bytes = new Uint8Array(await response.arrayBuffer())
    return { status: response.status, headers: Object.fromEntries(response.headers),
      body: btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')) }
  })()`)
  assert.equal(result.status, status, `${method} explicit browser response`)
  await page.response(after, method, path, status)
  return { ...result, body: Buffer.from(result.body, 'base64') }
}

async function authenticate(page, fixtures, restricted = false) {
  const token = restricted ? fixtures.restricted : fixtures.privileged
  await page.freshDocument(page.origin + '/ui/#' + new URLSearchParams({ oidc_access_token: token, oidc_expires_in: '3600' }))
  await page.wait(`Boolean(document.querySelector('.shell-toolbar')) && !location.hash.includes('oidc_access_token')`, 'memory-only synthetic callback consumption')
  const result = await browserRequest(page, '/v1/session', { token })
  const session = JSON.parse(result.body)
  assert.equal(session.authenticated, true)
  assert.equal(session.subject_id, 'product-e2e-owner')
  assert.equal(session.tenant_id, 'default')
  assert.deepEqual(session.scopes.slice().sort(), (restricted ? ['read', 'write'] : ['read', 'write', 'share', 'vault.file.delete']).sort())
  return { authenticated: true, tenant: session.tenant_id, restricted, realOIDCValidated: false }
}

async function uploadAndPreview(page, fixtureRoot) {
  await go(page, 'files')
  await page.wait(`Boolean(document.querySelector('input[type="file"]'))`, 'file browser')
  await fill(page, `document.querySelector('input[placeholder="目录路径，例如 team/docs/"]')`, sampleDirectory)
  await click(page, '进入')
  await click(page, '我的文件')
  await page.wait(`document.querySelector('input[placeholder="team/project/"]')?.value === ${q(sampleDirectory)}`, 'scoped upload prefix')
  await page.upload(join(fixtureRoot, sampleName))
  await page.wait(`Array.from(document.querySelectorAll('button')).some(el => el.textContent.replace(/\\s+/g, ' ').trim() === '上传 1 个文件' && !el.disabled)`, 'one selected upload')
  const after = page.exchanges.length
  await click(page, '上传 1 个文件')
  const uploaded = await page.response(after, 'PUT', writePath, 201)
  const object = JSON.parse(await page.responseBody(uploaded))
  assert.equal(object.key, key)
  assert.equal(object.bucket, 'default')
  assert.equal(object.size, Buffer.byteLength(sampleText))
  await waitRow(page)
  const context = await page.evaluate('location.hash')
  const preview = await openPreview(page)
  await click(page, '返回文件')
  await waitRow(page)
  await assertContext(page, context, false)
  return { context, etag: object.etag, preview, objectKey: key, uploadRequests: 1 }
}

async function openPreview(page) {
  const after = page.exchanges.length
  await click(page, '详情', key)
  const response = await page.response(after, 'GET', readPath, 206)
  const evidence = exactBytes(await page.responseBody(response), Buffer.from(sampleText), 'real preview response')
  await page.wait(`document.querySelector('.object-preview-text')?.textContent === ${q(sampleText)}`, 'exact rendered preview text')
  return { status: response.status, ...evidence }
}

async function downloadFile(page, root) {
  const after = page.exchanges.length
  await click(page, '下载', key)
  const response = await page.response(after, 'GET', readPath, 200)
  const evidence = exactBytes(await page.responseBody(response), Buffer.from(sampleText), 'real download response')
  const saved = await waitFor(() => page.downloads.find((item) => item.state === 'completed'), 'browser download completion')
  assert.equal(saved.filename, sampleName)
  exactBytes(await readFile(join(root, 'downloads', saved.guid)), Buffer.from(sampleText), 'CDP-completed saved download')
  assert.equal(saved.bytes, Buffer.byteLength(sampleText))
  return { ...evidence, browserCompleted: true, savedBytesVerified: true, handoffAloneIsNotProof: true }
}

async function createShare(page, fixtures, secrets) {
  await click(page, '分享', key)
  await page.wait(`Boolean(document.querySelector('section[aria-label="对象分享"]'))`, 'object share panel')
  await fill(page, labelInput('链接名称'), 'Hermetic business share')
  await fill(page, labelInput('访问密码（可选）'), fixtures.password)
  await fill(page, labelInput('最多使用次数（空为不限）'), '3')
  const after = page.exchanges.length
  await click(page, '创建分享')
  const response = await page.response(after, 'POST', '/v1/shares', 201)
  const result = JSON.parse(await page.responseBody(response))
  assert.ok(result.token && result.share?.id, 'real share creation must return a capability and identity')
  secrets.push(result.token)
  const url = new URL(result.url)
  assert.equal(url.origin, page.origin)
  assert.equal(url.pathname, '/share/' + result.token)
  await page.wait(`Array.from(document.querySelectorAll('.access-link a')).some(el => el.href === ${q(result.url)})`, 'created link rendered without following it')
  assert.equal(page.exchanges.filter((item) => item.path.startsWith('/share/')).length, 0, 'rendering a link must not read content')
  assert.equal(result.share.max_uses, 3)
  assert.equal(result.share.allow_preview, true)
  assert.equal(result.share.allow_download, true)
  return { id: result.share.id, path: url.pathname }
}

async function shareCount(page, fixtures, share, expected, revoked = false) {
  const result = await browserRequest(page, sharesPath, { token: fixtures.privileged })
  const rows = JSON.parse(result.body).shares
  const row = rows.find((row) => row.id === share.id)
  assert.ok(row, 'exact share identity must remain observable')
  assert.equal(row.key, key)
  assert.equal(row.bucket, 'default')
  assert.equal(row.use_count, expected)
  assert.equal(row.max_uses, 3)
  const isRevoked = Boolean(row.revoked_at && !row.revoked_at.startsWith('0001-'))
  assert.equal(isRevoked, revoked)
  return expected
}

async function protectedShare(page, fixtures, share) {
  await shareCount(page, fixtures, share, 0)
  await browserRequest(page, share.path, { method: 'HEAD', status: 400 })
  await browserRequest(page, share.path, { password: 'deliberately-wrong-synthetic-password', status: 400 })
  await shareCount(page, fixtures, share, 0)
  const head = await browserRequest(page, share.path, { method: 'HEAD', password: fixtures.password })
  assert.equal(head.body.length, 0)
  assert.equal(Number(head.headers['content-length']), Buffer.byteLength(sampleText))
  await shareCount(page, fixtures, share, 0)
  const preview = await browserRequest(page, share.path, { password: fixtures.password })
  const bytes = exactBytes(preview.body, Buffer.from(sampleText), 'explicit protected share preview')
  await shareCount(page, fixtures, share, 1)
  const download = await browserRequest(page, share.path + '?download=1', { password: fixtures.password })
  exactBytes(download.body, Buffer.from(sampleText), 'explicit protected share download')
  assert.match(download.headers['content-disposition'], /^attachment;/)
  await shareCount(page, fixtures, share, 2)
  await browserRequest(page, share.path, { method: 'HEAD', password: fixtures.password })
  await shareCount(page, fixtures, share, 2)
  return { ...bytes, uses: [0, 0, 0, 1, 2, 2], passwordHeader: true, recipientPageInvented: false }
}

async function revokeShare(page, fixtures, share) {
  const after = page.exchanges.length
  await confirmClick(page, '撤销', 'Hermetic business share', '撤销这个分享链接？撤销后访问会立即失效。')
  await page.response(after, 'DELETE', '/v1/shares/' + share.id, 204)
  await browserRequest(page, share.path, { method: 'HEAD', password: fixtures.password, status: 410 })
  await browserRequest(page, share.path, { password: fixtures.password, status: 410 })
  await shareCount(page, fixtures, share, 2, true)
  await page.wait(`!document.querySelector('.access-link a')`, 'revoked link removed from created-link alert')
  await click(page, '关闭分享')
  return { revokedBeforeUseLimit: true, deniedHEAD: 410, deniedGET: 410, usesAfterDenial: 2 }
}

async function toggleRecycle(page) {
  await page.evaluate(`(() => {const el = document.querySelector('.deleted-toggle input, .deleted-toggle [role="switch"]'); if (!el) throw new Error('recycle toggle missing'); el.click(); return true})()`)
}

async function deleteAndRestore(page, fixtures, context) {
  let after = page.exchanges.length
  await confirmClick(page, '删除', key, `软删除 ${key}？`)
  await page.response(after, 'DELETE', writePath, 204)
  await waitRow(page, false)
  await browserRequest(page, filePath, { method: 'HEAD', token: fixtures.privileged, status: 404 })
  await toggleRecycle(page)
  await waitRow(page)
  const recycle = await page.evaluate('location.hash')
  await assertContext(page, recycle, true)
  await click(page, '详情', key)
  await page.wait(`Array.from(document.querySelectorAll('button')).some(el => el.textContent.trim() === '恢复对象')`, 'deleted object recovery control')
  after = page.exchanges.length
  await click(page, '恢复对象')
  await page.response(after, 'POST', filePath + '/restore', 200)
  const preview = await page.response(after, 'GET', readPath, 206)
  exactBytes(await page.responseBody(preview), Buffer.from(sampleText), 'restored object preview')
  await click(page, '返回文件')
  await page.wait(`Boolean(document.querySelector('.empty-cell'))`, 'recycle view after restore')
  await waitRow(page, false)
  await assertContext(page, recycle, true)
  await toggleRecycle(page)
  await waitRow(page)
  await assertContext(page, context, false)
  return { softDeleted: true, restored: true, explicitDeletePermission: 'vault.file.delete', recycleContextRetained: true }
}

export async function inspectBrowserStorage(page, secrets) {
  const storage = await page.evaluate(`(async () => ({ local: Object.entries(localStorage), session: Object.entries(sessionStorage),
    databases: await indexedDB.databases(), caches: await caches.keys(), url: location.href,
    history: history.state, name: window.name }))()`)
  assert.ok(page.browserContextId, 'storage must be inspected in the actual isolated browser context')
  const cookies = await page.cdp.send('Storage.getCookies', { browserContextId: page.browserContextId })
  const serialized = JSON.stringify({ storage, cookies })
  assert.ok(!secrets.some((secret) => serialized.includes(secret)), 'no synthetic secret may persist in browser storage, history or cookies')
  assert.ok(!/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.test(serialized), 'no JWT in browser storage')
  assert.equal(storage.databases.length, 0, 'no credential database')
  assert.equal(storage.caches.length, 0, 'no credential response cache')
  assert.equal(cookies.cookies.length, 0, 'synthetic auth must not become cookie auth')
  return { tokenPersisted: false, cookies: 0, indexedDatabases: 0, cacheStorage: 0 }
}

async function restrictedSession(page, fixtures, context, etag) {
  await authenticate(page, fixtures, true)
  await go(page, 'buckets')
  await page.wait(`document.body.textContent.includes('管理入口暂不可用')`, 'restricted direct-route management explanation')
  const navigation = await page.evaluate(`(() => { const nav = document.querySelector('nav[aria-label="主导航"]'); return { exists: Boolean(nav), text: nav?.innerText ?? '' } })()`)
  assert.equal(navigation.exists, true, 'real primary navigation must be mounted')
  assert.doesNotMatch(navigation.text, /存储桶|部门与成员|运行运维|管理/)
  await browserRequest(page, '/v1/buckets/default/config', { token: fixtures.restricted, status: 403 })
  await browserRequest(page, '/v1/admin/tenants', { token: fixtures.restricted, status: 403 })
  await page.evaluate(`location.hash = ${q(context)}; true`)
  await waitRow(page)
  const after = page.exchanges.length
  await confirmClick(page, '删除', key, `软删除 ${key}？`)
  await page.response(after, 'DELETE', writePath, 403)
  await page.wait(`document.body.textContent.includes('denied') || document.body.textContent.includes('forbidden') || document.body.textContent.includes('拒绝')`, 'visible delete denial')
  await waitRow(page)
  const content = await browserRequest(page, readPath, { token: fixtures.restricted })
  exactBytes(content.body, Buffer.from(sampleText), 'denied owner/write delete preserves bytes')
  assert.equal(content.headers.etag.replaceAll('"', ''), etag.replaceAll('"', ''))
  return { managementDenied: [403, 403], ownerAndWriteDoNotGrantDelete: 403, objectUnchanged: true }
}

async function reloadLosesAuthentication(page) {
  await page.send('Page.reload', { ignoreCache: true })
  await page.wait(`Array.from(document.querySelectorAll('button')).some(el => el.textContent.trim() === '使用 Snaplink 登录') && !document.querySelector('.shell-toolbar')`, 'reload drops memory-only session')
  await browserRequest(page, '/v1/session', { status: 401 })
  return { reloadRequiresLogin: true, anonymousSessionStatus: 401, realOIDCValidated: false }
}

function assertMutationCounts(page, share) {
  const count = (method, path) => page.exchanges.filter((item) => item.method === method && item.path === path).length
  assert.equal(count('PUT', writePath), 1)
  assert.equal(count('DELETE', writePath), 2, 'one allowed delete plus one denied delete, no retry')
  assert.equal(count('PUT', filePath), 0, 'no legacy upload fallback')
  assert.equal(count('DELETE', filePath), 0, 'no legacy delete fallback')
  assert.equal(count('POST', filePath + '/restore'), 1)
  assert.equal(count('POST', '/v1/shares'), 1)
  assert.equal(count('DELETE', '/v1/shares/' + share.id), 1)
  return { upload: 1, softDelete: 1, deniedDelete: 1, restore: 1, shareCreate: 1, shareRevoke: 1 }
}

export async function runBusinessFlow(page, fixtures, root, secrets, step) {
  await step('synthetic-authentication-not-OIDC', () => authenticate(page, fixtures))
  const uploaded = await step('UI-upload-preview-contextual-return', () => uploadAndPreview(page, root))
  await step('UI-download-real-response-and-saved-bytes', () => downloadFile(page, root))
  const share = await step('UI-create-protected-share-no-automatic-read', () => createShare(page, fixtures, secrets))
  await step('explicit-protected-share-HEAD-preview-download-use-counts', () => protectedShare(page, fixtures, share))
  await step('UI-share-revocation-real-content-denial', () => revokeShare(page, fixtures, share))
  await step('UI-soft-delete-recycle-detail-restore-context', () => deleteAndRestore(page, fixtures, uploaded.context))
  await step('privileged-storage-no-token-persistence', () => inspectBrowserStorage(page, secrets))
  await step('restricted-owner-writer-management-and-delete-denial', () => restrictedSession(page, fixtures, uploaded.context, uploaded.etag))
  await step('restricted-storage-no-token-persistence', () => inspectBrowserStorage(page, secrets))
  await step('reload-discards-authentication', () => reloadLosesAuthentication(page))
  await step('exact-mutation-counts-no-replay', () => assertMutationCounts(page, share))
  page.assertClean()
}
