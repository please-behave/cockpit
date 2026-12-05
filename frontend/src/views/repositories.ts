import { css, html, nothing, type CSSResult } from 'lit'
import { repositoryOverview, type RepositoryOverviewEntry } from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-relative-time'
import { shortName } from '../components/pb-short-name'
import '../components/pb-status-pill'
import { repositoryReference } from '../components/repository-reference'
import {
  compareText,
  healthStatuses,
  repositoryHealth,
} from '../repository-health'
import { CockpitView } from './cockpit-view'
import { releasePath } from './router'

interface RepositoryRow extends DataTableRow {
  name: string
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

function receiptTime(fact: { received_at: string } | null) {
  return fact ? Date.parse(fact.received_at) : Number.MIN_SAFE_INTEGER
}

function deploymentCell(
  deployment: RepositoryOverviewEntry['latest_deployment'],
) {
  if (!deployment) {
    return '—'
  }
  const target = `${deployment.owner}/${deployment.name}`
  return html`<pb-tooltip text-value .description=${target}><span>${deployment.name}</span></pb-tooltip>
    <br><pb-relative-time .value=${deployment.received_at}></pb-relative-time>`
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
    statusRank: status.rank,
    releasedAt: receiptTime(release),
    deployedAt: receiptTime(deployment),
    cells: [
      repositoryReference(repository, { showOwner: false }),
      html`<pb-status-pill .status=${status.outcome}></pb-status-pill>`,
      release
        ? html`<pb-tooltip text-value external-trigger .description=${release.version}>
            <a data-route href=${releasePath(repository, release.version)}>${release.version}</a>
          </pb-tooltip><br><pb-relative-time .value=${release.received_at}></pb-relative-time>`
        : '—',
      deploymentCell(deployment),
    ],
  }
}

export class RepositoriesView extends CockpitView<RepositoryRow[]> {
  static override styles = [
    CockpitView.styles as CSSResult,
    css`
      @layer components {
        pb-data-table::part(deployment) {
          inline-size: 30%;
          min-inline-size: 16ch;
        }
      }
    `,
  ]

  protected override readonly refreshable = true

  protected override get headingVisible() {
    return false
  }

  protected override heading() {
    return 'Repositories'
  }

  protected override async read(signal: AbortSignal) {
    const { repositories } = await repositoryOverview(signal)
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
    return html`<pb-data-table label="Repositories" hide-caption
      .columns=${columns} .rows=${rows} row-header-column="0"></pb-data-table>`
  }
}

customElements.define('pb-repositories', RepositoriesView)
