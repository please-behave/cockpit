import { html } from 'lit'
import type {
  ReportedRule,
  RuleEffectivenessReport,
  RuleIdentity,
} from '../api/client'
import type { RankedItem, Series } from '../charts'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-ranked-bars'
import { versionedName } from '../components/pb-rule-set-chip'
import '../components/pb-time-series'
import { formatValue } from '../charts'
import {
  percent,
  rankingLimit,
  rankingNote,
  reportDateText,
} from './report-format'
import { type Period, ruleSelectionNames } from './report-request'
import { reportPath, rulePath } from './router'
import { scoped } from '../scope'

type SelectedRule = NonNullable<RuleEffectivenessReport['series']>

/** A rule version at one execution point, the unit of every row of this report. */
interface RuleAtPoint {
  rule: ReportedRule
  execution_point: string
}

const sameRule = (left: RuleAtPoint, right: RuleAtPoint) =>
  left.execution_point === right.execution_point &&
  (['source', 'path', 'id', 'version'] as const).every(
    (key) => left.rule[key] === right.rule[key],
  )

/** The registry identity of a rule; a result without rule metadata has none. */
function registered({ rule }: RuleAtPoint): RuleIdentity | undefined {
  return rule.source ? rule : undefined
}

function ruleName({ rule }: RuleAtPoint) {
  return versionedName(rule.id, rule.version)
}

function ruleLabel(entry: RuleAtPoint) {
  return `${ruleName(entry)} (${entry.execution_point})`
}

function ruleReference(entry: RuleAtPoint) {
  const identity = registered(entry)
  return identity
    ? html`<a data-route href=${scoped(rulePath(identity, entry.rule.version))}>${ruleName(entry)}</a>`
    : ruleName(entry)
}

function ranked(entries: readonly (RuleAtPoint & { failures: number })[]) {
  return entries.slice(0, rankingLimit).map((entry): RankedItem => {
    const identity = registered(entry)
    return {
      key: JSON.stringify([entry.rule, entry.execution_point]),
      label: ruleLabel(entry),
      ...(identity ? { href: rulePath(identity, entry.rule.version) } : {}),
      value: entry.failures,
      tone: 'failed',
    }
  })
}

/** The address of this report with one rule version at one execution point selected for the daily chart. */
function selectionPath(base: URLSearchParams, entry: RuleAtPoint) {
  const query = new URLSearchParams(base)
  const values = [
    entry.rule.source,
    entry.rule.path,
    entry.rule.id,
    entry.rule.version,
    entry.execution_point,
  ]
  ruleSelectionNames.forEach((name, index) => {
    query.set(name, values[index] ?? '')
  })
  return reportPath('rule-effectiveness', query)
}

const failedColumns: DataTableColumn[] = [
  { label: 'Rule', share: 24, overflow: 'wrap' },
  { label: 'Execution point', share: 13, overflow: 'wrap' },
  { label: 'Runs', share: 8 },
  { label: 'Failures', share: 10, sorted: 'descending' },
  { label: 'Failure rate', share: 12 },
  { label: 'Last failure', share: 19 },
  { label: 'Per day', share: 14 },
]

const neverFailedColumns: DataTableColumn[] = [
  { label: 'Rule', share: 50, overflow: 'wrap' },
  { label: 'Execution point', share: 30, overflow: 'wrap' },
  { label: 'Runs', share: 20 },
]

function selectionCell(
  base: URLSearchParams,
  entry: RuleAtPoint,
  selected: SelectedRule | null,
) {
  return selected && sameRule(selected, entry)
    ? html`<span class="muted">Shown</span>`
    : html`<a data-route href=${scoped(selectionPath(base, entry))}>Show days</a>`
}

function daily(selected: SelectedRule | null, period: Period) {
  if (!selected) {
    return html`<p class="statement muted">Choose “Show days” in a table to see how often one rule ran and failed on each day.</p>`
  }
  const series: Series[] = [
    {
      key: 'runs',
      label: 'Runs',
      tone: 'neutral',
      values: selected.days.map((day) => day.runs),
    },
    {
      key: 'failures',
      label: 'Failures',
      tone: 'failed',
      values: selected.days.map((day) => day.failures),
    },
  ]
  return html`<pb-time-series class="chart" .heading=${`How often did ${ruleLabel(selected)} run and fail per day?`}
    .start=${period.from} .end=${period.to} .series=${series}
    .valueLabel=${'Results'}></pb-time-series>`
}

/** Rules by failures with the rule chosen for the daily chart; `base` holds the scope and period of the address. */
export function ruleEffectivenessContent(
  report: RuleEffectivenessReport,
  period: Period,
  base: URLSearchParams,
) {
  const { failed, never_failed: neverFailed, series } = report
  const failedRows: DataTableRow[] = failed.entries.map((entry, index) => ({
    key: `${index}`,
    cells: [
      ruleReference(entry),
      entry.execution_point,
      formatValue(entry.runs),
      formatValue(entry.failures),
      percent(entry.failure_rate),
      reportDateMarkup(entry.last_failure),
      selectionCell(base, entry, series),
    ],
  }))
  const neverFailedRows: DataTableRow[] = neverFailed.entries.map(
    (entry, index) => ({
      key: `${index}`,
      cells: [
        ruleReference(entry),
        entry.execution_point,
        formatValue(entry.runs),
      ],
    }),
  )
  return html`
    ${rankingNote(failed, ['rule version with failures', 'rule versions with failures'])}
    <pb-ranked-bars class="chart" .heading=${`Which rules failed most until ${reportDateText(period.to)}?`}
      .items=${ranked(failed.entries)} .labelHeading=${'Rule (execution point)'}
      .valueHeading=${'Failures'}></pb-ranked-bars>
    ${daily(series, period)}
    <section class="entries">
      <h2>Rules that failed</h2>
      <p class="muted">A failure is a result of FAIL or ERROR. The failure rate is the failures per run.</p>
      ${
        failedRows.length > 0
          ? html`<pb-data-table label="Rules that failed" name="report-rules-failed" hide-caption
            .columns=${failedColumns} .rows=${failedRows} row-header-column="0"></pb-data-table>`
          : html`<p class="muted">No rule failed in this period.</p>`
      }
    </section>
    <section class="entries">
      <h2>Rules that never failed</h2>
      ${rankingNote(neverFailed, ['rule version that never failed', 'rule versions that never failed'])}
      ${
        neverFailedRows.length > 0
          ? html`<pb-data-table label="Rules that never failed" name="report-rules-never-failed" hide-caption
            .columns=${neverFailedColumns} .rows=${neverFailedRows} row-header-column="0"></pb-data-table>`
          : html`<p class="muted">${failed.total > 0 ? 'Every rule that ran in this period failed at least once.' : 'No rule ran in this period.'}</p>`
      }
    </section>
  `
}
