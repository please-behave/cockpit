import type { RepositoryOverviewEntry } from './api/client'

export type Scope = 'all' | 'mine'

const storageKey = 'cockpit-scope'
const mineLevels = new Set(['push', 'maintain', 'admin'])

/** Mine keeps the repositories the viewer may push to; All keeps every entry. */
export function inScope(
  entry: Partial<Pick<RepositoryOverviewEntry, 'viewer_permission'>>,
  scope: Scope,
): boolean {
  return (
    scope === 'all' ||
    (entry.viewer_permission !== undefined &&
      entry.viewer_permission !== null &&
      mineLevels.has(entry.viewer_permission))
  )
}

let unstored: Scope = 'all'
const listeners = new Set<() => void>()

/** The scope shared by the dashboard and the repository list. */
export function currentScope(): Scope {
  try {
    return window.localStorage.getItem(storageKey) === 'mine' ? 'mine' : 'all'
  } catch {
    return unstored
  }
}

export function chooseScope(scope: Scope) {
  unstored = scope
  try {
    if (scope === 'mine') {
      window.localStorage.setItem(storageKey, scope)
    } else {
      window.localStorage.removeItem(storageKey)
    }
  } catch {
    // The choice then applies to this page only.
  }
  for (const listener of listeners) {
    listener()
  }
}

/** Calls the listener when the scope changes and returns the function that stops it. */
export function watchScope(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
