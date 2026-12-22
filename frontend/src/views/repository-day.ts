import { html, nothing, type TemplateResult } from 'lit'
import type { PointInTimeReport } from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-time'
import { reportDateMarkup } from '../components/pb-date'
import { scoped } from '../scope'
import { wrappingVersionedMarkup } from '../line-breaks'
import { countLabel } from './report-format'
import { checkingLabels, outcomeLabels } from './repository-history'
import { classification } from './repository-policy'
import { policyRepository } from './policy-source'
import { runPath } from './evidence-address'
import { ruleSetPath } from './router'

type DaySet = PointInTimeReport['sets'][number]

const notRecorded = 'Not recorded for this day'

// The outcome follows the Rule Set, as in the requirement tables of today, so it stays in view at narrow widths.
const columns: DataTableColumn[] = [
  { label: 'Rule Set', share: 18, overflow: 'wrap' },
  { label: 'Outcome', share: 20, overflow: 'wrap' },
  { label: 'Required since', share: 14, holds: 'date' },
  { label: 'Policy', share: 20, overflow: 'wrap' },
  { label: 'Waiver', share: 28, overflow: 'wrap' },
]

function outcomeWord(outcome: DaySet['outcome']) {
  if (outcome === null) {
    return notRecorded
  }
  return outcome === 'not_required'
    ? 'No longer required'
    : outcomeLabels[outcome][0]
}

function row(entry: DaySet, index: number): DataTableRow {
  return {
    key: `${index}`,
    cells: [
      html`<a data-route href=${scoped(ruleSetPath(entry.set))}>${wrappingVersionedMarkup(entry.set.id, entry.minimum_version)}</a>`,
      entry.outcome === null
        ? html`<span class="muted">${notRecorded}</span>`
        : outcomeWord(entry.outcome),
      reportDateMarkup(entry.stage_date),
      wrappingVersionedMarkup(
        policyRepository(entry.policy),
        entry.policy.version,
      ),
      entry.waiver
        ? html`${entry.waiver.reason} Until ${reportDateMarkup(entry.waiver.expires)}.`
        : html`<span class="muted">None</span>`,
    ],
  }
}

/** "On that day:" with the recorded checking and the requirements counted by outcome. */
function dayVerdict(report: PointInTimeReport) {
  const checking = report.status
    ? checkingLabels[report.status.state][0]
    : 'Checking not recorded'
  if (report.sets.length === 0) {
    return `On that day: ${checking}; no requirement was in force.`
  }
  const counts = new Map<string, number>()
  for (const { outcome } of report.sets) {
    const word = outcomeWord(outcome)
    counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  const parts = [...counts].map(([word, count]) =>
    word === notRecorded
      ? `${count} not recorded for this day`
      : `${count} ${word}`,
  )
  return `On that day: ${checking}; ${countLabel(report.sets.length, 'requirement', 'requirements')}: ${parts.join(', ')}.`
}

function dayMonitoring(report: PointInTimeReport) {
  if (!report.monitoring) {
    return 'Monitoring: Full.'
  }
  const mode = report.monitoring.mode === 'lenient' ? 'Lenient' : 'Ignored'
  return `Monitoring: ${mode}: ${report.monitoring.note}`
}

/** The repository as it was recorded at the end of a past day. */
export function dayVerdictSection(report: PointInTimeReport): TemplateResult {
  if (!report.history) {
    return html`<section class="verdict" aria-label="State">
      <p id="verdict">The history of this repository starts later.</p></section>`
  }
  return html`<section class="verdict" aria-label="State on that day">
    <p id="verdict">${dayVerdict(report)}</p>
    <p id="facts">${dayMonitoring(report)}</p>
    <p class="definition muted">The version in use on that day is not recorded.</p>
  </section>`
}

/** The CI run in force at the end of a day, linked to its run and commit, as the report names it. */
export function runInForce(
  repository: string,
  report: PointInTimeReport,
  day: TemplateResult | string,
) {
  const { check } = report
  if (check === undefined) {
    return nothing
  }
  if (check === null) {
    return html`<p class="deciding-run">No CI run had been recorded by the end of ${day}.</p>`
  }
  return html`<p class="deciding-run">The CI run in force at the end of ${day}:
    <pb-time .href=${runPath(check.id)} .value=${check.received_at}></pb-time> of commit
    <pb-commit-link .repository=${repository} .commit=${check.commit}></pb-commit-link>.</p>`
}

export function dayRequirements(
  repository: string,
  report: PointInTimeReport,
): TemplateResult {
  return html`${
    report.policies.length > 0
      ? classification(report.policies)
      : html`<p class="muted">No policy applied on that day.</p>`
  }${runInForce(repository, report, 'that day')}${
    report.sets.length > 0
      ? html`<pb-data-table label="Requirements on that day" name="repository-day-requirements"
          hide-caption .columns=${columns} .rows=${report.sets.map(row)}
          row-header-column="0"></pb-data-table>`
      : html`<p class="muted">No requirement was in force on that day.</p>`
  }`
}
