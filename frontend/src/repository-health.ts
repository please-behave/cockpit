import type { RepositoryOverviewEntry } from './api/client'
import type { IconName } from './components/icons'

export type RepositoryHealth = 'passed' | 'warning' | 'failed' | 'not-run'

export function repositoryHealth(
  entry: RepositoryOverviewEntry,
): RepositoryHealth {
  if (entry.state === 'unknown') {
    return 'not-run'
  }
  if (
    entry.state === 'never_integrated' ||
    entry.latest_check?.overall === 'FAIL' ||
    entry.latest_check?.overall === 'ERROR'
  ) {
    return 'failed'
  }
  if (entry.state === 'overdue') {
    return entry.overdue_step === entry.overdue_steps ? 'failed' : 'warning'
  }
  return 'passed'
}

/** Health as the dashboard aggregates it: a lenient repository's head without direct evidence is no finding. */
export function dashboardHealth(
  entry: RepositoryOverviewEntry,
): RepositoryHealth {
  const lacksEvidence = entry.state === 'pending' || entry.state === 'overdue'
  const reportedFailure =
    entry.latest_check?.overall === 'FAIL' ||
    entry.latest_check?.overall === 'ERROR'
  return entry.monitoring === 'lenient' && lacksEvidence && !reportedFailure
    ? 'passed'
    : repositoryHealth(entry)
}

export const healthStatuses = {
  failed: { outcome: 'FAIL', icon: 'cross', rank: 0 },
  warning: { outcome: 'WARN', icon: 'warning', rank: 1 },
  'not-run': { outcome: 'NOT_RUN', icon: 'circle', rank: 2 },
  passed: { outcome: 'PASS', icon: 'check', rank: 3 },
} satisfies Record<
  RepositoryHealth,
  { outcome: string; icon: IconName; rank: number }
>

export const stateLabels = {
  current: 'Current',
  pending: 'Pending',
  overdue: 'Overdue',
  never_integrated: 'Never integrated',
  unknown: 'Unknown',
} satisfies Record<RepositoryOverviewEntry['state'], string>

export const stateExplanations = {
  current: 'The latest head has direct check evidence.',
  pending:
    'The latest head has no direct evidence yet and the grace period has not elapsed.',
  overdue:
    'The latest head has no direct evidence and the grace period has elapsed.',
  never_integrated: 'No attestation contains a check.',
  unknown:
    'No recent sync covers this repository, or no head has been observed.',
} satisfies Record<RepositoryOverviewEntry['state'], string>

export const monitoringLabels = {
  full: 'Monitored',
  lenient: 'Lenient',
  ignored: 'Ignored',
} satisfies Record<RepositoryOverviewEntry['monitoring'], string>

function compareCodePoints(left: string, right: string): number {
  const rightCharacters = right[Symbol.iterator]()
  for (const character of left) {
    const next = rightCharacters.next()
    if (next.done) {
      return 1
    }
    const difference =
      (character.codePointAt(0) ?? 0) - (next.value.codePointAt(0) ?? 0)
    if (difference) {
      return difference
    }
  }
  return rightCharacters.next().done ? 0 : -1
}

export function compareText(left: string, right: string): number {
  // Lower-case code points ignore case without a locale, so ordering stays deterministic across browsers.
  return (
    compareCodePoints(left.toLowerCase(), right.toLowerCase()) ||
    compareCodePoints(left, right)
  )
}

function compareByName(
  left: RepositoryOverviewEntry,
  right: RepositoryOverviewEntry,
): number {
  return (
    compareText(left.repository, right.repository) ||
    compareText(left.platform ?? '', right.platform ?? '')
  )
}

export function compareBySeverity(
  left: RepositoryOverviewEntry,
  right: RepositoryOverviewEntry,
): number {
  return (
    healthStatuses[dashboardHealth(left)].rank -
      healthStatuses[dashboardHealth(right)].rank || compareByName(left, right)
  )
}
