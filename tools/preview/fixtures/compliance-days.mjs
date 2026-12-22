import { requiredSetFixtures } from './policies.mjs'
import { stateOf, unmetOutcomes } from './repository-states.mjs'

const day = 86_400_000

export const seededStatuses = [
  'current',
  'current',
  'current',
  'pending',
  'overdue',
  'unknown',
  'never_integrated',
]
const seededOutcomes = [
  'met',
  'met',
  'met',
  'failing',
  'outdated',
  'missing',
  'no_evidence',
  'waived',
]
const checkedStatuses = new Set(['current', 'pending', 'overdue'])

function emptyDay(date) {
  return {
    date,
    without_history: 0,
    statuses: {
      never_integrated: 0,
      unknown: 0,
      current: 0,
      pending: 0,
      overdue: 0,
    },
    verdicts: { pass: 0, fail: 0, error: 0 },
    outcomes: {
      met: 0,
      failing: 0,
      outdated: 0,
      missing: 0,
      no_evidence: 0,
      waived: 0,
    },
    monitoring: { lenient: 0, ignored: 0 },
    states: { in_order: 0, to_fix: 0, not_checked: 0, exempt: 0 },
  }
}

/** The outcomes of the Rule Sets the policy requires of an overview entry today: none without a policy. */
function requiredOutcomes(entry, onlySet) {
  if (!entry.policy) {
    return []
  }
  const sets =
    requiredSetFixtures[entry.repository] ??
    entry.policy.reasons.map(({ set, outcome }) => ({ set, outcome }))
  const outcomes = sets
    .filter(
      ({ set, outcome }) => outcome && (!onlySet || set.id === onlySet.id),
    )
    .map(({ outcome }) => outcome)
  return outcomes.length === 0 && entry.policy.outcome === 'met' && !onlySet
    ? ['met']
    : outcomes
}

/** The monitoring mode at the end of a day: the setting of the overview entry from the day it was made, Full before. */
function monitoringOn(entry, date) {
  return entry && (entry.monitoring_set_at ?? '').slice(0, 10) <= date
    ? entry.monitoring
    : 'full'
}

/**
 * What the compliance report counts of a scope per day. Today follows from the overview entries in
 * scope; a past day is seeded, each repository changing about once a week, and derives its state the
 * same way, so that every day agrees with itself.
 */
export function createComplianceDays({ historyStart, hash, today }) {
  const todayRecorded = (entry, scope) => ({
    status: entry.state,
    verdict: entry.latest_check?.overall.toLowerCase() ?? null,
    setOutcomes: requiredOutcomes(entry, scope.set),
  })

  /** A seeded past day; a repository without a policy records no outcome. */
  function pastRecorded(date, repository, entry, scope) {
    const week = Math.floor((Date.parse(date) - Date.parse(today())) / day / 7)
    const seed = hash(repository)
    const status = seededStatuses[(seed + week) % seededStatuses.length]
    const policy = entry ? entry.policy !== null : true
    return {
      status,
      verdict: checkedStatuses.has(status)
        ? ['fail', 'pass', 'pass', 'pass', 'pass'][seed % 5]
        : null,
      setOutcomes: policy
        ? Array.from(
            { length: scope.set ? 1 : 2 },
            (_, set) =>
              seededOutcomes[(seed + set * 3 + week) % seededOutcomes.length],
          )
        : [],
    }
  }

  /** What one repository records on a day, null before its history. */
  function repositoryDay(date, repository, scope) {
    const time = Date.parse(date)
    if (time + day <= historyStart(repository)) {
      return null
    }
    const entry = scope.entries.get(repository)
    const monitoring = monitoringOn(entry, date)
    const recorded =
      entry && (scope.unchanged || date === today())
        ? todayRecorded(entry, scope)
        : pastRecorded(date, repository, entry, scope)
    const unmet = recorded.setOutcomes.some((outcome) =>
      unmetOutcomes.has(outcome),
    )
    return {
      ...recorded,
      monitoring,
      state: stateOf({ ...recorded, unmet, monitoring }),
    }
  }

  /** The counts of one day. */
  function complianceDay(date, repositories, scope) {
    const entry = emptyDay(date)
    for (const repository of repositories) {
      const recorded = repositoryDay(date, repository, scope)
      if (recorded === null) {
        entry.without_history += 1
        continue
      }
      const { status, verdict, setOutcomes, monitoring, state } = recorded
      entry.statuses[status] += 1
      if (verdict) {
        entry.verdicts[verdict] += 1
      }
      // The ledger leaves out the Rule Sets of an ignored repository, except for a policy or Rule Set scope.
      if (scope.partial || monitoring !== 'ignored') {
        for (const outcome of setOutcomes) {
          entry.outcomes[outcome] += 1
        }
      }
      if (monitoring !== 'full') {
        entry.monitoring[monitoring] += 1
      }
      entry.states[state] += 1
    }
    return entry
  }

  return { repositoryDay, complianceDay }
}
