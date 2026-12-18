import {
  css,
  html,
  nothing,
  type CSSResult,
  type PropertyValues,
  type TemplateResult,
} from 'lit'
import {
  repositoryOverview,
  type AssignmentFilter,
  type PolicyOutcome,
  type RepositoryOverviewEntry,
} from '../api/client'
import {
  dispatchAddedFilter,
  filterValues,
  matchesFilter,
  readFilters,
  searchTerms,
  type FilterField,
} from '../components/filter-state'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-filter-bar'
import '../components/pb-relative-time'
import { organizationsIn, scopeEmptyState } from '../components/pb-scope-switch'
import { counted } from '../line-breaks'
import { shortName } from '../components/pb-short-name'
import { outcomeLabel } from '../components/pb-status-pill'
import { repositoryReference } from '../components/repository-reference'
import {
  compareText,
  dashboardHealth,
  healthStatuses,
  monitoringLabels,
  policyState,
  policyStates,
  stateLabels,
  type DashboardHealth,
  type PolicyState,
} from '../repository-health'
import {
  applyDefaultScope,
  currentScope,
  defaultMine,
  isMine,
  organizationOf,
  type Scope,
  scoped,
  watchScope,
} from '../scope'
import { CockpitView } from './cockpit-view'
import { outcomeLabels, policyLabel } from './policy-source'
import { parseAssignment, releasePath } from './router'

interface RepositoryRow extends DataTableRow {
  name: string
  state: RepositoryOverviewEntry['state']
  monitoring: RepositoryOverviewEntry['monitoring']
  health: DashboardHealth
  policy: PolicyState | undefined
  organization: string
  archived: boolean
  mine: boolean
  statusRank: number
  evidenceAt: number
  releasedAt: number
  deployedAt: number
}

function compareNames(left: RepositoryRow, right: RepositoryRow) {
  return compareText(left.name, right.name) || compareText(left.key, right.key)
}

const columns: DataTableColumn<RepositoryRow>[] = [
  {
    label: 'Repository',
    share: 30,
    compare: compareNames,
    sorted: 'ascending',
  },
  {
    label: 'Status',
    share: 14,
    compare: (a, b) => a.statusRank - b.statusRank,
    filterKey: 'status',
  },
  {
    label: 'Last evidence reported',
    share: 18,
    compare: (a, b) => a.evidenceAt - b.evidenceAt,
  },
  {
    label: 'Latest release',
    share: 20,
    compare: (a, b) => a.releasedAt - b.releasedAt,
  },
  {
    label: 'Latest deployment',
    share: 18,
    compare: (a, b) => a.deployedAt - b.deployedAt,
  },
]

const filterFields: FilterField[] = [
  {
    key: 'status',
    fixed: Object.keys(stateLabels),
    label: (value) => stateLabels[value as keyof typeof stateLabels] ?? value,
  },
  {
    key: 'health',
    fixed: Object.keys(healthStatuses),
    label: (value) =>
      Object.hasOwn(healthStatuses, value)
        ? outcomeLabel(healthStatuses[value as DashboardHealth].outcome)
        : value,
  },
  {
    key: 'policy',
    fixed: Object.keys(policyStates),
    label: (value) => policyStates[value as PolicyState] ?? value,
  },
  {
    key: 'monitoring',
    fixed: Object.keys(monitoringLabels),
    label: (value) =>
      monitoringLabels[value as keyof typeof monitoringLabels] ?? value,
  },
  { key: 'archived', fixed: ['true', 'false'], preset: ['false'], max: 1 },
  {
    key: 'assignment',
    max: 1,
    label: (value) => {
      const assignment = parseAssignment(value)
      return assignment
        ? `${counted(assignment.position + 1, 'of')} ${policyLabel(assignment.policy)}`
        : value
    },
  },
  {
    key: 'outcome',
    fixed: Object.keys(outcomeLabels),
    max: 1,
    label: (value) => outcomeLabels[value as PolicyOutcome] ?? value,
  },
]

/** The assignment filter that the ledger applies when it reads the overview. */
function assignmentFilter(search: string): AssignmentFilter | undefined {
  const { chips } = readFilters(search, filterFields)
  const [value] = filterValues(chips, 'assignment')
  const assignment = value === undefined ? undefined : parseAssignment(value)
  if (!assignment) {
    return
  }
  const [outcome] = filterValues(chips, 'outcome')
  return Object.hasOwn(outcomeLabels, outcome ?? '')
    ? { ...assignment, outcome: outcome as PolicyOutcome }
    : assignment
}

function filterRows(rows: RepositoryRow[], search: string) {
  const { chips, query } = readFilters(search, filterFields)
  const status = filterValues(chips, 'status')
  const monitoring = filterValues(chips, 'monitoring')
  const archived = filterValues(chips, 'archived')
  const health = filterValues(chips, 'health')
  const policy = filterValues(chips, 'policy')
  const terms = searchTerms(query)
  return rows.filter(
    (row) =>
      matchesFilter(status, row.state) &&
      matchesFilter(monitoring, row.monitoring) &&
      matchesFilter(archived, String(row.archived)) &&
      (health.length === 0 ||
        (row.monitoring !== 'ignored' && health.includes(row.health))) &&
      (policy.length === 0 ||
        (row.monitoring !== 'ignored' &&
          row.policy !== undefined &&
          policy.includes(row.policy))) &&
      terms.every((term) => row.key.toLowerCase().includes(term)),
  )
}

function receiptTime(fact: { received_at: string } | null) {
  return fact ? Date.parse(fact.received_at) : Number.MIN_SAFE_INTEGER
}

function stamp(value: TemplateResult, receivedAt: string) {
  return html`<span class="stamp"><span class="stamp-value">${value}</span><span class="muted">· <pb-relative-time .value=${receivedAt}></pb-relative-time></span></span>`
}

function deploymentCell(
  deployment: RepositoryOverviewEntry['latest_deployment'],
) {
  if (!deployment) {
    return '—'
  }
  const target = `${deployment.owner}/${deployment.name}`
  return stamp(
    html`<pb-tooltip text-value .description=${target}><span>${deployment.name}</span></pb-tooltip>`,
    deployment.received_at,
  )
}

function repositoryRow(entry: RepositoryOverviewEntry): RepositoryRow {
  const {
    repository,
    latest_release: release,
    latest_deployment: deployment,
  } = entry
  const health = dashboardHealth(entry)
  const status = healthStatuses[health]
  return {
    key: repository,
    name: shortName(repository),
    state: entry.state,
    monitoring: entry.monitoring,
    health,
    policy: policyState(entry),
    organization: organizationOf(entry),
    archived: entry.archived,
    mine: isMine(entry),
    filters: {
      status: { value: entry.state, label: stateLabels[entry.state] },
    },
    statusRank: status.rank,
    evidenceAt: receiptTime(
      entry.last_evidence_at ? { received_at: entry.last_evidence_at } : null,
    ),
    releasedAt: receiptTime(release),
    deployedAt: receiptTime(deployment),
    cells: [
      repositoryReference(repository, { showOwner: false }),
      html`<pb-status-pill .status=${status.outcome}></pb-status-pill>`,
      entry.last_evidence_at
        ? html`<pb-relative-time .value=${entry.last_evidence_at}></pb-relative-time>`
        : '—',
      release
        ? stamp(
            html`<pb-tooltip text-value external-trigger .description=${release.version}>
              <a data-route href=${scoped(releasePath(repository, release.version))}>${release.version}</a>
            </pb-tooltip>`,
            release.received_at,
          )
        : '—',
      deploymentCell(deployment),
    ],
  }
}

interface RepositoryList {
  rows: RepositoryRow[]
  /** The `mine` of the scope while the address names none. */
  mineByDefault: boolean
}

function rowInScope(row: RepositoryRow, scope: Scope) {
  return (
    (scope.org === undefined || row.organization === scope.org) &&
    (!scope.mine || row.mine)
  )
}

export class RepositoriesView extends CockpitView<RepositoryList> {
  static override properties = { search: { attribute: false } }

  declare search: string | undefined

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
      @layer components {
        pb-scope-switch { margin-block-end: var(--space-3); }
        pb-filter-bar { margin-block-end: var(--space-4); }
      }
    `,
  ]

  protected override readonly refreshable = true
  private unwatchScope?: () => void

  override connectedCallback() {
    super.connectedCallback()
    this.unwatchScope = watchScope(() => this.requestUpdate())
  }

  override disconnectedCallback() {
    this.unwatchScope?.()
    super.disconnectedCallback()
  }

  constructor() {
    super()
    this.addEventListener('filter-add', (event) =>
      dispatchAddedFilter(this, this.search ?? '', filterFields, event),
    )
  }

  protected override get headingVisible() {
    return false
  }

  protected override heading() {
    return 'Repositories'
  }

  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    if (
      changed.has('search') &&
      changed.get('search') !== undefined &&
      JSON.stringify(assignmentFilter(changed.get('search') ?? '')) !==
        JSON.stringify(assignmentFilter(this.search ?? ''))
    ) {
      void this.load()
    }
  }

  protected override async read(signal: AbortSignal) {
    const { repositories } = await repositoryOverview(signal, {
      includeArchived: true,
      assignment: assignmentFilter(this.search ?? ''),
    })
    const current = repositories.filter((entry) => !entry.archived)
    applyDefaultScope(this, current)
    return {
      rows: repositories.map(repositoryRow).sort(compareNames),
      mineByDefault: defaultMine(current),
    }
  }

  private table(
    scope: Scope,
    organizations: readonly string[],
    scopedCount: number,
    matching: RepositoryRow[],
  ) {
    if (scopedCount === 0) {
      return scopeEmptyState(
        this,
        scope,
        organizations,
        'The repository overview is empty.',
      )
    }
    if (matching.length === 0) {
      return html`<pb-empty-state heading="No matching repositories"
        message="Try changing the filters."></pb-empty-state>`
    }
    return html`<pb-data-table label="Repositories" hide-caption
      name="repositories" .columns=${columns} .rows=${matching} row-header-column="0"></pb-data-table>`
  }

  protected override content(list?: RepositoryList) {
    if (list === undefined) {
      return html`${nothing}`
    }
    const { rows, mineByDefault } = list
    const search = this.search ?? ''
    if (rows.length === 0 && !assignmentFilter(search)) {
      return html`<pb-empty-state heading="No repositories"
        message="The repository overview is empty."></pb-empty-state>`
    }
    const address = currentScope()
    const scope = { ...address, mine: address.mine ?? mineByDefault }
    const inScopeRows = rows.filter((row) => rowInScope(row, scope))
    const matching = filterRows(inScopeRows, search)
    const organizations = organizationsIn(
      rows.map(({ key }) => ({ repository: key })),
    )
    const table = this.table(scope, organizations, inScopeRows.length, matching)
    return html`
      <pb-scope-switch .scope=${scope} .organizations=${organizations}></pb-scope-switch>
      <pb-filter-bar label="Search and filter repositories" .fields=${filterFields}
        .search=${search}></pb-filter-bar>
      ${table}
    `
  }
}

customElements.define('pb-repositories', RepositoriesView)
