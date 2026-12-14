import * as React from 'react'
import { IrisAlert, IrisButton, IrisCard, IrisInput, IrisTextarea } from '@iris-ui-kit/react'
import type { VaultClient } from '../../api/vault'
import { PageError, PageLoading } from '../../components/Page'
import { fieldsAreDirty, fieldsToRecord, readStringRecord, recordChanges, sameRecord, validateRecord,
  type RecordField, type RecordKind } from './recordFields'

export interface RecordEditState { dirty: boolean; pending: boolean }
interface EditorScope {
  client: VaultClient; objectKey: string; kind: RecordKind
  active: boolean; busy: boolean; revision: number; request: number; rowID: number
}
interface Confirmation { record: Record<string, string>; revision: number }
interface EditorState {
  scope: EditorScope
  baseline?: Record<string, string>
  fields: RecordField[]
  phase: 'loading' | 'ready' | 'saving' | 'reading' | 'uncertain'
  unverified: boolean
  confirmation?: Confirmation
  message?: { tone: 'success' | 'danger' | 'warning'; text: string }
  readError?: Error
}

const labelFor = (kind: RecordKind) => kind === 'tags' ? '标签' : '元数据'
const initialState = (scope: EditorScope): EditorState => ({ scope, fields: [], phase: 'loading', unverified: false })
const asError = (reason: unknown) => reason instanceof Error ? reason : new Error('读取失败。')

function readRecord(scope: EditorScope): Promise<Record<string, string>> {
  return (scope.kind === 'tags' ? scope.client.getTags(scope.objectKey) : scope.client.getMetadata(scope.objectKey))
    .then(readStringRecord)
}

function acceptedState(scope: EditorScope, record: Record<string, string>): EditorState {
  return { scope, baseline: record, fields: Object.entries(record).map(([key, value]) => ({ id: ++scope.rowID, key, value })),
    phase: 'ready', unverified: false }
}

function useRecordEditor(client: VaultClient, objectKey: string, kind: RecordKind) {
  const scope = React.useMemo<EditorScope>(() => ({ client, objectKey, kind,
    active: true, busy: false, revision: 0, request: 0, rowID: 0 }), [client, objectKey, kind])
  const [state, setState] = React.useState(() => initialState(scope))
  const current = state.scope === scope ? state : initialState(scope)
  const update = (change: (state: EditorState) => EditorState) => setState((previous) =>
    scope.active && previous.scope === scope ? change(previous) : previous)
  React.useLayoutEffect(() => {
    scope.active = true
    setState(initialState(scope))
    return () => { scope.active = false; scope.request += 1; scope.busy = false }
  }, [scope])
  React.useEffect(() => {
    const request = ++scope.request
    readRecord(scope).then((record) => {
      if (scope.active && scope.request === request) setState(acceptedState(scope, record))
    }, (reason: unknown) => {
      if (scope.active && scope.request === request) update((previous) => ({ ...previous, readError: asError(reason) }))
    })
  }, [scope])
  const dirty = fieldsAreDirty(current.fields, current.baseline)
  const pending = current.phase === 'saving' || current.unverified
  const locked = scope.busy || current.phase === 'uncertain' || current.phase === 'loading'
  const canDiscard = current.phase === 'ready' && dirty && !pending && !locked
  const edit = (fields: RecordField[]) => {
    if (!scope.active || scope.busy || current.unverified) return
    scope.revision += 1
    update((previous) => ({ ...previous, fields, confirmation: undefined, message: undefined }))
  }
  return { state: current, scope, update, dirty, pending, locked, edit, canDiscard,
    revision: scope.revision, request: scope.request }
}

type Editor = ReturnType<typeof useRecordEditor>

function isCurrentEditor({ scope, request, revision }: Editor): boolean {
  return scope.active && !scope.busy && scope.request === request && scope.revision === revision
}

async function reloadRecord(editor: Editor): Promise<void> {
  const { scope, state, update } = editor
  if (!scope.active || scope.busy) return
  const title = labelFor(scope.kind)
  if (editor.dirty && !window.confirm(`重新读取${title}会替换当前草稿，继续？`)) return
  scope.busy = true
  scope.revision += 1
  const request = ++scope.request
  const active = () => scope.active && scope.request === request
  update((previous) => ({ ...previous, phase: 'reading', confirmation: undefined, readError: undefined }))
  try {
    const record = await readRecord(scope)
    if (active()) update(() => ({ ...acceptedState(scope, record), message: { tone: 'success', text: `已重新读取${title}。` } }))
  } catch (reason) {
    if (active()) update((previous) => ({ ...previous, phase: state.unverified ? 'uncertain' : state.baseline ? 'ready' : 'loading',
      readError: state.baseline ? undefined : asError(reason), message: { tone: 'danger', text: `重新读取失败，当前草稿未替换。${asError(reason).message}` } }))
  } finally { if (active()) { scope.busy = false; update((previous) => ({ ...previous })) } }
}

function prepareRecord(editor: Editor): void {
  const { scope, state, update } = editor
  if (!isCurrentEditor(editor) || state.unverified || !editor.dirty) return
  try {
    const record = fieldsToRecord(state.fields)
    validateRecord(record, scope.kind)
    update((previous) => ({ ...previous, confirmation: { record: Object.freeze(record), revision: scope.revision }, message: undefined }))
  } catch (reason) {
    update((previous) => ({ ...previous, confirmation: undefined, message: { tone: 'danger', text: asError(reason).message } }))
  }
}

function cancelRecord(editor: Editor): void {
  if (!editor.scope.active || editor.scope.busy) return
  editor.scope.revision += 1
  editor.update((previous) => ({ ...previous, confirmation: undefined }))
}

function discardRecord(editor: Editor): void {
  const { scope, state: { baseline }, canDiscard, update } = editor
  if (!baseline || !canDiscard || !isCurrentEditor(editor)) return
  const title = labelFor(scope.kind)
  if (!window.confirm(`放弃尚未保存的${title}修改？编辑器将恢复到上次读取的内容。`) || !isCurrentEditor(editor)) return
  scope.revision += 1
  const restored = acceptedState(scope, baseline)
  update(() => ({ ...restored, message: { tone: 'success', text: `已放弃${title}修改，已恢复到上次读取的内容。` } }))
}

async function saveRecord(editor: Editor): Promise<void> {
  const { scope, state, update } = editor
  const confirmation = state.confirmation
  if (!isCurrentEditor(editor) || state.unverified || !confirmation || confirmation.revision !== scope.revision) return
  scope.busy = true
  const request = ++scope.request
  const active = () => scope.active && scope.request === request
  const title = labelFor(scope.kind)
  update((previous) => ({ ...previous, phase: 'saving', unverified: true, confirmation: undefined, message: undefined }))
  let submitted = false
  try {
    if (scope.kind === 'tags') await scope.client.putTags(scope.objectKey, confirmation.record)
    else await scope.client.putMetadata(scope.objectKey, confirmation.record)
    submitted = true
    if (!active()) return
    const record = await readRecord(scope)
    if (!active()) return
    update(() => ({ ...acceptedState(scope, record), message: sameRecord(record, confirmation.record)
      ? { tone: 'success', text: `${title}已提交，当前显示服务端重新读取的结果。` }
      : { tone: 'warning', text: `${title}已提交，但服务端最新结果与提交内容不同，请核对。` } }))
  } catch (reason) {
    if (active()) update((previous) => ({ ...previous, phase: 'uncertain', confirmation: undefined,
      message: { tone: 'warning', text: submitted ? `${title}已提交，但重新读取失败。请重新读取核对，当前不能再次提交。`
        : `${title}保存请求失败，服务端可能已生效。草稿已保留，请先重新读取核对。${asError(reason).message}` } }))
  } finally { if (active()) { scope.busy = false; update((previous) => ({ ...previous })) } }
}

export function RecordEditor({ client, objectKey, kind, onEditStateChange }: {
  client: VaultClient; objectKey: string; kind: RecordKind
  onEditStateChange?(state: RecordEditState): void
}): React.ReactElement {
  const editor = useRecordEditor(client, objectKey, kind)
  const { state, scope, dirty, pending, locked, edit } = editor
  const title = labelFor(kind)
  React.useLayoutEffect(() => { onEditStateChange?.({ dirty, pending }) }, [onEditStateChange, dirty, pending])
  return <IrisCard variant="outline" header={title}>
    <section className="record-editor" aria-label={`${title}编辑器`}>
      <p className="muted">保存会整组替换当前全部{title}，可能覆盖他人的修改。标签与元数据分别保存。</p>
      {!state.baseline ? state.readError ? <PageError error={state.readError} retry={() => void reloadRecord(editor)} /> : <PageLoading /> : <>
        <fieldset className="record-fields" disabled={locked}>
          <legend className="record-visually-hidden">{title}键值行</legend>
          {!state.fields.length ? <p className="muted">当前没有{title}键值，可添加新行。</p> : null}
          {state.fields.map((field, index) => <div className="record-field" key={field.id}>
            <label className="access-field"><span>键</span><IrisInput aria-label={`${title}键 ${index + 1}`} value={field.key}
              onChange={(event) => edit(state.fields.map((item) => item.id === field.id ? { ...item, key: event.target.value } : item))} /></label>
            <label className="access-field"><span>值</span><IrisTextarea rows={2} aria-label={`${title}值 ${index + 1}`} value={field.value}
              onChange={(event) => edit(state.fields.map((item) => item.id === field.id ? { ...item, value: event.target.value } : item))} /></label>
            <IrisButton variant="ghost" aria-label={`删除${title}行 ${index + 1}`} onClick={() => edit(state.fields.filter((item) => item.id !== field.id))}>删除此行</IrisButton>
          </div>)}
          <IrisButton variant="outline" onClick={() => edit([...state.fields, { id: ++scope.rowID, key: '', value: '' }])}>添加{title}键值</IrisButton>
        </fieldset>
        <div className="record-editor-actions">
          <IrisButton disabled={locked || !dirty} onClick={() => prepareRecord(editor)}>保存{title}</IrisButton>
          <IrisButton variant="ghost" disabled={!editor.canDiscard} onClick={() => discardRecord(editor)}>放弃{title}修改</IrisButton>
          <IrisButton variant="outline" disabled={scope.busy} onClick={() => void reloadRecord(editor)}>重新读取{title}</IrisButton>
        </div>
        {state.confirmation ? <RecordConfirmation title={title} baseline={state.baseline} value={state.confirmation.record}
          cancel={() => cancelRecord(editor)} save={() => void saveRecord(editor)} /> : null}
      </>}
      {state.message ? <div role="status" aria-live="polite"><IrisAlert tone={state.message.tone}>{state.message.text}</IrisAlert></div> : null}
      {pending ? <p className="muted">{scope.busy ? '正在提交或核对，请稍候。' : '保存结果待核对，请重新读取；当前草稿不能再次提交。'}</p> : null}
    </section>
  </IrisCard>
}

function RecordConfirmation({ title, baseline, value, cancel, save }: {
  title: string; baseline: Record<string, string>; value: Record<string, string>; cancel(): void; save(): void
}): React.ReactElement {
  const changes = recordChanges(baseline, value)
  return <div className="record-confirmation" role="region" aria-label={`${title}保存确认`}>
    <h3>确认替换{title}</h3>
    <p>新增 {changes.added.length} 项 · 修改 {changes.changed.length} 项 · 删除 {changes.removed.length} 项</p>
    {Object.keys(value).length === 0 ? <p className="record-clear-warning">本次将清空全部{title}用户键值。</p> : null}
    <ul>{(['added', 'changed', 'removed'] as const).flatMap((kind) => changes[kind].map((key) =>
      <RecordChange key={`${kind}:${key}`} kind={kind} name={key} before={baseline[key]} after={value[key]} />))}</ul>
    <p className="muted">确认后才会替换这一组键值；其他人的同时修改可能被覆盖。</p>
    <div className="record-editor-actions"><IrisButton onClick={save}>确认保存{title}</IrisButton>
      <IrisButton variant="outline" onClick={cancel}>取消保存{title}</IrisButton></div>
  </div>
}

function RecordChange({ kind, name, before, after }: {
  kind: 'added' | 'changed' | 'removed'; name: string; before?: string; after?: string
}): React.ReactElement {
  return <li className="record-change">
    <div><span>{kind === 'added' ? '新增' : kind === 'changed' ? '修改' : '删除'}</span><code>{name === '' ? '（空键）' : name}</code></div>
    <div className="record-change-values">
      {kind !== 'added' ? <RecordChangeValue label={kind === 'changed' ? '修改前' : '删除前'} value={before ?? ''} /> : null}
      {kind !== 'removed' ? <RecordChangeValue label={kind === 'changed' ? '修改后' : '新增值'} value={after ?? ''} /> : null}
    </div>
  </li>
}

function RecordChangeValue({ label, value }: { label: string; value: string }): React.ReactElement {
  return <div className="record-change-value"><span>{label}</span>
    <pre tabIndex={value.length > 160 ? 0 : undefined} aria-label={label.endsWith('值') ? label : `${label}值`}>
      {value === '' ? <em>（空值）</em> : value}
    </pre>
  </div>
}
