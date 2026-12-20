import { html, nothing, type TemplateResult } from 'lit'
import type {
  ComplianceReport,
  Exemption,
  ExemptionReport,
  ReleaseSummary,
  RepositoryOverviewEntry,
  RuleEffectivenessReport,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-status-pill'
import { counted, versioned, wrappingVersionedMarkup } from '../line-breaks'
import { monitoringLabels } from '../repository-health'
import {
  reasonLabels,
  reasonStates,
  repositoryState,
  type StateReason,
} from '../repository-state'
import { scoped } from '../scope'
import { releasePath } from './evidence-address'
import { dayOf } from './report-format'
import type { Period } from './calendar-period'
import { repositoryPath, ruleSetPath } from './router'

const repositoryLink = (repository: string) =>
  html`<a data-route class="repository-reference" href=${scoped(repositoryPath(repository))}>${repository}</a>`

const historyStarts = (
  report: { recorded_since?: string | null },
  period: Period,
) =>
  report.recorded_since && report.recorded_since > period.from
    ? html`<p>History starts ${reportDateMarkup(report.recorded_since)}.</p>`
    : nothing

/** The repositories of a scope that are Not checked today, by reason. */
export function notCheckedGroups(members: readonly RepositoryOverviewEntry[]) {
  const byReason = new Map<StateReason, string[]>()
  for (const entry of members) {
    const verdict = repositoryState(entry)
    if (verdict?.state === 'not-checked' && verdict.reason) {
      byReason.set(verdict.reason, [
        ...(byReason.get(verdict.reason) ?? []),
        entry.repository,
      ])
    }
  }
  return (Object.keys(reasonStates) as StateReason[]).flatMap((reason) => {
    const repositories = byReason.get(reason)
    return repositories ? [{ reason, repositories }] : []
  })
}

/**
 * Section 5: the repositories that are Not checked, by reason. The reasons with names describe
 * today; for an earlier end of the period only the count of the compliance report is known.
 */
export function notJudgedContent(
  members: readonly RepositoryOverviewEntry[] | undefined,
  compliance: ComplianceReport | undefined,
  period: Period,
  today: string,
) {
  const last = compliance?.days.at(-1)?.states
  const count =
    last === undefined
      ? nothing
      : html`<p>On ${reportDateMarkup(period.to)}, ${counted(last.not_checked, last.not_checked === 1 ? 'repository was' : 'repositories were')} Not checked.</p>`
  if (period.to !== today) {
    return html`${count}<p>The repositories behind this number and their reasons are named only for today.</p>`
  }
  if (members === undefined) {
    return html`${count}<p>No read names the repositories of a custom property, so their reasons are not listed.</p>`
  }
  const groups = notCheckedGroups(members)
  if (groups.length === 0) {
    return html`<p>Every repository in scope could be judged today.</p>`
  }
  return html`<ul class="reasons">${groups.map(
    ({ reason, repositories }) => html`<li>
      <h3>${reasonLabels[reason]}: ${repositories.length}</h3>
      <ul>${repositories.map((repository) => html`<li>${repositoryLink(repository)}</li>`)}</ul>
    </li>`,
  )}</ul>`
}

const exemptionLabels: Record<Exemption['kind'], string> = {
  lenient: monitoringLabels.lenient,
  ignored: monitoringLabels.ignored,
  waived: 'Waived',
}

function exemptionColumns(names: boolean): DataTableColumn[] {
  return [
    { label: 'Repository', share: names ? 22 : 26, overflow: 'wrap' },
    { label: 'Kind', share: 14, overflow: 'wrap' },
    { label: 'From', share: 17, overflow: 'wrap', fullDate: true },
    { label: 'Until', share: 17, overflow: 'wrap', fullDate: true },
    { label: 'Reason', share: names ? 20 : 26, overflow: 'wrap' },
    ...(names
      ? [{ label: 'Set by', share: 10, overflow: 'wrap' } as const]
      : []),
  ]
}

function exemptionRow(
  exemption: Exemption,
  index: number,
  names: boolean,
): DataTableRow {
  const kind =
    exemption.kind === 'waived'
      ? html`Waived: <a data-route href=${scoped(ruleSetPath(exemption.set))}>${exemption.set.id}</a>`
      : exemptionLabels[exemption.kind]
  const reason =
    exemption.kind === 'waived'
      ? (exemption.waiver?.reason ??
        html`<span class="muted">No waiver stored</span>`)
      : exemption.note
  const setBy =
    exemption.kind === 'waived'
      ? (exemption.waiver?.sender ?? '')
      : exemption.actor_name
  return {
    key: `${index}`,
    cells: [
      repositoryLink(exemption.repository),
      kind,
      reportDateMarkup(dayOf(exemption.start)),
      exemption.end === null
        ? html`<span class="muted">Still in effect</span>`
        : reportDateMarkup(dayOf(exemption.end)),
      reason,
      ...(names ? [setBy] : []),
    ],
  }
}

/** Section 6: the waivers and monitoring modes in effect during the period; who set them only with names. */
export function exemptionsContent(
  report: ExemptionReport,
  period: Period,
  names: boolean,
) {
  const rows = report.exemptions.map((exemption, index) =>
    exemptionRow(exemption, index, names),
  )
  return html`${
    rows.length > 0
      ? html`<pb-data-table label="Exemptions" hide-caption name="statement-exemptions"
        .columns=${exemptionColumns(names)} .rows=${rows} row-header-column="0"></pb-data-table>`
      : html`<p>No waiver and no monitoring mode was in effect during this period.</p>`
  }${historyStarts(report, period)}`
}

/** The releases of the section, for one repository every release in the period, else the latest of each repository. */
export type StatementReleases =
  | { kind: 'repository'; releases: ReleaseSummary[] }
  | { kind: 'latest'; releases: ReleaseSummary[] }
  | { kind: 'unlisted' }

const releaseColumns: DataTableColumn[] = [
  { label: 'Release', share: 34, overflow: 'wrap' },
  { label: 'Released', share: 28, overflow: 'wrap', fullDate: true },
  { label: 'Check of the commit', share: 38, overflow: 'wrap' },
]

function releaseRow(release: ReleaseSummary): DataTableRow {
  return {
    key: `${release.repository} ${release.version}`,
    cells: [
      html`<a data-route href=${scoped(releasePath(release.repository, release.version))}>${wrappingVersionedMarkup(release.repository, release.version)}</a>`,
      reportDateMarkup(dayOf(release.received_at)),
      release.evidence
        ? html`<pb-status-pill status=${release.evidence.overall}></pb-status-pill>`
        : html`<span class="muted">No CI run recorded</span>`,
    ],
  }
}

const inPeriod = (release: ReleaseSummary, period: Period) => {
  const day = dayOf(release.received_at)
  return day >= period.from && day <= period.to
}

/** Section 7: the releases in the period with the check of each commit. */
export function releasesContent(
  data: StatementReleases,
  period: Period,
  pageSize: number,
): TemplateResult {
  if (data.kind === 'unlisted') {
    return html`<p>No read names the repositories of a custom property, so their releases are not listed.</p>`
  }
  const shown = data.releases.filter((release) => inPeriod(release, period))
  const limit =
    data.kind === 'latest'
      ? html`<p>Only the latest release of each repository is listed, and only when it lies in the period.</p>`
      : nothing
  const oldest = data.releases.at(-1)
  const cut =
    data.kind === 'repository' &&
    data.releases.length >= pageSize &&
    oldest &&
    dayOf(oldest.received_at) >= period.from
      ? html`<p role="note">The ledger returns the newest ${pageSize} releases; older releases in the period are not listed.</p>`
      : nothing
  return html`${limit}${cut}
    <p>Each release page states whether the release was evidenced in full.</p>
    ${
      shown.length > 0
        ? html`<pb-data-table label="Releases" hide-caption name="statement-releases"
          .columns=${releaseColumns} .rows=${shown.map(releaseRow)} row-header-column="0"></pb-data-table>`
        : html`<p>No release lies in this period.</p>`
    }`
}

const ruleColumns: DataTableColumn[] = [
  { label: 'Rule', share: 34, overflow: 'wrap' },
  { label: 'Checkpoint', share: 18, overflow: 'wrap' },
  { label: 'Runs', share: 14 },
  { label: 'Failed', share: 16 },
  { label: 'Could not run', share: 18 },
]

/** Section 8: the rules with runs, those that failed and those that could not run, with the limit of the ranking. */
export function rulesContent(report: RuleEffectivenessReport, period: Period) {
  const { failed, never_failed: passed } = report
  const couldNotRun = failed.entries.filter(({ errors }) => (errors ?? 0) > 0)
  const ran = failed.total + passed.total
  const rows: DataTableRow[] = failed.entries.map((entry, index) => ({
    key: `${index}`,
    cells: [
      versioned(entry.rule.id, entry.rule.version),
      entry.execution_point,
      `${entry.runs}`,
      `${entry.failures - (entry.errors ?? 0)}`,
      `${entry.errors ?? 0}`,
    ],
  }))
  const limit =
    failed.entries.length < failed.total
      ? html`<p role="note">The ledger ranks the ${failed.entries.length} rule versions with the most failures of ${failed.total}; the rest are not listed, and could not run counts only those listed.</p>`
      : nothing
  return html`<p>${counted(ran, ran === 1 ? 'rule version' : 'rule versions')} ran,
      ${counted(failed.total, 'failed')} at least once and
      ${counted(couldNotRun.length, 'could not run')} at least once.</p>
    ${limit}
    ${
      rows.length > 0
        ? html`<pb-data-table label="Rules that failed or could not run" hide-caption name="statement-rules"
          .columns=${ruleColumns} .rows=${rows} row-header-column="0"></pb-data-table>`
        : nothing
    }
    ${historyStarts(report, period)}`
}

/** Section 9: what the statement does not contain, the same for every scope. */
export const leftOut = html`<ul>
  <li>Local runs count for no requirement; only CI runs do.</li>
  <li>The output of rules is not held.</li>
  <li>The version of a Rule Set a repository used on a past day is not recorded.</li>
  <li>“Verified” is judged against the rules as they are registered today.</li>
  <li>Names of people are left out unless they are asked for.</li>
</ul>`
