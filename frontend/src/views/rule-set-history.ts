import { html, nothing, type TemplateResult } from 'lit'
import { listOrder, comparisonOf } from './list-order'
import { inUseSince } from './in-use-since'
import { runPath } from './evidence-address'
import type {
  NonPassingMember,
  RepositoryOverviewEntry,
  RuleEffectivenessReport,
  RuleIdentity,
  RuleSetCompliance,
} from '../api/client'
import { type DayMark, formatValue } from '../charts'
import {
  filterValues,
  type FilterField,
  dispatchAddressChange,
  matchesFilter,
  readFilters,
  searchTerms,
} from '../components/filter-state'
import '../components/pb-widget'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-badge'
import type {
  DataTableColumn,
  DataTableOrder,
  DataTableRow,
} from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-error-state'
import '../components/pb-filter-bar'
import '../components/pb-period-control'
import '../components/pb-presets'
import '../components/pb-relative-time'
import '../components/pb-status-pill'
import { isPlainClick } from '../components/plain-click'
import { repositoryReference } from '../components/repository-reference'
import { memberVerification } from '../components/value-explanations'
import type { ReadState } from '../keyed-read'
import { counted, wrappingVersionedMarkup } from '../line-breaks'
import type { PeriodDays } from '../period'
import { scoped } from '../scope'
import { closedRows } from '../tile-layout'
import { compareVersions } from '../version-order'
import { type TrendRead, trendContent } from './overview-trend'
import { rulePath } from './router'
import { changesPath } from './rule-set-changes'
import {
  type Lagging,
  type LagOutcome,
  lagLabels,
  type Registered,
} from './rule-set-requirement'

const sameRule = (a: RuleIdentity, b: RuleIdentity) =>
  a.source === b.source && a.path === b.path && a.id === b.id

/** The failures of a rule in the period, by every version that ran within the Rule Set; undefined when it did not run. */
function failuresOf(report: RuleEffectivenessReport, rule: RuleIdentity) {
  const failed = report.failed.entries.filter(
    (entry) => entry.rule.source && sameRule(entry.rule, rule),
  )
  if (failed.length > 0) {
    return failed.reduce((sum, entry) => sum + entry.failures, 0)
  }
  const ran = report.never_failed.entries.some(
    (entry) => entry.rule.source && sameRule(entry.rule, rule),
  )
  return ran ? 0 : undefined
}

/** The Failed cell of a member: a count, or why there is none. */
export function failedCell(
  effect: ReadState<RuleEffectivenessReport>,
  rule: RuleIdentity,
): { text: string; value: number } {
  if (effect.kind === 'failed') {
    return { text: 'Not known', value: -1 }
  }
  if (effect.kind !== 'loaded') {
    return { text: 'Loading…', value: -1 }
  }
  const failures = failuresOf(effect.value, rule)
  if (failures !== undefined) {
    return { text: formatValue(failures), value: failures }
  }
  const cut = effect.value.failed.total > effect.value.failed.entries.length
  return { text: cut ? 'Not known' : 'No run', value: -1 }
}

/** The repositories whose latest CI run has no verified pass of the member. */
export const holdingBackNow = (
  bindings: readonly RuleSetCompliance[],
  rule: RuleIdentity,
) =>
  bindings.filter((binding) =>
    binding.non_passing_members.some((member) => sameRule(member, rule)),
  ).length

export interface MemberRow extends DataTableRow {
  name: string
  role: string
  failed: number
  holding: number
  owner: string
}

const memberColumns = (period: PeriodDays): DataTableColumn<MemberRow>[] => [
  {
    label: 'Rule',
    share: 30,
    overflow: 'wrap',
    compare: (a, b) => a.name.localeCompare(b.name),
  },
  {
    label: 'Role',
    share: 22,
    overflow: 'wrap',
    compare: (a, b) => a.role.localeCompare(b.role),
  },
  {
    key: 'failed',
    label: `Failed in ${counted(period, 'days')}`,
    share: 16,
    overflow: 'wrap',
    compare: (a, b) => a.failed - b.failed,
  },
  {
    label: 'Holds back now',
    share: 16,
    overflow: 'wrap',
    sorted: 'descending',
    compare: (a, b) => a.holding - b.holding,
  },
  {
    label: 'Owner',
    share: 16,
    overflow: 'wrap',
    compare: (a, b) => a.owner.localeCompare(b.owner),
  },
]

/** The rules of the version shown: the members with how often each failed and how many repositories each holds back now. */
export function rulesBlock(
  heading: string,
  rows: readonly MemberRow[],
  effect: ReadState<RuleEffectivenessReport>,
  period: PeriodDays,
  choosePeriod: (event: Event) => void,
) {
  return html`<pb-widget id="rules-in-version" heading=${heading}>
    <span slot="metadata">Failed in the last
      <pb-period-control .value=${period} @period-select=${choosePeriod}></pb-period-control></span>
    ${
      rows.length > 0
        ? html`<pb-data-table .label=${heading} hide-caption name="rule-set-members"
            .columns=${memberColumns(period)} .rows=${rows} row-header-column="0"></pb-data-table>${
              effect.kind === 'failed'
                ? html`<p>How often each rule failed could not be read.</p>`
                : nothing
            }`
        : html`<p>No member rules are registered for this version.</p>`
    }
  </pb-widget>`
}

const boundFilter: FilterField = { key: 'bound' }
const passedLabels: Record<string, string> = {
  yes: 'Passed in full',
  no: 'Not passed in full',
}
const passedFilter: FilterField = {
  key: 'passed',
  fixed: ['yes', 'no'],
  label: (value) => passedLabels[value] ?? value,
}
const lagsFilter: FilterField = {
  key: 'lags',
  fixed: Object.keys(lagLabels),
  label: (value) => lagLabels[value as LagOutcome] ?? value,
}
export const repositoryFilters = [boundFilter, passedFilter, lagsFilter]

type LatestCheck = RepositoryOverviewEntry['latest_check']

/** The value of the filter passed per outcome; a repository without the Rule Set answers neither. */
const passedValues = { failing: 'no', missing: '', met: 'yes' } as const

type RowOutcome = 'failing' | 'missing' | 'met'
const outcomeOrder: readonly RowOutcome[] = ['failing', 'missing', 'met']

export interface RepositoryRow extends DataTableRow {
  repository: string
  version: string
  outcome: RowOutcome
  lags: LagOutcome | undefined
  receivedAt: string
  /** Since when the repository uses the version; absent without the Rule Set and from an older ledger. */
  since?: string | null | undefined
}

/** The rules that did not pass, each linked with its result, and how many more there are than shown. */
export function notPassed(
  members: readonly NonPassingMember[],
  shown = members.length,
) {
  const rest = members.length - shown
  return html`${members.slice(0, shown).map(
    (rule) => html`<div>
      <a data-route href=${scoped(rulePath(rule, rule.version))}>${wrappingVersionedMarkup(rule.id, rule.version)}</a>
      <pb-status-pill .status=${rule.status}></pb-status-pill>
      ${memberVerification(rule)}
    </div>`,
  )}${rest > 0 ? html`<div>and ${counted(rest, 'more')}</div>` : nothing}`
}

export function runCell(
  repository: string,
  checks: Checks,
): TemplateResult | string {
  if (checks.kind === 'failed') {
    return 'Not known'
  }
  if (checks.kind !== 'loaded') {
    return 'Loading…'
  }
  const check = checks.value.get(repository)
  if (check === null) {
    return 'No CI run'
  }
  return check
    ? html`<a data-route href=${scoped(runPath(check.id))}>CI run</a>,
      <pb-relative-time .value=${check.received_at}></pb-relative-time>`
    : 'Not in your repository list'
}

export type Checks = ReadState<ReadonlyMap<string, LatestCheck>>

const receivedAt = (repository: string, checks: Checks) =>
  checks.kind === 'loaded'
    ? (checks.value.get(repository)?.received_at ?? '')
    : ''

/** The words beside a version that is too old, linked to the changes since it where they are known. */
function lagNote(
  { uses, needs }: Lagging,
  set: RuleIdentity,
  registered: Registered,
  severalNeeds: boolean,
) {
  const note = severalNeeds ? `needs ${needs}\u00a0or newer` : 'too old'
  const changes = changesPath(set, registered.versions, uses, needs)
  return html`, ${changes ? html`<a data-route href=${scoped(changes)}>${note}</a>` : note}`
}

/** Every binding, and every repository that is behind without one. */
export function repositoryRows(
  set: RuleIdentity,
  bindings: readonly RuleSetCompliance[],
  lagging: readonly Lagging[],
  registered: Registered,
  checks: Checks,
): RepositoryRow[] {
  const severalNeeds = new Set(lagging.map(({ needs }) => needs)).size > 1
  const outdated = new Map(
    lagging
      .filter(({ outcome }) => outcome === 'outdated')
      .map((entry) => [entry.repository, entry]),
  )
  const using = new Set(bindings.map(({ repository }) => repository))
  const bound = bindings.map((binding): RepositoryRow => {
    const { repository, version, complete, first_seen_at: since } = binding
    const behind = outdated.get(repository)
    return {
      key: JSON.stringify([repository, version]),
      repository,
      version,
      outcome: complete ? 'met' : 'failing',
      lags: behind?.outcome,
      receivedAt: receivedAt(repository, checks),
      since,
      cells: [
        repositoryReference(repository),
        html`${version}${behind ? lagNote({ ...behind, uses: version }, set, registered, severalNeeds) : nothing}${
          binding.registered
            ? nothing
            : html` <pb-badge>Unregistered</pb-badge>`
        }`,
        complete
          ? 'Passed in full'
          : html`Not passed in full${notPassed(binding.non_passing_members)}`,
        runCell(repository, checks),
      ],
    }
  })
  const unbound = lagging
    .filter(({ repository }) => !using.has(repository))
    .map(
      ({ repository, outcome }): RepositoryRow => ({
        key: JSON.stringify([repository]),
        repository,
        version: '',
        outcome: 'missing',
        lags: outcome,
        receivedAt: receivedAt(repository, checks),
        cells: [
          repositoryReference(repository),
          outcome === 'missing' ? 'None' : 'Not known',
          lagLabels[outcome],
          runCell(repository, checks),
        ],
      }),
    )
  return [...bound, ...unbound]
}

/** Follows a link to a filter of the list in place, like the filter bar, and reports whether it did. */
export function chooseRepositories(event: MouseEvent) {
  const link = event
    .composedPath()
    .find((node) => node instanceof HTMLAnchorElement)
  if (!(link && isPlainClick(event))) {
    return false
  }
  event.preventDefault()
  dispatchAddressChange(link, new URL(link.href).search)
  return true
}

/** The address of the list with exactly these filters, in the order and period of the page. */
export function repositoriesAddress(
  query: string,
  filters: Record<string, string>,
) {
  const params = new URLSearchParams(query)
  for (const key of ['q', ...repositoryFilters.map(({ key: name }) => name)]) {
    params.delete(key)
  }
  for (const [key, value] of Object.entries(filters)) {
    params.set(key, value)
  }
  return `/rule-sets/detail?${params}#repositories`
}

/** Whether the address narrows the list, which then shows every match. */
export function narrowsRepositories(search: string) {
  const { query, chips } = readFilters(search, repositoryFilters)
  return chips.length > 0 || searchTerms(query).length > 0
}

/**
 * The rows of the closed list: every repository that lags behind or did not pass in full, filled up
 * with the others to the number of rows a list shows.
 */
export function closedRepositories(rows: readonly RepositoryRow[]) {
  const needsAction = ({ lags, outcome }: RepositoryRow) =>
    lags !== undefined || outcome !== 'met'
  let room = closedRows(rows.length) - rows.filter(needsAction).length
  return rows.filter((row) => {
    if (needsAction(row)) {
      return true
    }
    room -= 1
    return room >= 0
  })
}

/** All repositories or only those behind a requirement in force, each with its number. */
export function lagPresets(rows: readonly RepositoryRow[], query: string) {
  const { chips } = readFilters(query, repositoryFilters)
  const chosen = new Set(filterValues(chips, 'lags'))
  const outcomes = Object.keys(lagLabels)
  const address = (values: readonly string[]) => {
    const params = new URLSearchParams(query)
    params.delete('lags')
    for (const value of values) {
      params.append('lags', value)
    }
    return `/rule-sets/detail?${params}`
  }
  return html`<pb-presets label="Repositories shown" @click=${chooseRepositories} .items=${[
    {
      label: 'All',
      count: rows.length,
      href: address([]),
      current: chosen.size === 0,
    },
    {
      label: 'Lagging',
      count: rows.filter(({ lags }) => lags).length,
      href: address(outcomes),
      current: outcomes.every((outcome) => chosen.has(outcome)),
    },
  ]}></pb-presets>`
}

const repositoryColumns: DataTableColumn<RepositoryRow>[] = [
  {
    key: 'repository',
    label: 'Repository',
    share: 28,
    overflow: 'wrap',
    holds: 'repository',
    compare: (a, b) => a.repository.localeCompare(b.repository),
  },
  {
    key: 'uses',
    label: 'Version',
    share: 16,
    overflow: 'wrap',
    compare: (a, b) => compareVersions(a.version, b.version),
  },
  {
    key: 'outcome',
    label: 'Outcome',
    share: 34,
    overflow: 'wrap',
    compare: (a, b) =>
      outcomeOrder.indexOf(a.outcome) - outcomeOrder.indexOf(b.outcome),
  },
  {
    key: 'run',
    label: 'Latest CI run',
    share: 22,
    overflow: 'wrap',
    compare: (a, b) => a.receivedAt.localeCompare(b.receivedAt),
  },
]

/** The position of the column, after Version, and what the others give up for it. */
const sincePosition = 2
const sinceColumn: DataTableColumn<RepositoryRow> = {
  key: 'since',
  label: 'In use since',
  share: 14,
  holds: 'date',
  compare: (a, b) => (a.since ?? '').localeCompare(b.since ?? ''),
}
const columnsWithSince = repositoryColumns
  .map((column) => ({
    ...column,
    share: (column.share * (100 - sinceColumn.share)) / 100,
  }))
  .toSpliced(sincePosition, 0, sinceColumn)

/** An older ledger does not state since when a version is in use. */
const statesSince = (rows: readonly RepositoryRow[]) =>
  rows.some(({ since }) => since !== undefined)

/** The name, the columns and the rows of the table of repositories, out of `all` for the page. */
export function repositoryTable(
  all: readonly RepositoryRow[],
  rows: readonly RepositoryRow[],
) {
  return statesSince(all)
    ? {
        name: 'rule-set-repositories-since',
        columns: columnsWithSince,
        rows: rows.map((row) => ({
          ...row,
          cells: row.cells.toSpliced(
            sincePosition,
            0,
            row.since === undefined ? '' : inUseSince(row.since),
          ),
        })),
      }
    : { name: 'rule-set-repositories', columns: repositoryColumns, rows }
}

/** The order the address names, or the default: the repositories that did not pass in full first. */
export function repositoryOrder(
  all: readonly RepositoryRow[],
  search: string,
): DataTableOrder {
  const columns = statesSince(all) ? columnsWithSince : repositoryColumns
  return listOrder(columns, search, {
    key: 'outcome',
    direction: 'ascending',
  })
}

/** The rows that match the filters of the address, in its order. */
export function shownRepositories(rows: RepositoryRow[], search: string) {
  const { query, chips } = readFilters(search, repositoryFilters)
  const bound = filterValues(chips, 'bound')
  const passed = filterValues(chips, 'passed')
  const lags = filterValues(chips, 'lags')
  const terms = searchTerms(query)
  const compare = comparisonOf(columnsWithSince, repositoryOrder(rows, search))
  return rows
    .filter(
      (row) =>
        matchesFilter(bound, row.version) &&
        matchesFilter(passed, passedValues[row.outcome]) &&
        matchesFilter(lags, row.lags ?? '') &&
        terms.every((term) => row.repository.toLowerCase().includes(term)),
    )
    .sort(
      (a, b) =>
        compare(a, b) ||
        a.repository.localeCompare(b.repository) ||
        compareVersions(b.version, a.version),
    )
}

/** How many repositories meet the Rule Set today and on the first recorded day of the period. */
export function metDetail(history: ReadState<TrendRead>) {
  if (history.kind !== 'loaded' || history.value.report.repositories === 0) {
    return
  }
  const { days, recorded_since: since } = history.value.report
  const recorded = days.filter(({ date }) => since && date >= since)
  const [first] = recorded
  const last = recorded.at(-1)
  if (!(first && last) || first === last) {
    return
  }
  return html`met by ${formatValue(last.outcomes.met)} today, by
    ${formatValue(first.outcomes.met)} on ${reportDateMarkup(first.date)}`
}

/** Met over time: the outcomes of the requirement per day, with the days on which one started marked. */
export function metOverTimeBlock(
  history: ReadState<TrendRead>,
  markers: readonly DayMark[],
  retry: () => void,
) {
  let body: TemplateResult | typeof nothing
  if (history.kind === 'failed') {
    body = html`<pb-error-state heading="History unavailable"
      message="Cockpit could not load how this Rule Set was met." retryable ?outage=${history.outage}
      @retry=${retry}></pb-error-state>`
  } else if (history.kind === 'loaded') {
    body = trendContent(
      history.value,
      'requirements',
      html`<p>It was never required of a repository you can see, so there is
        nothing to show of how it was met.</p>`,
      { markers },
    )
  } else {
    body = html`<p role="status">Loading the history…</p>`
  }
  return html`<pb-widget id="met-over-time" heading="Met over time">
    ${body}
  </pb-widget>`
}
