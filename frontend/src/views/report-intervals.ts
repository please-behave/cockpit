import { html, nothing, type TemplateResult } from 'lit'
import type {
  Exemption,
  ExemptionReport,
  RuleIdentity,
  Violation,
  ViolationReport,
} from '../api/client'
import { type ChartTone, type Interval, nextDay } from '../charts'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-interval-timeline'
import type { TimelineRow } from '../components/pb-interval-timeline'
import { monitoringLabels } from '../repository-health'
import { countLabel, dayOf, durationOf, formatDuration } from './report-format'
import type { Period } from './report-request'
import { repositoryPath, ruleSetPath } from './router'
import { scoped } from '../scope'

/** The timeline stays readable with this many rows; the table and the export hold the rest. */
const timelineLimit = 25
/** The table shows this many rows; the export holds every entry, up to the ledger's unpaged answer. */
const tableLimit = 200

interface Timed {
  repository: string
  start: string
  end: string | null
}

function interval(entry: Timed, state: string, tone: ChartTone): Interval {
  return {
    start: dayOf(entry.start),
    ...(entry.end === null ? {} : { end: nextDay(dayOf(entry.end)) }),
    state,
    tone,
  }
}

/** One row per repository, in the order of the entries, for the first `timelineLimit` repositories. */
function timelineRows<T extends Timed>(
  entries: readonly T[],
  toInterval: (entry: T) => Interval,
): { rows: TimelineRow[]; repositories: number } {
  const rows = new Map<string, Interval[]>()
  for (const entry of entries) {
    const intervals = rows.get(entry.repository) ?? []
    intervals.push(toInterval(entry))
    rows.set(entry.repository, intervals)
  }
  return {
    repositories: rows.size,
    rows: [...rows].slice(0, timelineLimit).map(([repository, intervals]) => ({
      key: repository,
      label: repository,
      href: repositoryPath(repository),
      intervals,
    })),
  }
}

function repositoryLink(repository: string) {
  return html`<a data-route class="repository-reference" href=${scoped(repositoryPath(repository))}>${repository}</a>`
}

function setLink(set: RuleIdentity) {
  return html`<a data-route href=${scoped(ruleSetPath(set))}>${set.id}</a>`
}

function started(entry: Timed & { history_start?: boolean }) {
  return entry.history_start
    ? html`${reportDateMarkup(dayOf(entry.start))} <span class="muted">or earlier</span>`
    : reportDateMarkup(dayOf(entry.start))
}

function ended(entry: Timed) {
  return entry.end === null
    ? html`<span class="muted">Open</span>`
    : reportDateMarkup(dayOf(entry.end))
}

function limitNote(
  shown: { rows: number; repositories: number },
  total: { entries: number; repositories: number },
  noun: [string, string],
) {
  const notes: TemplateResult[] = []
  if (shown.repositories < total.repositories) {
    notes.push(
      html`The timeline shows ${countLabel(shown.repositories, 'repository', 'repositories')} of ${countLabel(total.repositories, 'repository', 'repositories')}.`,
    )
  }
  if (shown.rows < total.entries) {
    notes.push(
      html`The table shows ${shown.rows} of ${countLabel(total.entries, ...noun)}.`,
    )
  }
  return notes.length > 0
    ? html`<p class="limit" role="note">${notes.map((note) => html`${note} `)}The JSON export holds all of them.</p>`
    : nothing
}

const violationColumns: DataTableColumn[] = [
  { label: 'Repository', share: 28 },
  { label: 'Rule Set', share: 16 },
  { label: 'Started', share: 22 },
  { label: 'Ended', share: 18 },
  { label: 'Duration', share: 16, sorted: 'descending' },
]

/** Violations by duration, the longest first; an open violation lasts until now. */
function violationsByDuration(
  violations: readonly Violation[],
  now: Date,
): Violation[] {
  return [...violations].sort(
    (left, right) =>
      durationOf(right.start, right.end, now) -
      durationOf(left.start, left.end, now),
  )
}

export function violationsContent(
  report: ViolationReport,
  period: Period,
  now: Date,
) {
  const sorted = violationsByDuration(report.violations, now)
  const timeline = timelineRows(sorted, (violation) =>
    interval(violation, 'Failing', 'failed'),
  )
  const shown = sorted.slice(0, tableLimit)
  const rows: DataTableRow[] = shown.map((violation, index) => ({
    key: `${index}`,
    cells: [
      repositoryLink(violation.repository),
      setLink(violation.set),
      started(violation),
      ended(violation),
      formatDuration(durationOf(violation.start, violation.end, now)),
    ],
  }))
  return html`
    ${limitNote(
      { rows: shown.length, repositories: timeline.rows.length },
      {
        entries: sorted.length,
        repositories: timeline.repositories,
      },
      ['violation', 'violations'],
    )}
    <pb-interval-timeline class="chart" .heading=${'When did required Rule Sets fail?'}
      .start=${period.from} .end=${period.to} .rows=${timeline.rows}
      .labelHeading=${'Repository'}></pb-interval-timeline>
    <section class="entries">
      <h2>Violations by duration</h2>
      ${
        rows.length > 0
          ? html`<pb-data-table label="Violations by duration" name="report-violations" hide-caption
            .columns=${violationColumns} .rows=${rows} row-header-column="0"></pb-data-table>`
          : html`<p class="muted">No required Rule Set failed in this period.</p>`
      }
    </section>
  `
}

const exemptionTones: Record<Exemption['kind'], ChartTone> = {
  lenient: 'warning',
  ignored: 'not-run',
  waived: 'allowed',
}

const exemptionLabels: Record<Exemption['kind'], string> = {
  lenient: monitoringLabels.lenient,
  ignored: monitoringLabels.ignored,
  waived: 'Waived',
}

const exemptionColumns: DataTableColumn[] = [
  { label: 'Repository', share: 20 },
  { label: 'Exemption', share: 10 },
  { label: 'Rule Set', share: 11 },
  { label: 'Started', share: 19 },
  { label: 'Ended', share: 14 },
  { label: 'Note or reason', share: 16, overflow: 'wrap' },
  { label: 'Set by', share: 10, overflow: 'wrap' },
]

function exemptionCells(
  exemption: Exemption,
): [TemplateResult, string | TemplateResult, string] {
  if (exemption.kind !== 'waived') {
    return [
      html`<span class="muted">All</span>`,
      exemption.note,
      exemption.actor_name,
    ]
  }
  return [
    setLink(exemption.set),
    exemption.waiver?.reason ??
      html`<span class="muted">No waiver stored</span>`,
    exemption.waiver?.sender ?? '',
  ]
}

export function exemptionsContent(report: ExemptionReport, period: Period) {
  const { exemptions } = report
  const timeline = timelineRows(exemptions, (exemption) =>
    interval(
      exemption,
      exemptionLabels[exemption.kind],
      exemptionTones[exemption.kind],
    ),
  )
  const shown = exemptions.slice(0, tableLimit)
  const rows: DataTableRow[] = shown.map((exemption, index) => {
    const [set, note, actor] = exemptionCells(exemption)
    return {
      key: `${index}`,
      cells: [
        repositoryLink(exemption.repository),
        exemptionLabels[exemption.kind],
        set,
        started(exemption),
        ended(exemption),
        note,
        actor,
      ],
    }
  })
  return html`
    ${limitNote(
      { rows: shown.length, repositories: timeline.rows.length },
      {
        entries: exemptions.length,
        repositories: timeline.repositories,
      },
      ['exemption', 'exemptions'],
    )}
    <pb-interval-timeline class="chart" .heading=${'When were repositories or Rule Sets exempt?'}
      .start=${period.from} .end=${period.to} .rows=${timeline.rows}
      .labelHeading=${'Repository'}></pb-interval-timeline>
    <section class="entries">
      <h2>Exemptions, newest first</h2>
      ${
        rows.length > 0
          ? html`<pb-data-table label="Exemptions" name="report-exemptions" hide-caption
            .columns=${exemptionColumns} .rows=${rows} row-header-column="0"></pb-data-table>`
          : html`<p class="muted">No repository or Rule Set was exempt in this period.</p>`
      }
    </section>
  `
}
