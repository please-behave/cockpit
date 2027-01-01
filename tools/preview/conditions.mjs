// The conditions that the ledger derives for an overview entry (CON-0014), for the fixtures of the
// preview and the tests only: the frontend reads them and derives none itself.
import { unmetOutcomes } from './fixtures/repository-states.mjs'

const notChecked = (reason, since) => ({ state: 'not_checked', reason, since })

/** The condition of an entry under one monitoring mode, first match wins. */
function condition(entry, mode) {
  const since = entry.since ?? null
  if (mode === 'ignored') {
    return { state: 'exempt', reason: 'ignored', since: null }
  }
  if (entry.policy?.reasons.some(({ outcome }) => unmetOutcomes.has(outcome))) {
    return {
      state: 'to_fix',
      reason: 'requirement',
      since: entry.policy.unmet_since ?? null,
    }
  }
  const overall = entry.latest_check?.overall
  if (overall === 'FAIL' || overall === 'ERROR') {
    return {
      state: 'to_fix',
      reason: `ci_${overall === 'FAIL' ? 'failed' : 'error'}`,
      since,
    }
  }
  if (entry.state === 'never_integrated') {
    return notChecked('never', since)
  }
  if (entry.state === 'unknown') {
    return notChecked(entry.head === null ? 'no_commit' : 'not_synced', since)
  }
  if (entry.state === 'overdue' && mode === 'full') {
    return notChecked('unchecked', since)
  }
  return { state: 'in_order', reason: null, since: null }
}

/** The entry with the conditions that agree with its other fields; one that is set aside has none. */
export function withConditions({ conditions: _, ...entry }) {
  if (entry.archived || entry.unverified || entry.deleted_at !== undefined) {
    return entry
  }
  return {
    ...entry,
    conditions: {
      full: condition(entry, 'full'),
      lenient: condition(entry, 'lenient'),
      ignored: condition(entry, 'ignored'),
    },
  }
}

/** A response as the ledger gives it: a successful overview carries the conditions of its entries. */
export function conditioned({ pathname }, response) {
  return pathname === '/v1/repositories/overview' && response?.status === 200
    ? {
        ...response,
        body: {
          ...response.body,
          repositories: response.body.repositories.map(withConditions),
        },
      }
    : response
}
