import { css, html, nothing, type CSSResult, type PropertyValues } from 'lit'
import { attestationPage, type PageOptions, type Summary } from '../api/client'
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
import '../components/pb-presets'
import '../components/pb-relative-time'
import type { Preset } from '../components/pb-presets'
import { repositoryReference } from '../components/repository-reference'
import { anchorOf } from '../glossary'
import { counted } from '../line-breaks'
import {
  attestationCommit,
  reportedExecutionPoint,
  reportedSender,
} from '../reported-attestation'
import { scoped } from '../scope'
import '../components/pb-status-pill'
import { CockpitView } from './cockpit-view'
import { evidencePath, runPath } from './evidence-address'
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

/** The sentence that answers the list: it counts the loaded runs and never a total the ledger did not give. */
function runsVerdict({
  runs,
  ended,
  filtered,
  repository,
}: {
  runs: readonly Pick<Summary, 'overall'>[]
  ended: boolean
  filtered: boolean
  repository: string | undefined
}) {
  if (runs.length === 0) {
    return filtered
      ? 'No run matches these filters.'
      : 'No run has been reported yet.'
  }
  const of = repository ? ` of ${repository}` : ''
  const match = filtered ? ' that match' : ''
  let subject: string
  if (!ended) {
    subject = `The newest ${counted(runs.length, 'runs')}${of}${match}`
  } else if (runs.length === 1) {
    subject = `The only run${of}${filtered ? ' that matches' : ''}`
  } else {
    subject = `All ${counted(runs.length, 'runs')}${of}${match}`
  }
  const failed = runs.filter(({ overall }) => overall === 'FAIL').length
  const errors = runs.filter(({ overall }) => overall === 'ERROR').length
  if (failed + errors === 0) {
    return `${subject}: ${runs.length === 1 ? 'it passed' : 'every one passed'}.`
  }
  return `${subject}: ${failed} failed, ${errors} could not run.`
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

function withoutRepository(search: string) {
  const params = new URLSearchParams(search)
  params.delete('repository')
  return `?${params}`
}

/** The presets of the list: one result each, every other filter kept; the list has no totals, so they show none. */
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

export class HistoryView extends CockpitView<Summary[]> {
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

      pb-filter-bar, pb-presets, .rule-chip {
        margin-block-end: var(--space-4);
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

  protected override willUpdate(changed: PropertyValues<this>) {
    // A changed filter reads again from the first page.
    if (this.hasUpdated && changed.has('search')) {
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

  protected override async read(signal: AbortSignal, refresh: boolean) {
    const page = await attestationPage(
      { ...requestFilters(this.search ?? ''), limit: pageSize },
      signal,
    )
    const known = new Set(this.loaded.map((summary) => summary.id))
    if (refresh && page.some((summary) => known.has(summary.id))) {
      // Pages already loaded below stay; only entries not yet loaded move to the top.
      this.loaded = [...withoutDuplicates(page, known), ...this.loaded]
      return page
    }
    this.more?.abort()
    this.more = undefined
    this.loadingMore = false
    this.moreFailed = false
    this.loaded = withoutDuplicates(page)
    this.ended = page.length < pageSize
    this.reloading = false
    return page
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

  protected override content(page?: Summary[]) {
    this.fields = historyFilters(this.loaded)
    const search = this.search ?? ''
    const [repository] = filterValues(
      readFilters(search, requestFields).chips,
      'repository',
    )
    return html`
      ${
        page === undefined
          ? nothing
          : html`<p id="verdict" class="verdict">${runsVerdict({
              runs: this.loaded,
              ended: this.ended,
              filtered: isFiltered(withoutRepository(search)),
              repository,
            })}</p>`
      }
      <pb-presets label="Runs by result" .items=${presetItems(search)}></pb-presets>
      ${ruleChip(search, this)}
      <pb-filter-bar label="Search and filter runs" .fields=${this.fields}
        .search=${search}></pb-filter-bar>
      ${page === undefined ? nothing : this.history()}
      <p class="muted">A <a data-route href=${scoped(`${routePatterns.glossary}#${anchorOf('Run')}`)}>run</a>
        is one reported execution of the rules for one commit at one checkpoint.
        Could not run counts the runs that ended in an error, which are not
        violations. The list stays newest first and loads older runs as you
        scroll; its numbers count the runs loaded.</p>
    `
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
          ...requestFilters(this.search ?? ''),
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

  private history() {
    if (this.loaded.length === 0) {
      return isFiltered(this.search ?? '')
        ? html`<pb-empty-state heading="No matching runs"
          message="Try changing the filters."></pb-empty-state>`
        : html`<pb-empty-state heading="No runs"
          message="No runs have been reported yet."></pb-empty-state>`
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
