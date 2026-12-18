import { html, nothing } from 'lit'
import type { PointInTimeReport } from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import { versionedName } from '../components/pb-rule-set-chip'
import { monitoringLabels, stateLabels } from '../repository-health'
import { countLabel, reportOutcomeLabels, verdictLabels } from './report-format'
import { policyLabel } from './policy-source'
import { ruleSetPath } from './router'
import { scoped } from '../scope'

const policyColumns: DataTableColumn[] = [
  { label: 'Policy', share: 50 },
  { label: 'Version', share: 15 },
  { label: 'Classes', share: 35, overflow: 'wrap' },
]

const setColumns: DataTableColumn[] = [
  { label: 'Rule Set', share: 18 },
  { label: 'Minimum version', share: 13 },
  { label: 'Stage since', share: 17 },
  { label: 'Policy', share: 22 },
  { label: 'Waiver', share: 18, overflow: 'wrap' },
  { label: 'Outcome', share: 12 },
]

function outcomeCounts(report: PointInTimeReport) {
  const counts = new Map<string, number>()
  for (const { outcome } of report.sets) {
    const label =
      outcome === null ? 'Not recorded' : reportOutcomeLabels[outcome]
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return [...counts].map(([label, count]) => `${count} ${label}`)
}

/** One sentence on the state of the repository at the end of the day, and one on what applied. */
function pointInTimeStatement(
  report: PointInTimeReport,
  repository: string,
  date: string,
) {
  const day = reportDateMarkup(date)
  if (report.repositories === 0) {
    return html`<p class="statement">No repository named ${repository} is visible to you.</p>`
  }
  if (!(report.history && report.status)) {
    return html`<p class="statement">The history of ${repository} had not begun by the end of ${day}.</p>`
  }
  const { state, verdict, step } = report.status
  const check =
    verdict === null ? 'no check' : `a ${verdictLabels[verdict]} check`
  const overdue = step === null ? '' : ` at step ${step}`
  const monitoring = report.monitoring
    ? html`${monitoringLabels[report.monitoring.mode]} monitoring with the note “${report.monitoring.note}”`
    : html`full monitoring`
  const sets =
    report.sets.length === 0
      ? html`No Rule Set was required.`
      : html`${countLabel(report.sets.length, 'Rule Set was', 'Rule Sets were')} required: ${outcomeCounts(report).join(', ')}.`
  return html`<p class="statement">At the end of ${day}, ${repository} was ${stateLabels[state]}${overdue} with ${check}, under ${monitoring}. ${sets}</p>`
}

export function pointInTimeContent(
  report: PointInTimeReport,
  repository: string,
  date: string,
) {
  const policies: DataTableRow[] = report.policies.map((policy) => ({
    key: `${policy.source} ${policy.path} ${policy.ref}`,
    cells: [
      policyLabel(policy),
      policy.version,
      policy.classes.length > 0
        ? policy.classes.join(', ')
        : html`<span class="muted">None</span>`,
    ],
  }))
  const sets: DataTableRow[] = report.sets.map((entry) => ({
    key: `${entry.set.source} ${entry.set.path} ${entry.set.id}`,
    cells: [
      html`<a data-route href=${scoped(ruleSetPath(entry.set))}>${entry.set.id}</a>`,
      entry.minimum_version,
      reportDateMarkup(entry.stage_date),
      versionedName(policyLabel(entry.policy), entry.policy.version),
      entry.waiver
        ? entry.waiver.reason
        : html`<span class="muted">None</span>`,
      entry.outcome === null
        ? html`<span class="muted">Not recorded</span>`
        : reportOutcomeLabels[entry.outcome],
    ],
  }))
  return html`
    ${pointInTimeStatement(report, repository, date)}
    ${
      report.repositories === 0
        ? nothing
        : html`
      <section class="entries">
        <h2>Policies in force</h2>
        ${
          policies.length > 0
            ? html`<pb-data-table label="Policies in force" name="report-point-policies" hide-caption
              .columns=${policyColumns} .rows=${policies} row-header-column="0"></pb-data-table>`
            : html`<p class="muted">No policy of the owner was bound then.</p>`
        }
      </section>
      <section class="entries">
        <h2>Required Rule Sets</h2>
        ${
          sets.length > 0
            ? html`<pb-data-table label="Required Rule Sets" name="report-point-sets" hide-caption
              .columns=${setColumns} .rows=${sets} row-header-column="0"></pb-data-table>`
            : html`<p class="muted">No Rule Set was required then.</p>`
        }
      </section>`
    }
  `
}
