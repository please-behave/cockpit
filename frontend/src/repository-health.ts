import { html, nothing, type TemplateResult } from 'lit'
import { counted, keepTogether } from './line-breaks'
import { dateMarkup } from './components/pb-date'
import './components/pb-relative-time'
import type { PolicyOutcome, RepositoryOverviewEntry } from './api/client'
import { findingOutcomes } from './repository-state'
import { currentDay } from './time-zone'
import { setKey } from './unmet-sets'

/** The words of an outcome that leaves a repository not ready for its next change, as the state reasons say them. */
const policyOutcomeLabels = {
  ...findingOutcomes,
  no_evidence: 'no evidence',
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

function hasPolicyFinding(entry: RepositoryOverviewEntry): boolean {
  return policyReasons(entry).length > 0
}

/** How far ahead a change that finds the repository unready is worth a hint, in days. */
export const hintWindowDays = 30

const daysUntil = (date: string, now: Date) =>
  (Date.parse(date) - Date.parse(currentDay(now))) / 86_400_000

interface PolicyHint {
  expiry: boolean
  date: string
  first: PolicyReason
  more: number
}

/**
 * A hint, no finding, at a stage or waiver expiry within 30 days that the repository is not ready for (why:DEC-0046).
 * The ledger reports only changes after the day of its read.
 */
function policyHint(
  entry: RepositoryOverviewEntry,
  now: Date,
): PolicyHint | undefined {
  const next = entry.policy_next
  if (!next || next.outcome === 'met' || next.outcome === 'waived') {
    return undefined
  }
  const days = daysUntil(next.date, now)
  const [first, ...more] = unwaived(next.reasons)
  if (first === undefined || days < 0 || days > hintWindowDays) {
    return undefined
  }
  const expiry = (entry.policy?.reasons ?? []).some(
    ({ outcome, expires }) => outcome === 'waived' && expires === next.date,
  )
  return { expiry, date: next.date, first, more: more.length }
}

/** A sentence around a calendar date, in which the date shows in full. */
function dated(before: string, date: string, after: string): TemplateResult {
  return html`${keepTogether(before)} ${dateMarkup(date)}${keepTogether(after)}`
}

const unmetWords = (outcome: PolicyOutcome) =>
  outcome === 'met' ? outcome : policyOutcomeLabels[outcome]

/** The first unmet Rule Set with its outcome and the number of the others, as a hint words them. */
export function unmetText(
  first: { set: { id: string }; outcome: PolicyOutcome },
  more: number,
): string {
  return `${first.set.id} ${unmetWords(first.outcome)}${more > 0 ? ` and ${counted(more, 'more')}` : ''}`
}

function hintSentence(
  { expiry, date, first, more }: PolicyHint,
  end: string,
): TemplateResult {
  const rest = `: ${unmetText(first, more)}${end}`
  return dated(expiry ? 'Waiver expires' : 'Stage takes effect', date, rest)
}

/**
 * The hint at the next change of a repository's requirements, as one sentence; undefined when a
 * requirement is not met now or no change within 30 days finds the repository unready.
 */
export function upcomingChangeHint(
  entry: RepositoryOverviewEntry,
  now: Date,
): TemplateResult | undefined {
  const hint = policyHint(entry, now)
  if (hasPolicyFinding(entry) || hint === undefined) {
    return
  }
  return hintSentence(hint, '.')
}

/** The hint of a waiver that ends within 30 days for a repository that is not ready, without a full stop, for a table cell. */
export function waiverExpiryHint(
  entry: RepositoryOverviewEntry,
  now: Date,
): TemplateResult | undefined {
  const hint = policyHint(entry, now)
  if (hasPolicyFinding(entry) || hint === undefined || !hint.expiry) {
    return
  }
  return hintSentence(hint, '')
}

/** The waived Rule Sets that end, the one that ends first leading. */
function endingWaivers(entry: RepositoryOverviewEntry) {
  return (entry.policy?.reasons ?? [])
    .flatMap(({ outcome, set, expires, reason = '' }) =>
      outcome === 'waived' && expires !== undefined
        ? [{ set, expires, reason }]
        : [],
    )
    .sort(
      (left, right) =>
        compareText(left.expires, right.expires) ||
        compareText(left.set.id, right.set.id),
    )
}

/** What a waiver excuses and until when, as muted text of an In order row: the Rule Set that ends first and the number of the others. */
export function waiverNote(
  entry: RepositoryOverviewEntry,
): TemplateResult | undefined {
  const [first, ...more] = endingWaivers(entry)
  if (first === undefined) {
    return
  }
  const rest = more.length > 0 ? ` and ${counted(more.length, 'more')}` : ''
  return html`${keepTogether(`Waived: ${first.set.id} until`)} ${dateMarkup(first.expires)}${rest}`
}

export const hasWaiver = (entry: RepositoryOverviewEntry) =>
  !entry.archived && endingWaivers(entry).length > 0

/** A text that ends like a sentence. */
export const asSentence = (text: string) =>
  /[.!?]$/u.test(text) ? text : `${text}.`

/** Whether the repository is ready for the end of a waiver, which the overview states for its next change only. */
function waiverReadiness(
  entry: RepositoryOverviewEntry,
  waiver: ReturnType<typeof endingWaivers>[number],
  now: Date,
) {
  const next = entry.policy_next
  if (next?.date !== waiver.expires) {
    return nothing
  }
  const open = unwaived(next.reasons).find(
    ({ set }) => setKey(set) === setKey(waiver.set),
  )
  if (open === undefined) {
    return ' Ready.'
  }
  const soon = daysUntil(next.date, now) <= hintWindowDays
  return html` <span class=${soon ? 'hint' : nothing}>Not ready: ${unmetWords(open.outcome)}.</span>`
}

/** Every waiver of a repository with its Rule Set, end and reason, the one that ends first leading. */
export function waiverList(
  entry: RepositoryOverviewEntry,
  now: Date,
): TemplateResult {
  return html`${endingWaivers(entry).map(
    (waiver) =>
      html`<div>${keepTogether(`${waiver.set.id} until`)} ${dateMarkup(waiver.expires)}: ${asSentence(waiver.reason)}${waiverReadiness(entry, waiver, now)}</div>`,
  )}`
}

/** Since when the latest commit of an In order row has no CI run; undefined when it has one. */
export function waitingNote({
  pending_since: since,
}: RepositoryOverviewEntry): TemplateResult | undefined {
  return since
    ? html`Latest commit waits for a CI run · since <pb-relative-time .value=${since}></pb-relative-time>`
    : undefined
}

/** The health values that addresses of earlier releases name in their list filters. */
export type DashboardHealth =
  | 'passed'
  | 'warning'
  | 'failed'
  | 'not-run'
  | 'exception'

export const monitoringLabels = {
  full: 'Full',
  lenient: 'Lenient',
  ignored: 'Ignored',
} satisfies Record<RepositoryOverviewEntry['monitoring'], string>

/** What each monitoring mode does to the state of a repository. */
export const monitoringExplanations = {
  full: 'Every finding counts.',
  lenient:
    'An unchecked latest commit is no finding; unmet requirements and failed runs still count.',
  ignored: 'The repository is exempt and the Overview does not count it.',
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
