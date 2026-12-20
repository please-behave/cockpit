import { html, nothing, type TemplateResult } from 'lit'
import { runPath } from './evidence-address'
import type {
  NonPassingMember,
  RepositoryOverviewEntry,
  RuleEffectivenessReport,
  RuleIdentity,
  RuleSetCompliance,
} from '../api/client'
import { formatValue } from '../charts'
import {
  filterValues,
  type FilterField,
  matchesFilter,
  readFilters,
  searchTerms,
} from '../components/filter-state'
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
import '../components/pb-relative-time'
import { versionedName } from '../components/pb-rule-set-chip'
import '../components/pb-status-pill'
import { repositoryReference } from '../components/repository-reference'
import { memberVerification } from '../components/value-explanations'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import type { PeriodDays } from '../period'
import { scoped } from '../scope'
import { compareVersions } from '../version-order'
import {
  type TrendMarker,
  type TrendRead,
  trendContent,
} from './overview-trend'
import { rulePath } from './router'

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
    return { text: 'Unknown', value: -1 }
  }
  if (effect.kind !== 'loaded') {
    return { text: 'Loading…', value: -1 }
  }
  const failures = failuresOf(effect.value, rule)
  if (failures !== undefined) {
    return { text: formatValue(failures), value: failures }
  }
  const cut = effect.value.failed.total > effect.value.failed.entries.length
  return { text: cut ? 'Not among the reported' : 'No run', value: -1 }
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

const memberColumns: DataTableColumn<MemberRow>[] = [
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
    label: 'Failed',
    share: 12,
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
    share: 20,
    overflow: 'wrap',
    compare: (a, b) => a.owner.localeCompare(b.owner),
  },
]

/** Rules in this version: the members with how often each failed and how many repositories each holds back now. */
export function rulesBlock(
  rows: readonly MemberRow[],
  period: PeriodDays,
  effect: ReadState<RuleEffectivenessReport>,
) {
  return html`<section aria-labelledby="rules-in-version">
    <h2 id="rules-in-version">Rules in this version</h2>
    ${
      rows.length > 0
        ? html`<pb-data-table label="Rules in this version" hide-caption name="rule-set-members"
            .columns=${memberColumns} .rows=${rows} row-header-column="0"></pb-data-table>
          <p class="muted">Failed counts the results of FAIL or ERROR of every
            version of the rule in the repositories that use this Rule Set, in
            the last ${counted(period, 'days')}. Holds back now counts the
            repositories whose latest CI run has no verified pass of the
            rule.${
              effect.kind === 'failed'
                ? ' How often each rule failed could not be read.'
                : ''
            }</p>`
        : html`<p>No member rules are registered for this version.</p>`
    }
  </section>`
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
export const repositoryFilters = [boundFilter, passedFilter]

type LatestCheck = RepositoryOverviewEntry['latest_check']

export interface RepositoryRow extends DataTableRow {
  repository: string
  version: string
  complete: boolean
  receivedAt: string
}

function notPassed(members: readonly NonPassingMember[]) {
  return members.map(
    (rule) => html`<div>
      <a data-route href=${scoped(rulePath(rule, rule.version))}>${versionedName(rule.id, rule.version)}</a>
      <pb-status-pill .status=${rule.status}></pb-status-pill>
      ${memberVerification(rule)}
    </div>`,
  )
}

function runCell(
  repository: string,
  checks: ReadState<ReadonlyMap<string, LatestCheck>>,
): TemplateResult | string {
  if (checks.kind === 'failed') {
    return 'Unknown'
  }
  if (checks.kind !== 'loaded') {
    return 'Loading…'
  }
  const check = checks.value.get(repository)
  return check
    ? html`<a data-route href=${scoped(runPath(check.id))}>CI run</a>,
      <pb-relative-time .value=${check.received_at}></pb-relative-time>`
    : 'Not in your repository list'
}

export function repositoryRow(
  binding: RuleSetCompliance,
  checks: ReadState<ReadonlyMap<string, LatestCheck>>,
): RepositoryRow {
  const { repository, version, complete, registered } = binding
  return {
    key: JSON.stringify([repository, version]),
    repository,
    version,
    complete,
    receivedAt:
      checks.kind === 'loaded'
        ? (checks.value.get(repository)?.received_at ?? '')
        : '',
    cells: [
      repositoryReference(repository),
      html`Uses ${version}${registered ? nothing : html` <pb-badge>Unregistered</pb-badge>`}`,
      complete
        ? 'Passed in full'
        : html`Not passed in full${notPassed(binding.non_passing_members)}`,
      runCell(repository, checks),
    ],
  }
}

export const repositoryColumns: DataTableColumn<RepositoryRow>[] = [
  {
    key: 'repository',
    label: 'Repository',
    share: 28,
    overflow: 'wrap',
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
    compare: (a, b) => Number(a.complete) - Number(b.complete),
  },
  {
    key: 'run',
    label: 'Latest CI run',
    share: 22,
    overflow: 'wrap',
    compare: (a, b) => a.receivedAt.localeCompare(b.receivedAt),
  },
]

const directions = { asc: 'ascending', desc: 'descending' } as const

/** The order the address names, or the default: the repositories that did not pass in full first. */
export function repositoryOrder(search: string): DataTableOrder {
  const params = new URLSearchParams(search)
  const key = params.get('sort')
  const dir = params.get('dir') ?? 'asc'
  return key !== null &&
    repositoryColumns.some((column) => column.key === key) &&
    Object.hasOwn(directions, dir)
    ? { key, direction: directions[dir as keyof typeof directions] }
    : { key: 'outcome', direction: 'ascending' }
}

/** The rows that match the filters of the address, in its order. */
export function shownRepositories(rows: RepositoryRow[], search: string) {
  const { query, chips } = readFilters(search, repositoryFilters)
  const bound = filterValues(chips, 'bound')
  const passed = filterValues(chips, 'passed')
  const terms = searchTerms(query)
  const order = repositoryOrder(search)
  const compare = repositoryColumns.find(
    (column) => column.key === order.key,
  )?.compare
  const sign = order.direction === 'descending' ? -1 : 1
  return rows
    .filter(
      (row) =>
        matchesFilter(bound, row.version) &&
        matchesFilter(passed, row.complete ? 'yes' : 'no') &&
        terms.every((term) => row.repository.toLowerCase().includes(term)),
    )
    .sort(
      (a, b) =>
        sign * (compare?.(a, b) ?? 0) ||
        a.repository.localeCompare(b.repository) ||
        compareVersions(b.version, a.version),
    )
}

/** The address with the order of the repositories list. */
export function orderedAddress(query: string, order: DataTableOrder) {
  const params = new URLSearchParams(query)
  params.set('sort', order.key)
  params.set('dir', order.direction === 'descending' ? 'desc' : 'asc')
  return `?${params}`
}

/** Met over time: the outcomes of the requirement per day, with the days on which one started marked. */
export function metOverTimeBlock(
  history: ReadState<TrendRead>,
  markers: readonly TrendMarker[],
  retry: () => void,
) {
  let body: TemplateResult | typeof nothing
  if (history.kind === 'failed') {
    body = html`<pb-error-state heading="History unavailable"
      message="Cockpit could not load how this Rule Set was met." retryable
      @retry=${retry}></pb-error-state>`
  } else if (history.kind === 'loaded') {
    body = trendContent(
      history.value,
      'requirements',
      html`<p>It was never required of a repository you can see, so there is
        nothing to show of how it was met.</p>`,
      markers,
    )
  } else {
    body = html`<p role="status">Loading the history…</p>`
  }
  const required =
    history.kind === 'loaded' && history.value.report.repositories > 0
  return html`<section aria-labelledby="met-over-time">
    <h2 id="met-over-time">Met over time</h2>
    ${body}
    ${
      required
        ? html`<p class="muted">The versions in use over time are not recorded
            as a history yet; Adoption by version shows today.</p>`
        : nothing
    }
  </section>`
}
