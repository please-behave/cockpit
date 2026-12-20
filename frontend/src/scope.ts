import { nothing } from 'lit'
import { AsyncDirective, directive } from 'lit/async-directive.js'
import type { RepositoryOverviewEntry } from './api/client'
import { ownerName } from './components/pb-short-name'

/** The repositories a page is read for, as the address states them. */
export interface Scope {
  /** One organization by name; absent for all organizations. */
  org?: string | undefined
  /** Whether only the viewer's repositories count; absent until the view decides the default. */
  mine?: boolean | undefined
}

/** The organization of an entry without an owner segment. */
export const noOrganization = '/'

export const scopeKeys = ['org', 'mine'] as const

const mineLevels = new Set(['push', 'maintain', 'admin'])

// The scope was kept in the browser under this key before it moved into the address.
try {
  window.localStorage.removeItem('cockpit-scope')
} catch {
  // Storage that cannot be reached holds no value either.
}

function readScope(search: string): Scope {
  const params = new URLSearchParams(search)
  const org = params.get('org')
  const mine = params.get('mine')
  return {
    ...(org ? { org } : {}),
    ...(mine === '1' || mine === '0' ? { mine: mine === '1' } : {}),
  }
}

/** Sets the parameters of the scope in a query, replacing those it had. */
export function scopeSearch(search: string, scope: Scope): string {
  const params = new URLSearchParams(search)
  for (const key of scopeKeys) {
    params.delete(key)
  }
  if (scope.org !== undefined) {
    params.set('org', scope.org)
  }
  if (scope.mine !== undefined) {
    params.set('mine', scope.mine ? '1' : '0')
  }
  const encoded = params.toString()
  return encoded ? `?${encoded}` : ''
}

/** The query without the parameters of the scope. */
export function withoutScope(search: string): string {
  return scopeSearch(search, {})
}

/** The scope of the current address. */
export function currentScope(): Scope {
  return readScope(window.location.search)
}

/** The organization of an entry, by the owner segment of its repository. */
export function organizationOf(
  entry: Pick<RepositoryOverviewEntry, 'repository'>,
) {
  return ownerName(entry.repository) || noOrganization
}

/** Whether the viewer has at least push access to the repository of the entry. */
export function isMine(
  entry: Partial<Pick<RepositoryOverviewEntry, 'viewer_permission'>>,
) {
  return (
    entry.viewer_permission !== undefined &&
    entry.viewer_permission !== null &&
    mineLevels.has(entry.viewer_permission)
  )
}

export function inScope(
  entry: Pick<RepositoryOverviewEntry, 'repository'> &
    Partial<Pick<RepositoryOverviewEntry, 'viewer_permission'>>,
  scope: Scope,
): boolean {
  return (
    (scope.org === undefined || organizationOf(entry) === scope.org) &&
    (!scope.mine || isMine(entry))
  )
}

/**
 * An administrator of an organization starts on all repositories; anyone else on theirs
 * when they are a real part of the overview.
 */
export function defaultMine(
  entries: readonly Pick<
    RepositoryOverviewEntry,
    'viewer_permission' | 'viewer_administers_owner'
  >[],
): boolean {
  if (entries.some((entry) => entry.viewer_administers_owner === true)) {
    return false
  }
  return entries.some(isMine) && entries.some((entry) => !isMine(entry))
}

/** The scope a view applies: the address, with the default where it names no `mine`. */
export function effectiveScope(
  entries: Parameters<typeof defaultMine>[0],
): Required<Pick<Scope, 'mine'>> & Scope {
  const scope = currentScope()
  return { ...scope, mine: scope.mine ?? defaultMine(entries) }
}

/** Whether a repository belongs to the scope of the address; one the overview does not hold counts as nobody's. */
export function repositoryInScope(
  overview: readonly RepositoryOverviewEntry[],
): (repository: string) => boolean {
  const scope = effectiveScope(overview)
  const known = new Map(overview.map((entry) => [entry.repository, entry]))
  return (repository) => inScope(known.get(repository) ?? { repository }, scope)
}

export interface ScopeChange {
  scope: Scope
  history: 'push' | 'replace'
}

/** Asks the application to write the scope into the address. */
export function requestScope(
  target: EventTarget,
  scope: Scope,
  history: ScopeChange['history'],
) {
  target.dispatchEvent(
    new CustomEvent<ScopeChange>('scope-change', {
      detail: { scope, history },
      bubbles: true,
      composed: true,
    }),
  )
}

/** Writes the default into an address that names no `mine`, without a history entry. */
export function applyDefaultScope(
  target: EventTarget,
  entries: Parameters<typeof defaultMine>[0],
) {
  const scope = currentScope()
  if (scope.mine === undefined) {
    requestScope(target, { ...scope, mine: defaultMine(entries) }, 'replace')
  }
}

/** Adds the scope of the current address to an internal path that does not name it itself. */
function scopedPath(path: string, scope = currentScope()): string {
  if (!path.startsWith('/') || path.startsWith('//')) {
    return path
  }
  const url = new URL(path, window.location.origin)
  const own = readScope(url.search)
  url.search = scopeSearch(url.search, { ...scope, ...own })
  return url.pathname + url.search + url.hash
}

const listeners = new Set<() => void>()
let known = window.location.search ? scopeSearch('', currentScope()) : ''

/** Tells the listeners when a navigation changed the scope of the address. */
export function addressChanged() {
  const next = scopeSearch('', currentScope())
  if (next === known) {
    return
  }
  known = next
  for (const listener of listeners) {
    listener()
  }
}

/** Calls the listener when the scope changes and returns the function that stops it. */
export function watchScope(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

class ScopedHref extends AsyncDirective {
  private path: string | undefined
  private unwatch: (() => void) | undefined

  render(path: string | undefined) {
    this.path = path
    this.watch()
    return path === undefined ? nothing : scopedPath(path)
  }

  private watch() {
    this.unwatch ??= watchScope(() => {
      if (this.path !== undefined) {
        this.setValue(scopedPath(this.path))
      }
    })
  }

  protected override disconnected() {
    this.unwatch?.()
    this.unwatch = undefined
  }

  protected override reconnected() {
    this.watch()
    if (this.path !== undefined) {
      this.setValue(scopedPath(this.path))
    }
  }
}

/** The `href` of an internal link: the path with the scope of the current address. */
export const scoped = directive(ScopedHref)
