import { html, nothing, type TemplateResult } from 'lit'
import {
  report,
  type ComplianceReport,
  type ExemptionReport,
  type PolicyOutcome,
  type RepositoryOverviewEntry,
  type RequiredSet,
  type RuleIdentity,
  type ViolationReport,
} from '../api/client'
import { type ChartTone, type Interval, nextDay, utcDay } from '../charts'
import '../components/pb-interval-timeline'
import type { TimelineRow } from '../components/pb-interval-timeline'
import '../components/pb-period-control'
import { reportDateMarkup } from '../components/pb-date'
import { type PeriodDays, periodRange } from '../period'
import { keepTogether } from '../line-breaks'
import { compareText } from '../repository-health'
import { repositoryStateLabels } from '../repository-state'
import { latestChanges, type HistoryChange } from './repository-changes'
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

type DayStates = NonNullable<ComplianceReport['days'][number]['states']>

/** The state of the repository on a day, in the words and tones the four states have everywhere (REQ-0065). */
const stateParts: Record<keyof DayStates, [string, ChartTone]> = {
  in_order: [repositoryStateLabels['in-order'], 'passed'],
  to_fix: [repositoryStateLabels['to-fix'], 'failed'],
  not_checked: [repositoryStateLabels['not-checked'], 'not-run'],
  exempt: [repositoryStateLabels.exempt, 'muted'],
}

/** Why a repository was Not checked, from the status of the same day. */
const notCheckedReasons: Partial<
  Record<RepositoryOverviewEntry['state'], string>
> = {
  never_integrated: 'never set up',
  overdue: 'latest commit not checked for too long',
  unknown: 'repository list out of date or no commit observed',
}

/** Version too old, Not passed in full and Not adopted share one legend entry. */
const notMet = 'Not met'
const notMetOutcomes = new Set<PolicyOutcome>([
  'outdated',
  'failing',
  'missing',
])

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

type DayPart = (
  day: ComplianceReport['days'][number],
) => [string, ChartTone] | undefined

/** Consecutive recorded days of one part joined into one segment; the last one is open when it reaches today. */
function joinedDays(
  compliance: ComplianceReport,
  to: string,
  partOf: DayPart,
): Interval[] {
  const intervals: Interval[] = []
  for (const day of compliance.days) {
    const part = partOf(day)
    if (part === undefined) {
      continue
    }
    const [state, tone] = part
    const last = intervals.at(-1)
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
  return intervals
}

const checkingOf: DayPart = (day) => {
  const status = (
    Object.keys(checkingLabels) as RepositoryOverviewEntry['state'][]
  ).find((candidate) => day.statuses[candidate] > 0)
  return status === undefined ? undefined : checkingLabels[status]
}

const stateOf: DayPart = (day) => {
  const state = (Object.keys(stateParts) as (keyof DayStates)[]).find(
    (candidate) => (day.states?.[candidate] ?? 0) > 0,
  )
  if (state === undefined) {
    return
  }
  const [label, tone] = stateParts[state]
  const status = (
    Object.keys(notCheckedReasons) as RepositoryOverviewEntry['state'][]
  ).find((candidate) => day.statuses[candidate] > 0)
  const reason = status && notCheckedReasons[status]
  return state === 'not_checked' && reason
    ? [`${label}: ${reason}`, tone]
    : [label, tone]
}

/** Whether every day of the period carries the four states. */
const statesKnown = (compliance: ComplianceReport) =>
  compliance.days.every((day) => day.states !== undefined)

/** The state of each recorded day, or the checking of each day where the states are not available. */
function stateRow(compliance: ComplianceReport, to: string): TimelineRow {
  if (!statesKnown(compliance)) {
    return {
      key: 'checking',
      label: 'Checking',
      group: 'Checking',
      tall: true,
      intervals: joinedDays(compliance, to, checkingOf),
    }
  }
  return {
    key: 'state',
    label: 'State',
    group: 'State of the repository',
    tall: true,
    intervals: joinedDays(compliance, to, stateOf).map((interval) => ({
      ...interval,
      legend: interval.state.split(':')[0] ?? interval.state,
    })),
  }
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
      group: 'Each requirement',
      intervals: [],
    }
    const outcome = entry.outcome ?? 'failing'
    const [state, tone] = outcomeLabels[outcome]
    row.intervals.push({
      ...(notMetOutcomes.has(outcome) ? { legend: notMet } : {}),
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
    group: 'Monitoring',
    intervals: intervals.toSorted((a, b) => a.start.localeCompare(b.start)),
  }
}

/** Whether a monitoring interval starts or ends within the drawn days. */
const changesWithin = (row: TimelineRow, start: string, to: string) =>
  row.intervals.some(
    (interval) =>
      (interval.start >= start && interval.start <= to) ||
      (interval.end !== undefined &&
        interval.end > start &&
        interval.end <= to),
  )

/** The sentence for monitoring that held throughout the drawn days; nothing for Full. */
function monitoringThroughout(row: TimelineRow, start: string) {
  const held = row.intervals.find(
    (interval) =>
      interval.start <= start &&
      (interval.end === undefined || interval.end > start),
  )
  return held
    ? html`<p id="monitoring-throughout">Monitoring was ${held.state} throughout this period.</p>`
    : nothing
}

/** The days within the drawn period on which a stage of a requirement came into force. */
function stagesWithin(sets: readonly RequiredSet[], start: string, to: string) {
  return sets
    .flatMap(({ set, minimum }) =>
      minimum && minimum.date >= start && minimum.date <= to
        ? [{ set, version: minimum.version, date: minimum.date }]
        : [],
    )
    .sort(
      (a, b) => a.date.localeCompare(b.date) || compareText(a.set.id, b.set.id),
    )
}

/** The outcomes that hold now, for a history too young to draw. */
function currentOutcomes(reads: HistoryReads): TemplateResult {
  const open = reads.violations.violations.filter((entry) => entry.end === null)
  const checking = joinedDays(reads.compliance, reads.to, checkingOf).at(-1)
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

/** The changes of the drawn days: state and outcome intervals that began, stages and monitoring. */
function changesOf(
  reads: HistoryReads,
  rows: { state: TimelineRow; monitoring: TimelineRow },
  stages: ReturnType<typeof stagesWithin>,
  start: string,
): HistoryChange[] {
  const within = (day: string) => day > start && day <= reads.to
  const states =
    rows.state.key === 'state'
      ? rows.state.intervals.slice(1).map((interval) => ({
          date: interval.start,
          kind: 'state' as const,
          text: `State: ${interval.state}`,
        }))
      : []
  const outcomes = reads.violations.violations
    .filter((entry) => !entry.history_start && within(dayOf(entry.start)))
    .map((entry) => ({
      date: dayOf(entry.start),
      kind: 'outcome' as const,
      set: entry.set,
      text: outcomeLabels[entry.outcome ?? 'failing'][0],
    }))
  const stageChanges = stages.map(({ set, version, date }) => ({
    date,
    kind: 'stage' as const,
    set,
    text: `${version} required`,
  }))
  const monitoring = rows.monitoring.intervals.flatMap((interval) => [
    ...(within(interval.start)
      ? [
          {
            date: interval.start,
            kind: 'monitoring' as const,
            text: `Monitoring: ${interval.state}`,
          },
        ]
      : []),
    ...(interval.end !== undefined &&
    within(interval.end) &&
    !rows.monitoring.intervals.some((other) => other.start === interval.end)
      ? [
          {
            date: interval.end,
            kind: 'monitoring' as const,
            text: 'Monitoring: Full',
          },
        ]
      : []),
  ])
  return [...states, ...outcomes, ...stageChanges, ...monitoring]
}

/** The timeline of a repository for the period, or what can be said before it can be drawn. */
export function historyTimeline(
  reads: HistoryReads,
  marked: string | undefined,
  sets: readonly RequiredSet[],
): { timeline: TemplateResult; beside?: TemplateResult } {
  const since = reads.compliance.recorded_since ?? null
  if (since === null) {
    return {
      timeline: html`<p class="muted">Nothing is recorded for this repository yet.</p>`,
    }
  }
  const drawnFrom = addDays(since, youngDays - 1)
  if (drawnFrom > reads.to) {
    return {
      timeline: html`<p>History starts ${reportDateMarkup(since)}. The timeline appears
      from ${reportDateMarkup(drawnFrom)}; until then the current outcomes:</p>
      ${currentOutcomes(reads)}`,
    }
  }
  const start = [since, reads.from].toSorted().at(-1) ?? reads.from
  const state = stateRow(reads.compliance, reads.to)
  const monitoring = monitoringRow(reads.exemptions)
  const monitoringDrawn = changesWithin(monitoring, start, reads.to)
  const stages = stagesWithin(sets, start, reads.to)
  const rows = [
    state,
    ...requirementRows(reads.violations),
    ...(monitoringDrawn ? [monitoring] : []),
  ]
  return {
    timeline: html`<pb-interval-timeline label-heading="Row" .heading=${'How did the state, the requirements and monitoring change?'}
      .start=${start} .end=${reads.to} .rows=${rows} .marked=${marked}
      .markers=${stages.map((stage) => stage.date)}></pb-interval-timeline>
    ${
      state.key === 'state'
        ? nothing
        : html`<p id="states-unavailable">The states of the repository are not available for this period, so the first row shows its checking.</p>`
    }
    ${monitoringDrawn ? nothing : monitoringThroughout(monitoring, start)}
    ${
      stages.length > 0
        ? html`<p id="stage-marks">Thin dashed lines mark the days on which a stage came into force:
            ${stages.map(
              ({ set, version, date }, index) =>
                html`${index > 0 ? ', ' : ''}${set.id} ${keepTogether(version)} on ${reportDateMarkup(date)}`,
            )}.</p>`
        : nothing
    }`,
    beside: html`${latestChanges(changesOf(reads, { state, monitoring }, stages, start))}
    <p>History starts ${reportDateMarkup(since)}.</p>`,
  }
}
