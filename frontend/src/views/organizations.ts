import { type CSSResult, html, nothing } from 'lit'
import {
  type PolicyOwner,
  type RepositoryOverviewEntry,
  repositoryOverview,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import { compareText } from '../repository-health'
import { CockpitView } from './cockpit-view'
import { policiesPath, repositoryOwner } from './router'
import { scoped } from '../scope'

interface Organization {
  owner: PolicyOwner
  repositories: number
}

interface OrganizationRow extends DataTableRow {
  name: string
  repositories: number
}

/** The distinct owners of the overview entries that have a platform, sorted by name. */
function organizationsOf(
  entries: readonly RepositoryOverviewEntry[],
): Organization[] {
  const organizations = new Map<string, Organization>()
  for (const entry of entries) {
    const owner = repositoryOwner(entry.repository, entry.platform)
    if (!owner) {
      continue
    }
    const key = policiesPath(owner, true)
    const organization = organizations.get(key) ?? { owner, repositories: 0 }
    organization.repositories += 1
    organizations.set(key, organization)
  }
  return [...organizations.values()].sort(
    (left, right) =>
      compareText(left.owner.owner, right.owner.owner) ||
      compareText(left.owner.host, right.owner.host) ||
      compareText(left.owner.platform, right.owner.platform),
  )
}

const columns: DataTableColumn<OrganizationRow>[] = [
  {
    label: 'Organization',
    share: 70,
    compare: (left, right) =>
      compareText(left.name, right.name) || compareText(left.key, right.key),
    sorted: 'ascending',
  },
  {
    label: 'Repositories',
    share: 30,
    compare: (left, right) => left.repositories - right.repositories,
  },
]

function organizationRows(organizations: readonly Organization[]) {
  const names = organizations.map(({ owner }) => owner.owner)
  return organizations.map(({ owner, repositories }): OrganizationRow => {
    const shared = names.filter((other) => other === owner.owner).length > 1
    const name = shared ? `${owner.owner} (${owner.host})` : owner.owner
    const href = policiesPath(owner, shared)
    return {
      key: policiesPath(owner, true),
      name,
      repositories,
      cells: [
        html`<a data-route href=${scoped(href)}>${name}</a>`,
        String(repositories),
      ],
    }
  })
}

export class OrganizationsView extends CockpitView<Organization[]> {
  static override styles = [CockpitView.styles as CSSResult]

  protected override readonly refreshable = true

  protected override get headingVisible() {
    return false
  }

  protected override heading() {
    return 'Policies'
  }

  protected override async read(signal: AbortSignal) {
    const { repositories } = await repositoryOverview(signal)
    const organizations = organizationsOf(repositories)
    const [only] = organizations
    if (organizations.length === 1 && only) {
      this.dispatchEvent(
        new CustomEvent<string>('route-replace', {
          bubbles: true,
          composed: true,
          detail: policiesPath(only.owner),
        }),
      )
    }
    return organizations
  }

  protected override content(organizations?: Organization[]) {
    if (organizations === undefined) {
      return html`${nothing}`
    }
    if (organizations.length === 0) {
      return html`<pb-empty-state heading="No organizations"
        message="No organization is visible to you."></pb-empty-state>`
    }
    return html`<pb-data-table label="Organizations" hide-caption name="organizations"
      .columns=${columns} .rows=${organizationRows(organizations)} row-header-column="0"></pb-data-table>`
  }
}

customElements.define('pb-organizations', OrganizationsView)
