import { useCallback, useSyncExternalStore } from 'react'

/**
 * Records a dispatcher has marked reviewed. Stored only in this browser (localStorage);
 * it is a personal working mark, not a shared incident workflow.
 */
const KEY = 'ccl-reviewed'
const listeners = new Set<() => void>()
let cache: Set<string> | null = null

function read(): Set<string> {
  if (cache) return cache
  try {
    cache = new Set(JSON.parse(localStorage.getItem(KEY) || '[]'))
  } catch {
    cache = new Set()
  }
  return cache
}

function write(next: Set<string>) {
  cache = next
  try {
    localStorage.setItem(KEY, JSON.stringify([...next].slice(-5000)))
  } catch {
    /* storage full or blocked: keep in memory */
  }
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useReviewed() {
  const set = useSyncExternalStore(subscribe, read, read)
  const toggle = useCallback((ts: string) => {
    const next = new Set(read())
    if (next.has(ts)) next.delete(ts)
    else next.add(ts)
    write(next)
  }, [])
  const clear = useCallback(() => write(new Set()), [])
  return { reviewed: set, toggle, clear }
}
