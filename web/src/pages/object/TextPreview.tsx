import * as React from 'react'
import { IrisButton, IrisInput } from '@iris-ui-kit/react'
import { findPreviewMatches, PREVIEW_MATCH_LIMIT, type PreviewMatch } from './previewMatches'

interface SearchOwner { active: boolean }
interface SearchState { owner: SearchOwner; query: string; index: number }

function usePreviewSearch(text: string, scopeToken: object) {
  const owner = React.useMemo(() => ({ active: true }), [scopeToken, text])
  const currentOwner = React.useRef(owner)
  currentOwner.current = owner
  const [state, setState] = React.useState<SearchState>({ owner, query: '', index: 0 })
  const current = state.owner === owner ? state : { owner, query: '', index: 0 }
  const result = React.useMemo(() => findPreviewMatches(text, current.query), [text, current.query])
  const index = result.matches.length ? current.index % result.matches.length : 0
  const owns = () => owner.active && currentOwner.current === owner
  React.useLayoutEffect(() => {
    owner.active = true
    setState({ owner, query: '', index: 0 })
    return () => { owner.active = false }
  }, [owner])
  const change = (query: string) => {
    if (owns()) setState((previous) => owns() ? { owner, query, index: 0 } : previous)
  }
  const move = (direction: -1 | 1) => {
    const count = result.matches.length
    if (!owns() || !count) return
    setState((previous) => owns() && previous.owner === owner
      ? { ...previous, index: (previous.index + direction + count) % count } : previous)
  }
  return { ...result, query: current.query, index, owner, owns, change, move }
}

function markedText(text: string, matches: readonly PreviewMatch[], active: number, activeMark: React.RefObject<HTMLElement>): React.ReactNode[] {
  const nodes: React.ReactNode[] = []
  let cursor = 0
  matches.forEach((match, index) => {
    nodes.push(text.slice(cursor, match.start))
    nodes.push(<mark key={match.start} data-preview-match="" data-active={index === active ? 'true' : 'false'}
      aria-current={index === active ? 'true' : undefined} ref={index === active ? activeMark : undefined}>
      {text.slice(match.start, match.end)}
    </mark>)
    cursor = match.end
  })
  nodes.push(text.slice(cursor))
  return nodes
}

function searchStatus(query: string, count: number, index: number, hasMore: boolean): string {
  if (!query) return '输入文字，在已加载的预览片段内查找。'
  if (!count) return '已加载预览中没有匹配。'
  return `第 ${index + 1} / ${count} 处已显示匹配。${hasMore ? `还有更多匹配，仅显示前 ${PREVIEW_MATCH_LIMIT} 处。` : ''}`
}

export function TextPreview({ text, partial, scopeToken }: { text: string; partial: boolean; scopeToken: object }): React.ReactElement {
  const search = usePreviewSearch(text, scopeToken)
  const activeMark = React.useRef<HTMLElement>(null)
  const inputID = React.useId()
  React.useEffect(() => {
    if (search.owns()) activeMark.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [search.owner, search.query, search.index])
  return <div className="text-preview">
    <div className="text-preview-tools">
      <div className="text-preview-field"><label htmlFor={inputID}>在已加载预览中查找</label>
        <IrisInput id={inputID} aria-label="在已加载预览中查找" value={search.query} onChange={(event) => search.change(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === 'Enter') { event.preventDefault(); search.move(event.shiftKey ? -1 : 1) }
          }} />
      </div>
      <div className="text-preview-actions">
        <IrisButton size="sm" variant="outline" disabled={!search.matches.length} onClick={() => search.move(-1)}>上一处</IrisButton>
        <IrisButton size="sm" variant="outline" disabled={!search.matches.length} onClick={() => search.move(1)}>下一处</IrisButton>
        <IrisButton size="sm" variant="ghost" disabled={!search.query} onClick={() => search.change('')}>清空查找</IrisButton>
      </div>
    </div>
    <p className="text-preview-summary">仅查找当前已加载的文本，不读取其他内容。{partial ? '此预览仅包含文件片段。' : ''}</p>
    <p className="text-preview-summary" role="status" aria-live="polite">{searchStatus(search.query, search.matches.length, search.index, search.hasMore)}</p>
    <pre className="object-preview-text">{text ? markedText(text, search.matches, search.index, activeMark) : '（空文件）'}</pre>
  </div>
}
