import { type CSSResult, css, html, nothing } from 'lit'
import {
  type Deployment,
  deployments,
  type ReleaseVerdict,
  releases,
  type RepositoryOverviewEntry,
  repositoryOverview,
} from '../api/client'
import {
  dispatchAddedFilter,
  type FilterChange,
  type FilterField,
  filterValues,
  matchesFilter,
  readFilters,
  searchTerms,
} from '../components/filter-state'
import type { DataTableOrder } from '../components/pb-data-table'
import '../components/pb-breadcrumb'
import '../components/pb-empty-state'
import '../components/pb-filter-bar'
import '../components/pb-presets'
import '../components/pb-scope-switch'
import type { Preset } from '../components/pb-presets'
import { organizationsIn, scopeEmptyState } from '../components/pb-scope-switch'
import { outcomeLabel } from '../components/pb-status-pill'
import { KeyedRead } from '../keyed-read'
import { counted } from '../line-breaks'
import {
  applyDefaultScope,
  effectiveScope,
  repositoryInScope,
  scoped,
  watchScope,
} from '../scope'
import { CockpitView } from './cockpit-view'
import {
  compareEvidence,
  evidenceStatus,
  targetKey,
  targetLabel,
} from './deployment-table'
import {
  type Check,
  checkOf,
  deploymentColumns,
  deploymentsTable,
  type Grouping,
  releaseKey,
} from './deployments-table'
import { evidencePath } from './evidence-address'
import { authMethodLabels } from './sender'

interface DeploymentResults {
  entries: Deployment[]
  overview: RepositoryOverviewEntry[]
}

const checks: readonly Check[] = ['FAIL', 'ERROR', 'PASS', 'none']
/** The checks that did not pass or are not recorded. */
const unchecked: readonly Check[] = ['FAIL', 'ERROR', 'none']

function selectedChecks(search: string): Check[] {
  return new URLSearchParams(search)
    .getAll('check')
    .filter((value): value is Check => checks.includes(value as Check))
}

const groupings: Record<Grouping, string> = {
  target: 'Target',
  repository: 'Repository',
  none: 'Nothing',
}

/** The grouping of the address; target when absent or unknown. */
function groupingOf(search: string): Grouping {
  const value = new URLSearchParams(search).get('group')
  return value === 'repository' || value === 'none' ? value : 'target'
}

const directions = { asc: 'ascending', desc: 'descending' } as const

function addressedOrder(search: string): DataTableOrder | undefined {
  const params = new URLSearchParams(search)
  const key = params.get('sort')
  const dir = params.get('dir') ?? 'asc'
  return key !== null &&
    deploymentColumns.some((candidate) => candidate.key === key) &&
    Object.hasOwn(directions, dir)
    ? { key, direction: directions[dir as keyof typeof directions] }
    : undefined
}

/** The address of the tab with its parameters changed; all else is kept. */
function tabPath(search: string, change: (params: URLSearchParams) => void) {
  const params = new URLSearchParams(search)
  change(params)
  return evidencePath('deployments', params)
}

function checkPath(search: string, selected: readonly Check[]) {
  return tabPath(search, (params) => {
    params.delete('check')
    for (const check of selected) {
      params.append('check', check)
    }
  })
}

function filterFields(entries: readonly Deployment[]): FilterField[] {
  const values = (pick: (entry: Deployment) => string) =>
    [...new Set(entries.map(pick))].sort((a, b) => a.localeCompare(b))
  return [
    {
      key: 'target',
      values: values(({ target }) => targetKey(target)),
      label: targetFilterLabel,
    },
    { key: 'repository', values: values(({ repository }) => repository) },
    { key: 'reported-by', values: values(({ sender }) => sender) },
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
    entry.sender,
    outcomeLabel(evidenceStatus(entry)),
  ].map((field) => field?.toLowerCase())
  return terms.every((term) => fields.some((field) => field?.includes(term)))
}

/** Deployments whose CI run did not pass or is not recorded first, then by repository and target. */
function attentionFirst(a: Deployment, b: Deployment) {
  return (
    compareEvidence(a, b) ||
    a.repository.localeCompare(b.repository) ||
    targetLabel(a.target).localeCompare(targetLabel(b.target))
  )
}

export class DeploymentsView extends CockpitView<DeploymentResults> {
  static override properties = { search: { attribute: false } }

  declare search: string | undefined

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
    @layer components {
      :host { overflow-wrap: anywhere; overflow-anchor: none; }

      pb-presets, pb-scope-switch { margin-block-end: var(--space-4); }

      .verdict { margin-block: var(--space-3); }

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

      @media (max-width: 36rem) {
        .controls { grid-template-columns: minmax(0, 1fr); }
      }
    }
  `,
  ]

  protected override readonly refreshable = true
  private unwatchScope?: () => void
  private fields: FilterField[] = []
  /** The verdicts of the latest releases, read apart so the deployments show at once. */
  private readonly verdicts = new KeyedRead<Map<string, ReleaseVerdict>>(this)

  protected override willUpdate() {
    this.verdicts.follow('latest', async (signal) => {
      const latest = await releases(null, signal, { verdict: 'true' })
      return new Map(
        latest.flatMap(({ repository, version, verdict }) =>
          verdict
            ? [[releaseKey({ repository, version }), verdict] as const]
            : [],
        ),
      )
    })
  }

  constructor() {
    super()
    this.addEventListener('filter-add', (event) =>
      dispatchAddedFilter(this, this.search ?? '', this.fields, event),
    )
    this.addEventListener('order-change', (event) => {
      const { key, direction } = (event as CustomEvent<DataTableOrder>).detail
      this.changeAddress((params) => {
        params.set('sort', key)
        params.set('dir', direction === 'descending' ? 'desc' : 'asc')
      })
    })
  }

  override connectedCallback() {
    super.connectedCallback()
    this.unwatchScope = watchScope(() => this.requestUpdate())
  }

  override disconnectedCallback() {
    this.unwatchScope?.()
    super.disconnectedCallback()
  }

  protected override get headingVisible() {
    return false
  }

  protected override heading() {
    return 'Deployments'
  }

  protected override breadcrumb() {
    return html`<pb-breadcrumb .crumbs=${[{ label: 'Evidence' }]}></pb-breadcrumb>`
  }

  protected override async read(
    signal: AbortSignal,
  ): Promise<DeploymentResults> {
    const [entries, overview] = await Promise.all([
      deployments(signal),
      repositoryOverview(signal),
    ])
    applyDefaultScope(this, overview.repositories)
    return { entries, overview: overview.repositories }
  }

  private changeAddress(change: (params: URLSearchParams) => void) {
    const params = new URLSearchParams(this.search ?? '')
    change(params)
    this.dispatchEvent(
      new CustomEvent<FilterChange>('filter-change', {
        detail: { search: `?${params}`, history: 'replace' },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private changeGrouping(event: Event) {
    const { value } = event.currentTarget as HTMLSelectElement
    this.changeAddress((params) => {
      if (value === 'target') {
        params.delete('group')
      } else {
        params.set('group', value)
      }
    })
  }

  /** The deployments of the scope that match the filter bar, before the check of the preset. */
  private matching({ entries, overview }: DeploymentResults) {
    const { chips, query } = readFilters(this.search ?? '', this.fields)
    const included = repositoryInScope(overview)
    const values = (key: string) => filterValues(chips, key)
    const terms = searchTerms(query)
    return entries
      .filter(
        (entry) =>
          included(entry.repository) &&
          matchesFilter(values('target'), targetKey(entry.target)) &&
          matchesFilter(values('repository'), entry.repository) &&
          matchesFilter(values('reported-by'), entry.sender) &&
          matchesFilter(values('authentication'), entry.auth_method) &&
          (terms.length === 0 || matchesDeployment(terms, entry)),
      )
      .sort(attentionFirst)
  }

  private verdict(rows: readonly Deployment[]) {
    const search = this.search ?? ''
    const count = rows.filter((entry) =>
      unchecked.includes(checkOf(entry)),
    ).length
    const running = html`<a data-route href=${scoped(checkPath(search, []))}>${counted(rows.length, rows.length === 1 ? 'deployment' : 'deployments')}</a>`
    if (count === 0) {
      return html`<p id="verdict" class="verdict">${running} ${rows.length === 1 ? 'is' : 'are'} running, each with a passed CI run.</p>`
    }
    return html`<p id="verdict" class="verdict">${running} ${rows.length === 1 ? 'is' : 'are'} running.
      <a data-route href=${scoped(checkPath(search, unchecked))}>${count}</a> ${count === 1 ? 'runs' : 'run'} something
      whose CI run did not pass or is not recorded.</p>`
  }

  private presets(rows: readonly Deployment[]): Preset[] {
    const search = this.search ?? ''
    const selected = selectedChecks(search)
    const count = (check: Check) =>
      rows.filter((entry) => checkOf(entry) === check).length
    const only = (check: Check) =>
      selected.length === 1 && selected[0] === check
    return [
      {
        label: 'All',
        href: checkPath(search, []),
        count: rows.length,
        current: selected.length === 0,
      },
      {
        label: 'CI run failed',
        href: checkPath(search, ['FAIL']),
        count: count('FAIL'),
        current: only('FAIL'),
      },
      {
        label: 'No CI run recorded',
        href: checkPath(search, ['none']),
        count: count('none'),
        current: only('none'),
      },
    ]
  }

  private controls(search: string) {
    const grouping = groupingOf(search)
    return html`
      <div class="controls">
        <pb-filter-bar label="Search and filter deployments" .fields=${this.fields} .search=${search}></pb-filter-bar>
        <label>Group by
          <select @change=${this.changeGrouping}>
            ${Object.entries(groupings).map(
              ([value, label]) =>
                html`<option value=${value} ?selected=${value === grouping}>${label}</option>`,
            )}
          </select>
        </label>
      </div>`
  }

  private empty(results: DeploymentResults, filtered: boolean) {
    if (filtered) {
      return html`<pb-empty-state heading="No matching deployments" message="Try changing the filters."></pb-empty-state>`
    }
    return scopeEmptyState(
      this,
      effectiveScope(results.overview),
      organizationsIn(results.overview),
      'No deployment has been recorded yet.',
    )
  }

  protected override content(results?: DeploymentResults) {
    if (!results) {
      return html``
    }
    const search = this.search ?? ''
    this.fields = filterFields(results.entries)
    const { chips, query } = readFilters(search, this.fields)
    const rows = this.matching(results)
    const selected = selectedChecks(search)
    const shown = rows.filter(
      (entry) => selected.length === 0 || selected.includes(checkOf(entry)),
    )
    const filtered =
      chips.length > 0 || searchTerms(query).length > 0 || selected.length > 0
    return html`
      <pb-scope-switch .scope=${effectiveScope(results.overview)}
        .organizations=${organizationsIn(results.overview)}></pb-scope-switch>
      ${rows.length > 0 ? this.verdict(rows) : nothing}
      <pb-presets label="Deployments by the CI run of their commit" .items=${this.presets(rows)}></pb-presets>
      ${this.controls(search)}
      <p class="assistive" role="status">${shown.length} matching ${shown.length === 1 ? 'deployment' : 'deployments'}</p>
      ${
        shown.length > 0
          ? deploymentsTable(
              shown,
              groupingOf(search),
              addressedOrder(search),
              this.verdicts.state.kind === 'loaded'
                ? this.verdicts.state.value
                : undefined,
            )
          : this.empty(results, filtered)
      }
      <p class="muted">Check is the CI run of the deployed commit, the run the
        ledger selects at the CI checkpoint for that commit. Evidenced is the
        verdict of the release a target runs, where it is the latest release of
        its repository. The list holds what runs on each target now.</p>
    `
  }
}

customElements.define('pb-deployments', DeploymentsView)
