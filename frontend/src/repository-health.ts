import { html, type TemplateResult } from 'lit'
import { counted, keepTogether } from './line-breaks'
import { dateMarkup } from './components/pb-date'
import type { PolicyOutcome, RepositoryOverviewEntry } from './api/client'
import type { IconName } from './components/icons'

export type RepositoryHealth = 'passed' | 'warning' | 'failed' | 'not-run'

function reportsFailure(entry: RepositoryOverviewEntry): boolean {
  return (
    entry.latest_check?.overall === 'FAIL' ||
    entry.latest_check?.overall === 'ERROR'
  )
}

const policyOutcomeLabels = {
  no_evidence: 'no evidence',
  missing: 'missing',
  outdated: 'outdated',
  failing: 'failing',
  waived: 'waived',
} satisfies Record<Exclude<PolicyOutcome, 'met'>, string>

type PolicyReason = NonNullable<
  RepositoryOverviewEntry['policy']
>['reasons'][number]

function unwaived(reasons: readonly PolicyReason[]): PolicyReason[] {
  return reasons.filter(({ outcome }) => outcome !== 'waived')
}

/** The sets a stage in force requires and the repository does not meet, except waived ones; the ledger computes them. */
function policyReasons(entry: RepositoryOverviewEntry): PolicyReason[] {
  return unwaived(entry.policy?.reasons ?? [])
}

export function hasPolicyFinding(entry: RepositoryOverviewEntry): boolean {
  return policyReasons(entry).length > 0
}

function hasWaiver(entry: RepositoryOverviewEntry): boolean {
  return (entry.policy?.reasons ?? []).some(
    ({ outcome }) => outcome === 'waived',
  )
}

/** The first unmet set and its outcome, for example "Policy: security missing". */
export function policyFinding(entry: RepositoryOverviewEntry): string {
  const [first, ...more] = policyReasons(entry)
  if (first === undefined) {
    return ''
  }
  const text = `Policy: ${first.set.id} ${policyOutcomeLabels[first.outcome]}`
  return more.length > 0 ? `${text} and ${counted(more.length, 'more')}` : text
}

const hintWindowDays = 30

interface PolicyHint {
  expiry: boolean
  date: string
  first: PolicyReason
  more: number
}

/**
 * A hint, no finding, at a stage or waiver expiry within 30 days that the repository is not ready for (why:DEC-0046).
 * Dates are UTC days; the ledger reports only changes after the day of its read.
 */
function policyHint(
  entry: RepositoryOverviewEntry,
  now: Date,
): PolicyHint | undefined {
  const next = entry.policy_next
  if (!next || next.outcome === 'met' || next.outcome === 'waived') {
    return undefined
  }
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  )
  const days = (Date.parse(next.date) - today) / 86_400_000
  const [first, ...more] = unwaived(next.reasons)
  if (first === undefined || days < 0 || days > hintWindowDays) {
    return undefined
  }
  const expiry = (entry.policy?.reasons ?? []).some(
    ({ outcome, expires }) => outcome === 'waived' && expires === next.date,
  )
  return { expiry, date: next.date, first, more: more.length }
}

/** A sentence around a calendar date, in which the date shows relative to today. */
function dated(before: string, date: string, after: string): TemplateResult {
  return html`${keepTogether(before)} ${dateMarkup(date)}${keepTogether(after)}`
}

export type PolicyChipValue = 'not-met' | 'at-risk' | 'waived' | 'met' | 'none'

export const policyChipLabels = {
  'not-met': 'Not met',
  'at-risk': 'At risk',
  waived: 'Waived',
  met: 'Met',
  none: 'None',
} satisfies Record<PolicyChipValue, string>

/** Only a deviation from the default (Met and None) carries an icon. */
export const policyChipIcons = {
  'not-met': 'cross',
  'at-risk': 'warning',
  waived: 'sliders',
  met: undefined,
  none: undefined,
} satisfies Record<PolicyChipValue, IconName | undefined>

function waivers(entry: RepositoryOverviewEntry): PolicyReason[] {
  return (entry.policy?.reasons ?? []).filter(
    ({ outcome }) => outcome === 'waived',
  )
}

/** The value of the Policy chip, first match wins; the hint of at-risk is no finding. */
export function policyChipValue(
  entry: RepositoryOverviewEntry,
  now: Date,
): PolicyChipValue {
  if (hasPolicyFinding(entry)) {
    return 'not-met'
  }
  if (policyHint(entry, now) !== undefined) {
    return 'at-risk'
  }
  if (!entry.policy) {
    return 'none'
  }
  return hasWaiver(entry) ? 'waived' : 'met'
}

function hintDetail(hint: PolicyHint | undefined): TemplateResult {
  if (hint === undefined) {
    return html``
  }
  const { expiry, date, first, more } = hint
  const rest = `: ${first.set.id} ${policyOutcomeLabels[first.outcome]}${more > 0 ? ` and ${counted(more, 'more')}` : ''}.`
  return dated(expiry ? 'Waiver expires' : 'Stage takes effect', date, rest)
}

/** One sentence that explains the value of the Policy chip. */
export function policyChipDetail(
  entry: RepositoryOverviewEntry,
  now: Date,
): TemplateResult {
  const value = policyChipValue(entry, now)
  switch (value) {
    case 'not-met':
      return keepTogether(`${policyFinding(entry)}.`)
    case 'at-risk':
      return hintDetail(policyHint(entry, now))
    case 'waived': {
      const [earliest] = waivers(entry)
        .map(({ expires }) => expires)
        .filter((expires) => expires !== undefined)
        .sort(compareText)
      const count = waivers(entry).length
      const waived = `${counted(count, count === 1 ? 'Rule Set' : 'Rule Sets')} waived`
      return earliest
        ? dated(`${waived}, the earliest waiver expires`, earliest, '.')
        : keepTogether(`${waived}.`)
    }
    case 'met':
      return html`Every required Rule Set is met.`
    default: {
      const first = entry.policy_next?.date
      return first
        ? dated(
            'No policy stage is in force; the first stage takes effect',
            first,
            '.',
          )
        : html`No policy stage is in force.`
    }
  }
}

export const policyStates = {
  violates: 'Violates a stage in force',
  waived: 'Waived, no violation',
  meets: 'Meets all',
} as const

export type PolicyState = keyof typeof policyStates

/** Policy state for the repository list; a repository with no Rule Set in force has none. */
export function policyState(
  entry: RepositoryOverviewEntry,
): PolicyState | undefined {
  if (!entry.policy) {
    return undefined
  }
  if (hasPolicyFinding(entry)) {
    return 'violates'
  }
  return hasWaiver(entry) ? 'waived' : 'meets'
}

export function repositoryHealth(
  entry: RepositoryOverviewEntry,
): RepositoryHealth {
  if (entry.state === 'unknown') {
    return 'not-run'
  }
  if (
    entry.state === 'never_integrated' ||
    reportsFailure(entry) ||
    hasPolicyFinding(entry)
  ) {
    return 'failed'
  }
  if (entry.state === 'overdue') {
    return entry.overdue_step === entry.overdue_steps ? 'failed' : 'warning'
  }
  return 'passed'
}

/** The health groups that carry a count of their own on the dashboard. */
export const countedHealths: readonly RepositoryHealth[] = [
  'failed',
  'warning',
  'not-run',
  'passed',
]

/** An exception is a finding that lenient monitoring suppresses: the head is overdue and no verdict or policy reports a failure. */
export type DashboardHealth = RepositoryHealth | 'exception'

export function isException(entry: RepositoryOverviewEntry): boolean {
  return (
    entry.monitoring === 'lenient' &&
    entry.state === 'overdue' &&
    !reportsFailure(entry) &&
    !hasPolicyFinding(entry)
  )
}

/** Health as the dashboard aggregates it: a pending head is no finding in any mode, an exception is counted apart. */
export function dashboardHealth(
  entry: RepositoryOverviewEntry,
): DashboardHealth {
  return isException(entry) ? 'exception' : repositoryHealth(entry)
}

export const healthStatuses = {
  failed: { outcome: 'FAIL', icon: 'cross', rank: 0 },
  warning: { outcome: 'WARN', icon: 'warning', rank: 1 },
  'not-run': { outcome: 'NOT_RUN', icon: 'circle', rank: 2 },
  exception: { outcome: 'EXCEPTION', icon: 'sliders', rank: 3 },
  passed: { outcome: 'PASS', icon: 'check', rank: 4 },
} satisfies Record<
  DashboardHealth,
  { outcome: string; icon: IconName; rank: number }
>

/** What a lenient repository's suppressed finding says, for previews and the repository page. */
export function suppressedFinding(entry: RepositoryOverviewEntry): string {
  return `Suppressed finding: ${stateLabels.overdue} (step ${counted(entry.overdue_step, 'of')} ${entry.overdue_steps}).`
}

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

export const monitoringExplanations = {
  full: 'Every check and evidence rule applies.',
  lenient: 'A head without direct evidence is no finding.',
  ignored: 'The repository appears in no dashboard finding.',
} satisfies Record<RepositoryOverviewEntry['monitoring'], string>

/** Only a deviation from the default carries an icon. */
export const stateIcons = {
  current: undefined,
  pending: 'clock',
  overdue: 'clock',
  never_integrated: 'dash',
  unknown: 'question',
} satisfies Record<RepositoryOverviewEntry['state'], IconName | undefined>

export const monitoringIcons = {
  full: undefined,
  lenient: 'sliders',
  ignored: 'eye-off',
} satisfies Record<RepositoryOverviewEntry['monitoring'], IconName | undefined>

/** The reason for the derived health of REQ-0019, in the order the derivation decides it. */
export function healthExplanation(entry: RepositoryOverviewEntry): string {
  const health = repositoryHealth(entry)
  if (health === 'not-run') {
    return stateExplanations.unknown
  }
  if (health === 'failed') {
    if (entry.state === 'never_integrated') {
      return stateExplanations.never_integrated
    }
    if (reportsFailure(entry)) {
      return 'The latest check failed or reported an error.'
    }
    return hasPolicyFinding(entry)
      ? `${policyFinding(entry)}.`
      : `${stateExplanations.overdue} This is the last grace period step.`
  }
  if (health === 'warning') {
    return `${stateExplanations.overdue} Grace period step ${counted(entry.overdue_step, 'of')} ${entry.overdue_steps}.`
  }
  return entry.state === 'pending'
    ? stateExplanations.pending
    : 'The latest check passed.'
}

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
