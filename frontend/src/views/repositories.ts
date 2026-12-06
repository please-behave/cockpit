import { css, html, nothing, type CSSResult, type TemplateResult } from 'lit'
import { repositoryOverview, type RepositoryOverviewEntry } from '../api/client'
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
import { shortName } from '../components/pb-short-name'
import '../components/pb-status-pill'
import { repositoryReference } from '../components/repository-reference'
import {
  compareText,
  healthStatuses,
  repositoryHealth,
  monitoringLabels,
  stateLabels,
} from '../repository-health'
import { CockpitView } from './cockpit-view'
import { releasePath } from './router'

interface RepositoryRow extends DataTableRow {
  name: string
  state: RepositoryOverviewEntry['state']
  monitoring: RepositoryOverviewEntry['monitoring']
  archived: boolean
  statusRank: number
  releasedAt: number
  deployedAt: number
}

function compareNames(left: RepositoryRow, right: RepositoryRow) {
  return compareText(left.name, right.name) || compareText(left.key, right.key)
}

const columns: DataTableColumn<RepositoryRow>[] = [
  {
    label: 'Repository',
    mode: 'fill',
    part: 'identity',
    compare: compareNames,
    sorted: 'ascending',
  },
  {
    label: 'Status',
    mode: 'content',
    compare: (a, b) => a.statusRank - b.statusRank,
    filterKey: 'status',
  },
  {
    label: 'Latest release',
    mode: 'fill',
    part: 'version',
    compare: (a, b) => a.releasedAt - b.releasedAt,
  },
  {
    label: 'Latest deployment',
    mode: 'fill',
    part: 'deployment',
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
    key: 'monitoring',
    fixed: Object.keys(monitoringLabels),
    label: (value) =>
      monitoringLabels[value as keyof typeof monitoringLabels] ?? value,
  },
  { key: 'archived', fixed: ['true', 'false'], preset: ['false'], max: 1 },
]

function matchesFilters(row: RepositoryRow, search: string) {
  const { chips, query } = readFilters(search, filterFields)
  const name = row.key.toLowerCase()
  return (
    matchesFilter(filterValues(chips, 'status'), row.state) &&
    matchesFilter(filterValues(chips, 'monitoring'), row.monitoring) &&
    matchesFilter(filterValues(chips, 'archived'), String(row.archived)) &&
    searchTerms(query).every((term) => name.includes(term))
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
  const status = healthStatuses[repositoryHealth(entry)]
  return {
    key: repository,
    name: shortName(repository),
    state: entry.state,
    monitoring: entry.monitoring,
    archived: entry.archived,
    filters: {
      status: { value: entry.state, label: stateLabels[entry.state] },
    },
    statusRank: status.rank,
    releasedAt: receiptTime(release),
    deployedAt: receiptTime(deployment),
    cells: [
      repositoryReference(repository, { showOwner: false }),
      html`<pb-status-pill .status=${status.outcome}></pb-status-pill>`,
      release
        ? stamp(
            html`<pb-tooltip text-value external-trigger .description=${release.version}>
              <a data-route href=${releasePath(repository, release.version)}>${release.version}</a>
            </pb-tooltip>`,
            release.received_at,
          )
        : '—',
      deploymentCell(deployment),
    ],
  }
}

export class RepositoriesView extends CockpitView<RepositoryRow[]> {
  static override properties = { search: { attribute: false } }

  declare search: string | undefined

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
      @layer components {
        pb-filter-bar { margin-block-end: var(--space-4); }

        pb-data-table::part(identity) { inline-size: 40%; }

        pb-data-table::part(version),
        pb-data-table::part(deployment) {
          inline-size: 30%;
          min-inline-size: 22ch;
        }
      }
    `,
  ]

  protected override readonly refreshable = true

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

  protected override async read(signal: AbortSignal) {
    const { repositories } = await repositoryOverview(signal, {
      includeArchived: true,
    })
    return repositories.map(repositoryRow).sort(compareNames)
  }

  protected override content(rows?: RepositoryRow[]) {
    if (rows === undefined) {
      return html`${nothing}`
    }
    if (rows.length === 0) {
      return html`<pb-empty-state heading="No repositories"
        message="The repository overview is empty."></pb-empty-state>`
    }
    const search = this.search ?? ''
    const matching = rows.filter((row) => matchesFilters(row, search))
    const table =
      matching.length === 0
        ? html`<pb-empty-state heading="No matching repositories"
            message="Try changing the filters."></pb-empty-state>`
        : html`<pb-data-table label="Repositories" hide-caption
            .columns=${columns} .rows=${matching} row-header-column="0"></pb-data-table>`
    return html`
      <pb-filter-bar label="Search and filter repositories" .fields=${filterFields}
        .search=${search}></pb-filter-bar>
      ${table}
    `
  }
}

customElements.define('pb-repositories', RepositoriesView)
