import type { RepositoryOverviewEntry, RuleIdentity } from './api/client'
import { setAside } from './repository-state'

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

/** Whether no policy requires anything of a repository that is not set aside, now or on an announced date. */
export const nothingRequired = (entry: RepositoryOverviewEntry) =>
  setAside(entry) === undefined &&
  entry.policy == null &&
  entry.policy_next == null

/** The required Rule Sets a repository does not meet today; a waived one counts as excused. */
export function unmetReasons({ policy }: RepositoryOverviewEntry) {
  return (policy?.reasons ?? []).filter(({ outcome }) => outcome !== 'waived')
}

export const unmetSetKeys = (entry: RepositoryOverviewEntry) =>
  unmetReasons(entry).map(({ set }) => setKey(set))
