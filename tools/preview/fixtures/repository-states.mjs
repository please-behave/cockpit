import { history } from './attestations.mjs'
import { compare, now } from './base.mjs'
import { repositoryOverview } from './repositories.mjs'

export const unmetOutcomes = new Set(['failing', 'missing', 'outdated'])

/**
 * The state a repository records at the end of a day, in the order of the cockpit's derivation
 * (REQ-0065): from the day's status, the verdict of its check, whether a required Rule Set is not met,
 * and its monitoring mode. Only Ignored is Exempt; an unchecked head under Lenient is no finding.
 */
export function stateOf({ status, verdict, unmet, monitoring }) {
  if (monitoring === 'ignored') {
    return 'exempt'
  }
  if (unmet || verdict === 'fail' || verdict === 'error') {
    return 'to_fix'
  }
  if (['never_integrated', 'unknown'].includes(status)) {
    return 'not_checked'
  }
  if (status === 'overdue') {
    return monitoring === 'lenient' ? 'in_order' : 'not_checked'
  }
  return 'in_order'
}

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
        from: repositoryDay(from, repository, scope)?.state ?? null,
        to: repositoryDay(to, repository, scope)?.state ?? null,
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
  const today = new Date(now).toISOString().slice(0, 10)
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
