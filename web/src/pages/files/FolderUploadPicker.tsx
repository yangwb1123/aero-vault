import * as React from 'react'
import { IrisButton } from '@iris-ui-kit/react'
import { MAX_UPLOAD_FILES } from './folderUploadSelection'

interface SelectionOwner { active: boolean }
interface FolderUploadPickerProps {
  disabled: boolean
  scopeToken: object
  onSelect(files: ArrayLike<File>): void
}

export function FolderUploadPicker({ disabled, scopeToken, onSelect }: FolderUploadPickerProps): React.ReactElement {
  const input = React.useRef<HTMLInputElement>(null)
  const inputID = React.useId()
  const helpID = React.useId()
  const owner = React.useMemo(() => ({ active: true }), [scopeToken])
  const currentOwner = React.useRef(owner)
  currentOwner.current = owner
  const opened = React.useRef<{ owner: SelectionOwner; select: FolderUploadPickerProps['onSelect'] }>()
  const [supported, setSupported] = React.useState(false)
  React.useLayoutEffect(() => {
    const element = input.current
    const available = Boolean(element && 'webkitdirectory' in element)
    if (available) element?.setAttribute('webkitdirectory', '')
    setSupported(available)
  }, [])
  React.useLayoutEffect(() => {
    owner.active = true
    return () => { owner.active = false }
  }, [owner])
  const owns = (candidate: SelectionOwner) => candidate.active && currentOwner.current === candidate
  const open = () => {
    if (disabled || !supported || !owns(owner) || !input.current) return
    opened.current = { owner, select: onSelect }
    input.current.click()
  }
  const change = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (!owns(owner)) return
    const element = event.currentTarget
    const selection = opened.current ?? { owner, select: onSelect }
    try {
      if (!disabled && supported && owns(owner) && owns(selection.owner)) selection.select(element.files ?? [])
    } finally {
      if (opened.current === selection) opened.current = undefined
      element.value = ''
    }
  }
  return <div className="folder-upload-picker">
    <input ref={input} id={inputID} type="file" multiple hidden disabled={disabled}
      aria-label="选择文件夹中的文件" aria-describedby={helpID} data-folder-upload-input="" onChange={change} />
    <IrisButton type="button" variant="outline" disabled={disabled || !supported} aria-controls={inputID}
      aria-describedby={helpID} onClick={open}>选择文件夹</IrisButton>
    <p id={helpID} className="muted upload-hint">
      {supported ? '保留所选顶层目录及其相对路径，只加入待上传队列。' : '当前浏览器不支持文件夹选择，请使用上方普通文件选择或拖拽。'}
      文件夹和普通文件合计最多 {MAX_UPLOAD_FILES} 个文件。空文件夹不会加入队列，也不会创建空目录。
    </p>
  </div>
}
