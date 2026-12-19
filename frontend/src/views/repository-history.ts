import { html, nothing, type TemplateResult } from 'lit'
import {
  report,
  type ComplianceReport,
  type ExemptionReport,
  type PolicyOutcome,
  type RepositoryOverviewEntry,
  type RuleIdentity,
  type ViolationReport,
} from '../api/client'
import { type ChartTone, type Interval, nextDay, utcDay } from '../charts'
import '../components/pb-interval-timeline'
import type { TimelineRow } from '../components/pb-interval-timeline'
import '../components/pb-period-control'
import { reportDateMarkup } from '../components/pb-date'
import { type PeriodDays, periodRange } from '../period'
import { compareText } from '../repository-health'
import { dayOf } from './report-format'
import { ruleSetPath } from './router'

/** Whether the latest commit of a repository was checked on a day, in the words of the overview trend. */
export const checkingLabels: Record<
  RepositoryOverviewEntry['state'],
  [string, ChartTone]
> = {
  current: ['Latest commit checked', 'passed'],
  pending: ['Check pending', 'neutral'],
  overdue: ['Not checked for too long', 'warning'],
  never_integrated: ['Never set up', 'not-run'],
  unknown: ['Unknown', 'not-run'],
}

/** The outcome of a requirement in the words of the cockpit. */
export const outcomeLabels: Record<PolicyOutcome, [string, ChartTone]> = {
  met: ['Met', 'passed'],
  waived: ['Waived', 'allowed'],
  outdated: ['Version too old', 'failed'],
  failing: ['Not passed in full', 'failed'],
  missing: ['Not adopted', 'failed'],
  no_evidence: ['No CI run', 'warning'],
}

const monitoringLabels = {
  lenient: ['Lenient', 'allowed'],
  ignored: ['Ignored', 'neutral'],
} as const satisfies Record<string, [string, ChartTone]>

/** A history younger than this many recorded days is listed instead of drawn. */
const youngDays = 7
const dayLength = 86_400_000

export interface HistoryReads {
  period: PeriodDays
  from: string
  to: string
  compliance: ComplianceReport
  violations: ViolationReport
  exemptions: ExemptionReport
}

/** The three reports of one repository for a period ending today, through the cache of the cockpit. */
export async function readHistory(
  repository: string,
  period: PeriodDays,
  today: string,
  signal: AbortSignal,
): Promise<HistoryReads> {
  const { from, to } = periodRange(period, today)
  const query = new URLSearchParams({ repository, from, to })
  const all = new URLSearchParams(query)
  all.set('outcomes', 'all')
  const [compliance, violations, exemptions] = await Promise.all([
    report('compliance', query, signal),
    report('violations', all, signal),
    report('exemptions', query, signal),
  ])
  return { period, from, to, compliance, violations, exemptions }
}

function addDays(date: string, days: number) {
  return new Date(utcDay(date).getTime() + days * dayLength)
    .toISOString()
    .slice(0, 10)
}

/** The status of each recorded day, consecutive days of one status joined into one segment. */
function checkingRow(compliance: ComplianceReport, to: string): TimelineRow {
  const intervals: Interval[] = []
  for (const day of compliance.days) {
    const status = (
      Object.keys(checkingLabels) as RepositoryOverviewEntry['state'][]
    ).find((candidate) => day.statuses[candidate] > 0)
    const last = intervals.at(-1)
    if (status === undefined) {
      continue
    }
    const [state, tone] = checkingLabels[status]
    if (last && last.state === state && last.end === day.date) {
      last.end = nextDay(day.date)
    } else {
      intervals.push({ start: day.date, end: nextDay(day.date), state, tone })
    }
  }
  const current = intervals.at(-1)
  if (current && current.end === nextDay(to)) {
    delete current.end
  }
  return { key: 'checking', label: 'Checking', intervals }
}

const setKey = ({ source, path, id }: RuleIdentity) =>
  JSON.stringify([source, path, id])

/** One row per requirement with the intervals of each outcome. */
function requirementRows(violations: ViolationReport): TimelineRow[] {
  const rows = new Map<string, TimelineRow & { intervals: Interval[] }>()
  for (const entry of violations.violations) {
    const key = setKey(entry.set)
    const row = rows.get(key) ?? {
      key,
      label: entry.set.id,
      href: ruleSetPath(entry.set),
      intervals: [],
    }
    const [state, tone] = outcomeLabels[entry.outcome ?? 'failing']
    row.intervals.push({
      start: dayOf(entry.start),
      ...(entry.end === null ? {} : { end: nextDay(dayOf(entry.end)) }),
      state,
      tone,
      ...(entry.history_start ? { startNote: 'or earlier' } : {}),
      ...(entry.next_outcome === 'not_required'
        ? { endNote: 'no longer required' }
        : {}),
    })
    rows.set(key, row)
  }
  return [...rows.values()]
    .map((row) => ({
      ...row,
      intervals: row.intervals.toSorted((a, b) =>
        a.start.localeCompare(b.start),
      ),
    }))
    .sort((a, b) => compareText(a.label, b.label))
}

function monitoringRow(exemptions: ExemptionReport): TimelineRow {
  const intervals = exemptions.exemptions.flatMap((entry): Interval[] => {
    if (entry.kind === 'waived') {
      return []
    }
    const [state, tone] = monitoringLabels[entry.kind]
    return [
      {
        start: dayOf(entry.start),
        ...(entry.end === null ? {} : { end: nextDay(dayOf(entry.end)) }),
        state,
        tone,
      },
    ]
  })
  return {
    key: 'monitoring',
    label: 'Monitoring',
    intervals: intervals.toSorted((a, b) => a.start.localeCompare(b.start)),
  }
}

/** The outcomes that hold now, for a history too young to draw. */
function currentOutcomes(reads: HistoryReads): TemplateResult {
  const open = reads.violations.violations.filter((entry) => entry.end === null)
  const checking = checkingRow(reads.compliance, reads.to).intervals.at(-1)
  return html`<ul class="current">
    ${checking ? html`<li>Checking: ${checking.state}</li>` : nothing}
    ${open
      .toSorted((a, b) => compareText(a.set.id, b.set.id))
      .map(
        (entry) =>
          html`<li>${entry.set.id}: ${outcomeLabels[entry.outcome ?? 'failing'][0]}</li>`,
      )}
  </ul>`
}

/** The timeline of a repository for the period, or what can be said before it can be drawn. */
export function historyTimeline(
  reads: HistoryReads,
  marked: string | undefined,
): TemplateResult {
  const since = reads.compliance.recorded_since ?? null
  if (since === null) {
    return html`<p class="muted">Nothing is recorded for this repository yet.</p>`
  }
  const drawnFrom = addDays(since, youngDays - 1)
  if (drawnFrom > reads.to) {
    return html`<p>History starts ${reportDateMarkup(since)}. The timeline appears
      from ${reportDateMarkup(drawnFrom)}; until then the current outcomes:</p>
      ${currentOutcomes(reads)}`
  }
  const start = [since, reads.from].toSorted().at(-1) ?? reads.from
  const rows = [
    checkingRow(reads.compliance, reads.to),
    ...requirementRows(reads.violations),
    monitoringRow(reads.exemptions),
  ]
  return html`<pb-interval-timeline label-heading="Row" .heading=${'How did checking, requirements and monitoring change?'}
      .start=${start} .end=${reads.to} .rows=${rows} .marked=${marked}></pb-interval-timeline>
    <p>History starts ${reportDateMarkup(since)}.</p>`
}

/** The earliest and latest day the date field offers. */
export function pastDayRange(reads: HistoryReads | undefined, today: string) {
  const since = reads?.compliance.recorded_since ?? null
  return since === null ? undefined : { min: since, max: addDays(today, -1) }
}
