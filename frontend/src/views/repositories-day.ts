import { css, html, nothing, type CSSResult, type PropertyValues } from 'lit'
import {
  repositoryOverview,
  type RepositoryOverviewEntry,
  type StateChangesReport,
} from '../api/client'
import type { DayState } from '../api/report-types'
import {
  dispatchAddedFilter,
  filterValues,
  matchesFilter,
  readFilters,
  searchTerms,
  type FilterField,
} from '../components/filter-state'
import '../components/pb-as-of'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-error-state'
import '../components/pb-filter-bar'
import '../components/pb-presets'
import { organizationsIn, scopeEmptyState } from '../components/pb-scope-switch'
import '../components/pb-status-pill'
import { repositoryReference } from '../components/repository-reference'
import { KeyedRead } from '../keyed-read'
import { counted } from '../line-breaks'
import { longestPeriod, periodRange } from '../period'
import { compareText } from '../repository-health'
import {
  repositoryState,
  repositoryStateLabels,
  repositoryStates,
  stateRank,
  type RepositoryState,
} from '../repository-state'
import {
  applyDefaultScope,
  currentScope,
  effectiveScope,
  inScope,
  organizationOf,
  parseClass,
  watchScope,
} from '../scope'
import { currentDay } from '../time-zone'
import { CockpitView } from './cockpit-view'
import { readStateChanges, todayStates } from './overview-changes'
import { classSelection, hostList, trendSelection } from './overview-trend'
import { routePatterns } from './router'
import { ScopeClasses } from './scope-classes'

/** A state on the day, or why the list names none. */
type PastState = RepositoryState | 'none' | 'unknown'

const pastStates = [
  ...repositoryStates,
  'none',
  'unknown',
] as const satisfies readonly PastState[]

const pastLabels: Record<PastState, string> = {
  ...repositoryStateLabels,
  none: 'No state yet',
  unknown: 'Not known',
}

const pastStateOf = (state: DayState): PastState =>
  state === null ? 'none' : todayStates[state]

/**
 * The state of each repository at the end of the earlier day of a comparison with today. A repository that the
 * comparison does not name has the state of today, unless the read names only some of those that changed to it.
 */
function statesOnDay(
  changes: StateChangesReport,
  today: ReadonlyMap<string, RepositoryState>,
): Map<string, PastState> {
  const named = new Map(
    changes.entries.map(({ repository, from }) => [repository, from]),
  )
  const incomplete = new Set(
    changes.transitions
      .filter(
        ({ from, to, repositories }) =>
          changes.entries.filter(
            (entry) => entry.from === from && entry.to === to,
          ).length < repositories,
      )
      .map(({ to }) => pastStateOf(to)),
  )
  return new Map(
    [...today].map(([repository, state]) => {
      const from = named.get(repository)
      if (from !== undefined) {
        return [repository, pastStateOf(from)]
      }
      return [repository, incomplete.has(state) ? 'unknown' : state]
    }),
  )
}

interface DayRow extends DataTableRow {
  past: PastState
  today: RepositoryState
}

const pastRank = (state: PastState) => pastStates.indexOf(state)

const byName = (left: DayRow, right: DayRow) => compareText(left.key, right.key)

const columns: DataTableColumn<DayRow>[] = [
  {
    label: 'Repository',
    share: 50,
    holds: 'repository',
    compare: byName,
  },
  {
    label: 'State on that day',
    share: 25,
    holds: 'state',
    sorted: 'ascending',
    filterKey: 's',
    compare: (left, right) =>
      pastRank(left.past) - pastRank(right.past) || byName(left, right),
  },
  {
    label: 'State today',
    share: 25,
    holds: 'state',
    compare: (left, right) =>
      stateRank(left.today) - stateRank(right.today) || byName(left, right),
  },
]

const filterFields: FilterField[] = [
  {
    key: 's',
    fixed: pastStates,
    label: (value) => pastLabels[value as PastState] ?? value,
  },
]

function pill(state: PastState) {
  return state === 'none' || state === 'unknown'
    ? html`<span class="muted">${pastLabels[state]}</span>`
    : html`<pb-status-pill .status=${pastLabels[state]}></pb-status-pill>`
}

interface DayData {
  entries: readonly RepositoryOverviewEntry[]
  /** The repositories of the class of the scope, else all of them. */
  members: readonly RepositoryOverviewEntry[]
  policyClass: string | undefined
}

/** The repositories of the scope by their state at the end of a past day, beside their state today. */
export class RepositoriesDayView extends CockpitView<DayData> {
  static override properties = {
    search: { attribute: false },
    on: { attribute: false },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
      @layer components {
        .choices { margin-block: var(--space-2); }
        pb-filter-bar { margin-block-end: var(--space-2); }
        p { margin-block: 0 var(--space-3); }
      }
    `,
  ]

  declare search: string
  /** The past day whose states the list shows. */
  declare on: string

  protected override readonly refreshable = true
  private readonly changes = new KeyedRead<StateChangesReport>(this)
  private readonly classes = new ScopeClasses(this)
  private unwatchScope?: () => void
  private entries: readonly RepositoryOverviewEntry[] | undefined
  /** The class of the last read; another one reads the members again. */
  private readClass: string | undefined

  constructor() {
    super()
    this.search = ''
    this.on = ''
    this.addEventListener('filter-add', (event) =>
      dispatchAddedFilter(this, this.search, filterFields, event),
    )
  }

  override connectedCallback() {
    super.connectedCallback()
    this.unwatchScope = watchScope(() => this.requestUpdate())
  }

  override disconnectedCallback() {
    this.unwatchScope?.()
    super.disconnectedCallback()
  }

  protected override get headingVisible() {
    return false
  }

  protected override heading() {
    return 'Repositories on a past day'
  }

  /** The list of today with the search and the states it knows. */
  private get todayPath() {
    const { chips, query } = readFilters(this.search, filterFields)
    const params = new URLSearchParams()
    for (const state of filterValues(chips, 's')) {
      if (repositoryStates.some((known) => known === state)) {
        params.append('s', state)
      }
    }
    if (query) {
      params.set('q', query)
    }
    return params.size > 0
      ? `${routePatterns.repositories}?${params}`
      : routePatterns.repositories
  }

  protected override breadcrumb() {
    return html`<pb-as-of .day=${this.on} .today=${this.todayPath}></pb-as-of>`
  }

  protected override async read(signal: AbortSignal): Promise<DayData> {
    const value = currentScope().class
    this.readClass = value
    const policyClass = value === undefined ? undefined : parseClass(value)
    const [{ repositories }, members] = await Promise.all([
      repositoryOverview(signal, { includeArchived: true }),
      policyClass ? repositoryOverview(signal, { policyClass }) : undefined,
    ])
    applyDefaultScope(
      this,
      repositories.filter((entry) => !entry.archived),
    )
    this.entries = repositories
    return {
      entries: repositories,
      members: members?.repositories ?? repositories,
      policyClass: value,
    }
  }

  /** Whether a report still reaches back to the day. */
  private get reachable() {
    return this.on >= periodRange(longestPeriod, currentDay()).from
  }

  private selection() {
    const current = (this.entries ?? []).filter((entry) => !entry.archived)
    const scope = effectiveScope(current)
    return classSelection(trendSelection(current, scope), scope.class)
  }

  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    const { entries, on } = this
    if (!entries) {
      return
    }
    const scope = currentScope()
    if (scope.class !== this.readClass) {
      this.readClass = scope.class
      void this.load()
    }
    this.classes.follow(entries, scope)
    const selection = this.selection()
    const query =
      this.reachable && selection && 'query' in selection
        ? selection.query
        : undefined
    const today = currentDay()
    this.changes.follow(
      query === undefined ? undefined : `${query} ${on} ${today}`,
      (signal) => readStateChanges(query ?? '', on, today, signal),
    )
  }

  protected override headingExtra(data?: DayData) {
    const current = data?.entries.filter((entry) => !entry.archived)
    return html`${
      current && current.length > 0
        ? html`<pb-scope-switch .scope=${effectiveScope(current)}
            .organizations=${organizationsIn(current)}
            .classes=${this.classes.choices}></pb-scope-switch>`
        : nothing
    }${this.refreshControl()}`
  }

  protected override content(data?: DayData) {
    if (!data || data.policyClass !== currentScope().class) {
      return html`${nothing}`
    }
    const current = data.entries.filter((entry) => !entry.archived)
    const scope = effectiveScope(current)
    const members = data.members.filter((entry) => inScope(entry, scope))
    const active = members.filter((entry) => !entry.archived)
    if (active.length === 0) {
      return html`${scopeEmptyState(this, scope, organizationsIn(current), 'The repository overview is empty.')}`
    }
    if (!this.reachable) {
      return html`<p class="older">The states of a day are available for the last ${longestPeriod}\u00a0days. This day is older.</p>`
    }
    const selection = this.selection()
    if (selection === undefined) {
      return html`<p class="muted">Nothing is recorded for this scope.</p>`
    }
    if ('hosts' in selection) {
      return html`<p>A history is kept per host, and this organization has owners on ${hostList.format(selection.hosts)}.</p>`
    }
    const { state } = this.changes
    if (state.kind === 'failed') {
      return html`<pb-error-state heading="States unavailable"
        message="Cockpit could not load the states of this day." retryable ?outage=${state.outage}
        @retry=${this.changes.retry}></pb-error-state>`
    }
    return state.kind === 'loaded'
      ? this.list(state.value, active, members.length - active.length)
      : html`<p role="status">Loading the states of this day…</p>`
  }

  private rows(
    changes: StateChangesReport,
    entries: readonly RepositoryOverviewEntry[],
  ): DayRow[] {
    const today = new Map(
      entries.flatMap((entry) => {
        const state = repositoryState(entry)
        return state ? [[entry.repository, state.state] as const] : []
      }),
    )
    const several = new Set(entries.map(organizationOf)).size > 1
    return [...statesOnDay(changes, today)].map(([repository, past]) => {
      const state = today.get(repository) ?? 'not-checked'
      return {
        key: repository,
        past,
        today: state,
        filters: { s: { value: past, label: pastLabels[past] } },
        cells: [
          repositoryReference(repository, { showOwner: several, on: this.on }),
          pill(past),
          pill(state),
        ],
      }
    })
  }

  private presets(rows: readonly DayRow[]) {
    const chosen = filterValues(
      readFilters(this.search, filterFields).chips,
      's',
    )
    const item = (label: string, count: number, state?: PastState) => {
      const params = new URLSearchParams(this.search)
      params.delete('s')
      if (state) {
        params.set('s', state)
      }
      return {
        label,
        count,
        href: `${routePatterns.repositories}?${params}`,
        current: chosen.join() === (state ?? ''),
      }
    }
    return [
      item('All', rows.length),
      ...pastStates.flatMap((state) => {
        const count = rows.filter(({ past }) => past === state).length
        // The four states always stand; the others only where a repository is without one.
        return count > 0 || (state !== 'none' && state !== 'unknown')
          ? [item(pastLabels[state], count, state)]
          : []
      }),
    ]
  }

  private list(
    changes: StateChangesReport,
    entries: readonly RepositoryOverviewEntry[],
    archived: number,
  ) {
    const rows = this.rows(changes, entries)
    if (rows.every(({ past }) => past === 'none')) {
      return html`<pb-empty-state heading="Nothing recorded for this day"
        message="The history of these repositories starts later."></pb-empty-state>`
    }
    const { chips, query } = readFilters(this.search, filterFields)
    const states = filterValues(chips, 's')
    const terms = searchTerms(query)
    const matching = rows
      .filter(
        ({ key, past }) =>
          matchesFilter(states, past) &&
          terms.every((term) => key.toLowerCase().includes(term)),
      )
      .sort(
        (left, right) =>
          pastRank(left.past) - pastRank(right.past) || byName(left, right),
      )
    const unknown = rows.filter(({ past }) => past === 'unknown').length
    return html`<div class="choices">
        <pb-presets label="States on that day" .items=${this.presets(rows)}></pb-presets>
      </div>
      <pb-filter-bar label="Search and filter repositories" .fields=${filterFields}
        .search=${this.search}></pb-filter-bar>
      ${
        unknown > 0
          ? html`<p id="unknown-states">${counted(changes.total, 'repositories')} changed their state since, and the ledger names ${changes.entries.length} of them. The state of ${counted(unknown, 'repositories')} on that day is not known, so the other counts can be too low.</p>`
          : nothing
      }
      ${archived > 0 ? html`<p id="archived" class="muted">${counted(archived, archived === 1 ? 'repository archived today is' : 'repositories archived today are')} left out.</p>` : nothing}
      ${
        matching.length > 0
          ? html`<pb-data-table label="Repositories on that day" name="repositories-day" hide-caption
              .columns=${columns} .rows=${matching} row-header-column="0"></pb-data-table>`
          : html`<pb-empty-state heading="No matching repositories"
              message="Try changing the filters."></pb-empty-state>`
      }`
  }
}

customElements.define('pb-repositories-day', RepositoriesDayView)
