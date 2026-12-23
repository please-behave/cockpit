import {
  css,
  html,
  nothing,
  type CSSResult,
  type PropertyValues,
  type TemplateResult,
} from 'lit'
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
import '../components/pb-widget'
import {
  repositoryReference,
  repositoryReferenceStyles,
} from '../components/repository-reference'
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
import { disclosureStyles } from '../styles/controls'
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
import { counted } from '../line-breaks'
import { repositoryListPath, routePatterns } from './router'
import { statementPath } from './statement-scope'
import { todayUtc } from './calendar-period'
import {
  type ChangeDays,
  changeDaysOf,
  changedFrom,
  defaultChange,
  readExemptions,
  readStateChanges,
  repositoryLink,
} from './overview-changes'
import { mostNotMet, unmetItems } from './overview-unmet'
import { staleOrganizations, staleShown } from './overview-sync'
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
    <div class="what"><span class="event">${changeKind(day)}${endingWaivers(day)}</span>${unmetSummary(day)}</div>
    <pb-share-bar stacked tone="passed" .value=${day.ready} .total=${day.ready + day.notReady}><span>${readinessCount(day.date, 'no', day.notReady)} · ${readinessCount(day.date, 'yes', day.ready)}</span></pb-share-bar>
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
    disclosureStyles,
    repositoryReferenceStyles,
    css`
      @layer components {

        .overview {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: var(--space-3-5);
          margin-block-start: var(--space-3);
        }

        .columns,
        .work {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: var(--space-3-5);
          min-inline-size: 0;
        }

        .work { align-content: start; }

        @media (min-width: 60rem) {
          .columns { grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); }
        }

        pb-overview-trend {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          min-inline-size: 0;
        }

        pb-time-series.chart { flex: 1 0 auto; }

        .notes {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: var(--space-1) var(--space-6);
          margin-block-start: var(--space-1);
        }

        .change-lists {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr));
          gap: var(--space-4);
        }

        .change-list {
          display: grid;
          align-content: start;
          gap: var(--space-1);
          min-inline-size: 0;
          overflow-wrap: anywhere;
        }

        .overview > .pair { margin-block-start: 0; }
        .overview > .pair:empty { display: none; }

        .since {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: var(--space-2);
          margin-inline-start: auto;
        }

        .change-list details ul { margin-block-start: var(--space-1); }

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
          margin-inline-start: auto;
        }

        p { margin-block: 0; }

        ul.rows {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: var(--space-2);
          margin: 0;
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

        ul.rows.to-fix { grid-template-columns: minmax(0, 11fr) minmax(0, 12fr) auto; }
        ul.rows.not-checked { grid-template-columns: minmax(0, 1fr) auto; }
        ul.rows.coming-up { grid-template-columns: auto minmax(0, 1fr) minmax(0, 10rem); row-gap: var(--space-1); }

        ul.rows:is(.to-fix, .not-checked, .coming-up) { column-gap: var(--space-3-5); }

        ul.rows:is(.to-fix, .not-checked, .coming-up) > li {
          display: grid;
          grid-template-columns: subgrid;
          grid-column: 1 / -1;
          align-items: baseline;
        }

        @media (max-width: 35rem) {
          ul.rows.to-fix { grid-template-columns: minmax(0, 1fr); }
          ul.rows.coming-up { grid-template-columns: minmax(0, 1fr); }
        }

        .what {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: 0 var(--space-3);
          min-inline-size: 0;
        }

        #local-checks p { max-inline-size: none; }

        #local-checks pb-share-bar {
          display: flex;
          align-items: center;
          gap: var(--space-2);
        }

        .sync-stale {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: var(--space-2);
          padding-inline-start: var(--space-2);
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

  private get changeDays(): ChangeDays {
    return changeDaysOf(new URLSearchParams(this.search).get('since'))
  }

  private readonly chooseSince = (days: ChangeDays) => {
    const query = new URLSearchParams(this.search)
    query.delete('since')
    if (days !== defaultChange) {
      query.set('since', String(days))
    }
    this.changeAddress(query.size > 0 ? `?${query}` : '')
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
    const history = this.trendRead.state
    const from = changedFrom(
      today,
      this.changeDays,
      history.kind === 'loaded' ? history.value.report.recorded_since : null,
    )
    const compared =
      selection && 'query' in selection
        ? `${query} ${from} ${today}`
        : undefined
    this.changedRead.follow(compared, (signal) =>
      readStateChanges(query, from, today, signal),
    )
    this.exemptionsRead.follow(compared, (signal) =>
      readExemptions(query, from, today, signal),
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

  protected override headingExtra(data?: OverviewData) {
    return html`${
      data
        ? html`<pb-scope-switch .scope=${effectiveScope(data.all.repositories)}
            .organizations=${organizationsIn(data.all.repositories)}
            .classes=${this.classes.choices}></pb-scope-switch>`
        : nothing
    }${this.refreshControl()}`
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
      <strong>States may be outdated</strong>
      <span class="meta">Repository list synced <pb-relative-time .value=${completed_at}></pb-relative-time> · stale</span>
    </div>`
  }

  private toFix(toFix: readonly Judged[]) {
    const count = toFix.length
    const link =
      count === 0
        ? undefined
        : { href: stateHref('to-fix'), label: `All ${count} to fix` }
    return html`<pb-widget id="to-fix" heading="To fix, oldest first" .link=${link}>
      ${
        count === 0
          ? html`<p class="muted">Nothing to fix.</p>`
          : html`<ul class="rows to-fix">${toFix.slice(0, toFixRows).map(
              ({ entry, state }) => html`<li>
                  ${repositoryReference(entry.repository)}
                  <span class="reason">${state.sentence}</span>
                  <span class="muted nowrap">${state.since ? html`since <pb-relative-time .value=${state.since}></pb-relative-time>` : nothing}</span>
                </li>`,
            )}</ul>`
      }
    </pb-widget>`
  }

  private notChecked(judged: readonly Judged[]) {
    const counts = new Map<StateReason, number>()
    for (const { state } of judged) {
      if (state.state === 'not-checked' && state.reason) {
        counts.set(state.reason, (counts.get(state.reason) ?? 0) + 1)
      }
    }
    const rows = notCheckedReasons.filter(([reason]) => counts.has(reason))
    return html`<pb-widget id="not-checked" heading="Not checked">
      ${
        rows.length === 0
          ? html`<p class="muted">Every repository is checked.</p>`
          : html`<ul class="rows not-checked">${rows.map(
              ([reason, label]) => html`<li>
                <span>${label}</span>
                <a data-route href=${scoped(stateHref('not-checked', reason))}
                  aria-label=${`${counts.get(reason)} ${label}`}>${counts.get(reason)}</a>
              </li>`,
            )}</ul>`
      }
    </pb-widget>`
  }

  /** To fix and Not checked, as one block while both are empty, then with Coming up below it. */
  private work(
    judged: readonly Judged[],
    toFix: readonly Judged[],
    upcoming: TemplateResult,
    clear: boolean,
  ) {
    if (!clear) {
      return html`${this.toFix(toFix)}${this.notChecked(judged)}`
    }
    return html`<pb-widget id="to-fix" heading="To fix">
        <p class="muted">Nothing to fix. Every repository is checked.</p>
      </pb-widget>${upcoming}`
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

  /** The three numbers, each with what its state means. */
  private numbers(counts: Counts) {
    const hrefs = Object.fromEntries(
      countedStates.map((state) => [state, stateHref(state)]),
    ) as Record<CountedState, string>
    const definitions = {
      'in-order':
        'Everything required is met and the latest CI run did not fail.',
      'to-fix': 'A requirement is not met or the latest CI run failed.',
      'not-checked': html`The cockpit cannot say. <a data-route href=${scoped(`${routePatterns.glossary}#${anchorOf('State')}`)}>Glossary</a>`,
    }
    return html`<pb-state-counts class="numbers" .counts=${counts} .hrefs=${hrefs}
      .definitions=${definitions}
      .history=${stateHistory(this.trendRead.state)}></pb-state-counts>`
  }

  private syncStale(
    heartbeat: RepositoryOverview['heartbeat'],
    entries: readonly RepositoryOverviewEntry[],
    all: readonly RepositoryOverviewEntry[],
  ) {
    const outdated = staleOrganizations(entries, all)
    if (outdated.length === 0) {
      return this.syncNotice(heartbeat)
    }
    const more = outdated.length - staleShown
    return html`<div class="sync-stale">
      <pb-icon name="warning"></pb-icon>
      <strong>States may be outdated</strong>
      <span class="meta">Repository list synced: ${outdated
        .slice(0, staleShown)
        .map(
          ({ organization, completed }, index) =>
            html`${index > 0 ? ', ' : ''}${organization} ${
              completed
                ? html`<pb-relative-time .value=${completed}></pb-relative-time>`
                : 'never'
            }`,
        )}${more > 0 ? ` and ${counted(more, 'more')}` : ''} · stale</span>
    </div>`
  }

  private comingUp(entries: readonly RepositoryOverviewEntry[], now: Date) {
    const dates = comingUp(entries, now)
    const link =
      dates.length > comingUpRows
        ? {
            href: routePatterns.organizations,
            label: 'All upcoming requirements',
          }
        : undefined
    return html`<pb-widget id="coming-up" heading="Coming up" .link=${link}>
      ${
        dates.length === 0
          ? html`<p class="muted">No requirement starts and no waiver ends in the next ${counted(comingUpDays, 'days')}.</p>`
          : html`<ul class="rows coming-up">${dates.slice(0, comingUpRows).map(comingUpRow)}</ul>
            <p class="muted">Each repository counts with its next change only, so later dates can grow.</p>`
      }
    </pb-widget>`
  }

  protected override content(data?: OverviewData) {
    if (!data) {
      return html``
    }
    const scope = effectiveScope(data.all.repositories)
    const organizations = organizationsIn(data.all.repositories)
    return html`<div class="overview">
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
    const upcoming = this.comingUp(countedEntries, now)
    const clear =
      toFix.length === 0 &&
      judged.every(({ state }) => state.state !== 'not-checked')
    const waivers = unreadyWaiverEnds(countedEntries, now)
    return html`
      <div>
        <p class="verdict lead">${verdict(counts, ignored, toFix[0]?.state.since)}</p>
        <div class="notes">
          ${waivers.length > 0 ? html`<span class="hint">${waiverClause(waivers)}</span>` : nothing}
          ${verdictChange(this.trendRead.state)}
          ${this.syncStale(heartbeat, inScopeEntries, repositories)}
          ${ignoredLine(ignored)}
        </div>
      </div>
      ${this.nextSteps(judged, repositories)}
      ${this.numbers(counts)}
      <div class="columns">
        <div class="work">${this.work(judged, toFix, upcoming, clear)}</div>
        <pb-overview-trend .selection=${selection}
          .period=${this.period} .view=${this.trend}
          .empty=${scopeEmptyState(this, scope, organizations, 'The ledger has no repositories to show.')}
          .state=${this.trendRead.state} .retry=${this.trendRead.retry}
          .footer=${html`<a data-route class="export" href=${scoped(statementPath())}>Export for a period</a>`}
          @period-select=${this.choosePeriod} @trend-select=${this.chooseTrend}></pb-overview-trend>
      </div>
      ${changesSection(this.trendRead.state, this.trendRead.retry, this.changedRead.state, this.exemptionsRead.state, { days: this.changeDays, choose: this.chooseSince })}
      <div class="pair">${clear ? nothing : upcoming}${mostNotMet(unmetItems(countedEntries))}</div>
      ${localChecksSection(
        selection && 'query' in selection ? selection.query : undefined,
        this.period,
        this.localChecks.state,
        this.localChecks.retry,
      )}
      ${this.unitSection(scope.org, inScopeEntries, repositories)}
    `
  }
}

customElements.define('pb-overview', OverviewView)
