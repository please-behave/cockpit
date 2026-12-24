import { html } from 'lit'
import type { Deployment, DeploymentEvent, ReleaseVerdict } from '../api/client'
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
  compareStatus,
  compareTargetNames,
  deploymentReference,
  deploymentVerdictCell,
  evidenceStatus,
  targetCell,
  targetKey,
  targetLabel,
  textWithPreview,
  verdictOrder,
} from './deployment-table'
import { authMethodLabels, compareAuthMethods, senderCell } from './sender'

/** What a deployment of a period became: it still runs, or another one replaced it, named where the read holds it. */
type Outcome = 'runs' | 'replaced' | DeploymentEvent

/** A deployment of the list; the read of a period returns no check, the current deployments no verdict until it is read. */
export interface ListedDeployment
  extends Omit<DeploymentEvent, 'current' | 'verdict'> {
  evidence: Deployment['evidence']
  verdict?: ReleaseVerdict | undefined
  outcome?: Outcome
}

/** The result of the CI run of the deployed commit; none when no run is recorded or the commit is unknown. */
export type Check = 'FAIL' | 'ERROR' | 'PASS' | 'none'

export const checkOf = ({ evidence }: ListedDeployment): Check =>
  evidence?.overall ?? 'none'

export type Grouping = 'target' | 'repository' | 'none'

type DeploymentRow = DataTableRow & { entry: ListedDeployment }

/** What the list shows: what runs now, with its verdict once it is read, or the deployments of a period. */
export type Shown = 'now' | 'now-with-verdict' | 'period'

/**
 * The deployments of a period with what each became. The read names every deployment that followed
 * inside the period, so the next newer one on the same target and repository replaced it.
 */
export function periodDeployments(
  events: readonly DeploymentEvent[],
): ListedDeployment[] {
  const newer = new Map<string, DeploymentEvent>()
  return events.map((event) => {
    const key = placeKey(event)
    const next = newer.get(key)
    newer.set(key, event)
    return {
      ...event,
      evidence: null,
      outcome: event.current ? 'runs' : (next ?? 'replaced'),
    }
  })
}

const placeKey = ({
  target,
  repository,
}: Pick<DeploymentEvent, 'target' | 'repository'>) =>
  `${targetKey(target)} ${repository}`

function stateOf({ version, commit }: ListedDeployment) {
  if (commit === null) {
    return 'Release not recorded'
  }
  return version === null ? 'Commit only' : 'Release recorded'
}

type ColumnKey =
  | 'target'
  | 'repository'
  | 'release'
  | 'check'
  | 'evidenced'
  | 'deployed'
  | 'outcome'
  | 'reported-by'
  | 'state'

type DeploymentColumn = DataTableColumn<DeploymentRow> & { key: ColumnKey }

function column(
  key: ColumnKey,
  label: string,
  share: number,
  compare: (a: ListedDeployment, b: ListedDeployment) => number,
  {
    filterKey,
    holds,
    overflow,
  }: { filterKey?: string; holds?: ColumnContent; overflow?: 'wrap' } = {},
): DeploymentColumn {
  return {
    key,
    label,
    share,
    compare: (a, b) => compare(a.entry, b.entry),
    ...(filterKey ? { filterKey } : {}),
    ...(holds ? { holds } : {}),
    ...(overflow ? { overflow } : {}),
  }
}

const deploymentColumns: DeploymentColumn[] = [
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
  column('check', 'Check', 13, compareEvidence, { holds: 'status' }),
  column(
    'evidenced',
    'Evidenced',
    18,
    (a, b) => verdictOrder(a.verdict) - verdictOrder(b.verdict),
    { overflow: 'wrap', holds: 'verdict' },
  ),
  column(
    'deployed',
    'Deployed',
    11,
    (a, b) => Date.parse(a.received_at) - Date.parse(b.received_at),
  ),
  column('outcome', 'Now', 16, (a, b) =>
    outcomeText(a).localeCompare(outcomeText(b)),
  ),
  column(
    'reported-by',
    'Reported by',
    16,
    (a, b) =>
      a.sender.localeCompare(b.sender) ||
      compareAuthMethods(a.auth_method, b.auth_method),
    { filterKey: 'reported-by' },
  ),
  column('state', 'State', 14, (a, b) => stateOf(a).localeCompare(stateOf(b))),
]

const hiddenColumns: Record<Shown, readonly ColumnKey[]> = {
  now: ['evidenced', 'outcome'],
  'now-with-verdict': ['outcome'],
  period: ['check', 'state'],
}

/** The columns of a list, their shares scaled to the whole width. */
export function shownColumns(shown: Shown) {
  const columns = deploymentColumns.filter(
    ({ key }) => !hiddenColumns[shown].includes(key),
  )
  const total = columns.reduce((sum, { share }) => sum + share, 0)
  return columns.map((entry) => ({
    ...entry,
    share: (entry.share * 100) / total,
  }))
}

function checkCell(entry: ListedDeployment) {
  if (entry.commit === null) {
    return html`<span class="muted">Commit unknown</span>`
  }
  return entry.evidence
    ? html`<pb-status-pill .status=${entry.evidence.overall}></pb-status-pill>`
    : html`<span class="muted">Not recorded</span>`
}

function outcomeText({ outcome }: ListedDeployment) {
  if (outcome === 'runs') {
    return 'Runs'
  }
  return typeof outcome === 'object'
    ? `Replaced by ${outcome.version ?? outcome.reported_commit}`
    : 'Replaced since'
}

function outcomeCell(entry: ListedDeployment) {
  const { outcome } = entry
  return typeof outcome === 'object'
    ? html`<span class="muted">Replaced by</span> ${deploymentReference(outcome)}`
    : outcomeText(entry)
}

function deploymentRow(entry: ListedDeployment, shown: Shown): DeploymentRow {
  const cells: Record<ColumnKey, DataTableRow['cells'][number]> = {
    target: targetCell(entry.target),
    repository: repositoryReference(entry.repository),
    release: deploymentReference(entry),
    check: checkCell(entry),
    evidenced: deploymentVerdictCell(entry.verdict, {
      // Beside the column State the reason would repeat.
      unrecorded: shown === 'period' && entry.commit === null,
    }),
    deployed: html`<pb-relative-time .value=${entry.received_at}></pb-relative-time>`,
    outcome: outcomeCell(entry),
    'reported-by': senderCell(entry.sender, entry.auth_method),
    state: stateOf(entry),
  }
  return {
    key: shown === 'period' ? entry.id : placeKey(entry),
    entry,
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
    cells: shownColumns(shown).map(({ key }) => cells[key]),
  }
}

/** One group of the table: the worst status, how many share it, and the target or repository. */
function groupOf(
  grouping: Exclude<Grouping, 'none'>,
  rows: [ListedDeployment, ...ListedDeployment[]],
  shown: Shown,
): DataTableGroup {
  const [first] = rows
  const status = rows
    .map(evidenceStatus)
    .reduce((worst, other) => (compareStatus(other, worst) < 0 ? other : worst))
  const count = rows.filter((row) => evidenceStatus(row) === status).length
  const name =
    grouping === 'repository'
      ? repositoryReference(first.repository)
      : textWithPreview(targetLabel(first.target))
  const group = {
    key: grouping === 'repository' ? first.repository : targetKey(first.target),
    rows: rows.map((row) => deploymentRow(row, shown)),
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
  entries: readonly ListedDeployment[],
  grouping: Exclude<Grouping, 'none'>,
  shown: Shown,
) {
  const groups = new Map<string, [ListedDeployment, ...ListedDeployment[]]>()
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
  return [...groups.values()].map((rows) => groupOf(grouping, rows, shown))
}

/**
 * The deployments of the Evidence page, in the order given, grouped by target, by repository or not
 * at all; the table sorts within each group by the order of the address.
 */
export function deploymentsTable(
  entries: readonly ListedDeployment[],
  shown: Shown,
  grouping: Grouping,
  order: DataTableOrder | undefined,
) {
  const rows =
    grouping === 'none'
      ? { rows: entries.map((entry) => deploymentRow(entry, shown)) }
      : { groups: grouped(entries, grouping, shown) }
  return html`<pb-data-table label="Deployments" name=${shown === 'period' ? 'deployments-period' : 'deployments'} hide-caption addressed-order
    .columns=${shownColumns(shown)} .order=${order} .rows=${rows.rows ?? []} .groups=${rows.groups}
    row-header-column="0"></pb-data-table>`
}
