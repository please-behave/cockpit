import { html } from 'lit'
import type { Deployment, ReleaseVerdict } from '../api/client'
import type {
  ColumnContent,
  DataTableColumn,
  DataTableGroup,
  DataTableOrder,
  DataTableRow,
} from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-relative-time'
import '../components/pb-status-pill'
import { repositoryReference } from '../components/repository-reference'
import { counted } from '../line-breaks'
import {
  compareEvidence,
  compareTargetNames,
  deploymentReference,
  evidenceStatus,
  targetCell,
  targetKey,
  targetLabel,
  textWithPreview,
} from './deployment-table'
import { verdictCell, verdictStates } from './release-verdict'
import { authMethodLabels, compareAuthMethods, senderCell } from './sender'

/** The verdicts of the releases the latest releases read returned, by repository and version. */
export type Verdicts = ReadonlyMap<string, ReleaseVerdict>

export const releaseKey = ({
  repository,
  version,
}: Pick<Deployment, 'repository' | 'version'>) => `${repository} ${version}`

/** The result of the CI run of the deployed commit; none when no run is recorded or the commit is unknown. */
export type Check = 'FAIL' | 'ERROR' | 'PASS' | 'none'

export const checkOf = ({ evidence }: Deployment): Check =>
  evidence?.overall ?? 'none'

export type Grouping = 'target' | 'repository' | 'none'

type DeploymentRow = DataTableRow & {
  entry: Deployment
  verdict: ReleaseVerdict | undefined
}

function stateOf(entry: Deployment) {
  if (entry.state === 'release_not_recorded') {
    return entry.state
  }
  return entry.version === null ? 'commit' : 'release'
}

const stateLabels: Record<ReturnType<typeof stateOf>, string> = {
  release: 'Release recorded',
  commit: 'Commit only',
  release_not_recorded: 'Release not recorded',
}

function column(
  key: string,
  label: string,
  share: number,
  compare: (a: Deployment, b: Deployment) => number,
  { filterKey, holds }: { filterKey?: string; holds?: ColumnContent } = {},
): DataTableColumn<DeploymentRow> {
  return {
    key,
    label,
    share,
    compare: (a, b) => compare(a.entry, b.entry),
    ...(filterKey ? { filterKey } : {}),
    ...(holds ? { holds } : {}),
  }
}

export const deploymentColumns: DataTableColumn<DeploymentRow>[] = [
  column(
    'target',
    'Target',
    16,
    (a, b) => compareTargetNames(a.target, b.target),
    // As wide as a repository reference, so that the environment stays in full.
    { filterKey: 'target', holds: 'repository' },
  ),
  column(
    'repository',
    'Repository',
    18,
    (a, b) => a.repository.localeCompare(b.repository),
    { filterKey: 'repository', holds: 'repository' },
  ),
  column(
    'release',
    'Release',
    12,
    (a, b) =>
      (a.version ?? a.reported_commit ?? '').localeCompare(
        b.version ?? b.reported_commit ?? '',
        undefined,
        { numeric: true },
      ),
    { holds: 'identifier' },
  ),
  column('check', 'Check', 11, compareEvidence, { holds: 'status' }),
  {
    key: 'evidenced',
    label: 'Evidenced',
    share: 11,
    compare: (a, b) =>
      (a.verdict ? verdictStates.indexOf(a.verdict.state) : 3) -
      (b.verdict ? verdictStates.indexOf(b.verdict.state) : 3),
  },
  column(
    'deployed',
    'Deployed',
    11,
    (a, b) => Date.parse(a.received_at) - Date.parse(b.received_at),
  ),
  column(
    'reported-by',
    'Reported by',
    18,
    (a, b) =>
      a.sender.localeCompare(b.sender) ||
      compareAuthMethods(a.auth_method, b.auth_method),
    { filterKey: 'reported-by' },
  ),
  column('state', 'State', 14, (a, b) =>
    stateLabels[stateOf(a)].localeCompare(stateLabels[stateOf(b)]),
  ),
]

function checkCell(entry: Deployment) {
  if (entry.state === 'release_not_recorded') {
    return html`<span class="muted">Commit unknown</span>`
  }
  return entry.evidence
    ? html`<pb-status-pill .status=${entry.evidence.overall}></pb-status-pill>`
    : html`<span class="muted">Not recorded</span>`
}

/** The verdict of the release a deployment runs, where the read of the latest releases gives it. */
function evidencedCell(entry: Deployment, verdict: ReleaseVerdict | undefined) {
  if (entry.version === null || entry.state === 'release_not_recorded') {
    return html`<span class="muted">No release</span>`
  }
  return verdict
    ? verdictCell(verdict)
    : html`<span class="muted">Not the latest release</span>`
}

function deploymentRow(
  entry: Deployment,
  verdicts: Verdicts | undefined,
): DeploymentRow {
  const verdict = verdicts?.get(releaseKey(entry))
  return {
    key: `${targetKey(entry.target)} ${entry.repository}`,
    entry,
    verdict,
    filters: {
      target: {
        value: targetKey(entry.target),
        label: targetLabel(entry.target),
      },
      repository: { value: entry.repository },
      'reported-by': { value: entry.sender },
      authentication: {
        value: entry.auth_method,
        label: authMethodLabels[entry.auth_method],
      },
    },
    cells: [
      targetCell(entry.target),
      repositoryReference(entry.repository),
      deploymentReference(entry),
      checkCell(entry),
      ...(verdicts ? [evidencedCell(entry, verdict)] : []),
      html`<pb-relative-time .value=${entry.received_at}></pb-relative-time>`,
      senderCell(entry.sender, entry.auth_method),
      stateLabels[stateOf(entry)],
    ],
  }
}

/** One group of the table: the worst status, how many share it, and the target or repository. */
function groupOf(
  grouping: Exclude<Grouping, 'none'>,
  rows: [Deployment, ...Deployment[]],
  verdicts: Verdicts | undefined,
): DataTableGroup {
  const [first] = rows
  const status = evidenceStatus(first)
  const count = rows.filter((row) => evidenceStatus(row) === status).length
  const name =
    grouping === 'repository'
      ? repositoryReference(first.repository)
      : textWithPreview(targetLabel(first.target))
  const group = {
    key: grouping === 'repository' ? first.repository : targetKey(first.target),
    rows: rows.map((row) => deploymentRow(row, verdicts)),
  }
  // A heading over a single row would only repeat what the row says.
  if (rows.length === 1) {
    return group
  }
  return {
    ...group,
    heading: html`<span class="group-summary">
      <pb-status-pill .status=${status}></pb-status-pill> ·
      <span class="group-count">${counted(count, 'of')} ${rows.length} <span
        class="group-unit">deployments</span></span> ·
      ${name}
    </span>`,
  }
}

function grouped(
  entries: readonly Deployment[],
  grouping: Exclude<Grouping, 'none'>,
  verdicts: Verdicts | undefined,
) {
  const groups = new Map<string, [Deployment, ...Deployment[]]>()
  for (const entry of entries) {
    const key =
      grouping === 'repository' ? entry.repository : targetKey(entry.target)
    const rows = groups.get(key)
    if (rows) {
      rows.push(entry)
    } else {
      groups.set(key, [entry])
    }
  }
  return [...groups.values()].map((rows) => groupOf(grouping, rows, verdicts))
}

/**
 * The deployments of the Evidence page, in the order given (worst check first), grouped by target,
 * by repository or not at all; the table sorts within each group by the order of the address. The
 * column Evidenced shows once the verdicts are read.
 */
export function deploymentsTable(
  entries: readonly Deployment[],
  grouping: Grouping,
  order: DataTableOrder | undefined,
  verdicts?: Verdicts,
) {
  const rows =
    grouping === 'none'
      ? { rows: entries.map((entry) => deploymentRow(entry, verdicts)) }
      : { groups: grouped(entries, grouping, verdicts) }
  const columns = verdicts
    ? deploymentColumns
    : deploymentColumns.filter(({ key }) => key !== 'evidenced')
  return html`<pb-data-table label="Deployments" name="deployments" hide-caption addressed-order
    .columns=${columns} .order=${order} .rows=${rows.rows ?? []} .groups=${rows.groups}
    row-header-column="0"></pb-data-table>`
}
