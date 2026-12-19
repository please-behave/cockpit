import { html, LitElement, nothing, type TemplateResult } from 'lit'
import {
  report,
  type ComplianceReport,
  type PolicyOutcome,
  type RepositoryOverviewEntry,
} from '../api/client'
import type { ChartTone, Series } from '../charts'
import '../components/pb-error-state'
import '../components/pb-option-group'
import '../components/pb-period-control'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-time-series'
import { ownerName } from '../components/pb-short-name'
import { type PeriodDays, periodRange } from '../period'
import { organizationOf, type Scope } from '../scope'
import { checkingLabels, outcomeLabels } from './repository-history'

/** The views of the trend; the first is the default and stays out of the address. */
const trendViews = ['requirements', 'repositories'] as const
export type TrendView = (typeof trendViews)[number]

/** The view an address names; an invalid or absent value is the default. */
export function trendViewOf(value: string | null | undefined): TrendView {
  return trendViews.find((view) => view === value) ?? 'requirements'
}

/**
 * What the trend reads for a scope: the compliance report query, the hosts of an organization
 * whose history is kept per host, or nothing for an organization the ledger names no owner of.
 */
export type TrendSelection =
  | { query: string }
  | { hosts: readonly string[] }
  | undefined

/** Maps the scope of the address to the scope selection of the compliance report. */
export function trendSelection(
  entries: readonly Pick<RepositoryOverviewEntry, 'repository' | 'platform'>[],
  scope: Scope,
): TrendSelection {
  const mine = scope.mine ? { mine: 'true' } : {}
  if (scope.org === undefined) {
    return {
      query: `${new URLSearchParams(scope.mine ? mine : { all: 'true' })}`,
    }
  }
  const owners = new Map<
    string,
    { platform: string; host: string; owner: string }
  >()
  for (const entry of entries) {
    if (entry.platform && organizationOf(entry) === scope.org) {
      const [host = ''] = entry.repository.split('/')
      const owner = {
        platform: entry.platform,
        host,
        owner: ownerName(entry.repository),
      }
      owners.set(JSON.stringify(owner), owner)
    }
  }
  const [only, ...others] = owners.values()
  if (only === undefined) {
    return undefined
  }
  if (others.length > 0) {
    return {
      hosts: [...new Set([only, ...others].map(({ host }) => host))].toSorted(),
    }
  }
  return { query: `${new URLSearchParams({ ...only, ...mine })}` }
}

/** A trend younger than this many recorded days is listed instead of drawn. */
const youngDays = 7
const dayLength = 86_400_000

const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * dayLength).toISOString().slice(0, 10)

const hostList = new Intl.ListFormat('en', { type: 'conjunction' })

const todayUtc = () => new Date().toISOString().slice(0, 10)

interface TrendPart {
  key: string
  label: string
  tone: ChartTone
  value: (day: ComplianceReport['days'][number]) => number
}

const outcomeOrder: PolicyOutcome[] = [
  'met',
  'waived',
  'outdated',
  'failing',
  'missing',
  'no_evidence',
]

const trendParts: Record<TrendView, readonly TrendPart[]> = {
  requirements: outcomeOrder.map((outcome) => ({
    key: outcome,
    label: outcomeLabels[outcome][0],
    tone: outcomeLabels[outcome][1],
    value: (day) => day.outcomes[outcome],
  })),
  repositories: (
    Object.keys(checkingLabels) as RepositoryOverviewEntry['state'][]
  ).map((state) => ({
    key: state,
    label: checkingLabels[state][0],
    tone: checkingLabels[state][1],
    value: (day) => day.statuses[state],
  })),
}

const trendHeadings: Record<TrendView, string> = {
  requirements: 'How did the required Rule Sets develop?',
  repositories: 'How did the checking of the repositories develop?',
}

const trendUnits: Record<TrendView, string> = {
  requirements: 'Rule Sets',
  repositories: 'Repositories',
}

type TrendState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'loaded'; report: ComplianceReport; from: string; to: string }

/**
 * The trend of the overview: the compliance report of the scope over the period, drawn from the
 * day its history starts. Choosing a period dispatches `period-select`, a view `trend-select`.
 */
export class OverviewTrend extends LitElement {
  static override properties = {
    selection: { attribute: false },
    period: { attribute: false },
    view: { attribute: false },
    empty: { attribute: false },
    state: { state: true },
  }

  declare selection: TrendSelection
  declare period: PeriodDays
  declare view: TrendView
  /** The empty state of the scope, shown when the report counts no repository. */
  declare empty: TemplateResult | typeof nothing
  declare private state: TrendState
  private request?: AbortController
  private readKey: string | undefined

  constructor() {
    super()
    this.selection = undefined
    this.period = 30
    this.view = 'requirements'
    this.empty = nothing
    this.state = { kind: 'loading' }
    this.addEventListener('option-select', (event) => {
      event.stopPropagation()
      this.dispatchEvent(
        new CustomEvent<TrendView>('trend-select', {
          detail: trendViewOf((event as CustomEvent<string>).detail),
          bubbles: true,
          composed: true,
        }),
      )
    })
  }

  /** The trend lives in the page's own styles, so its text follows the overview. */
  protected override createRenderRoot() {
    return this
  }

  override disconnectedCallback() {
    this.request?.abort()
    this.readKey = undefined
    super.disconnectedCallback()
  }

  protected override willUpdate() {
    const query =
      this.selection && 'query' in this.selection
        ? this.selection.query
        : undefined
    const key =
      query === undefined ? undefined : `${query} ${this.period} ${todayUtc()}`
    if (key !== this.readKey) {
      this.readKey = key
      this.request?.abort()
      if (query !== undefined) {
        void this.load(query)
      }
    }
  }

  private async load(query: string) {
    const request = new AbortController()
    this.request = request
    this.state = { kind: 'loading' }
    const { from, to } = periodRange(this.period, todayUtc())
    const params = new URLSearchParams(query)
    params.set('from', from)
    params.set('to', to)
    try {
      const data = await report('compliance', params, request.signal)
      this.state = { kind: 'loaded', report: data, from, to }
    } catch {
      if (!request.signal.aborted) {
        this.state = { kind: 'failed' }
      }
    }
  }

  private readonly retry = () => {
    if (this.selection && 'query' in this.selection) {
      void this.load(this.selection.query)
    }
  }

  override render() {
    return html`<section id="trend" aria-labelledby="trend-heading">
      <h2 id="trend-heading">Trend</h2>
      <div class="trend-controls">
        <pb-period-control .value=${this.period}></pb-period-control>
        <pb-option-group label="Show" .value=${this.view}
          .options=${[
            { value: 'requirements', label: 'Requirements' },
            { value: 'repositories', label: 'Repositories' },
          ]}></pb-option-group>
      </div>
      ${
        this.view === 'repositories'
          ? html`<p class="muted">The four states of a repository are not recorded per day; this view shows whether the latest commit was checked.</p>`
          : nothing
      }
      ${this.body()}
    </section>`
  }

  private body() {
    const selection = this.selection
    if (selection === undefined) {
      return html`<p class="muted">Nothing is recorded for this scope.</p>`
    }
    if ('hosts' in selection) {
      return html`<p>A history is kept per host, and this organization has owners on ${hostList.format(selection.hosts)}.</p>`
    }
    const state = this.state
    if (state.kind === 'loading') {
      return html`<p role="status">Loading the trend…</p>`
    }
    if (state.kind === 'failed') {
      return html`<pb-error-state heading="Trend unavailable"
        message="Cockpit could not load the trend of this scope." retryable
        @retry=${this.retry}></pb-error-state>`
    }
    return trendContent(
      state.report,
      this.view,
      state.from,
      state.to,
      this.empty,
    )
  }
}

/** Today's numbers of a view, for a history too young to draw. */
function todayValues(data: ComplianceReport, view: TrendView) {
  const today = data.days.at(-1)
  return html`<ul class="rows">
    ${trendParts[view].map(
      (part) => html`<li>${part.label}: ${today ? part.value(today) : 0}</li>`,
    )}
  </ul>`
}

function trendContent(
  data: ComplianceReport,
  view: TrendView,
  from: string,
  to: string,
  empty: TemplateResult | typeof nothing,
) {
  if (data.repositories === 0) {
    return empty
  }
  const since = data.recorded_since ?? null
  if (since === null) {
    return html`<p class="muted">Nothing is recorded for this scope yet.</p>`
  }
  const drawnFrom = addDays(since, youngDays - 1)
  if (drawnFrom > to) {
    return html`<p>History starts ${reportDateMarkup(since)}. The trend appears
      from ${reportDateMarkup(drawnFrom)}; until then today's numbers:</p>
      ${todayValues(data, view)}`
  }
  const start = since > from ? since : from
  const days = data.days.filter((day) => day.date >= start)
  const series: Series[] = trendParts[view].map((part) => ({
    key: part.key,
    label: part.label,
    tone: part.tone,
    values: days.map(part.value),
  }))
  return html`<pb-time-series class="chart" .heading=${trendHeadings[view]}
      .start=${start} .end=${to} stacked .series=${series}
      .valueLabel=${trendUnits[view]}></pb-time-series>
    <p>History starts ${reportDateMarkup(since)}.</p>`
}

customElements.define('pb-overview-trend', OverviewTrend)
