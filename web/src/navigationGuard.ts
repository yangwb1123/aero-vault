export interface EditNavigationState { dirty: boolean; pending: boolean }
type Guard = () => EditNavigationState
const guards = new Set<Guard>()
let approvalDepth = 0

function currentRisk(): EditNavigationState {
  const states = [...guards].map((guard) => guard())
  return { dirty: states.some((state) => state.dirty), pending: states.some((state) => state.pending) }
}

function beforeUnload(event: BeforeUnloadEvent): void {
  const risk = currentRisk()
  if (!risk.dirty && !risk.pending) return
  event.preventDefault()
  event.returnValue = ''
}

export function registerNavigationGuard(guard: Guard): () => void {
  if (!guards.size) window.addEventListener('beforeunload', beforeUnload)
  guards.add(guard)
  return () => {
    guards.delete(guard)
    if (!guards.size) window.removeEventListener('beforeunload', beforeUnload)
  }
}

/** Nested component and router navigation must ask only once for one action. */
export function runGuardedNavigation(action: () => void): boolean {
  const risk = currentRisk()
  if (!approvalDepth && (risk.dirty || risk.pending)) {
    const message = risk.pending
      ? '保存结果尚未确认。离开会丢弃本地编辑，已发送的请求仍可能生效。确定离开？'
      : '有尚未保存的修改。离开将丢弃本地编辑，确定离开？'
    if (!window.confirm(message)) return false
  }
  approvalDepth++
  try { action() } finally { approvalDepth-- }
  return true
}
