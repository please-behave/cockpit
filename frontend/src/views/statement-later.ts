import { html, nothing, type TemplateResult } from 'lit'
import type {
  ComplianceReport,
  DeploymentsReport,
  Exemption,
  ExemptionReport,
  ReleasesReport,
  RepositoryOverviewEntry,
  RuleEffectivenessReport,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-status-pill'
import { repositoryReference } from '../components/repository-reference'
import { counted, wrappingVersionedMarkup } from '../line-breaks'
import { monitoringLabels } from '../repository-health'
import {
  reasonLabels,
  reasonStates,
  repositoryState,
  type StateReason,
} from '../repository-state'
import { scoped } from '../scope'
import {
  deploymentReference,
  deploymentVerdictCell,
  targetLabel,
} from './deployment-table'
import { whatRan } from './rule-numbers'
import { evidencePath, releasePath } from './evidence-address'
import { verdictCell, verdictCounts } from './release-verdict'
import { dayOf } from '../time-zone'
import type { Period } from './calendar-period'
import { repositoryPath, ruleSetPath } from './router'
import type { StatementScope } from './statement-scope'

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
 * A custom property selects its repositories as it is today.
 */
export function notJudgedContent(
  members: readonly RepositoryOverviewEntry[],
  compliance: ComplianceReport | undefined,
  period: Period,
  today: string,
  property?: { name: string; value: string },
) {
  const last = compliance?.days.at(-1)?.states
  const count =
    last === undefined
      ? nothing
      : html`<p>On ${reportDateMarkup(period.to)}, ${counted(last.not_checked, last.not_checked === 1 ? 'repository was' : 'repositories were')} Not checked.</p>`
  if (period.to !== today) {
    return html`${count}<p>The repositories behind this number and their reasons are named only for today.</p>`
  }
  const asOfToday = property
    ? html`<p>The repositories whose ${property.name} is ${property.value} are taken as they are today, because the ledger keeps no history of custom properties.</p>`
    : nothing
  const groups = notCheckedGroups(members)
  if (groups.length === 0) {
    return html`${asOfToday}<p>Every repository in scope could be judged today.</p>`
  }
  return html`${asOfToday}<ul class="reasons">${groups.map(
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
    {
      label: 'Repository',
      share: names ? 22 : 26,
      overflow: 'wrap',
      holds: 'repository',
    },
    { label: 'Kind', share: 14, overflow: 'wrap' },
    { label: 'From', share: 17, overflow: 'wrap', holds: 'date' },
    { label: 'Until', share: 17, overflow: 'wrap', holds: 'date' },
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
      repositoryReference(exemption.repository),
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

/** The releases of the section: every release of the scope in the period, with its verdict. */
export type StatementReleases = ReleasesReport

const releaseColumns: DataTableColumn[] = [
  { label: 'Release', share: 40, overflow: 'wrap' },
  { label: 'Released', share: 28, overflow: 'wrap', holds: 'date' },
  { label: 'Evidenced', share: 32, overflow: 'wrap' },
]

function releaseRow(release: ReleasesReport['entries'][number]): DataTableRow {
  return {
    key: `${release.repository} ${release.version}`,
    cells: [
      html`<a data-route href=${scoped(releasePath(release.repository, release.version))}>${wrappingVersionedMarkup(release.repository, release.version)}</a>`,
      reportDateMarkup(dayOf(release.received_at)),
      verdictCell(release.verdict),
    ],
  }
}

/** Section 7: every release of the scope in the period with its verdict, and how many of each there are. */
export function releasesContent(report: StatementReleases): TemplateResult {
  const { total, entries } = report
  if (total === 0) {
    return html`<p>No release was received in this period.</p>`
  }
  const counts = verdictCounts(entries.map(({ verdict }) => verdict))
  const cut =
    entries.length < total
      ? html`<p role="note">The ledger returns the newest ${entries.length} of ${total} releases; the counts and the list hold only those.</p>`
      : nothing
  return html`<p>${counted(total, total === 1 ? 'release was' : 'releases were')} received in this period:
      ${counts.full} evidenced in full, ${counts.not_full} not in full and ${counts.not_knowable} not knowable.</p>
    ${cut}
    <pb-data-table label="Releases" hide-caption name="statement-releases"
      .columns=${releaseColumns} .rows=${entries.map(releaseRow)} row-header-column="0"></pb-data-table>`
}

const ruleColumns: DataTableColumn[] = [
  { label: 'Rule', share: 34, overflow: 'wrap' },
  { label: 'Checkpoint', share: 18, overflow: 'wrap' },
  { label: 'Runs', share: 14, holds: 'number' },
  { label: 'Failed', share: 16, holds: 'number' },
  { label: 'Could not run', share: 18, holds: 'number' },
]

const deploymentColumns: DataTableColumn[] = [
  { label: 'Target', share: 32, overflow: 'wrap' },
  { label: 'Repository', share: 21, overflow: 'wrap', holds: 'repository' },
  { label: 'Release', share: 11, overflow: 'wrap' },
  { label: 'Deployed', share: 16, overflow: 'wrap', holds: 'date' },
  { label: 'Evidenced', share: 20, overflow: 'wrap', holds: 'verdict' },
]

/**
 * The deployments of the statement without complete evidence on the Evidence page, or undefined for a
 * set the page cannot select: a class, a custom property or archived repositories.
 */
export function unevidencedPath(
  scope: StatementScope,
  mine: boolean | undefined,
  { from, to }: Period,
) {
  if (scope.kind === 'set' && (scope.policyClass || scope.property)) {
    return
  }
  const scoping: [string, string][] = []
  if (scope.kind === 'repository') {
    scoping.push(['repository', scope.repository])
  } else if (scope.org !== undefined) {
    scoping.push(['org', scope.org])
  }
  return evidencePath(
    'deployments',
    new URLSearchParams([
      ['from', from],
      ['to', to],
      ['verdict', 'not_full'],
      ['verdict', 'not_knowable'],
      ...scoping,
      // The page would else start on the viewer's own repositories.
      ['mine', scope.kind === 'set' && mine ? '1' : '0'],
    ]),
  )
}

function deploymentRow(
  entry: DeploymentsReport['entries'][number],
): DataTableRow {
  return {
    key: entry.id,
    cells: [
      targetLabel(entry.target),
      repositoryReference(entry.repository),
      deploymentReference(entry),
      reportDateMarkup(dayOf(entry.received_at)),
      deploymentVerdictCell(entry.verdict, {
        unrecorded: entry.commit === null,
      }),
    ],
  }
}

/** Section 8: every deployment of the scope in the period with its verdict, and how many lack complete evidence. */
export function deploymentsContent(
  { total, entries }: DeploymentsReport,
  path: string | undefined,
): TemplateResult {
  if (total === 0) {
    return html`<p>No deployment was received in this period.</p>`
  }
  const counts = verdictCounts(entries.map(({ verdict }) => verdict))
  const without = counts.not_full + counts.not_knowable
  const words = `${without}\u00a0without complete evidence`
  const cut =
    entries.length < total
      ? html`<p role="note">The ledger returns the newest ${entries.length} of ${total} deployments; the counts and the list hold only those.</p>`
      : nothing
  return html`<p>${counted(total, total === 1 ? 'deployment was' : 'deployments were')} received in this period:
      ${counts.full} evidenced in full and ${
        path && without > 0
          ? html`<a data-route href=${scoped(path)}>${words}</a>`
          : words
      }${without > 0 ? `, ${counts.not_full} not in full and ${counts.not_knowable} not knowable` : ''}.</p>
    ${cut}
    <pb-data-table label="Deployments" hide-caption name="statement-deployments"
      .columns=${deploymentColumns} .rows=${entries.map(deploymentRow)} row-header-column="0"></pb-data-table>`
}

/** Section 9: the rules with runs, those that failed and those that could not run, with the limit of the ranking. */
export function rulesContent(report: RuleEffectivenessReport, period: Period) {
  const { failed, never_failed: passed } = whatRan(report)
  const couldNotRun = failed.entries.filter(({ errors }) => (errors ?? 0) > 0)
  const ran = failed.total + passed.total
  const rows: DataTableRow[] = failed.entries.map((entry, index) => ({
    key: `${index}`,
    cells: [
      wrappingVersionedMarkup(entry.rule.id, entry.rule.version),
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
  const cutOff = passed.total > passed.entries.length
  return html`<p>${cutOff ? 'At most ' : ''}${counted(ran, ran === 1 ? 'rule version' : 'rule versions')} ran,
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

/** Section 10: what the statement does not contain, the same for every scope. */
export const leftOut = html`<ul>
  <li>Local runs count for no requirement; only CI runs do.</li>
  <li>The output of rules is not held.</li>
  <li>The repositories are those of today, also for a past day.</li>
  <li>The version of a Rule Set a repository used on a past day is not listed; the CI run in force on that day names it.</li>
  <li>“Verified” is judged against the rules as they are registered today.</li>
  <li>Names of people are left out unless they are asked for.</li>
</ul>`
