import { css, html, nothing, type CSSResult, type PropertyValues } from 'lit'
import { attestationPage, type PageOptions, type Summary } from '../api/client'
import {
  type FilterField,
  dispatchAddedFilter,
  filterValues,
  readFilters,
  searchTerms,
} from '../components/filter-state'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-error-state'
import '../components/pb-filter-bar'
import '../components/pb-relative-time'
import { repositoryReference } from '../components/repository-reference'
import {
  attestationCommit,
  contextLabel,
  executionPointLabel,
  reportedExecutionPoint,
  reportedSender,
  senderLabel,
} from '../reported-attestation'
import '../components/pb-status-pill'
import { outcomeLabel } from '../components/pb-status-pill'
import { CockpitView } from './cockpit-view'

const pageSize = 100

const columns: DataTableColumn[] = [
  { label: 'Reported', mode: 'content', sorted: 'descending' },
  { label: 'Commit', mode: 'content' },
  {
    label: 'Repository',
    mode: 'fill',
    part: 'identity',
    filterKey: 'repository',
  },
  { label: 'Overall', mode: 'content', filterKey: 'overall' },
  { label: executionPointLabel, mode: 'content', filterKey: 'point' },
  { label: senderLabel, mode: 'content', filterKey: 'sender' },
  { label: contextLabel, mode: 'content', filterKey: 'context' },
]

const overallStatuses = ['ERROR', 'FAIL', 'PASS']
// The ledger accepts at most 10 values per repeatable filter and 256 characters per value.
const repeatLimit = 10
const valueLimit = 256

function sorted(values: Iterable<string>) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b))
}

function historyFilters(loaded: readonly Summary[]): FilterField[] {
  return [
    {
      key: 'overall',
      fixed: overallStatuses,
      label: outcomeLabel,
      max: repeatLimit,
    },
    {
      key: 'point',
      values: sorted(
        loaded.flatMap(({ execution_points }) => execution_points),
      ),
      max: repeatLimit,
    },
    {
      key: 'sender',
      values: sorted(loaded.map(({ sender }) => sender)),
      max: repeatLimit,
    },
    {
      key: 'context',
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
    ['overall', 'overall'],
    ['execution_point', 'point'],
    ['sender', 'sender'],
    ['context', 'context'],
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
  return options
}

function isFiltered(search: string) {
  const { chips, query } = readFilters(search, requestFields)
  return chips.length > 0 || searchTerms(query).length > 0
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

      pb-filter-bar {
        margin-block-end: var(--space-4);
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
    return 'Attestations'
  }

  protected override get headingVisible() {
    return false
  }
  protected override readonly refreshable = true

  protected override content(page?: Summary[]) {
    this.fields = historyFilters(this.loaded)
    return html`
      <pb-filter-bar label="Search and filter attestations" .fields=${this.fields}
        .search=${this.search ?? ''}></pb-filter-bar>
      ${page === undefined ? nothing : this.history()}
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
        ? html`<pb-empty-state heading="No matching attestations"
          message="Try changing the filters."></pb-empty-state>`
        : html`<pb-empty-state heading="No attestations"
          message="No attestations have been reported yet."></pb-empty-state>`
    }

    const rows = this.loaded.map((summary) => {
      const commit = attestationCommit(summary)
      return {
        key: summary.id,
        filters: {
          repository: { value: summary.repository },
          overall: {
            value: summary.overall,
            label: outcomeLabel(summary.overall),
          },
          point: summary.execution_points.map((value) => ({ value })),
          sender: { value: summary.sender },
          context: summary.context ? { value: summary.context } : [],
        },
        cells: [
          html`<pb-relative-time .href=${`/attestations/${encodeURIComponent(summary.id)}`}
          .value=${summary.received_at}></pb-relative-time>`,
          commit
            ? html`<pb-commit-link .repository=${summary.repository} .commit=${commit}></pb-commit-link>`
            : '',
          repositoryReference(summary.repository),
          html`<pb-status-pill .status=${summary.overall}></pb-status-pill>`,
          reportedExecutionPoint(summary),
          reportedSender(summary),
          summary.context ?? '',
        ],
      }
    })
    const count = `${this.loaded.length} ${this.loaded.length === 1 ? 'attestation' : 'attestations'}`

    return html`
      <pb-data-table label="Attestations" hide-caption .columns=${columns} .rows=${rows}></pb-data-table>
      <div class="sentinel"></div>
      ${this.loadingMore ? html`<p role="status">Loading older attestations…</p>` : nothing}
      ${
        this.moreFailed
          ? html`<pb-error-state heading="Older attestations unavailable"
          message="Cockpit could not load older attestations." retryable
          @retry=${this.retryMore}></pb-error-state>`
          : nothing
      }
      <p class="assistive" role="status">${
        this.loadingMore || this.moreFailed
          ? nothing
          : this.ended
            ? `All ${count} loaded.`
            : `${count} loaded.`
      }</p>
    `
  }
}

customElements.define('pb-history', HistoryView)
