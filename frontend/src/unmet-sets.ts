import type { RepositoryOverviewEntry, RuleIdentity } from './api/client'

/** The identity of a Rule Set as the filter `unmet` of the repository list carries it. */
export const setKey = ({ source, path, id }: RuleIdentity) =>
  JSON.stringify([source, path, id])

export function parseSetKey(value: string): RuleIdentity | undefined {
  let parts: unknown
  try {
    parts = JSON.parse(value)
  } catch {
    return undefined
  }
  const [source, path, id] = Array.isArray(parts) ? parts : []
  return typeof source === 'string' &&
    typeof path === 'string' &&
    typeof id === 'string'
    ? { source, path, id }
    : undefined
}

/** The required Rule Sets a repository does not meet today; a waived one counts as excused. */
export function unmetReasons({ policy }: RepositoryOverviewEntry) {
  return (policy?.reasons ?? []).filter(({ outcome }) => outcome !== 'waived')
}

export const unmetSetKeys = (entry: RepositoryOverviewEntry) =>
  unmetReasons(entry).map(({ set }) => setKey(set))
