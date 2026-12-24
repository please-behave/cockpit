import { html, LitElement, nothing, type TemplateResult } from 'lit'
import {
  report,
  type ComplianceReport,
  type PolicyOutcome,
  type RepositoryOverviewEntry,
} from '../api/client'
import {
  type ChartPattern,
  type ChartTone,
  type DayMark,
  formatValue,
  type Series,
} from '../charts'
import '../components/pb-error-state'
import '../components/pb-option-group'
import '../components/pb-period-control'
import { reportDateMarkup } from '../components/pb-date'
import { versioned } from '../line-breaks'
import '../components/pb-time-series'
import { ownerName } from '../components/pb-short-name'
import type { ReadState } from '../keyed-read'
import { type PeriodDays, periodRange } from '../period'
import { organizationOf, parseClass, type Scope, setClass } from '../scope'
import { outcomeLabels } from './repository-history'
import { countedStates, repositoryStateLabels } from '../repository-state'
import { currentDay } from '../time-zone'
import { repositoriesOnDay } from './router'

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

/** Narrows the query of a selection to the members of a class of its organization. */
export function classSelection(
  selection: TrendSelection,
  value: string | undefined,
): TrendSelection {
  const policyClass = value === undefined ? undefined : parseClass(value)
  if (!(policyClass && selection && 'query' in selection)) {
    return selection
  }
  const query = new URLSearchParams(selection.query)
  setClass(query, policyClass)
  return { query: `${query}` }
}

/** A trend younger than this many recorded days is listed instead of drawn. */
const youngDays = 7
const dayLength = 86_400_000

const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * dayLength).toISOString().slice(0, 10)

export const hostList = new Intl.ListFormat('en', { type: 'conjunction' })

interface TrendPart {
  key: string
  label: string
  tone: ChartTone
  pattern?: ChartPattern
  tableOnly?: boolean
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

/**
 * The outcomes as the trend draws them, from the axis: those that do not meet a requirement, then
 * those that are in the table only. The three not met share their tone and differ by pattern.
 */
const requirementSeries: readonly [
  PolicyOutcome,
  ChartTone,
  Pick<TrendPart, 'pattern' | 'tableOnly'>,
][] = [
  ['failing', 'failed', {}],
  ['outdated', 'failed', { pattern: 'hatched' }],
  ['missing', 'failed', { pattern: 'dotted' }],
  ['no_evidence', 'warning', { pattern: 'forced-stripes' }],
  ['waived', 'allowed', { tableOnly: true }],
  ['met', 'passed', { tableOnly: true }],
]

const trendParts: Record<TrendView, readonly TrendPart[]> = {
  requirements: requirementSeries.map(([outcome, tone, form]) => ({
    key: outcome,
    label: outcomeLabels[outcome][0],
    tone,
    ...form,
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
  requirements: 'How many required Rule Sets were not met per day?',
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
  const { from, to } = periodRange(period, currentDay())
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
    ? `${selection.query} ${period} ${currentDay()}`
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
    footer: { attribute: false },
  }

  declare selection: TrendSelection
  declare period: PeriodDays
  declare view: TrendView
  /** The empty state of the scope, shown when the report counts no repository. */
  declare empty: TemplateResult | typeof nothing
  declare state: ReadState<TrendRead>
  declare retry: (() => void) | undefined
  /** What closes the block, in the row of the table where a chart is drawn. */
  declare footer: TemplateResult | undefined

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
    return html`<pb-widget id="trend" heading="Trend">
      <div slot="metadata" class="trend-controls">
        <pb-period-control .value=${this.period}></pb-period-control>
        <pb-option-group label="Show" .value=${this.view}
          .options=${[
            { value: 'requirements', label: 'Requirements' },
            { value: 'repositories', label: 'Repositories' },
          ]}></pb-option-group>
      </div>
      ${this.body()}
    </pb-widget>`
  }

  private body() {
    const selection = this.selection
    const state = this.state
    if (selection && 'query' in selection && state.kind === 'loaded') {
      return trendContent(state.value, this.view, this.empty, {
        footer: this.footer,
      })
    }
    return html`${this.placeholder()}${this.footer ?? nothing}`
  }

  private placeholder() {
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
    return html`<p role="status">Loading the trend…</p>`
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
  // The list keeps the order of the outcomes; the drawing orders its series from the axis.
  const parts =
    view === 'requirements'
      ? outcomeOrder.flatMap((outcome) =>
          trendParts.requirements.filter((part) => part.key === outcome),
        )
      : trendParts.repositories
  return html`<ul class="rows">
    ${parts.map(
      (part) => html`<li>${part.label}: ${today ? part.value(today) : 0}</li>`,
    )}
  </ul>`
}

/** The marker of a requirement that started, the same in every place that draws the trend. */
export function requirementMark(
  date: string,
  name: string,
  version: string,
): DayMark {
  return { date, label: `${versioned(name, version)}\u00a0required` }
}

interface Movement {
  label: string
  value: TrendPart['value']
}

/** What the movement line of a view counts, in its order. */
const movements: Record<TrendView, readonly Movement[]> = {
  requirements: [
    {
      label: 'Not met',
      value: ({ outcomes }) =>
        outcomes.outdated + outcomes.failing + outcomes.missing,
    },
    ...(['no_evidence', 'waived', 'met'] as const).map((outcome) => ({
      label: outcomeLabels[outcome][0],
      value: ({ outcomes }: ComplianceReport['days'][number]) =>
        outcomes[outcome],
    })),
  ],
  repositories: ['to-fix', 'not-checked', 'in-order'].flatMap((key) =>
    trendParts.repositories.filter((part) => part.key === key),
  ),
}

/**
 * How the numbers moved from the first drawn day to the last; a part that is zero on both is left out.
 * A document names the two days, a page has them in its period control and on the axis.
 */
function movementLine(
  days: ComplianceReport['days'],
  view: TrendView,
  inDocument: boolean,
): TemplateResult | typeof nothing {
  const [first, last] = [days[0], days.at(-1)]
  if (!first || !last) {
    return nothing
  }
  const parts = movements[view]
    .map(({ label, value }) => ({
      label,
      from: value(first),
      to: value(last),
    }))
    .filter(({ from, to }) => from !== 0 || to !== 0)
  if (parts.length === 0) {
    return nothing
  }
  return html`<p class="movement">${
    inDocument
      ? html`${reportDateMarkup(first.date)} to ${reportDateMarkup(last.date)}: `
      : nothing
  }${parts.map(
    ({ label, from, to }, index) =>
      html`${index > 0 ? ' · ' : nothing}<span class="nowrap">${label} <span aria-hidden="true">${formatValue(from)} → ${formatValue(to)}</span><span class="visually-hidden">from ${formatValue(from)} to ${formatValue(to)}</span></span>`,
  )}</p>`
}

interface TrendForm {
  markers?: readonly DayMark[]
  /** Shares the row of the table under the chart. */
  footer?: TemplateResult | undefined
  /** In a document read outside the cockpit, which states its days and its history in any case. */
  inDocument?: boolean
}

/** The trend of a report from the day its history starts, or today's numbers while it is young. */
export function trendContent(
  { report: data, from, to }: TrendRead,
  view: TrendView,
  empty: TemplateResult | typeof nothing,
  form: TrendForm = {},
) {
  const since = data.recorded_since ?? null
  const drawnFrom = since === null ? undefined : addDays(since, youngDays - 1)
  if (
    data.repositories === 0 ||
    since === null ||
    drawnFrom === undefined ||
    drawnFrom > to
  ) {
    return html`${undrawnTrend(data, view, empty)}${form.footer ?? nothing}`
  }
  return drawnTrend(data, { since, from, to }, view, form)
}

/** The repositories at the end of a day, or those in the state of one series. */
const repositoriesLink = {
  label: 'Show repositories',
  href: (day: string, series?: string) =>
    repositoriesOnDay(
      day,
      countedStates.find((state) => state === series),
    ),
}

/** What stands for the chart of a report without repositories or with a history too short to draw. */
function undrawnTrend(
  data: ComplianceReport,
  view: TrendView,
  empty: TemplateResult | typeof nothing,
) {
  if (data.repositories === 0) {
    return empty
  }
  const since = data.recorded_since ?? null
  if (since === null) {
    return html`<p class="muted">Nothing is recorded for this scope yet.</p>`
  }
  if (view === 'repositories' && !data.days.at(-1)?.states) {
    return statesUnavailable
  }
  const starts = html`History starts ${reportDateMarkup(since)}. The trend appears
    from ${reportDateMarkup(addDays(since, youngDays - 1))}`
  if (view === 'requirements' && requiresNothing(data)) {
    return html`<p>${starts}.</p>
      <p class="muted">No policy requires a Rule Set in this scope today.</p>`
  }
  return html`<p>${starts}; until then today's numbers:</p>
    ${todayValues(data, view)}`
}

function drawnTrend(
  data: ComplianceReport,
  { since, from, to }: { since: string; from: string; to: string },
  view: TrendView,
  { markers = [], footer, inDocument = false }: TrendForm,
) {
  const start = since > from ? since : from
  const days = data.days.filter((day) => day.date >= start)
  if (view === 'repositories' && days.some((day) => !day.states)) {
    return html`${statesUnavailable}${footer ?? nothing}`
  }
  const series: Series[] = trendParts[view].map((part) => ({
    key: part.key,
    label: part.label,
    tone: part.tone,
    ...(part.pattern ? { pattern: part.pattern } : {}),
    ...(part.tableOnly ? { tableOnly: true } : {}),
    values: days.map(part.value),
  }))
  const history =
    inDocument || since >= from
      ? html`<span>History starts ${reportDateMarkup(since)}.</span>`
      : nothing
  return html`${movementLine(days, view, inDocument)}
    <pb-time-series class="chart" .heading=${trendHeadings[view]}
      .start=${start} .end=${to} stacked .series=${series}
      .markers=${markers} .dayLink=${view === 'repositories' && !inDocument ? repositoriesLink : undefined} .valueLabel=${trendUnits[view]}>${history}${footer ?? nothing}</pb-time-series>`
}

customElements.define('pb-overview-trend', OverviewTrend)
