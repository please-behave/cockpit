import { type CSSResult, css, html } from 'lit'
import { type Deployment, deployments } from '../api/client'
import {
  type FilterChange,
  type FilterChip,
  type FilterField,
  filterAdded,
  filterValues,
  matchesFilter,
  readFilters,
  searchTerms,
} from '../components/filter-state'
import '../components/pb-empty-state'
import '../components/pb-filter-bar'
import { outcomeLabel } from '../components/pb-status-pill'
import { CockpitView } from './cockpit-view'
import {
  compareEvidence,
  type DeploymentGroup,
  evidenceStatus,
  groupedDeploymentTable,
  statuses,
  targetKey,
  targetLabel,
} from './deployment-table'
import { authMethodLabels } from './sender'

type GroupBy = 'target' | 'repository'

function groupDeployments(entries: Deployment[], groupBy: GroupBy) {
  const groups = new Map<string, DeploymentGroup>()
  for (const entry of entries) {
    const byTarget = groupBy === 'target'
    const key = byTarget ? targetKey(entry.target) : entry.repository
    const group = groups.get(key)
    if (group) {
      group.rows.push(entry)
    } else {
      groups.set(key, {
        key,
        label: byTarget ? targetLabel(entry.target) : entry.repository,
        rows: [entry],
      })
    }
  }
  return [...groups.values()].sort(
    (a, b) =>
      compareEvidence(a.rows[0], b.rows[0]) || a.label.localeCompare(b.label),
  )
}

function deploymentFilters(entries: Deployment[]): FilterField[] {
  const targets = new Set(entries.map(({ target }) => targetKey(target)))
  return [
    {
      key: 'target',
      values: [...targets].sort((a, b) => a.localeCompare(b)),
      label: targetFilterLabel,
    },
    {
      key: 'repository',
      values: [...new Set(entries.map(({ repository }) => repository))].sort(
        (a, b) => a.localeCompare(b),
      ),
    },
    { key: 'evidence', fixed: statuses, label: outcomeLabel },
    {
      key: 'authentication',
      fixed: Object.keys(authMethodLabels),
      label: (value) =>
        authMethodLabels[value as keyof typeof authMethodLabels] ?? value,
    },
  ]
}

function targetFilterLabel(value: string) {
  try {
    const identity: unknown = JSON.parse(value)
    if (
      Array.isArray(identity) &&
      identity.length === 2 &&
      typeof identity[0] === 'string' &&
      typeof identity[1] === 'string'
    ) {
      return targetLabel({ owner: identity[0], name: identity[1] })
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error
    }
  }
  return value
}

function matchesDeployment(terms: string[], entry: Deployment) {
  const fields = [
    targetLabel(entry.target),
    entry.repository,
    entry.version,
    entry.commit,
    entry.reported_commit,
    outcomeLabel(evidenceStatus(entry)),
  ].map((field) => field?.toLowerCase())
  return terms.every((term) => fields.some((field) => field?.includes(term)))
}

export class DeploymentsView extends CockpitView<Deployment[]> {
  static override properties = { search: { attribute: false } }

  declare search: string | undefined

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
    @layer components {
      :host { overflow-wrap: anywhere; overflow-anchor: none; }

      .controls {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, max-content);
        align-items: start;
        gap: var(--space-3) var(--space-4);
      }

      label {
        display: grid;
        gap: var(--space-1);
      }

      select { min-inline-size: 0; }

      pb-data-table { margin-block-start: var(--space-4); }

      p { margin: 0; }

      @media (max-width: 36rem) {
        .controls { grid-template-columns: minmax(0, 1fr); }
      }
    }
  `,
  ]

  private groupBy: GroupBy = 'target'
  private fields: FilterField[] = []

  constructor() {
    super()
    this.addEventListener('filter-add', (event) =>
      this.addFilter(event as CustomEvent<FilterChip>),
    )
  }

  protected override readonly refreshable = true
  protected override get headingVisible() {
    return false
  }
  protected override heading() {
    return 'Deployments'
  }
  protected override read(signal: AbortSignal) {
    return deployments(signal)
  }

  private changeGrouping(event: Event) {
    const { value } = event.currentTarget as HTMLSelectElement
    this.groupBy = value === 'repository' ? 'repository' : 'target'
    this.requestUpdate()
  }

  private addFilter(event: CustomEvent<FilterChip>) {
    const change = filterAdded(this.search ?? '', this.fields, event.detail)
    if (change) {
      this.dispatchEvent(
        new CustomEvent<FilterChange>('filter-change', {
          detail: change,
          bubbles: true,
          composed: true,
        }),
      )
    }
  }

  private controls(fields: FilterField[], search: string) {
    return html`
      <div class="controls">
        <pb-filter-bar label="Search and filter deployments" .fields=${fields} .search=${search}></pb-filter-bar>
        <label>Group by
          <select @change=${this.changeGrouping}>
            <option value="target">Target</option>
            <option value="repository">Repository</option>
          </select>
        </label>
      </div>`
  }

  protected override content(entries?: Deployment[]) {
    if (!entries) {
      return html``
    }
    const search = this.search ?? ''
    const fields = deploymentFilters(entries)
    this.fields = fields
    const { chips, query } = readFilters(search, fields)
    const targets = filterValues(chips, 'target')
    const repositories = filterValues(chips, 'repository')
    const evidence = filterValues(chips, 'evidence')
    const authentication = filterValues(chips, 'authentication')
    const terms = searchTerms(query)
    const hasSelection =
      this.groupBy !== 'target' || chips.length > 0 || terms.length > 0
    const matching = entries
      .filter(
        (entry) =>
          matchesFilter(targets, targetKey(entry.target)) &&
          matchesFilter(repositories, entry.repository) &&
          matchesFilter(evidence, evidenceStatus(entry)) &&
          matchesFilter(authentication, entry.auth_method) &&
          (terms.length === 0 || matchesDeployment(terms, entry)),
      )
      .sort(
        (a, b) =>
          compareEvidence(a, b) ||
          a.repository.localeCompare(b.repository) ||
          targetLabel(a.target).localeCompare(targetLabel(b.target)),
      )
    const groups = groupDeployments(matching, this.groupBy)
    return html`
      ${entries.length > 0 || hasSelection ? this.controls(fields, search) : ''}
      <p class="assistive" role="status">${matching.length} matching ${matching.length === 1 ? 'deployment' : 'deployments'}</p>
      ${
        groups.length > 0
          ? groupedDeploymentTable(groups, this.groupBy)
          : html`
        <pb-empty-state heading=${entries.length > 0 ? 'No matching deployments' : 'No deployments'}
          message=${entries.length > 0 ? 'Try changing the filters.' : 'No deployment has been recorded yet.'}></pb-empty-state>`
      }
    `
  }
}

customElements.define('pb-deployments', DeploymentsView)
