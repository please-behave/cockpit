import { css, html, nothing, type CSSResult } from 'lit'
import {
  attestationCount,
  attestationPage,
  type CountOptions,
  type PageOptions,
  type RepositoryOverviewEntry,
  repositoryOverview,
  type Summary,
} from '../api/client'
import type { RuleRunFilter } from '../api/report-types'
import {
  type FilterField,
  dispatchAddedFilter,
  dispatchAddressChange,
  filterValues,
  readFilters,
  searchTerms,
} from '../components/filter-state'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-breadcrumb'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-error-state'
import '../components/pb-filter-bar'
import '../components/pb-period-control'
import '../components/pb-presets'
import '../components/pb-relative-time'
import '../components/pb-scope-switch'
import { organizationsIn, scopeEmptyState } from '../components/pb-scope-switch'
import type { Preset } from '../components/pb-presets'
import { repositoryReference } from '../components/repository-reference'
import { anchorOf } from '../glossary'
import { formatValue } from '../charts'
import { counted } from '../line-breaks'
import { type PeriodDays, defaultPeriod, periodOf } from '../period'
import {
  attestationCommit,
  reportedExecutionPoint,
  reportedSender,
} from '../reported-attestation'
import {
  applyDefaultScope,
  defaultMine,
  effectiveScope,
  inScope,
  type Scope,
  scoped,
} from '../scope'
import '../components/pb-status-pill'
import { CockpitView } from './cockpit-view'
import { evidencePath, runPath } from './evidence-address'
import { periodQuery, trendSelection } from './overview-trend'
import { routePatterns } from './router'
import { senderCell } from './sender'

const pageSize = 100

const columns: DataTableColumn[] = [
  { label: 'Time', share: 11, sorted: 'descending' },
  {
    label: 'Repository',
    share: 24,
    filterKey: 'repository',
    holds: 'repository',
  },
  { label: 'Commit', share: 10, holds: 'identifier' },
  { label: 'Checkpoint', share: 15, filterKey: 'checkpoint' },
  { label: 'Variant', share: 15, filterKey: 'variant' },
  { label: 'Result', share: 10, holds: 'status', filterKey: 'result' },
  { label: 'Reported by', share: 15, filterKey: 'reported-by' },
]

/** The words of a run's result and of a rule's result in counts and filters. */
const resultLabels = new Map([
  ['FAIL', 'Failed'],
  ['ERROR', 'Could not run'],
  ['PASS', 'Passed'],
  ['WARN', 'Warn'],
  ['NOT_RUN', 'Not run'],
])

const resultLabel = (status: string) => resultLabels.get(status) ?? status

const overallStatuses = ['FAIL', 'ERROR', 'PASS']

/** The parameters of one rule in the address, named as the ledger names them. */
const ruleKeys = [
  'rule_source',
  'rule_path',
  'rule_id',
  'rule_version',
  'rule_status',
] as const

/** The rule of the address, when it names one completely: source and path may be empty, the ID may not. */
function ruleFilter(search: string): RuleRunFilter | undefined {
  const params = new URLSearchParams(search)
  if (
    !(params.has('rule_source') && params.has('rule_path')) ||
    !params.get('rule_id')
  ) {
    return undefined
  }
  const filter: RuleRunFilter = {}
  for (const key of ruleKeys) {
    const value = params.get(key)
    if (
      value !== null &&
      (value || key === 'rule_source' || key === 'rule_path')
    ) {
      filter[key] = value
    }
  }
  return filter
}

/** What the newest loaded rows say: how many failed and could not run. */
function outcomes(runs: readonly Pick<Summary, 'overall'>[]) {
  const failed = runs.filter(({ overall }) => overall === 'FAIL').length
  const errors = runs.filter(({ overall }) => overall === 'ERROR').length
  if (failed + errors === 0) {
    return runs.length === 1 ? 'it passed' : 'every one passed'
  }
  return `${failed || 'none'}\u00a0failed, ${errors || 'none'}\u00a0could not run`
}

/** The sentence that answers the list: the ledger's number of the period and what the loaded rows add. */
function runsVerdict({
  runs,
  total,
  days,
  ended,
  filtered,
  repository,
}: {
  runs: readonly Pick<Summary, 'overall'>[]
  total: number
  days: PeriodDays
  ended: boolean
  filtered: boolean
  repository: string | undefined
}) {
  const period = `in the last ${counted(days, 'days')}`
  const of = repository ? ` of ${repository}` : ''
  if (total === 0 && runs.length === 0) {
    return filtered
      ? `No run${of} of the last ${counted(days, 'days')} matches these filters.`
      : `No run${of} was reported ${period}.`
  }
  const matching = total === 1 ? ' that matches' : ' that match'
  const match = filtered ? matching : ''
  const count = counted(formatValue(total), total === 1 ? 'run' : 'runs')
  const reported = `${count}${of}${match} ${total === 1 ? 'was' : 'were'} reported ${period}`
  if (!ended) {
    return `${reported}. Of the newest ${runs.length}: ${outcomes(runs)}.`
  }
  return `${reported}: ${outcomes(runs)}.`
}
// The ledger accepts at most 10 values per repeatable filter and 256 characters per value.
const repeatLimit = 10
const valueLimit = 256

function sorted(values: Iterable<string>) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b))
}

function historyFilters(loaded: readonly Summary[]): FilterField[] {
  return [
    {
      key: 'result',
      fixed: overallStatuses,
      label: resultLabel,
      max: repeatLimit,
    },
    {
      key: 'checkpoint',
      values: sorted(
        loaded.flatMap(({ execution_points }) => execution_points),
      ),
      max: repeatLimit,
    },
    {
      key: 'reported-by',
      values: sorted(loaded.map(({ sender }) => sender)),
      max: repeatLimit,
    },
    {
      key: 'variant',
      values: sorted(loaded.flatMap(({ context }) => context ?? [])),
      max: repeatLimit,
    },
    { key: 'repository', max: 1 },
  ]
}

const requestFields = historyFilters([])

function requestFilters(search: string) {
  const { chips, query } = readFilters(search, requestFields)
  const [repository] = filterValues(chips, 'repository')
  const options: PageOptions = {}
  for (const [key, chip] of [
    ['overall', 'result'],
    ['execution_point', 'checkpoint'],
    ['sender', 'reported-by'],
    ['context', 'variant'],
  ] as const) {
    const values = filterValues(chips, chip)
    if (values.length > 0) {
      options[key] = values
    }
  }
  if (repository) {
    options.repository = repository
  }
  if (searchTerms(query).length > 0) {
    options.q = query.slice(0, valueLimit)
  }
  return { ...options, ...ruleFilter(search) }
}

function isFiltered(search: string) {
  const { chips, query } = readFilters(search, requestFields)
  return (
    chips.length > 0 ||
    searchTerms(query).length > 0 ||
    ruleFilter(search) !== undefined
  )
}

const hostList = new Intl.ListFormat('en', { type: 'conjunction' })

/**
 * What the ledger reads for the scope: the parameters of its owner, the hosts of an organization
 * it keeps on several of them, or nothing for one it names no owner of.
 */
function runSelection(
  overview: readonly RepositoryOverviewEntry[],
  scope: Scope,
  host: string | null,
): {
  query?: CountOptions | undefined
  hosts?: readonly string[] | undefined
} {
  let selection = trendSelection(overview, scope)
  const hosts = selection && 'hosts' in selection ? selection.hosts : undefined
  if (hosts && host !== null && hosts.includes(host)) {
    selection = trendSelection(
      overview.filter(({ repository }) => repository.startsWith(`${host}/`)),
      scope,
    )
  }
  if (!(selection && 'query' in selection)) {
    return { hosts }
  }
  const params = new URLSearchParams(selection.query)
  // The list read covers every repository by naming no scope.
  params.delete('all')
  return { query: Object.fromEntries(params) as CountOptions, hosts }
}

interface RunsRead {
  key: string
  days: PeriodDays
  /** The ledger's number of runs of the scope, the period and the filters; none without a list. */
  total: number | undefined
  /** The hosts of an organization whose runs are kept per host. */
  hosts?: readonly string[] | undefined
}

function withoutRepository(search: string) {
  const params = new URLSearchParams(search)
  params.delete('repository')
  return `?${params}`
}

/** The presets of the list: one result each, every other filter kept; the ledger gives no number per result, so they show none. */
function presetItems(search: string): Preset[] {
  const params = new URLSearchParams(search)
  const results = params.getAll('result')
  return [
    ['All', undefined],
    ['Failed', 'FAIL'],
    ['Could not run', 'ERROR'],
    ['Passed', 'PASS'],
  ].map(([label = '', status]) => {
    const target = new URLSearchParams(params)
    target.delete('result')
    if (status !== undefined) {
      target.set('result', status)
    }
    return {
      label,
      href: evidencePath('runs', target),
      current:
        status === undefined
          ? results.length === 0
          : results.length === 1 && results[0] === status,
    }
  })
}

/** The rule of the address as one chip, removed with all its parameters. */
function ruleChip(search: string, host: HTMLElement) {
  const rule = ruleFilter(search)
  if (!rule) {
    return nothing
  }
  const name = [rule.rule_id, rule.rule_version].filter(Boolean).join(' ')
  const label = `Rule ${name}${rule.rule_status ? `: ${resultLabel(rule.rule_status)}` : ''}`
  const remove = () => {
    const params = new URLSearchParams(search)
    for (const key of ruleKeys) {
      params.delete(key)
    }
    const rest = params.toString()
    dispatchAddressChange(host, rest ? `?${rest}` : '')
  }
  return html`<p class="rule-chip"><span>${label}</span>
    <button type="button" aria-label=${`Remove ${label}`} @click=${remove}>×</button></p>`
}

function withoutDuplicates(
  summaries: readonly Summary[],
  known = new Set<string>(),
): Summary[] {
  return summaries.filter((summary) => {
    if (known.has(summary.id)) {
      return false
    }
    known.add(summary.id)
    return true
  })
}

export class HistoryView extends CockpitView<RunsRead> {
  static override properties = {
    loaded: { state: true },
    ended: { state: true },
    loadingMore: { state: true },
    moreFailed: { state: true },
    search: { attribute: false },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
    @layer components {
      /* Prepending refreshed rows keeps the page at the same scroll offset. */
      :host { overflow-anchor: none; }

      .sentinel {
        block-size: 1px;
      }

      pb-error-state {
        margin-block-start: var(--space-4);
      }

      pb-filter-bar, pb-presets, .rule-chip, .controls {
        margin-block-end: var(--space-4);
      }

      .controls {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-3);
      }

      .controls pb-scope-switch {
        min-inline-size: 0;
        max-inline-size: 100%;
      }

      .rule-chip {
        display: flex;
        align-items: center;
        gap: var(--space-2);
      }
    }
  `,
  ]

  declare loaded: Summary[]
  declare ended: boolean
  declare loadingMore: boolean
  declare moreFailed: boolean
  declare search: string | undefined
  private fields: FilterField[] = historyFilters([])
  private reloading = false
  private observer: IntersectionObserver | undefined
  private more: AbortController | undefined
  private watching: Element | undefined
  private overview: RepositoryOverviewEntry[] | undefined
  /** The parameters of the list shown, which every further page passes again. */
  private query: CountOptions = {}
  private requested: string | undefined

  constructor() {
    super()
    this.loaded = []
    this.ended = false
    this.loadingMore = false
    this.moreFailed = false
    this.addEventListener('filter-add', (event) =>
      dispatchAddedFilter(this, this.search ?? '', this.fields, event),
    )
  }

  protected override willUpdate() {
    // A changed filter, scope or period reads again from the first page.
    if (
      this.hasUpdated &&
      this.requested !== undefined &&
      this.requested !== this.listKey()
    ) {
      this.more?.abort()
      this.more = undefined
      this.loadingMore = false
      this.moreFailed = false
      this.reloading = true
      void this.load()
    }
  }

  override connectedCallback() {
    super.connectedCallback()
    window.addEventListener('resize', this.resize)
    this.watchSentinel()
  }

  private readonly resize = () => {
    this.observer?.disconnect()
    this.observer = undefined
    this.watchSentinel()
  }

  override disconnectedCallback() {
    window.removeEventListener('resize', this.resize)
    this.more?.abort()
    this.more = undefined
    this.loadingMore = false
    this.observer?.disconnect()
    this.observer = undefined
    this.watching = undefined
    super.disconnectedCallback()
  }

  /** Everything of the address the list depends on. */
  private listKey() {
    const search = this.search ?? ''
    const filters = requestFilters(search)
    const params = new URLSearchParams(search)
    // The default of mine that the address still lacks counts like the written one.
    const mine =
      params.get('mine') ?? (defaultMine(this.overview ?? []) ? '1' : '0')
    return JSON.stringify([
      filters,
      periodOf(params.get('period')),
      filters.repository ? null : [params.get('org'), mine, params.get('host')],
    ])
  }

  protected override async read(
    signal: AbortSignal,
    refresh: boolean,
  ): Promise<RunsRead> {
    const search = this.search ?? ''
    const params = new URLSearchParams(search)
    const days = periodOf(params.get('period'))
    this.requested = this.listKey()
    const filters = requestFilters(search)
    let selection: ReturnType<typeof runSelection> = { query: {} }
    // The list of one repository takes no scope.
    if (filters.repository === undefined) {
      const { repositories } = await repositoryOverview(signal)
      signal.throwIfAborted()
      this.overview = repositories
      applyDefaultScope(this, repositories)
      this.requested = this.listKey()
      selection = runSelection(
        repositories,
        effectiveScope(repositories),
        params.get('host'),
      )
    }
    const read = { key: this.requested, days, hosts: selection.hosts }
    if (!selection.query) {
      this.show([])
      return { ...read, total: undefined }
    }
    const { from, to } = periodQuery('', days)
    const query = { ...filters, ...selection.query, from, to }
    const [page, { total }] = await Promise.all([
      attestationPage({ ...query, limit: pageSize }, signal),
      attestationCount(query, signal),
    ])
    signal.throwIfAborted()
    this.query = query
    const known = new Set(this.loaded.map((summary) => summary.id))
    if (refresh && page.some((summary) => known.has(summary.id))) {
      // Pages already loaded below stay; only entries not yet loaded move to the top.
      this.loaded = [...withoutDuplicates(page, known), ...this.loaded]
    } else {
      this.show(page)
    }
    return { ...read, total }
  }

  private show(page: Summary[]) {
    this.more?.abort()
    this.more = undefined
    this.loadingMore = false
    this.moreFailed = false
    this.loaded = withoutDuplicates(page)
    this.ended = page.length < pageSize
    this.reloading = false
  }

  protected override heading() {
    return 'Runs'
  }

  protected override breadcrumb() {
    return html`<pb-breadcrumb .crumbs=${[{ label: 'Evidence' }]}></pb-breadcrumb>`
  }

  protected override get headingVisible() {
    return false
  }
  protected override readonly refreshable = true

  protected override get reading() {
    return this.loadingMore
  }

  protected override content(read?: RunsRead) {
    this.fields = historyFilters(this.loaded)
    const search = this.search ?? ''
    const [repository] = filterValues(
      readFilters(search, requestFields).chips,
      'repository',
    )
    const current = read?.key === this.listKey() ? read : undefined
    return html`
      ${this.controls(repository)}
      ${current ? this.hostLinks(current) : nothing}
      ${
        current?.total === undefined
          ? nothing
          : html`<p id="verdict" class="verdict">${runsVerdict({
              runs: this.loaded,
              total: current.total,
              days: current.days,
              ended: this.ended,
              filtered: isFiltered(withoutRepository(search)),
              repository,
            })}</p>`
      }
      <pb-presets label="Runs by result" .items=${presetItems(search)}></pb-presets>
      ${ruleChip(search, this)}
      <pb-filter-bar label="Search and filter runs" .fields=${this.fields}
        .search=${search}></pb-filter-bar>
      ${read === undefined ? nothing : this.history(read)}
      <p class="muted">A <a data-route href=${scoped(`${routePatterns.glossary}#${anchorOf('Run')}`)}>run</a>
        is one reported execution of the rules for one commit at one checkpoint.
        Could not run counts the runs that ended in an error, which are not
        violations. The list stays newest first and loads older runs as you
        scroll; the first number counts every run of the period and the others
        the runs loaded.</p>
    `
  }

  private controls(repository: string | undefined) {
    const overview = this.overview
    const days = periodOf(new URLSearchParams(this.search ?? '').get('period'))
    return html`<div class="controls">
      ${
        repository === undefined && overview
          ? html`<pb-scope-switch .scope=${effectiveScope(overview)}
              .organizations=${organizationsIn(overview)}></pb-scope-switch>`
          : nothing
      }
      <pb-period-control .value=${days} @period-select=${this.choosePeriod}></pb-period-control>
    </div>`
  }

  private readonly choosePeriod = (event: Event) => {
    const params = new URLSearchParams(this.search ?? '')
    const days = (event as CustomEvent<PeriodDays>).detail
    if (days === defaultPeriod) {
      params.delete('period')
    } else {
      params.set('period', String(days))
    }
    const rest = params.toString()
    dispatchAddressChange(this, rest ? `?${rest}` : '')
  }

  private hostLinks({ hosts }: RunsRead) {
    if (!hosts) {
      return nothing
    }
    const params = new URLSearchParams(this.search ?? '')
    const chosen = params.get('host')
    const links = hosts.map((host) => {
      params.set('host', host)
      return { host, href: evidencePath('runs', params) }
    })
    let next = 0
    return html`<p class="hosts">Runs are kept per host, and this organization has owners on
      ${hostList.formatToParts(hosts).map(({ type, value }) => {
        if (type !== 'element') {
          return value
        }
        const { host, href } = links[next++] as (typeof links)[number]
        return html`<a data-route href=${scoped(href)}
          aria-current=${host === chosen ? 'true' : nothing}>${host}</a>`
      })}.</p>`
  }

  protected override updated() {
    super.updated()
    this.watchSentinel()
  }

  private watchSentinel() {
    if (!this.isConnected) {
      return
    }
    const sentinel = this.renderRoot.querySelector('.sentinel')
    if (!sentinel) {
      this.observer?.disconnect()
      this.observer = undefined
      this.watching = undefined
      return
    }
    this.observer ??= new IntersectionObserver(
      (entries, observer) => {
        if (
          this.observer === observer &&
          entries.some((entry) => entry.isIntersecting)
        ) {
          void this.loadMore()
        }
      },
      { root: null, rootMargin: `0px 0px ${window.innerHeight}px` },
    )

    // Observe again after a page in case the sentinel is still in range.
    if (this.watching) {
      this.observer.unobserve(this.watching)
    }
    this.watching = sentinel
    this.observer.observe(sentinel)
  }

  private async loadMore() {
    const last = this.loaded.at(-1)
    if (
      !last ||
      this.ended ||
      this.loadingMore ||
      this.moreFailed ||
      this.reloading
    ) {
      return
    }

    const request = new AbortController()
    this.more = request
    this.loadingMore = true
    try {
      const page = await attestationPage(
        {
          ...this.query,
          before: last.id,
          limit: pageSize,
        },
        request.signal,
      )
      const fresh = withoutDuplicates(
        page,
        new Set(this.loaded.map((summary) => summary.id)),
      )
      this.loaded = [...this.loaded, ...fresh]
      // A full page without a new row would ask for the same page again.
      this.ended = page.length < pageSize || fresh.length === 0
    } catch {
      if (request.signal.aborted) {
        return
      }
      this.moreFailed = true
    }
    this.loadingMore = false
  }

  private retryMore() {
    this.moreFailed = false
    void this.loadMore()
  }

  private empty({ total, hosts }: RunsRead) {
    if (total === undefined && hosts) {
      return nothing
    }
    const overview = this.overview
    if (overview && !requestFilters(this.search ?? '').repository) {
      const scope = effectiveScope(overview)
      if (
        overview.length > 0 &&
        !overview.some((entry) => inScope(entry, scope))
      ) {
        return scopeEmptyState(
          this,
          scope,
          organizationsIn(overview),
          'No run has been reported yet.',
        )
      }
    }
    if (total === undefined) {
      return html`<p class="muted">Nothing is recorded for this scope.</p>`
    }
    return isFiltered(this.search ?? '')
      ? html`<pb-empty-state heading="No matching runs"
          message="Try changing the filters or the period."></pb-empty-state>`
      : html`<pb-empty-state heading="No runs"
          message="No run was reported in this period."></pb-empty-state>`
  }

  private history(read: RunsRead) {
    if (this.loaded.length === 0) {
      return this.empty(read)
    }

    const rows = this.loaded.map((summary) => {
      const commit = attestationCommit(summary)
      return {
        key: summary.id,
        filters: {
          repository: { value: summary.repository },
          result: {
            value: summary.overall,
            label: resultLabel(summary.overall),
          },
          checkpoint: summary.execution_points.map((value) => ({ value })),
          'reported-by': { value: summary.sender },
          variant: summary.context ? { value: summary.context } : [],
        },
        cells: [
          html`<pb-relative-time .href=${runPath(summary.id)}
          .value=${summary.received_at}></pb-relative-time>`,
          repositoryReference(summary.repository),
          commit
            ? html`<pb-commit-link .repository=${summary.repository} .commit=${commit}></pb-commit-link>`
            : '',
          reportedExecutionPoint(summary),
          summary.context ?? '',
          html`<pb-status-pill .status=${summary.overall}></pb-status-pill>`,
          senderCell(reportedSender(summary), summary.auth_method),
        ],
      }
    })
    const count = `${this.loaded.length} ${this.loaded.length === 1 ? 'run' : 'runs'}`
    const loadedStatus = this.ended
      ? `All ${count} loaded.`
      : `${count} loaded.`

    return html`
      <pb-data-table label="Runs" name="attestation-history" hide-caption .columns=${columns} .rows=${rows}></pb-data-table>
      <div class="sentinel"></div>
      ${this.loadingMore ? html`<p role="status">Loading older runs…</p>` : nothing}
      ${
        this.moreFailed
          ? html`<pb-error-state heading="Older runs unavailable"
          message="Cockpit could not load older runs." retryable
          @retry=${this.retryMore}></pb-error-state>`
          : nothing
      }
      <p class="assistive" role="status">${
        this.loadingMore || this.moreFailed ? nothing : loadedStatus
      }</p>
    `
  }
}

customElements.define('pb-history', HistoryView)
