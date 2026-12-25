import { css, html, nothing, type CSSResult, type PropertyValues } from 'lit'
import {
  type ExemptionReport,
  repositoryOverview,
  type RepositoryOverview,
  type HookCoverageReport,
  type RepositoryOverviewEntry,
  type StateChangesReport,
} from '../api/client'
import { comingUp, comingUpDays, unreadyWaiverEnds } from '../coming-up'
import '../components/pb-empty-state'
import '../components/pb-icon'
import '../components/pb-next-steps'
import '../components/pb-relative-time'
import { organizationsIn, scopeEmptyState } from '../components/pb-scope-switch'
import '../components/pb-state-counts'
import '../components/pb-widget'
import {
  repositoryReference,
  repositoryReferenceStyles,
} from '../components/repository-reference'
import { compareText } from '../repository-health'
import {
  compareSince,
  type CountedState,
  countedStates,
  repositoryState,
  repositoryStateLabels,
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
  trendKey,
  trendSelection,
} from './overview-trend'
import {
  changesSection,
  localChecksSection,
  organizationsSection,
  readLocalChecks,
  stateHistory,
  verdictChange,
} from './overview-blocks'
import { OpenLists } from '../open-lists'
import {
  columnStyles,
  type ColumnTile,
  shownRows,
  TileColumns,
} from '../tile-layout'
import { KeyedRead } from '../keyed-read'
import { offersDetails, withDetails } from '../overview-details'
import './overview-trend'
import { ScopeClasses } from './scope-classes'
import { stateReason } from './state-reason'
import { defaultPeriod, type PeriodDays, periodOf } from '../period'
import { dispatchAddressChange } from '../components/filter-state'
import {
  type Counts,
  ignoredLine,
  nothingRequiredLine,
  verdict,
  waiverClause,
} from './overview-verdict'
import { anchorOf } from '../glossary'
import { counted } from '../line-breaks'
import { repositoryListPath, routePatterns } from './router'
import { lineWidth, linkLine, textHeight } from '../text-lines'
import { contentWidth, lineGap, tileFrame } from '../tile-height'
import { statementPath } from './statement-scope'
import { currentDay } from '../time-zone'
import { nothingRequired } from '../unmet-sets'
import {
  type ChangeDays,
  changeDaysOf,
  changedFrom,
  defaultChange,
  readExemptions,
  readStateChanges,
  withoutHost,
} from './overview-changes'
import { mostNotMet, unmetItems } from './overview-unmet'
import { upcomingDates } from './overview-upcoming'
import { staleOrganizations, staleShown } from './overview-sync'
import { soleOwnerPoliciesLink } from './policy-link'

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

/** Rows with a since first, oldest first; the others by name. */
function compareToFix(left: Judged, right: Judged) {
  return (
    compareSince(left.state.since, right.state.since) ||
    compareText(left.entry.repository, right.entry.repository)
  )
}

const longestAge = lineWidth('999 days')
const columnGap = 14
const largestNameShare = 0.45

/** The height of the rows to fix: the name, the reason in the width that is left, and the age. */
function toFixHeight(
  rows: readonly { repository: string; reason: unknown; since: unknown }[],
) {
  const width = contentWidth()
  const name = Math.min(
    Math.max(
      ...rows.map(({ repository }) => lineWidth(withoutHost(repository))),
    ),
    width * largestNameShare,
  )
  const age = rows.some(({ since }) => since) ? longestAge : 0
  const reason = width - name - age - 2 * columnGap
  return rows.reduce(
    (sum, row) => sum + Math.max(linkLine, textHeight(row.reason, reason)),
    (rows.length - 1) * lineGap,
  )
}

/** The answer to "is everything in order, and if not, what": a verdict, three numbers and the lists behind them. */
export class OverviewView extends CockpitView<OverviewData> {
  static override styles = [
    CockpitView.styles as CSSResult,
    repositoryReferenceStyles,
    columnStyles,
    css`
      @layer components {

        .overview {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: var(--space-3-5);
          margin-block-start: var(--space-3);
        }

        pb-overview-trend { display: block; min-inline-size: 0; }

        #trend {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: var(--space-3);
        }

        .notes {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: var(--space-1) var(--space-6);
          margin-block-start: var(--space-1);
        }

        .changes, .change-list {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 0 var(--space-4);
        }

        .changes { row-gap: var(--space-2); margin: 0; }

        /* What happened in its own column, the names in a row beside it. */
        @media (min-width: 35rem) {
          .changes { grid-template-columns: max-content minmax(0, 1fr); }

          .change-list {
            grid-template-columns: subgrid;
            grid-column: 1 / -1;
            align-items: baseline;
          }
        }

        .change-list :is(dd, ul) {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: 0 var(--space-4);
          min-inline-size: 0;
          margin: 0;
          padding: 0;
          overflow-wrap: anywhere;
          list-style: none;
        }

        .change-list li { min-inline-size: 0; }

        .since {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: var(--space-2);
          margin-inline-start: auto;
        }

        .trend-controls {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: var(--space-2) var(--space-4);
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

        ul.rows.to-fix {
          grid-template-columns: fit-content(45%) minmax(0, 1fr) auto;
          column-gap: var(--space-3-5);
        }

        ul.rows.to-fix > li {
          display: grid;
          grid-template-columns: subgrid;
          grid-column: 1 / -1;
          align-items: baseline;
        }

        ul.rows.to-fix > li > :last-child { justify-self: end; }

        @media (max-width: 35rem) {
          ul.rows.to-fix { grid-template-columns: minmax(0, 1fr); }
          ul.rows.to-fix > li > :last-child { justify-self: start; }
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

  /** The query of the address without the scope: the period of the trend and the days of What changed. */
  declare search: string

  private unwatchScope?: () => void
  /** The entries of the last overview read, for the reads of the blocks. */
  private entries: RepositoryOverviewEntry[] | undefined
  private readonly trendRead = new KeyedRead<TrendRead>(this)
  /** The repositories whose state differs between today and the day a week before. */
  private readonly changedRead = new KeyedRead<StateChangesReport>(this)
  private readonly exemptionsRead = new KeyedRead<ExemptionReport>(this)
  private readonly localChecks = new KeyedRead<HookCoverageReport>(this)
  /** Every later change of the requirements, which the ledger computes apart from the overview. */
  private readonly changes = new KeyedRead<RepositoryOverviewEntry[]>(this)
  private readonly classes = new ScopeClasses(this)
  private readonly lists = new OpenLists(this)
  private readonly columns = new TileColumns(this)
  /** The scope the page shows; another one shows other tiles, which are split anew. */
  private shownScope: string | undefined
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

  /** Writes a choice into the address, omitted at its default; the router adds the scope. */
  private choose(name: string, value: number, initial: number) {
    const query = new URLSearchParams(this.search)
    query.delete(name)
    // Addresses once named one of two views of the trend, which now shows both.
    query.delete('trend')
    if (value !== initial) {
      query.set(name, String(value))
    }
    dispatchAddressChange(this, query.size > 0 ? `?${query}` : '')
  }

  private readonly chooseSince = (days: ChangeDays) =>
    this.choose('since', days, defaultChange)

  private readonly choosePeriod = (event: Event) =>
    this.choose(
      'period',
      (event as CustomEvent<PeriodDays>).detail,
      defaultPeriod,
    )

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
    this.columns.hold()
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
    this.keepColumns(changed, JSON.stringify(scope))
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
    const today = currentDay()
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
    this.changes.follow(
      offersDetails(entries) && entries.some((entry) => entry.policy_next)
        ? today
        : undefined,
      async (signal) =>
        (await repositoryOverview(signal, { detail: 'policy_changes' }))
          .repositories,
    )
    this.classes.follow(entries, scope)
  }

  /** The tiles stay where they are for the scope shown, whatever period is chosen or opens. */
  private keepColumns(changed: PropertyValues<this>, scope: string) {
    if (scope !== this.shownScope) {
      this.shownScope = scope
      this.columns.release()
    } else if (changed.has('search')) {
      this.columns.hold()
    }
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
      <span class="meta">Repository list synced <pb-relative-time .value=${completed_at}></pb-relative-time></span>
    </div>`
  }

  private toFix(toFix: readonly Judged[]): ColumnTile {
    const count = toFix.length
    const rows = toFix.slice(0, shownRows).map(({ entry, state }) => ({
      repository: entry.repository,
      reason: stateReason(entry, state, 1),
      since: state.since,
    }))
    const content = html`<pb-widget fill id="to-fix" heading="To fix, oldest first"
      .link=${{ href: stateHref('to-fix'), label: `All ${count} to fix` }}>
      <ul class="rows to-fix">${rows.map(
        ({ repository, reason, since }) => html`<li>
            ${repositoryReference(repository)}
            <span class="reason">${reason}</span>
            <span class="muted nowrap">${since ? html`<pb-relative-time duration .value=${since}></pb-relative-time>` : nothing}</span>
          </li>`,
      )}</ul>
    </pb-widget>`
    return {
      id: 'to-fix',
      height: tileFrame.link + toFixHeight(rows),
      content,
    }
  }

  /** Whether every read behind the columns has answered, so that their heights are known. */
  private get settled() {
    return [
      this.trendRead,
      this.changedRead,
      this.exemptionsRead,
      this.localChecks,
      this.changes,
    ].every(({ state }) => state.kind !== 'loading')
  }

  /** The reasons why repositories are not checked, in one line with the number of each. */
  private notChecked(judged: readonly Judged[]) {
    const unchecked = judged.filter(
      ({ state }) => state.state === 'not-checked',
    )
    const counts = Map.groupBy(unchecked, ({ state }) => state.reason)
    if (unchecked.length === 0) {
      return nothing
    }
    const reasons = notCheckedReasons.filter(([reason]) => counts.has(reason))
    return html`<pb-widget id="not-checked" heading="Not checked"
      .link=${{ href: stateHref('not-checked'), label: `All ${unchecked.length} not checked` }}>
      <div slot="metadata">${reasons.map(([reason, label], index) => {
        const count = counts.get(reason)?.length
        return html`${index > 0 ? ' · ' : nothing}<a data-route href=${scoped(stateHref('not-checked', reason))}>${count} ${label}</a>`
      })}</div>
    </pb-widget>`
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

  private numbers(counts: Counts) {
    const byState = (path: (state: CountedState) => string) =>
      Object.fromEntries(
        countedStates.map((state) => [state, path(state)]),
      ) as Record<CountedState, string>
    return html`<pb-state-counts class="numbers" .counts=${counts}
      .hrefs=${byState((state) => stateHref(state))}
      .terms=${byState((state) => `${routePatterns.glossary}#${anchorOf(repositoryStateLabels[state])}`)}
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
        )}${more > 0 ? ` and ${counted(more, 'more')}` : ''}</span>
    </div>`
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
    const waivers = unreadyWaiverEnds(countedEntries, now)
    const later = this.changes.state
    const dates = comingUp(withDetails(countedEntries, later), now)
    const unmet = unmetItems(countedEntries)
    const severalOrganizations =
      new Set(inScopeEntries.map(organizationOf)).size > 1
    return html`
      <div>
        <p class="verdict lead">${verdict(counts, ignored, toFix[0]?.state.since)}</p>
        <div class="notes">
          ${waivers.length > 0 ? html`<span class="hint">${waiverClause(waivers)}</span>` : nothing}
          ${verdictChange(this.trendRead.state)}
          ${this.syncStale(heartbeat, inScopeEntries, repositories)}
          ${nothingRequiredLine(inScopeEntries.filter(nothingRequired).length)}
          ${ignoredLine(inScopeEntries)}
        </div>
      </div>
      ${this.nextSteps(judged, repositories)}
      ${this.numbers(counts)}
      ${this.notChecked(judged)}
      <pb-overview-trend .selection=${selection} .period=${this.period}
        .empty=${scopeEmptyState(this, scope, organizations, 'The ledger has no repositories to show.')}
        .state=${this.trendRead.state} .retry=${this.trendRead.retry}
        .action=${html`<a data-route class="export" href=${scoped(statementPath())}>Statement for a period</a>`}
        @period-select=${this.choosePeriod}></pb-overview-trend>
      ${this.columns.render(
        [
          ...(toFix.length > 0 ? [this.toFix(toFix)] : []),
          changesSection(
            this.trendRead.state,
            this.trendRead.retry,
            this.changedRead.state,
            this.exemptionsRead.state,
            {
              days: this.changeDays,
              choose: this.chooseSince,
              open: this.lists,
            },
          ),
          ...(unmet.length > 0 ? [mostNotMet(unmet)] : []),
          ...(dates.length > 0
            ? [upcomingDates(dates, this.lists, later.kind === 'failed')]
            : []),
          ...(severalOrganizations
            ? [organizationsSection(inScopeEntries, this.trendRead.state)]
            : []),
          localChecksSection(
            selection && 'query' in selection ? selection.query : undefined,
            this.period,
            this.localChecks.state,
            this.localChecks.retry,
          ),
        ],
        this.settled,
      )}
      ${
        dates.length > 0
          ? nothing
          : html`<p id="coming-up" class="muted">No requirement starts and no waiver ends in the next ${counted(comingUpDays, 'days')}.</p>`
      }
    `
  }
}

customElements.define('pb-overview', OverviewView)
