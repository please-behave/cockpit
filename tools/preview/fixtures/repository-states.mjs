import { history } from './attestations.mjs'
import { compare } from './base.mjs'
import { repositoryOverview } from './repositories.mjs'

export const unmetOutcomes = new Set(['failing', 'missing', 'outdated'])

/** The state of an overview entry in the order of the cockpit's derivation (REQ-0065), as the ledger counts it today. */
function currentState(entry) {
  if (entry.monitoring === 'ignored') {
    return 'exempt'
  }
  if (
    entry.policy?.reasons.some((reason) => unmetOutcomes.has(reason.outcome)) ||
    ['FAIL', 'ERROR'].includes(entry.latest_check?.overall)
  ) {
    return 'to_fix'
  }
  if (['never_integrated', 'unknown'].includes(entry.state)) {
    return 'not_checked'
  }
  if (entry.state === 'overdue') {
    return entry.monitoring === 'lenient' ? 'exempt' : 'not_checked'
  }
  return 'in_order'
}

const currentStates = new Map(
  repositoryOverview.repositories
    .filter((entry) => !entry.archived)
    .map((entry) => [entry.repository, currentState(entry)]),
)

/** The state of a past day from the seeded status and outcomes of that day. */
function pastState(repository, status, unmet) {
  if (repository.endsWith('policy-lenient') && status === 'overdue') {
    return 'exempt'
  }
  if (unmet) {
    return 'to_fix'
  }
  return ['overdue', 'unknown', 'never_integrated'].includes(status)
    ? 'not_checked'
    : 'in_order'
}

/** The state a repository records at the end of a day: today the one the overview derives. */
export const dayState = (repository, today, status, unmet) =>
  (today && currentStates.get(repository)) ||
  pastState(repository, status, unmet)

/**
 * The state changes read over the days of the compliance fixtures, so that its names add up to the
 * difference of their state counts. `repositoryDay` gives what a repository records on a day.
 */
export function createStateChanges(repositoryDay) {
  /** The repositories whose state differs between two days, in the order of the ledger: to fix first. */
  return function stateChanges(scope, { from, to }) {
    const changed = scope.repositories
      .map((repository) => ({
        repository,
        from: repositoryDay(from, repository, scope.set)?.state ?? null,
        to: repositoryDay(to, repository, scope.set)?.state ?? null,
      }))
      .filter((entry) => entry.from !== entry.to)
      .sort(
        (a, b) =>
          Number(b.to === 'to_fix') - Number(a.to === 'to_fix') ||
          compare(a.repository, b.repository),
      )
    const pairs = new Map()
    for (const entry of changed) {
      const key = `${entry.from} ${entry.to}`
      pairs.set(key, {
        from: entry.from,
        to: entry.to,
        repositories: (pairs.get(key)?.repositories ?? 0) + 1,
      })
    }
    return {
      repositories: scope.repositories.length,
      total: changed.length,
      transitions: [...pairs.values()].sort((a, b) =>
        compare(`${a.from} ${a.to}`, `${b.from} ${b.to}`),
      ),
      entries: changed.slice(0, 500),
    }
  }
}

const dayLength = 86_400_000

/**
 * The check attestation in force at the end of a day: today the latest check of the overview, for a
 * past day the newest run at the checkpoint check received before the day ended.
 */
function checkInForce(repository, date) {
  const today = new Date().toISOString().slice(0, 10)
  if (date === today) {
    return (
      repositoryOverview.repositories.find(
        (entry) => entry.repository.toLowerCase() === repository.toLowerCase(),
      )?.latest_check ?? null
    )
  }
  const end = Date.parse(date) + dayLength
  const run = history
    .filter(
      (entry) =>
        entry.repository.toLowerCase() === repository.toLowerCase() &&
        entry.execution_points.includes('check') &&
        Date.parse(entry.received_at) < end,
    )
    .sort(
      (a, b) => compare(b.received_at, a.received_at) || compare(b.id, a.id),
    )[0]
  return run
    ? {
        id: run.id,
        commit: run.commit,
        overall: run.overall,
        received_at: run.received_at,
      }
    : null
}

/** A point in time response with the check attestation in force, none before the history began. */
export function withCheckInForce(response, params) {
  if (response.status !== 200) {
    return response
  }
  const check = response.body.history
    ? checkInForce(params.get('repository'), params.get('date'))
    : null
  return { ...response, body: { ...response.body, check } }
}
