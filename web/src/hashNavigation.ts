import { runGuardedNavigation } from './navigationGuard'

const listeners = new Set<() => void>()
let acceptedHash = ''
let approvedHash: string | undefined
const notify = () => listeners.forEach((listener) => listener())

// App and Shell both observe the hash. A single listener decides whether a
// navigation is accepted before either observer can unmount the current editor.
function hashChanged(): void {
  const next = window.location.hash
  if (next !== acceptedHash && next !== approvedHash && !runGuardedNavigation(() => {})) {
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${acceptedHash}`)
    approvedHash = undefined
    return
  }
  acceptedHash = next
  approvedHash = undefined
  notify()
}

export function subscribeHash(listener: () => void, fallback: string): () => void {
  if (!window.location.hash) {
    window.history.replaceState(window.history.state, '', `#/${encodeURIComponent(fallback)}`)
    acceptedHash = window.location.hash
  }
  if (!listeners.size) {
    acceptedHash = window.location.hash
    window.addEventListener('hashchange', hashChanged)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      window.removeEventListener('hashchange', hashChanged)
      approvedHash = undefined
    }
  }
}

export function navigateHash(hash: string, replace = false): void {
  if (hash === window.location.hash) return
  runGuardedNavigation(() => {
    acceptedHash = window.location.hash
    if (replace) {
      window.history.replaceState(window.history.state, '', hash)
      acceptedHash = window.location.hash
      approvedHash = undefined
      notify()
    } else {
      approvedHash = hash
      window.location.hash = hash
    }
  })
}
