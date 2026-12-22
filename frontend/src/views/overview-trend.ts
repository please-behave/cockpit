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
import type { ReadState } from '../keyed-read'
import { type PeriodDays, periodRange } from '../period'
import { organizationOf, type Scope } from '../scope'
import { outcomeLabels } from './repository-history'
import { repositoryStateLabels } from '../repository-state'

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
    [
      ['in-order', 'in_order', 'passed'],
      ['to-fix', 'to_fix', 'failed'],
      ['not-checked', 'not_checked', 'not-run'],
    ] as const
  ).map(([state, field, tone]) => ({
    key: state,
    label: repositoryStateLabels[state],
    tone,
    value: (day) => day.states?.[field] ?? 0,
  })),
}

const trendHeadings: Record<TrendView, string> = {
  requirements: 'How did the required Rule Sets develop?',
  repositories: 'How did the state of the repositories develop?',
}

const trendUnits: Record<TrendView, string> = {
  requirements: 'Rule Sets',
  repositories: 'Repositories',
}

/** The compliance report of the trend with its period. */
export interface TrendRead {
  report: ComplianceReport
  from: string
  to: string
}

/** The query of a report read for the selection over the period ending today. */
export function periodQuery(query: string, period: PeriodDays) {
  const { from, to } = periodRange(period, todayUtc())
  const params = new URLSearchParams(query)
  params.set('from', from)
  params.set('to', to)
  return { params, from, to }
}

/** Reads the compliance report of the trend. */
export async function readTrend(
  query: string,
  period: PeriodDays,
  signal: AbortSignal,
): Promise<TrendRead> {
  const { params, from, to } = periodQuery(query, period)
  return { report: await report('compliance', params, signal), from, to }
}

/** The key of a read for a selection and period, undefined when the selection reads nothing. */
export function trendKey(selection: TrendSelection, period: PeriodDays) {
  return selection && 'query' in selection
    ? `${selection.query} ${period} ${todayUtc()}`
    : undefined
}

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
    state: { attribute: false },
    retry: { attribute: false },
  }

  declare selection: TrendSelection
  declare period: PeriodDays
  declare view: TrendView
  /** The empty state of the scope, shown when the report counts no repository. */
  declare empty: TemplateResult | typeof nothing
  declare state: ReadState<TrendRead>
  declare retry: (() => void) | undefined

  constructor() {
    super()
    this.selection = undefined
    this.period = 30
    this.view = 'requirements'
    this.empty = nothing
    this.state = { kind: 'idle' }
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
          ? html`<p class="muted">A day shows the state of each repository at its end in UTC; repositories without history on a day and ignored repositories are not drawn.</p>`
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
    if (state.kind === 'failed') {
      return html`<pb-error-state heading="Trend unavailable"
        message="Cockpit could not load the trend of this scope." retryable
        @retry=${this.retry}></pb-error-state>`
    }
    if (state.kind !== 'loaded') {
      return html`<p role="status">Loading the trend…</p>`
    }
    return trendContent(state.value, this.view, this.empty)
  }
}

const statesUnavailable = html`<p>The states of the repositories are not available for this period.</p>`

/** Whether no required Rule Set counts today, as in a scope without a policy. */
function requiresNothing(data: ComplianceReport) {
  const outcomes = data.days.at(-1)?.outcomes
  return outcomeOrder.every((outcome) => !outcomes?.[outcome])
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

/** A day on which a requirement started, with what started. */
export interface TrendMarker {
  date: string
  label: string
}

/** The trend of a report from the day its history starts, or today's numbers while it is young. */
export function trendContent(
  { report: data, from, to }: TrendRead,
  view: TrendView,
  empty: TemplateResult | typeof nothing,
  markers: readonly TrendMarker[] = [],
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
    if (view === 'repositories' && !data.days.at(-1)?.states) {
      return statesUnavailable
    }
    const starts = html`History starts ${reportDateMarkup(since)}. The trend appears
      from ${reportDateMarkup(drawnFrom)}`
    if (view === 'requirements' && requiresNothing(data)) {
      return html`<p>${starts}.</p>
        <p class="muted">No policy requires a Rule Set in this scope today.</p>`
    }
    return html`<p>${starts}; until then today's numbers:</p>
      ${todayValues(data, view)}`
  }
  const start = since > from ? since : from
  const days = data.days.filter((day) => day.date >= start)
  if (view === 'repositories' && days.some((day) => !day.states)) {
    return statesUnavailable
  }
  const series: Series[] = trendParts[view].map((part) => ({
    key: part.key,
    label: part.label,
    tone: part.tone,
    values: days.map(part.value),
  }))
  const shown = markers.filter(
    (marker) => marker.date >= start && marker.date <= to,
  )
  return html`<pb-time-series class="chart" .heading=${trendHeadings[view]}
      .start=${start} .end=${to} stacked .series=${series}
      .markers=${shown.map((marker) => marker.date)}
      .valueLabel=${trendUnits[view]}></pb-time-series>
    ${
      shown.length > 0
        ? html`<p>Marked days, on which a requirement started:
          ${shown.map(
            (marker, index) =>
              html`${index > 0 ? '; ' : ''}${marker.label} on ${reportDateMarkup(marker.date)}`,
          )}.</p>`
        : nothing
    }
    <p>History starts ${reportDateMarkup(since)}.</p>`
}

customElements.define('pb-overview-trend', OverviewTrend)
