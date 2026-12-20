import {
  css,
  html,
  nothing,
  type CSSResult,
  type PropertyValues,
  type TemplateResult,
} from 'lit'
import {
  deployments,
  releases,
  repositoryOverview,
  type Deployment,
  type DeploymentTarget,
  type ReleaseSummary,
  type RepositoryOverviewEntry,
} from '../api/client'
import {
  dispatchAddedFilter,
  filterValues,
  readFilters,
  type FilterChange,
  type FilterField,
} from '../components/filter-state'
import type {
  DataTableColumn,
  DataTableOrder,
  DataTableRow,
} from '../components/pb-data-table'
import '../components/pb-breadcrumb'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-filter-bar'
import '../components/pb-presets'
import '../components/pb-relative-time'
import '../components/pb-scope-switch'
import type { Preset } from '../components/pb-presets'
import { organizationsIn, scopeEmptyState } from '../components/pb-scope-switch'
import { repositoryReference } from '../components/repository-reference'
import '../components/pb-rule-set-summary'
import '../components/pb-status-pill'
import '../components/pb-tooltip'
import { counted } from '../line-breaks'
import {
  applyDefaultScope,
  effectiveScope,
  inScope,
  scoped,
  watchScope,
} from '../scope'
import { targetCell, targetLabel } from './deployment-table'
import { CockpitView } from './cockpit-view'
import { evidencePath } from './evidence-address'
import { releasePath } from './router'
import { compareAuthMethods, senderCell } from './sender'

type ReleaseRow = DataTableRow & {
  entry: ReleaseSummary
  places: DeploymentTarget[]
}

/** The result of the CI run of a release commit: the ledger's selected evidence, or none recorded. */
type Check = 'FAIL' | 'ERROR' | 'PASS' | 'none'

const checkOf = ({ evidence }: ReleaseSummary): Check =>
  evidence?.overall ?? 'none'

function column(
  key: string,
  label: string,
  share: number,
  compare: (a: ReleaseRow, b: ReleaseRow) => number,
  filterKey?: string,
): DataTableColumn<ReleaseRow> {
  return { key, label, share, compare, ...(filterKey ? { filterKey } : {}) }
}

const checkOrder: readonly Check[] = ['FAIL', 'ERROR', 'none', 'PASS']

const releaseColumns: DataTableColumn<ReleaseRow>[] = [
  column('release', 'Release', 14, (a, b) =>
    a.entry.version.localeCompare(b.entry.version, undefined, {
      numeric: true,
    }),
  ),
  column(
    'repository',
    'Repository',
    20,
    (a, b) => a.entry.repository.localeCompare(b.entry.repository),
    'repository',
  ),
  column(
    'released',
    'Released',
    11,
    (a, b) => Date.parse(a.entry.received_at) - Date.parse(b.entry.received_at),
  ),
  column(
    'check',
    'Check',
    11,
    (a, b) =>
      checkOrder.indexOf(checkOf(a.entry)) -
      checkOrder.indexOf(checkOf(b.entry)),
  ),
  column('commit', 'Commit', 10, (a, b) =>
    a.entry.commit.localeCompare(b.entry.commit),
  ),
  column(
    'reported-by',
    'Reported by',
    18,
    (a, b) =>
      a.entry.sender.localeCompare(b.entry.sender) ||
      compareAuthMethods(a.entry.auth_method, b.entry.auth_method),
    'reported-by',
  ),
  column('where', 'Where it runs', 16, (a, b) =>
    a.places
      .map(targetLabel)
      .join(' ')
      .localeCompare(b.places.map(targetLabel).join(' ')),
  ),
]

// The ledger bounds each repeatable filter and each text value.
const repeatLimit = 10
const textLimit = 256
const searchTerm = /[^\p{White_Space}]/u
const filterFields: FilterField[] = [
  { key: 'repository', max: repeatLimit },
  { key: 'reported-by', max: repeatLimit },
]

const checkLabels: Record<Check, string> = {
  FAIL: 'Failed',
  ERROR: 'Could not run',
  PASS: 'Passed',
  none: 'No CI run recorded',
}

/** The checks the address selects; any other value counts as absent. */
function selectedChecks(search: string): Check[] {
  return new URLSearchParams(search)
    .getAll('check')
    .filter((value): value is Check => Object.hasOwn(checkLabels, value))
}

const directions = { asc: 'ascending', desc: 'descending' } as const

/** The part of the address the reads depend on. */
function readKey(search: string) {
  const params = new URLSearchParams(search)
  for (const key of ['sort', 'dir', 'check']) {
    params.delete(key)
  }
  return params.toString()
}

/** The order the address names; an unknown column or direction counts as absent. */
function addressedOrder(search: string): DataTableOrder | undefined {
  const params = new URLSearchParams(search)
  const key = params.get('sort')
  const dir = params.get('dir') ?? 'asc'
  return key !== null &&
    releaseColumns.some((candidate) => candidate.key === key) &&
    Object.hasOwn(directions, dir)
    ? { key, direction: directions[dir as keyof typeof directions] }
    : undefined
}

function orderSearch(search: string, { key, direction }: DataTableOrder) {
  const params = new URLSearchParams(search)
  params.set('sort', key)
  params.set('dir', direction === 'descending' ? 'desc' : 'asc')
  return `?${params}`
}

/** Releases whose commit failed or has no CI run recorded first, then by repository. */
function attentionFirst(a: ReleaseRow, b: ReleaseRow) {
  const attention = (row: ReleaseRow) => Number(checkOf(row.entry) !== 'PASS')
  return (
    attention(b) - attention(a) ||
    a.entry.repository.localeCompare(b.entry.repository)
  )
}

function ordered(rows: ReleaseRow[], order: DataTableOrder | undefined) {
  const compare = releaseColumns.find(
    (candidate) => candidate.key === order?.key,
  )?.compare
  if (!(order && compare)) {
    return [...rows].sort(attentionFirst)
  }
  const sign = order.direction === 'descending' ? -1 : 1
  return [...rows].sort(
    (a, b) => sign * (compare(a, b) || attentionFirst(a, b)),
  )
}

/** The address of the tab with one check, or every check when none is given; all else is kept. */
function checkPath(search: string, check?: Check) {
  const params = new URLSearchParams(search)
  params.delete('check')
  if (check !== undefined) {
    params.set('check', check)
  }
  return evidencePath('releases', params)
}

function presetItems(search: string, rows: readonly ReleaseRow[]): Preset[] {
  const [selected, ...more] = selectedChecks(search)
  const single = more.length === 0 ? selected : undefined
  const count = (check: Check) =>
    rows.filter((row) => checkOf(row.entry) === check).length
  return [
    {
      label: 'All',
      href: checkPath(search),
      count: rows.length,
      current: selected === undefined,
    },
    ...(['FAIL', 'none'] as const).map((check) => ({
      label: checkLabels[check],
      href: checkPath(search, check),
      count: count(check),
      current: single === check,
    })),
  ]
}

/** A count that links to the list it counts, with its word when one follows. */
function countLink(count: number, href: string, label?: string) {
  return html`<a data-route href=${scoped(href)}>${label ? counted(count, label) : count}</a>`
}

function joined(parts: TemplateResult[]) {
  if (parts.length < 2) {
    return parts
  }
  return [
    ...parts
      .slice(0, -1)
      .flatMap((part, index) => (index ? [', ', part] : [part])),
    ' and ',
    parts.at(-1),
  ]
}

/** How the CI runs of the release commits shown ended, each number linking to its list. */
function checkSentence(search: string, rows: readonly ReleaseRow[]) {
  const count = (check: Check) =>
    rows.filter((row) => checkOf(row.entry) === check).length
  const failed = count('FAIL')
  const errors = count('ERROR')
  const none = count('none')
  if (failed + errors + none === 0) {
    return html`The CI run of every release commit passed.`
  }
  const parts = [
    html`The CI run of ${countLink(failed, checkPath(search, 'FAIL'), failed === 1 ? 'release commit' : 'release commits')} failed`,
    ...(errors > 0
      ? [html`${countLink(errors, checkPath(search, 'ERROR'))} could not run`]
      : []),
    ...(none > 0
      ? [
          html`${countLink(none, checkPath(search, 'none'))} ${none === 1 ? 'has' : 'have'} none recorded`,
        ]
      : []),
  ]
  return html`${joined(parts)}.`
}

function releaseRow(
  entry: ReleaseSummary,
  places: DeploymentTarget[],
): ReleaseRow {
  const check = checkOf(entry)
  return {
    key: `${entry.repository} ${entry.version}`,
    entry,
    places,
    filters: {
      repository: { value: entry.repository },
      'reported-by': { value: entry.sender },
    },
    cells: [
      html`<pb-tooltip text-value external-trigger .description=${entry.version}>
        <a data-route href=${scoped(releasePath(entry.repository, entry.version))}>${entry.version}</a>
      </pb-tooltip>`,
      repositoryReference(entry.repository),
      html`<pb-relative-time .value=${entry.received_at}></pb-relative-time>`,
      check === 'none'
        ? html`<span class="muted">Not recorded</span>`
        : html`<pb-status-pill .status=${check}></pb-status-pill>`,
      html`<pb-commit-link .repository=${entry.repository} .commit=${entry.commit}></pb-commit-link>`,
      senderCell(entry.sender, entry.auth_method),
      places.length > 0
        ? html`${places.map(
            (target, index) => html`${index ? ', ' : ''}${targetCell(target)}`,
          )}`
        : html`<span class="muted">Not deployed</span>`,
    ],
  }
}

/** The targets where each release runs now, by repository and version. */
function placesOf(current: readonly Deployment[]) {
  const places = new Map<string, DeploymentTarget[]>()
  for (const deployment of current) {
    if (deployment.version === null) {
      continue
    }
    const key = `${deployment.repository} ${deployment.version}`
    places.set(key, [...(places.get(key) ?? []), deployment.target])
  }
  return places
}

interface ReleaseResults {
  search: string
  /** The one repository whose every release is listed, or undefined for the latest of each. */
  history: string | undefined
  rows: ReleaseRow[]
  overview: RepositoryOverviewEntry[]
}

export class ReleasesView extends CockpitView<ReleaseResults> {
  static override properties = { search: { attribute: false } }

  declare search: string | undefined

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
    @layer components {
      :host { overflow-anchor: none; }

      pb-filter-bar, pb-presets, pb-scope-switch { margin-block-end: var(--space-4); }

      .verdict { margin-block: var(--space-3); }
    }
  `,
  ]

  protected override readonly refreshable = true
  private unwatchScope?: () => void

  constructor() {
    super()
    this.addEventListener('filter-add', (event) =>
      dispatchAddedFilter(this, this.search ?? '', filterFields, event),
    )
    this.addEventListener('order-change', (event) =>
      this.changeAddress(
        orderSearch(
          this.search ?? '',
          (event as CustomEvent<DataTableOrder>).detail,
        ),
        'replace',
      ),
    )
  }

  override connectedCallback() {
    super.connectedCallback()
    this.unwatchScope = watchScope(() => this.requestUpdate())
  }

  override disconnectedCallback() {
    this.unwatchScope?.()
    super.disconnectedCallback()
  }

  private changeAddress(search: string, history: FilterChange['history']) {
    this.dispatchEvent(
      new CustomEvent<FilterChange>('filter-change', {
        detail: { search, history },
        bubbles: true,
        composed: true,
      }),
    )
  }

  protected override willUpdate(changed: PropertyValues<this>) {
    // The order and the check preset apply to the rows already read.
    if (
      this.hasUpdated &&
      changed.has('search') &&
      readKey(this.search ?? '') !== readKey(changed.get('search') ?? '')
    ) {
      void this.load()
    }
  }

  protected override get headingVisible() {
    return false
  }

  protected override heading() {
    return 'Releases'
  }

  protected override breadcrumb() {
    return html`<pb-breadcrumb .crumbs=${[{ label: 'Evidence' }]}></pb-breadcrumb>`
  }

  protected override async read(signal: AbortSignal): Promise<ReleaseResults> {
    const search = this.search ?? ''
    const { chips, query } = readFilters(search, filterFields)
    const q = [...query].slice(0, textLimit).join('')
    const repositories = filterValues(chips, 'repository')
    const [history] = repositories.length === 1 ? repositories : []
    const [entries, current, overview] = await Promise.all([
      releases(history ?? null, signal, {
        repository: repositories,
        sender: filterValues(chips, 'reported-by'),
        ...(searchTerm.test(q) ? { q } : {}),
      }),
      deployments(signal, history),
      repositoryOverview(signal),
    ])
    if (history === undefined) {
      applyDefaultScope(this, overview.repositories)
    }
    const places = placesOf(current)
    const rows = entries.map((entry) =>
      releaseRow(
        entry,
        places.get(`${entry.repository} ${entry.version}`) ?? [],
      ),
    )
    return { search, history, rows, overview: overview.repositories }
  }

  /** The rows of the scope, before the check of the preset. */
  private scopedRows({ history, rows, overview }: ReleaseResults) {
    if (history !== undefined) {
      return rows
    }
    const scope = effectiveScope(overview)
    const known = new Map(overview.map((entry) => [entry.repository, entry]))
    return rows.filter(({ entry }) =>
      inScope(
        known.get(entry.repository) ?? { repository: entry.repository },
        scope,
      ),
    )
  }

  private verdict(results: ReleaseResults, rows: readonly ReleaseRow[]) {
    const search = this.search ?? ''
    const repositories = countLink(
      rows.length,
      checkPath(search),
      rows.length === 1 ? 'repository' : 'repositories',
    )
    const subject = results.history
      ? html`${results.history} has ${countLink(rows.length, checkPath(search), rows.length === 1 ? 'release' : 'releases')}.`
      : html`${repositories} ${rows.length === 1 ? 'has' : 'have'} a release.`
    return html`<p id="verdict" class="verdict">${subject} ${checkSentence(search, rows)}</p>`
  }

  private historyNote(history: string) {
    const params = new URLSearchParams(this.search ?? '')
    params.delete('repository')
    return html`<p>Every release of ${history}, newest first.
      <a data-route href=${scoped(evidencePath('releases', params))}>All repositories</a></p>`
  }

  private empty(results: ReleaseResults, filtered: boolean) {
    if (filtered) {
      return html`<pb-empty-state heading="No matching releases" message="Try changing the filters."></pb-empty-state>`
    }
    if (results.history !== undefined) {
      return html`<pb-empty-state heading="No releases" message="No release has been recorded for this repository."></pb-empty-state>`
    }
    return scopeEmptyState(
      this,
      effectiveScope(results.overview),
      organizationsIn(results.overview),
      'No release has been recorded yet.',
    )
  }

  private list(results: ReleaseResults) {
    const search = this.search ?? ''
    const { chips, query } = readFilters(search, filterFields)
    const inScopeRows = this.scopedRows(results)
    const checks = selectedChecks(search)
    const shown = inScopeRows.filter(
      ({ entry }) => checks.length === 0 || checks.includes(checkOf(entry)),
    )
    const filtered =
      chips.length > 0 || searchTerm.test(query) || checks.length > 0
    return html`
      ${inScopeRows.length > 0 ? this.verdict(results, inScopeRows) : nothing}
      ${results.history === undefined ? nothing : this.historyNote(results.history)}
      <pb-presets label="Releases by the CI run of their commit" .items=${presetItems(search, inScopeRows)}></pb-presets>
      <pb-filter-bar label="Search and filter releases" .fields=${this.fields(results)} .search=${search}></pb-filter-bar>
      ${
        shown.length > 0
          ? html`<pb-data-table label="Releases" name="releases" hide-caption addressed-order
              .columns=${releaseColumns} .order=${addressedOrder(search)}
              .rows=${ordered(shown, addressedOrder(search))} row-header-column="0"></pb-data-table>`
          : this.empty(results, filtered)
      }
    `
  }

  private fields(results: ReleaseResults): FilterField[] {
    const values = (pick: (entry: ReleaseSummary) => string) =>
      [...new Set(results.rows.map(({ entry }) => pick(entry)))].sort((a, b) =>
        a.localeCompare(b),
      )
    return filterFields.map((field) => ({
      ...field,
      values: values((entry) =>
        field.key === 'repository' ? entry.repository : entry.sender,
      ),
    }))
  }

  protected override content(results?: ReleaseResults) {
    const current =
      results && readKey(results.search) === readKey(this.search ?? '')
        ? results
        : undefined
    return html`
      ${
        current?.history === undefined && current
          ? html`<pb-scope-switch .scope=${effectiveScope(current.overview)}
              .organizations=${organizationsIn(current.overview)}></pb-scope-switch>`
          : nothing
      }
      ${current ? this.list(current) : nothing}
      <p class="muted">Check is the CI run of the release commit, the run the
        ledger selects at the CI checkpoint for that commit; whether a release
        was evidenced in full is on its page. The list holds the latest release
        of each repository; older releases are listed per repository.</p>
    `
  }
}

customElements.define('pb-releases', ReleasesView)
