import { css, html, nothing, type CSSResult, type PropertyValues } from 'lit'
import {
  type ExemptionReport,
  repositoryOverview,
  type RepositoryOverview,
  type HookCoverageReport,
  type RepositoryOverviewEntry,
  type StateChangesReport,
} from '../api/client'
import {
  type ComingUpDate,
  changeKind,
  comingUp,
  comingUpDays,
  unreadyWaiverEnds,
} from '../coming-up'
import { dateMarkup } from '../components/pb-date'
import '../components/pb-empty-state'
import '../components/pb-icon'
import '../components/pb-next-steps'
import '../components/pb-relative-time'
import { organizationsIn, scopeEmptyState } from '../components/pb-scope-switch'
import '../components/pb-share-bar'
import '../components/pb-state-counts'
import { compareText } from '../repository-health'
import {
  type CountedState,
  countedStates,
  repositoryState,
  type StateReason,
  type StateVerdict,
  stateCounts,
} from '../repository-state'
import {
  applyDefaultScope,
  currentScope,
  effectiveScope,
  parseClass,
  inScope,
  organizationOf,
  scoped,
  watchScope,
} from '../scope'
import { CockpitView } from './cockpit-view'
import {
  classSelection,
  readTrend,
  type TrendRead,
  type TrendView,
  trendKey,
  trendSelection,
  trendViewOf,
} from './overview-trend'
import {
  changesSection,
  classesSection,
  localChecksSection,
  organizationsSection,
  readLocalChecks,
  stateHistory,
  verdictChange,
} from './overview-blocks'
import { KeyedRead } from '../keyed-read'
import './overview-trend'
import { ScopeClasses } from './scope-classes'
import { defaultPeriod, type PeriodDays, periodOf } from '../period'
import { dispatchAddressChange } from '../components/filter-state'
import {
  type Counts,
  ignoredLine,
  verdict,
  waiverClause,
} from './overview-verdict'
import { anchorOf } from '../glossary'
import { reasonMarkup } from './repositories'
import { counted } from '../line-breaks'
import { repositoryListPath, repositoryPath, routePatterns } from './router'
import { statementPath } from './statement-scope'
import { todayUtc } from './calendar-period'
import {
  readExemptions,
  readStateChanges,
  repositoryLink,
} from './overview-changes'
import { soleOwnerPoliciesLink } from './policy-link'

const toFixRows = 10
const comingUpRows = 5
const unmetSets = 3
const waiverRepositories = 3

/** The reasons of Not checked in the order the overview lists them, each in its general form. */
const notCheckedReasons = [
  ['never', 'Never set up'],
  ['unchecked', 'Latest commit not checked for too long'],
  ['not-synced', 'Repository list out of date'],
  ['no-commit', 'No commit observed yet'],
] as const satisfies readonly (readonly [StateReason, string])[]

interface OverviewData {
  /** Every repository, for the choices of the scope and the owners of its organization. */
  all: RepositoryOverview
  /** The repositories of the class of the scope, else all of them. */
  members: readonly RepositoryOverviewEntry[]
  /** The class the members were read for. */
  policyClass: string | undefined
}

interface Judged {
  entry: RepositoryOverviewEntry
  state: StateVerdict
}

const stateHref = (state: CountedState, reason?: StateReason) =>
  repositoryListPath({ s: [state], ...(reason ? { reason: [reason] } : {}) })

/** A count of a date of Coming up: a link to its repositories, or a muted zero. */
function readinessCount(date: string, ready: 'yes' | 'no', count: number) {
  const label = `${count} ${ready === 'yes' ? 'ready' : 'not ready'}`
  return count === 0
    ? html`<span class="muted">${label}</span>`
    : html`<a data-route href=${scoped(repositoryListPath({ due: date, ready }))}>${label}</a>`
}

function unmetSummary({ unmet }: ComingUpDate) {
  if (unmet.length === 0) {
    return nothing
  }
  const shown = unmet
    .slice(0, unmetSets)
    .map(({ id, count }) => `${id} (${count})`)
    .join(', ')
  const more = unmet.length - unmetSets
  return html`<span class="muted">${shown}${more > 0 ? ` and ${counted(more, 'more')}` : ''}</span>`
}

/** The repositories whose waiver ends on a date, each with its waived Rule Sets. */
function endingWaivers({ waivers }: ComingUpDate) {
  if (waivers.length === 0) {
    return nothing
  }
  const more = waivers.length - waiverRepositories
  return html` for ${waivers
    .slice(0, waiverRepositories)
    .map(
      ({ repository, sets }, index) =>
        html`${index > 0 ? ', ' : nothing}${repositoryLink(repository)} (${sets.join(', ')})`,
    )}${more > 0 ? ` and ${counted(more, 'more')}` : nothing}`
}

function comingUpRow(day: ComingUpDate) {
  return html`<li>
    <span>${dateMarkup(day.date)}</span>
    <span>${changeKind(day)}${endingWaivers(day)}</span>
    <span><pb-share-bar tone="passed" .value=${day.ready} .total=${day.ready + day.notReady}>${readinessCount(day.date, 'no', day.notReady)} · ${readinessCount(day.date, 'yes', day.ready)}</pb-share-bar></span>
    ${unmetSummary(day)}
  </li>`
}

/** Rows with a since first, oldest first; the others by name. */
function compareToFix(left: Judged, right: Judged) {
  const [a, b] = [left.state.since, right.state.since]
  if (a && b && a !== b) {
    return Date.parse(a) - Date.parse(b)
  }
  if (Boolean(a) !== Boolean(b)) {
    return a ? -1 : 1
  }
  return compareText(left.entry.repository, right.entry.repository)
}

/** The answer to "is everything in order, and if not, what": a verdict, three numbers and the lists behind them. */
export class OverviewView extends CockpitView<OverviewData> {
  static override styles = [
    CockpitView.styles as CSSResult,
    css`
      @layer components {
        .overview {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: var(--space-6);
        }

        .numbers {
          display: grid;
          gap: var(--space-2);
        }

        section > h2 { margin-block: 0 var(--space-2); }

        #trend {
          display: grid;
          gap: var(--space-2);
        }

        .change-lists {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
          gap: var(--space-4);
          margin-block-end: var(--space-2);
        }

        .change-list {
          display: grid;
          align-content: start;
          gap: var(--space-1);
          min-inline-size: 0;
          overflow-wrap: anywhere;
        }

        .change-list ul {
          display: grid;
          justify-items: start;
          gap: var(--space-1);
          margin: 0;
          padding: 0;
          list-style: none;
        }

        .trend-controls {
          display: flex;
          flex-wrap: wrap;
          gap: var(--space-2);
        }
        p { margin-block: 0; }

        ul.rows {
          display: grid;
          gap: var(--space-2);
          margin: 0 0 var(--space-2);
          padding: 0;
          list-style: none;
        }

        ul.rows > li {
          display: flex;
          flex-wrap: wrap;
          gap: 0 var(--space-2);
          min-inline-size: 0;
          overflow-wrap: anywhere;
        }

        .sync-stale {
          display: flex;
          align-items: baseline;
          gap: var(--space-2);
          padding: var(--space-1) var(--space-2);
          border-inline-start: var(--space-1) solid var(--status-warning);
        }
      }
    `,
  ]

  static override properties = {
    search: { type: String },
  }

  /** The query of the address without the scope: the period and the view of the trend. */
  declare search: string

  private unwatchScope?: () => void
  /** The entries of the last overview read, for the reads of the blocks. */
  private entries: RepositoryOverviewEntry[] | undefined
  private readonly trendRead = new KeyedRead<TrendRead>(this)
  /** The repositories whose state differs between today and the day a week before. */
  private readonly changedRead = new KeyedRead<StateChangesReport>(this)
  private readonly exemptionsRead = new KeyedRead<ExemptionReport>(this)
  private readonly localChecks = new KeyedRead<HookCoverageReport>(this)
  private readonly classes = new ScopeClasses(this)
  /** The class of the last read; another one reads the members again. */
  private readClass: string | undefined

  constructor() {
    super()
    this.search = ''
  }

  private get period(): PeriodDays {
    return periodOf(new URLSearchParams(this.search).get('period'))
  }

  private get trend(): TrendView {
    return trendViewOf(new URLSearchParams(this.search).get('trend'))
  }

  /** The query with a changed period or trend view, each omitted at its default; the router adds the scope. */
  private address(period: PeriodDays, trend: TrendView) {
    const query = new URLSearchParams(this.search)
    query.delete('period')
    query.delete('trend')
    if (period !== defaultPeriod) {
      query.set('period', String(period))
    }
    if (trend !== 'requirements') {
      query.set('trend', trend)
    }
    return query.size > 0 ? `?${query}` : ''
  }

  private changeAddress(search: string) {
    dispatchAddressChange(this, search)
  }

  private readonly choosePeriod = (event: Event) => {
    this.changeAddress(
      this.address((event as CustomEvent<PeriodDays>).detail, this.trend),
    )
  }

  private readonly chooseTrend = (event: Event) => {
    this.changeAddress(
      this.address(this.period, (event as CustomEvent<TrendView>).detail),
    )
  }

  protected override readonly refreshable = true

  override connectedCallback() {
    super.connectedCallback()
    this.unwatchScope = watchScope(() => this.requestUpdate())
  }

  override disconnectedCallback() {
    this.unwatchScope?.()
    super.disconnectedCallback()
  }

  protected override async read(signal: AbortSignal): Promise<OverviewData> {
    const value = currentScope().class
    this.readClass = value
    const policyClass = value === undefined ? undefined : parseClass(value)
    const [all, members] = await Promise.all([
      repositoryOverview(signal),
      policyClass ? repositoryOverview(signal, { policyClass }) : undefined,
    ])
    applyDefaultScope(this, all.repositories)
    this.entries = all.repositories
    return {
      all,
      members: (members ?? all).repositories,
      policyClass: value,
    }
  }

  protected override heading() {
    return 'Overview'
  }

  /** Starts the reads of the blocks whose scope, period or organization changed. */
  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    const entries = this.entries
    if (!entries) {
      return
    }
    const scope = effectiveScope(entries)
    if (scope.class !== this.readClass) {
      this.readClass = scope.class
      void this.load()
    }
    const selection = classSelection(
      trendSelection(entries, scope),
      scope.class,
    )
    const key = trendKey(selection, this.period)
    const query = selection && 'query' in selection ? selection.query : ''
    const period = this.period
    this.trendRead.follow(key, (signal) => readTrend(query, period, signal))
    const today = todayUtc()
    const week =
      selection && 'query' in selection ? `${query} ${today}` : undefined
    this.changedRead.follow(week, (signal) =>
      readStateChanges(query, today, signal),
    )
    this.exemptionsRead.follow(week, (signal) =>
      readExemptions(query, today, signal),
    )
    this.localChecks.follow(key, (signal) =>
      readLocalChecks(query, period, signal),
    )
    this.classes.follow(entries, scope)
  }

  /** Organizations when the scope holds several, else the classes of the one it names. */
  private unitSection(
    organization: string | undefined,
    entries: readonly RepositoryOverviewEntry[],
    all: readonly RepositoryOverviewEntry[],
  ) {
    if (
      organization === undefined &&
      new Set(entries.map(organizationOf)).size > 1
    ) {
      return organizationsSection(entries, all, this.trendRead.state)
    }
    return classesSection(
      organization,
      this.classes.state,
      this.classes.retry,
      currentScope().class,
    )
  }

  protected override get headingVisible() {
    return false
  }

  private syncNotice({ completed_at, stale }: RepositoryOverview['heartbeat']) {
    if (!completed_at) {
      return html`<p class="meta">The repository list has not been synced yet.</p>`
    }
    if (!stale) {
      return nothing
    }
    return html`<div class="sync-stale">
      <pb-icon name="warning"></pb-icon>
      <div>
        <strong>States may be outdated</strong>
        <div class="meta">Repository list synced <pb-relative-time .value=${completed_at}></pb-relative-time> · stale</div>
      </div>
    </div>`
  }

  private toFix(toFix: readonly Judged[]) {
    const count = toFix.length
    const rows = toFix.slice(0, toFixRows)
    return html`<section aria-labelledby="to-fix">
      <h2 id="to-fix">To fix</h2>
      ${
        count === 0
          ? html`<p class="muted">Nothing to fix.</p>`
          : html`<ul class="rows">${rows.map(
              ({ entry, state }) => html`<li>
                <a data-route href=${scoped(repositoryPath(entry.repository))}>${entry.repository}</a>
                <span>${reasonMarkup(state)}</span>
              </li>`,
            )}</ul>
            <p><a data-route href=${scoped(stateHref('to-fix'))}>All ${count} to fix</a></p>
`
      }
    </section>`
  }

  private notChecked(judged: readonly Judged[]) {
    const counts = new Map<StateReason, number>()
    for (const { state } of judged) {
      if (state.state === 'not-checked' && state.reason) {
        counts.set(state.reason, (counts.get(state.reason) ?? 0) + 1)
      }
    }
    const rows = notCheckedReasons.filter(([reason]) => counts.has(reason))
    return html`<section aria-labelledby="not-checked">
      <h2 id="not-checked">Not checked</h2>
      ${
        rows.length === 0
          ? html`<p class="muted">Every repository is checked.</p>`
          : html`<ul class="rows">${rows.map(
              ([reason, label]) => html`<li>
                <span>${label}</span>
                <a data-route href=${scoped(stateHref('not-checked', reason))}
                  aria-label=${`${counts.get(reason)} ${label}`}>${counts.get(reason)}</a>
              </li>`,
            )}</ul>`
      }
    </section>`
  }

  /** The next steps, only while no repository of the scope was ever set up. */
  private nextSteps(
    judged: readonly Judged[],
    all: readonly RepositoryOverviewEntry[],
  ) {
    if (judged.some(({ state }) => state.reason !== 'never')) {
      return nothing
    }
    const link = soleOwnerPoliciesLink(
      all,
      judged.map(({ entry }) => entry),
    )
    return html`<pb-next-steps .policies=${link?.href}></pb-next-steps>`
  }

  /** The three numbers with what they leave out and what the states mean. */
  private numbers(counts: Counts, ignored: number) {
    const hrefs = Object.fromEntries(
      countedStates.map((state) => [state, stateHref(state)]),
    ) as Record<CountedState, string>
    return html`<div class="numbers">
      <pb-state-counts .counts=${counts} .hrefs=${hrefs}
        .history=${stateHistory(this.trendRead.state)}></pb-state-counts>
      ${ignoredLine(ignored)}
      <p class="definition muted">In order: everything required is met and the latest CI run did not fail.
        To fix: a requirement is not met or the latest CI run failed. Not checked: the cockpit cannot say.
        Ignored repositories are exempt and not counted.
        <a data-route href=${scoped(`${routePatterns.glossary}#${anchorOf('State')}`)}>Glossary</a></p>
    </div>`
  }

  private comingUp(entries: readonly RepositoryOverviewEntry[], now: Date) {
    const dates = comingUp(entries, now)
    return html`<section aria-labelledby="coming-up">
      <h2 id="coming-up">Coming up</h2>
      ${
        dates.length === 0
          ? html`<p class="muted">No requirement starts and no waiver ends in the next ${counted(comingUpDays, 'days')}.</p>`
          : html`<ul class="rows">${dates.slice(0, comingUpRows).map(comingUpRow)}</ul>
            ${
              dates.length > comingUpRows
                ? html`<p><a data-route href=${scoped(routePatterns.organizations)}>All upcoming requirements</a></p>`
                : nothing
            }
            <p class="muted">Each repository counts with its next change only, so later dates can grow.</p>`
      }
    </section>`
  }

  protected override content(data?: OverviewData) {
    if (!data) {
      return html``
    }
    const scope = effectiveScope(data.all.repositories)
    const organizations = organizationsIn(data.all.repositories)
    return html`<div class="overview">
      <pb-scope-switch .scope=${scope} .organizations=${organizations}
        .classes=${this.classes.choices}></pb-scope-switch>
      ${data.policyClass === scope.class ? this.blocks(data, scope, organizations) : nothing}
    </div>`
  }

  /** What follows the scope control, once the members of its class are read. */
  private blocks(
    data: OverviewData,
    scope: ReturnType<typeof effectiveScope>,
    organizations: readonly string[],
  ) {
    const { repositories, heartbeat } = data.all
    const now = new Date()
    const judged = data.members
      .filter((entry) => inScope(entry, scope))
      .flatMap((entry) => {
        const state = repositoryState(entry, now)
        return state ? [{ entry, state }] : []
      })
    if (judged.length === 0) {
      return html`${this.syncNotice(heartbeat)}
        ${scopeEmptyState(this, scope, organizations, 'The ledger has no repositories to show.')}`
    }
    const inScopeEntries = judged.map(({ entry }) => entry)
    const { exempt: ignored, ...counts } = stateCounts(inScopeEntries)
    const countedEntries = judged
      .filter(({ state }) => state.state !== 'exempt')
      .map(({ entry }) => entry)
    const toFix = judged
      .filter(({ state }) => state.state === 'to-fix')
      .sort(compareToFix)
    const selection = classSelection(
      trendSelection(repositories, scope),
      scope.class,
    )
    return html`
      <div>
        <p class="verdict">${verdict(counts, ignored, toFix[0]?.state.since)}${waiverClause(unreadyWaiverEnds(countedEntries, now))}${verdictChange(this.trendRead.state)}</p>
        ${this.syncNotice(heartbeat)}
      </div>
      ${this.nextSteps(judged, repositories)}
      ${this.numbers(counts, ignored)}
      ${changesSection(this.trendRead.state, this.trendRead.retry, this.changedRead.state, this.exemptionsRead.state)}
      ${this.toFix(toFix)}
      ${this.notChecked(judged)}
      ${this.comingUp(countedEntries, now)}
      <pb-overview-trend .selection=${selection}
        .period=${this.period} .view=${this.trend}
        .empty=${scopeEmptyState(this, scope, organizations, 'The ledger has no repositories to show.')}
        .state=${this.trendRead.state} .retry=${this.trendRead.retry}
        @period-select=${this.choosePeriod} @trend-select=${this.chooseTrend}></pb-overview-trend>
      <p><a data-route class="export" href=${scoped(statementPath())}>Export for a period</a></p>
      ${this.unitSection(scope.org, inScopeEntries, repositories)}
      ${localChecksSection(
        selection && 'query' in selection ? selection.query : undefined,
        this.period,
        this.localChecks.state,
        this.localChecks.retry,
      )}
    `
  }
}

customElements.define('pb-overview', OverviewView)
