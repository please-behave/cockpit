import {
  css,
  html,
  nothing,
  type CSSResult,
  type PropertyValues,
  type TemplateResult,
} from 'lit'
import {
  type HookCoverageReport,
  type HookFrictionPoint,
  type HookFrictionReport,
  report,
  repositoryOverview,
  type RepositoryOverview,
} from '../api/client'
import { formatValue, type RankedItem, type Series } from '../charts'
import { dispatchAddressChange } from '../components/filter-state'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-empty-state'
import '../components/pb-error-state'
import '../components/pb-period-control'
import { type RankingHeadings, rankingTile } from '../components/pb-ranked-bars'
import '../components/pb-widget'
import { glossaryLink } from '../components/counting-notes'
import { organizationsIn, scopeEmptyState } from '../components/pb-scope-switch'
import '../components/pb-scope-switch'
import '../components/pb-time-series'
import { KeyedRead, type ReadState } from '../keyed-read'
import { OpenLists } from '../open-lists'
import { TileArrangement, tileRow, tileStyles } from '../tile-layout'
import { defaultPeriod, type PeriodDays, periodOf } from '../period'
import {
  applyDefaultScope,
  effectiveScope,
  isMine,
  type Scope,
  scoped,
  watchScope,
} from '../scope'
import { controlStyles } from '../styles/controls'
import { CockpitView } from './cockpit-view'
import { classSelection, periodQuery, trendSelection } from './overview-trend'
import { ScopeClasses } from './scope-classes'
import { percent, percentValue, rankingLimit } from './report-format'
import { failingRules, localRunShare, meanRuns } from './local-check-numbers'
import { withoutHost } from './overview-changes'
import { localChecksPath, routePatterns } from './router'

/** A history younger than this many recorded days is listed instead of drawn. */
const youngDays = 7
const dayLength = 86_400_000

const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * dayLength).toISOString().slice(0, 10)

interface Reads<T> {
  value: T
  from: string
  to: string
}

/** The report reads of the page: the scope as the overview trend maps it, or one repository. */
function readQuery(
  overview: RepositoryOverview,
  scope: Scope,
  repository: string | undefined,
) {
  if (repository !== undefined) {
    return `${new URLSearchParams({ repository })}`
  }
  if (overview.repositories.length === 0) {
    return
  }
  const selection = classSelection(
    trendSelection(overview.repositories, scope),
    scope.class,
  )
  return selection && 'query' in selection ? selection.query : undefined
}

/** Where the drawn history starts, or what to say instead while it is too young or absent. */
function historyStart(
  since: string | null | undefined,
  from: string,
  to: string,
) {
  if (since === null || since === undefined) {
    return {
      note: html`<p class="muted">Nothing is recorded for this scope yet.</p>`,
    }
  }
  const drawnFrom = addDays(since, youngDays - 1)
  if (drawnFrom > to) {
    return {
      note: html`<p>History starts ${reportDateMarkup(since)}. The chart appears from ${reportDateMarkup(drawnFrom)}.</p>`,
    }
  }
  return since > from
    ? {
        start: since,
        note: html`<p>History starts ${reportDateMarkup(since)}.</p>`,
      }
    : { start: from, note: nothing }
}

const pointColumns: DataTableColumn[] = [
  { label: 'Checkpoint', share: 24, overflow: 'wrap' },
  { label: 'Commits with runs', share: 19, holds: 'number' },
  { label: 'With more than one run', share: 21, holds: 'number' },
  { label: 'Runs per commit', share: 18, holds: 'number' },
  { label: 'Share with repeats', share: 18, holds: 'number' },
]

function pointRows(points: readonly HookFrictionPoint[]): DataTableRow[] {
  return points.map((point) => ({
    key: point.execution_point,
    cells: [
      point.execution_point,
      formatValue(point.commits_with_runs),
      formatValue(point.commits_with_repeats),
      formatValue(Math.round(point.mean_runs * 10) / 10),
      percent(point.repeat_share),
    ],
  }))
}

const unrunHeadings: RankingHeadings = {
  label: 'Repository',
  value: 'Commits without local runs',
}
const failingHeadings: RankingHeadings = {
  label: 'Rule (checkpoint)',
  value: 'Runs not passed',
}

/** The name under which both rankings open together. */
const bothRankings = 'rankings'

const senderColumns: DataTableColumn[] = [
  { label: 'Reporter', share: 34, overflow: 'wrap' },
  { label: 'Agent', share: 30, overflow: 'wrap' },
  { label: 'Checked commits', share: 18, holds: 'number' },
  {
    label: 'Share with local runs',
    share: 18,
    holds: 'number',
    sorted: 'ascending',
  },
]

function failed(
  heading: string,
  message: string,
  retry: () => void,
  outage: boolean | undefined,
) {
  return html`<pb-error-state heading=${heading} message=${message} retryable ?outage=${outage}
    @retry=${retry}></pb-error-state>`
}

/** Daily runs per commit closer together than this are said in one sentence instead of drawn. */
const flatSpread = 0.5
const oneDecimal = new Intl.NumberFormat('en', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

/** The runs per commit as a chart, or as one sentence when the daily values hardly move. */
function runsPerCommit(
  values: readonly (number | null)[],
  chart: TemplateResult,
) {
  const days = values.filter((value) => value !== null)
  if (days.length === 0) {
    return chart
  }
  const lowest = Math.min(...days)
  const highest = Math.max(...days)
  return highest - lowest < flatSpread
    ? html`<p id="runs-per-commit">Every day between ${oneDecimal.format(lowest)} and ${oneDecimal.format(highest)} runs per commit.</p>`
    : chart
}

/** The local checks of a scope: how many checked commits had local runs and how often they ran. */
export class LocalChecksView extends CockpitView<RepositoryOverview> {
  static override properties = {
    search: { type: String },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    controlStyles,
    tileStyles,
    css`
      @layer components {
        .local-checks {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: var(--space-4);
        }

        p { margin-block: 0 var(--space-2); }
        .local-checks > p { margin-block: 0; }
        .see-all { margin-block: var(--space-3) 0; }
      }
    `,
  ]

  /** The query of the address without the scope: the period and the repository. */
  declare search: string

  protected override readonly refreshable = true
  private unwatchScope?: () => void
  private overview: RepositoryOverview | undefined
  private readonly arrangement = new TileArrangement()
  private readonly lists = new OpenLists(this)
  private readonly classes = new ScopeClasses(this)
  private readonly coverage = new KeyedRead<Reads<HookCoverageReport>>(this)
  private readonly friction = new KeyedRead<Reads<HookFrictionReport>>(this)

  constructor() {
    super()
    this.search = ''
  }

  override connectedCallback() {
    super.connectedCallback()
    this.unwatchScope = watchScope(() => this.requestUpdate())
  }

  override disconnectedCallback() {
    this.unwatchScope?.()
    super.disconnectedCallback()
  }

  private get period(): PeriodDays {
    return periodOf(new URLSearchParams(this.search).get('period'))
  }

  private get repository(): string | undefined {
    return new URLSearchParams(this.search).get('repository') || undefined
  }

  protected override heading() {
    return this.repository === undefined
      ? 'Local checks'
      : `Local checks of ${this.repository}`
  }

  protected override async read(signal: AbortSignal) {
    const overview = await repositoryOverview(signal)
    applyDefaultScope(this, overview.repositories)
    this.overview = overview
    return overview
  }

  /** Starts the two report reads when the scope, the repository or the period changed. */
  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    if (!this.overview) {
      return
    }
    const scope = effectiveScope(this.overview.repositories)
    if (this.repository === undefined) {
      this.classes.follow(this.overview.repositories, scope)
    }
    const query = readQuery(this.overview, scope, this.repository)
    const period = this.period
    const key =
      query === undefined
        ? undefined
        : `${query} ${period} ${periodQuery(query, period).to}`
    const read =
      <T>(kind: 'hook-coverage' | 'hook-friction') =>
      async (signal: AbortSignal): Promise<Reads<T>> => {
        const { params, from, to } = periodQuery(query ?? '', period)
        return { value: (await report(kind, params, signal)) as T, from, to }
      }
    this.coverage.follow(key, read<HookCoverageReport>('hook-coverage'))
    this.friction.follow(key, read<HookFrictionReport>('hook-friction'))
  }

  private readonly choosePeriod = (event: Event) => {
    const query = new URLSearchParams(this.search)
    const period = (event as CustomEvent<PeriodDays>).detail
    query.delete('period')
    if (period !== defaultPeriod) {
      query.set('period', String(period))
    }
    dispatchAddressChange(this, query.size > 0 ? `?${query}` : '')
  }

  private verdict() {
    const coverage = this.coverage.state
    if (coverage.kind !== 'loaded') {
      return nothing
    }
    const share = localRunShare(coverage.value.value)
    if (share === undefined) {
      return html`<p class="verdict">No commit was checked in this period.</p>`
    }
    const friction = this.friction.state
    const runs =
      friction.kind === 'loaded'
        ? meanRuns(friction.value.value.points, 1)
        : null
    return html`<p class="verdict">${share}${
      runs === null
        ? '.'
        : `, ${formatValue(runs)}\u00a0${runs === 1 ? 'run' : 'runs'} each on average.`
    }</p>`
  }

  private coverageSection(empty: ReturnType<typeof scopeEmptyState>) {
    const state = this.coverage.state
    return html`<pb-widget id="coverage" heading="Local checks before push">
      ${this.blockBody(
        state,
        this.coverage.retry,
        'Local checks before push unavailable',
        empty,
        (reads) => {
          const data = reads.value
          const history = historyStart(
            data.recorded_since,
            reads.from,
            reads.to,
          )
          const start = history.start
          const series: Series[] = [
            {
              key: 'share',
              label: 'Commits with local runs',
              tone: 'neutral',
              values: data.days
                .filter((day) => start !== undefined && day.date >= start)
                .map((day) =>
                  day.share === null ? null : percentValue(day.share),
                ),
            },
          ]
          return html`${
            start === undefined
              ? nothing
              : html`<pb-time-series class="chart" .heading=${'What share of the checked commits had local runs per day?'}
                .start=${start} .end=${reads.to} .series=${series}
                .valueLabel=${'Percent of commits'}></pb-time-series>`
          }
          ${history.note}`
        },
      )}
    </pb-widget>`
  }

  /** A ranking as a block of its own; without `open` its table opens in place beyond its first rows. */
  private rankingBlock(ranking: {
    id: string
    question: string
    items: readonly RankedItem[]
    total: number
    noun: string
    headings: RankingHeadings
    open: boolean | undefined
    unit?: string
  }) {
    const { id, question, items, total, noun, headings, open, unit } = ranking
    return html`<pb-widget id=${id} heading=${question} fill>
      <pb-ranked-bars .heading=${question} .items=${items} .headings=${headings}
        .unit=${unit ?? ''} .noun=${noun} .total=${total} .open=${open}></pb-ranked-bars>
    </pb-widget>`
  }

  private rankings() {
    const coverage = this.coverage.state
    const friction = this.friction.state
    const data =
      coverage.kind === 'loaded' && this.repository === undefined
        ? coverage.value.value.by_repository
        : undefined
    const names = (data?.entries ?? []).map(({ repository }) =>
      withoutHost(repository),
    )
    const repositories: RankedItem[] = (data?.entries ?? [])
      .slice(0, rankingLimit)
      .map((entry) => ({
        key: entry.repository,
        label:
          names.filter((name) => name === withoutHost(entry.repository))
            .length > 1
            ? entry.repository
            : withoutHost(entry.repository),
        href: localChecksPath({
          repository: entry.repository,
          period: this.period,
        }),
        value: percentValue(1 - entry.share),
      }))
    const rules =
      friction.kind === 'loaded' ? failingRules(friction.value.value.rules) : []
    if (repositories.length === 0 && rules.length === 0) {
      return nothing
    }
    // Whether both fit side by side is decided once both reports are read.
    const settled = [coverage, friction].every(({ kind }) => kind === 'loaded')
    const open = this.lists.isOpen(bothRankings)
    const arranged = settled
      ? this.arrangement.shareLists(
          JSON.stringify([
            this.search,
            effectiveScope(this.overview?.repositories ?? []),
          ]),
          rankingTile(repositories, unrunHeadings),
          rankingTile(rules, failingHeadings),
          open,
        )
      : 'apart'
    const joint = arranged === 'apart' ? undefined : open
    const repositoryTotal = data?.total ?? 0
    const ruleTotal =
      friction.kind === 'loaded' ? friction.value.value.rules.total : 0
    const unrun = this.rankingBlock({
      id: 'unrun-repositories',
      question:
        'Which repositories had the highest share of commits without local runs?',
      items: repositories,
      total: repositoryTotal,
      noun: 'repositories',
      headings: unrunHeadings,
      open: joint,
      unit: '%',
    })
    const failing = this.rankingBlock({
      id: 'failing-rules',
      question: 'Which rules most often did not pass before a push?',
      items: rules,
      total: ruleTotal,
      noun: 'rules',
      headings: failingHeadings,
      open: joint,
    })
    return arranged === 'apart'
      ? html`${repositories.length > 0 ? unrun : nothing}${rules.length > 0 ? failing : nothing}`
      : html`<div id="rankings">
          ${tileRow(unrun, failing, arranged === 'stacked')}
          ${this.lists.jointButton(bothRankings, [
            {
              count: repositories.length,
              label: 'repositories',
              total: repositoryTotal,
            },
            { count: rules.length, label: 'rules', total: ruleTotal },
          ])}
        </div>`
  }

  private frictionSection(empty: ReturnType<typeof scopeEmptyState>) {
    const state = this.friction.state
    return html`<pb-widget id="reruns" heading="Local reruns">
      ${this.blockBody(
        state,
        this.friction.retry,
        'Local reruns unavailable',
        empty,
        (reads) => {
          const data = reads.value
          const history = historyStart(
            data.recorded_since,
            reads.from,
            reads.to,
          )
          const start = history.start
          const coverage = this.coverage.state
          const sameHistory =
            coverage.kind === 'loaded' &&
            coverage.value.value.recorded_since === data.recorded_since
          const series: Series[] = [
            {
              key: 'mean-runs',
              label: 'Runs per commit',
              tone: 'neutral',
              values: data.days
                .filter((day) => start !== undefined && day.date >= start)
                .map((day) => meanRuns(day.points, 1)),
            },
          ]
          return html`<pb-data-table label="Local reruns per checkpoint" name="local-check-points" hide-caption
            .columns=${pointColumns} .rows=${pointRows(data.points)} row-header-column="0"></pb-data-table>
          ${
            start === undefined
              ? nothing
              : runsPerCommit(
                  series[0]?.values ?? [],
                  html`<pb-time-series class="chart" .heading=${'How many local runs did a pushed commit have per day?'}
                    .start=${start} .end=${reads.to} .series=${series}
                    .valueLabel=${'Runs per commit'}></pb-time-series>`,
                )
          }
          ${sameHistory ? nothing : history.note}`
        },
      )}
    </pb-widget>`
  }

  private blockBody<T extends { repositories: number }>(
    state: ReadState<Reads<T>>,
    retry: () => void,
    heading: string,
    empty: ReturnType<typeof scopeEmptyState>,
    content: (reads: Reads<T>) => ReturnType<typeof html>,
  ) {
    if (state.kind === 'failed') {
      return failed(
        heading,
        'Cockpit could not load this part of the local checks.',
        retry,
        state.outage,
      )
    }
    if (state.kind === 'idle') {
      return empty
    }
    if (state.kind === 'loading') {
      return html`<p role="status">Loading…</p>`
    }
    return state.value.value.repositories === 0 ? empty : content(state.value)
  }

  /** The reporters of one repository, only for a viewer who can push to it. */
  private reporterSection(overview: RepositoryOverview) {
    const repository = this.repository
    if (repository === undefined) {
      return nothing
    }
    const entry = overview.repositories.find(
      (candidate) =>
        candidate.repository.toLowerCase() === repository.toLowerCase(),
    )
    let body: ReturnType<typeof html>
    const coverage = this.coverage.state
    if (!(entry && isMine(entry))) {
      body = html`<p>This breakdown is shown to people who can push to the repository.</p>`
    } else if (coverage.kind === 'loaded') {
      const rows: DataTableRow[] = coverage.value.value.by_sender.entries
        .filter(
          (sender) =>
            sender.repository.toLowerCase() === repository.toLowerCase(),
        )
        .map((sender, index) => ({
          key: `${index}`,
          cells: [
            sender.sender,
            sender.agent === null
              ? html`<span class="muted">None named</span>`
              : `${sender.agent} (self-reported)`,
            formatValue(sender.commits),
            percent(sender.share),
          ],
        }))
      body =
        rows.length === 0
          ? html`<p class="muted">No reporter checked a commit in this period.</p>`
          : html`<pb-data-table label="By reporter" name="local-check-reporters" hide-caption
              .columns=${senderColumns} .rows=${rows} row-header-column="0"></pb-data-table>`
    } else {
      body = html`${nothing}`
    }
    return html`<pb-widget id="reporters" heading="By reporter">
      ${body}
    </pb-widget>`
  }

  private scopeControl({ repositories }: RepositoryOverview) {
    return this.repository === undefined
      ? html`<pb-scope-switch .scope=${effectiveScope(repositories)}
          .organizations=${organizationsIn(repositories)}
          .classes=${this.classes.choices}></pb-scope-switch>`
      : html`<a data-route href=${scoped(routePatterns.localChecks)}>All local checks</a>`
  }

  protected override headingExtra(overview?: RepositoryOverview) {
    return html`${
      overview
        ? html`${this.scopeControl(overview)}
            <pb-period-control .value=${this.period} @period-select=${this.choosePeriod}></pb-period-control>`
        : nothing
    }${this.refreshControl()}`
  }

  protected override content(overview?: RepositoryOverview) {
    if (!overview) {
      return html``
    }
    const scope = effectiveScope(overview.repositories)
    const organizations = organizationsIn(overview.repositories)
    const empty = scopeEmptyState(
      this,
      scope,
      organizations,
      'No repository in this scope has local checks to show.',
    )
    return html`<div class="local-checks">
      ${this.verdict()}
      <p>A commit without a local run is a ${glossaryLink('Local checks before push', 'gap in the record')},
        not proof of a skipped hook.</p>
      ${this.coverageSection(empty)}
      ${this.rankings()}
      ${this.frictionSection(empty)}
      ${this.reporterSection(overview)}
    </div>`
  }
}

customElements.define('pb-local-checks', LocalChecksView)
