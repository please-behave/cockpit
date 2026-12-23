import { css, html, nothing, type CSSResult, type PropertyValues } from 'lit'
import {
  deployments,
  releases,
  report,
  repositoryOverview,
  type Deployment,
  type DeploymentTarget,
  type ReleaseVerdict,
  type RepositoryOverviewEntry,
} from '../api/client'
import {
  dispatchAddedFilter,
  filterValues,
  readFilters,
  type FilterChange,
  type FilterField,
} from '../components/filter-state'
import type { DataTableOrder } from '../components/pb-data-table'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-evidence-tabs'
import '../components/pb-filter-bar'
import '../components/pb-period-control'
import '../components/pb-presets'
import '../components/pb-relative-time'
import '../components/pb-scope-switch'
import { organizationsIn, scopeEmptyState } from '../components/pb-scope-switch'
import '../components/pb-rule-set-summary'
import '../components/pb-status-pill'
import '../components/pb-tooltip'
import { KeyedRead } from '../keyed-read'
import { type PeriodDays, periods } from '../period'
import {
  applyDefaultScope,
  effectiveScope,
  repositoryInScope,
  scoped,
  watchScope,
} from '../scope'
import { CockpitView } from './cockpit-view'
import { evidencePath } from './evidence-address'
import { periodQuery, trendSelection } from './overview-trend'
import { selectedVerdicts } from './release-verdict'
import {
  checkSentence,
  countLink,
  type ListedRelease,
  ordered,
  presetItems,
  presetPath,
  type ReleaseRow,
  releaseColumns,
  releaseRow,
  selected,
  selectedChecks,
  type Shown,
  shownColumns,
  verdictSentence,
} from './releases-list'

// The ledger bounds each repeatable filter and each text value.
const repeatLimit = 10
const textLimit = 256
const searchTerm = /[^\p{White_Space}]/u
const filterFields: FilterField[] = [
  { key: 'repository', max: repeatLimit },
  { key: 'reported-by', max: repeatLimit },
]

const directions = { asc: 'ascending', desc: 'descending' } as const

/** The part of the address the reads depend on. */
function readKey(search: string) {
  const params = new URLSearchParams(search)
  for (const key of ['sort', 'dir', 'check', 'verdict']) {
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

/** The period the address names through the parameter period, or undefined for the latest releases. */
function addressedPeriod(search: string): PeriodDays | undefined {
  const value = new URLSearchParams(search).get('period')
  return periods.find((days) => String(days) === value)
}

interface ReleaseResults {
  search: string
  /** The one repository whose every release is listed, or undefined for a list of repositories. */
  history: string | undefined
  entries: ListedRelease[]
  places: Map<string, DeploymentTarget[]>
  overview: RepositoryOverviewEntry[]
  /** The releases of a period, read with their verdicts and without their checks. */
  period?: { days: PeriodDays; total: number } | undefined
}

/** Whether a release answers the filters of the address, for the read of a period that takes none. */
function matchesFilters(search: string, entry: ListedRelease) {
  const { chips, query } = readFilters(search, filterFields)
  const repositories = filterValues(chips, 'repository')
  const senders = filterValues(chips, 'reported-by')
  const text = [entry.repository, entry.version, entry.sender]
    .join(' ')
    .toLowerCase()
  return (
    (repositories.length === 0 || repositories.includes(entry.repository)) &&
    (senders.length === 0 || senders.includes(entry.sender)) &&
    query
      .split(/\s+/u)
      .filter(Boolean)
      .every((term) => text.includes(term.toLowerCase()))
  )
}

export class ReleasesView extends CockpitView<ReleaseResults> {
  static override properties = { search: { attribute: false } }

  declare search: string | undefined

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
    @layer components {
      :host { overflow-anchor: none; }

      .choices { margin-block-end: var(--space-2); }
      .choices p { margin-block: 0; }
      .verdict { margin-block: var(--space-2); }
      pb-data-table { margin-block-start: var(--space-2); }

      .verdict { margin-block: var(--space-3); }
    }
  `,
  ]

  protected override readonly refreshable = true
  private unwatchScope?: () => void
  /** The verdicts of the latest releases or of one repository, read apart so the list shows at once. */
  private readonly verdicts = new KeyedRead<Map<string, ReleaseVerdict>>(this)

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
    // The order and the presets apply to the rows already read.
    if (
      this.hasUpdated &&
      changed.has('search') &&
      readKey(this.search ?? '') !== readKey(changed.get('search') ?? '')
    ) {
      void this.load()
    }
    const search = this.search ?? ''
    const listed = addressedPeriod(search) === undefined
    this.verdicts.follow(listed ? readKey(search) : undefined, (signal) =>
      this.readVerdicts(search, signal),
    )
  }

  protected override get headingVisible() {
    return false
  }

  protected override heading() {
    return 'Releases'
  }

  /** The release filters of the address in the form of the release reads. */
  private releaseFilters(search: string) {
    const { chips, query } = readFilters(search, filterFields)
    const q = [...query].slice(0, textLimit).join('')
    const repositories = filterValues(chips, 'repository')
    const [history] = repositories.length === 1 ? repositories : []
    return {
      history,
      filters: {
        repository: repositories,
        sender: filterValues(chips, 'reported-by'),
        ...(searchTerm.test(q) ? { q } : {}),
      },
    }
  }

  private async readVerdicts(search: string, signal: AbortSignal) {
    const { history, filters } = this.releaseFilters(search)
    const entries = await releases(history ?? null, signal, {
      ...filters,
      verdict: 'true',
    })
    return new Map(
      entries.flatMap(({ repository, version, verdict }) =>
        verdict ? [[`${repository} ${version}`, verdict] as const] : [],
      ),
    )
  }

  protected override async read(signal: AbortSignal): Promise<ReleaseResults> {
    const search = this.search ?? ''
    const { history, filters } = this.releaseFilters(search)
    const days = history === undefined ? addressedPeriod(search) : undefined
    const [current, overview] = await Promise.all([
      deployments(signal, history),
      repositoryOverview(signal),
    ])
    if (history === undefined) {
      applyDefaultScope(this, overview.repositories)
    }
    const places = placesOf(current)
    const base = { search, history, places, overview: overview.repositories }
    if (days === undefined) {
      return {
        ...base,
        entries: await releases(history ?? null, signal, filters),
      }
    }
    const selection = trendSelection(
      overview.repositories,
      effectiveScope(overview.repositories),
    )
    if (!(selection && 'query' in selection)) {
      return { ...base, entries: [], period: { days, total: 0 } }
    }
    const { params } = periodQuery(selection.query, days)
    const read = await report('releases', params, signal)
    return {
      ...base,
      entries: read.entries.filter((entry) => matchesFilters(search, entry)),
      period: { days, total: read.total },
    }
  }

  /** What the rows carry: the check of the latest releases, the verdict of a period or once it is read. */
  private shown(results: ReleaseResults): Shown {
    return results.period
      ? { check: false, verdict: true }
      : { check: true, verdict: this.verdicts.state.kind === 'loaded' }
  }

  /** The rows of the scope, before the presets. */
  private scopedRows(results: ReleaseResults, shown: Shown) {
    const { history, entries, places, overview } = results
    const verdicts =
      this.verdicts.state.kind === 'loaded'
        ? this.verdicts.state.value
        : undefined
    const included =
      history === undefined ? repositoryInScope(overview) : () => true
    return entries
      .filter((entry) => included(entry.repository))
      .map((entry) => {
        const key = `${entry.repository} ${entry.version}`
        const verdict = entry.verdict ?? verdicts?.get(key)
        return releaseRow(
          verdict ? { ...entry, verdict } : entry,
          places.get(key) ?? [],
          shown,
        )
      })
  }

  private verdict(
    results: ReleaseResults,
    rows: readonly ReleaseRow[],
    shown: Shown,
  ) {
    const search = this.search ?? ''
    const all = presetPath(search, 'check')
    let subject = html`${countLink(rows.length, all, rows.length === 1 ? 'repository' : 'repositories')}
      ${rows.length === 1 ? 'has' : 'have'} a release.`
    if (results.history) {
      subject = html`${results.history} has ${countLink(rows.length, all, rows.length === 1 ? 'release' : 'releases')}.`
    } else if (results.period) {
      subject = html`${countLink(rows.length, all, rows.length === 1 ? 'release was' : 'releases were')}
        received in the last ${results.period.days}\u00a0days.`
    }
    return html`<p id="verdict" class="verdict">${subject} ${
      shown.verdict
        ? verdictSentence(search, rows)
        : checkSentence(search, rows)
    }</p>`
  }

  private historyNote(history: string) {
    const params = new URLSearchParams(this.search ?? '')
    params.delete('repository')
    return html`<p>Every release of ${history}, newest first.
      <a data-route href=${scoped(evidencePath('releases', params))}>All repositories</a></p>`
  }

  /** Where the list comes from: the latest release of each repository or every release of a period. */
  private sourceNote(results: ReleaseResults) {
    const params = new URLSearchParams(this.search ?? '')
    params.delete('verdict')
    params.delete('check')
    if (results.period === undefined) {
      params.set('period', '30')
      return html`<p>The latest release of each repository.
        <a data-route href=${scoped(evidencePath('releases', params))}>Every release of the last 30\u00a0days</a></p>`
    }
    params.delete('period')
    return html`<p>Every release of the scope in the period, newest first.
      <a data-route href=${scoped(evidencePath('releases', params))}>Latest release of each repository</a></p>`
  }

  /** A note where the ledger returns only a part of the releases of the period. */
  private cutNote({ period, entries }: ReleaseResults) {
    return period && period.total > entries.length
      ? html`<p role="note">The ledger returns the newest ${entries.length} of ${period.total} releases in the period; older ones are not listed.</p>`
      : nothing
  }

  private readonly choosePeriod = (event: Event) => {
    const params = new URLSearchParams(this.search ?? '')
    params.set('period', String((event as CustomEvent<PeriodDays>).detail))
    this.changeAddress(`?${params}`, 'push')
  }

  private empty(results: ReleaseResults, filtered: boolean) {
    if (filtered) {
      return html`<pb-empty-state heading="No matching releases" message="Try changing the filters."></pb-empty-state>`
    }
    if (results.history !== undefined) {
      return html`<pb-empty-state heading="No releases" message="No release has been recorded for this repository."></pb-empty-state>`
    }
    if (results.period) {
      return html`<pb-empty-state heading="No releases" message="No release was received in this period."></pb-empty-state>`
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
    const shown = this.shown(results)
    const inScopeRows = this.scopedRows(results, shown)
    const rows = inScopeRows.filter(selected(search, shown))
    const filtered =
      chips.length > 0 ||
      searchTerm.test(query) ||
      selectedChecks(search).length > 0 ||
      selectedVerdicts(search).length > 0
    return html`
      ${inScopeRows.length > 0 ? this.verdict(results, inScopeRows, shown) : nothing}
      <div class="choices">
        <pb-presets label=${shown.verdict ? 'Releases by whether they were evidenced in full' : 'Releases by the CI run of their commit'}
          .items=${presetItems(search, inScopeRows, shown)}></pb-presets>
        ${results.history === undefined ? this.sourceNote(results) : this.historyNote(results.history)}
      </div>
      ${this.cutNote(results)}
      <pb-filter-bar label="Search and filter releases" .fields=${this.fields(results)} .search=${search}></pb-filter-bar>
      ${
        rows.length > 0
          ? html`<pb-data-table label="Releases" name="releases" hide-caption addressed-order
              .columns=${shownColumns(shown)} .order=${addressedOrder(search)}
              .rows=${ordered(rows, addressedOrder(search), results.period !== undefined)} row-header-column="0"></pb-data-table>`
          : this.empty(results, filtered)
      }
    `
  }

  private fields(results: ReleaseResults): FilterField[] {
    const values = (pick: (entry: ListedRelease) => string) =>
      [...new Set(results.entries.map(pick))].sort((a, b) => a.localeCompare(b))
    return filterFields.map((field) => ({
      ...field,
      values: values((entry) =>
        field.key === 'repository' ? entry.repository : entry.sender,
      ),
    }))
  }

  /** The read of the address shown, not an earlier one that another is about to replace. */
  private currentOf(results: ReleaseResults | undefined) {
    return results && readKey(results.search) === readKey(this.search ?? '')
      ? results
      : undefined
  }

  protected override headingExtra(results?: ReleaseResults) {
    const current = this.currentOf(results)
    return html`<pb-evidence-tabs current="releases"></pb-evidence-tabs>
      ${
        current && current.history === undefined
          ? html`<pb-scope-switch .scope=${effectiveScope(current.overview)}
              .organizations=${organizationsIn(current.overview)}></pb-scope-switch>`
          : nothing
      }
      ${
        current?.period
          ? html`<pb-period-control .value=${current.period.days} @period-select=${this.choosePeriod}></pb-period-control>`
          : nothing
      }
      ${this.refreshControl()}`
  }

  protected override content(results?: ReleaseResults) {
    const current = this.currentOf(results)
    return html`
      ${current ? this.list(current) : nothing}
      <p class="muted">Check is the CI run of the release commit, the run the
        ledger selects at the CI checkpoint for that commit. Evidenced states
        whether every Rule Set required on the day of the release was met for
        exactly its commit, as the ledger judges it; a requirement that started
        later on that day counts as required, and “verified” is judged against
        the rules as they are registered today.</p>
    `
  }
}

customElements.define('pb-releases', ReleasesView)
