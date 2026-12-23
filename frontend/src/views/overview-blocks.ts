import { html, nothing, type TemplateResult } from 'lit'
import {
  type ComplianceReport,
  type ExemptionReport,
  type HookCoverageReport,
  type PolicyCompliance,
  type PolicyOwner,
  policySummary,
  report,
  type ReportDay,
  type RepositoryOverviewEntry,
  type StateChangesReport,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import type { StateHistory } from '../components/pb-state-counts'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-error-state'
import '../components/pb-option-group'
import '../components/pb-share-bar'
import '../components/pb-sparkline'
import '../components/pb-widget'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import type { PeriodDays } from '../period'
import { compareText } from '../repository-health'
import {
  type CountedState,
  countedStates,
  repositoryStateLabels,
  stateCounts,
} from '../repository-state'
import {
  inScope,
  organizationOf,
  type Scope,
  scoped,
  classValue,
} from '../scope'
import {
  changeChoices,
  type ChangeDays,
  changeDaysOf,
  changedFrom,
  changesProblems,
  decisionLists,
  stateChangeLists,
} from './overview-changes'
import type { TrendRead } from './overview-trend'
import { periodQuery } from './overview-trend'
import { policyLabel } from './policy-source'
import {
  repositoryListPath,
  repositoryOwner,
  localChecksPath,
  policiesPath,
  routePatterns,
} from './router'
import { todayUtc } from './calendar-period'

/** The verdict and the organizations compare with the day a week before. */
const changeDays = 7

/** The owners of the organizations the scope covers, in the order of their names. */
export function ownersInScope(
  entries: readonly RepositoryOverviewEntry[],
  scope: Scope,
) {
  const owners = new Map<string, PolicyOwner>()
  for (const entry of entries) {
    const owner = inScope(entry, scope)
      ? repositoryOwner(entry.repository, entry.platform)
      : undefined
    if (owner) {
      owners.set(JSON.stringify(owner), owner)
    }
  }
  return [...owners.values()].sort((a, b) =>
    `${a.host}/${a.owner}`.localeCompare(`${b.host}/${b.owner}`),
  )
}

const dayLength = 86_400_000

const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * dayLength).toISOString().slice(0, 10)

const notMet = (day: ReportDay) =>
  day.outcomes.outdated + day.outcomes.failing + day.outcomes.missing

/** The difference of two counts in words, against a day or a phrase such as "a week ago". */
function difference(
  now: number,
  before: number,
  than: TemplateResult | string,
) {
  if (now === before) {
    return html`unchanged since ${than}`
  }
  return html`${counted(Math.abs(now - before), now > before ? 'more' : 'fewer')} than ${
    typeof than === 'string' ? than : html`on ${than}`
  }`
}

/** Today and the day a week before it, when the history reaches back that far. */
function comparedDays(data: ComplianceReport) {
  const today = data.days.at(-1)
  const before = data.days.at(-1 - changeDays)
  const since = data.recorded_since ?? null
  return today && before && since !== null && since <= before.date
    ? { today, before }
    : undefined
}

/** The sentence the verdict gains from the requirements not met a week ago and today. */
export function verdictChange(state: ReadState<TrendRead>) {
  if (state.kind !== 'loaded') {
    return nothing
  }
  const days = comparedDays(state.value.report)
  if (!days) {
    return nothing
  }
  const now = notMet(days.today)
  const before = notMet(days.before)
  if (now === 0 && before === 0) {
    return nothing
  }
  return html` ${counted(now, now === 1 ? 'requirement not met' : 'requirements not met')}, ${difference(now, before, 'a week ago')}.`
}

/** A sparkline covers at most this many days, whatever the period of the trend. */
const sparklineDays = 30

const stateFields = {
  'in-order': 'in_order',
  'to-fix': 'to_fix',
  'not-checked': 'not_checked',
} as const

const forStates = <T>(
  value: (field: (typeof stateFields)[CountedState]) => T,
) =>
  Object.fromEntries(
    countedStates.map((state) => [state, value(stateFields[state])]),
  ) as Record<CountedState, T>

/** The states per day of the compliance read of the trend, for the cards; nothing without one. */
export function stateHistory(
  state: ReadState<TrendRead>,
): StateHistory | undefined {
  if (state.kind !== 'loaded') {
    return undefined
  }
  const data = state.value.report
  const since = data.recorded_since ?? null
  const days = data.days.slice(-sparklineDays)
  const [first, last] = [days[0], days.at(-1)]
  if (since === null || !first || !last) {
    return undefined
  }
  const compared = comparedDays(data)
  const today = compared?.today.states
  const before = compared?.before.states
  return {
    start: first.date,
    end: last.date,
    values: forStates((field) =>
      days.map((day) =>
        day.date < since ? null : (day.states?.[field] ?? null),
      ),
    ),
    ...(compared && today && before
      ? {
          changes: forStates(
            (field) =>
              html`${difference(today[field], before[field], reportDateMarkup(compared.before.date))}`,
          ),
        }
      : {}),
  }
}

/** The lists side by side, or the line that no repository changed once both reads answered. */
function listsOrNone(
  lists: readonly TemplateResult[],
  names: ReadState<StateChangesReport>,
  exemptions: ReadState<ExemptionReport>,
  before: string,
) {
  if (lists.length > 0) {
    return html`<div class="change-lists">${lists}</div>`
  }
  return names.kind === 'loaded' && exemptions.kind !== 'loading'
    ? html`<p class="muted">No repository changed its state since ${reportDateMarkup(before)}.</p>`
    : nothing
}

/** What changed in the last week: the repositories that changed their state and what somebody decided. */
export function changesSection(
  state: ReadState<TrendRead>,
  retry: () => void,
  names: ReadState<StateChangesReport>,
  exemptions: ReadState<ExemptionReport>,
  { days, choose }: { days: ChangeDays; choose: (days: ChangeDays) => void },
) {
  const recorded =
    state.kind === 'loaded' ? state.value.report.recorded_since : undefined
  const today = todayUtc()
  const before = changedFrom(today, days, recorded)
  let body: TemplateResult
  if (state.kind === 'failed') {
    body = html`<pb-error-state heading="Changes unavailable"
      message="Cockpit could not load what changed in this scope." retryable
      @retry=${retry}></pb-error-state>`
  } else if (state.kind === 'loaded') {
    body = changeBody(recorded, { today, days, before }, names, exemptions)
  } else if (state.kind === 'loading') {
    body = loadingChanges
  } else {
    body = html`<p class="muted">Nothing is recorded for this scope.</p>`
  }
  return html`<pb-widget id="changes" heading="What changed">
    <div slot="metadata" class="since">
      ${
        recorded && recorded < today
          ? html`<span class="meta">Since ${reportDateMarkup(before)}</span>`
          : nothing
      }
      <pb-option-group label="Since" .value=${String(days)}
        .options=${changeChoices.map((choice) => ({
          value: String(choice),
          label: choice === 1 ? 'Yesterday' : `${choice} days`,
        }))}
        @option-select=${(event: CustomEvent<string>) => choose(changeDaysOf(event.detail))}></pb-option-group>
    </div>
    ${body}
  </pb-widget>`
}

const loadingChanges = html`<p role="status">Loading what changed…</p>`

function changeBody(
  recorded: string | null | undefined,
  { today, days, before }: { today: string; days: ChangeDays; before: string },
  names: ReadState<StateChangesReport>,
  exemptions: ReadState<ExemptionReport>,
) {
  if (!recorded) {
    return html`<p class="muted">Nothing is recorded for this scope yet.</p>`
  }
  if (recorded >= today) {
    return html`<p>Changes appear from ${reportDateMarkup(addDays(recorded, 1))}.</p>`
  }
  if (names.kind === 'loading') {
    return loadingChanges
  }
  const lists = [
    ...stateChangeLists(names),
    ...decisionLists(names, exemptions, before),
  ]
  return html`${
    before > changedFrom(today, days, undefined)
      ? html`<p class="muted">History exists since ${reportDateMarkup(recorded)}, so the changes count from that day.</p>`
      : nothing
  }${listsOrNone(lists, names, exemptions, before)}${changesProblems(names, exemptions)}`
}

interface OrganizationRow extends DataTableRow {
  name: string
  counts: Record<CountedState, number>
  notMet: number | undefined
}

const stateColumn = (
  state: CountedState,
): DataTableColumn<OrganizationRow> => ({
  label: repositoryStateLabels[state],
  share: 11,
  compare: (left, right) => left.counts[state] - right.counts[state],
  ...(state === 'to-fix' ? { sorted: 'descending' as const } : {}),
})

const organizationColumns: DataTableColumn<OrganizationRow>[] = [
  {
    label: 'Organization',
    share: 22,
    compare: (left, right) => compareText(left.name, right.name),
  },
  ...countedStates.map(stateColumn),
  {
    label: 'Requirements not met',
    share: 27,
    overflow: 'wrap',
    compare: (left, right) => (left.notMet ?? -1) - (right.notMet ?? -1),
  },
  {
    label: 'Policies',
    share: 18,
    overflow: 'wrap',
    compare: (left, right) => compareText(left.name, right.name),
  },
]

/**
 * The requirements not met of an organization, summed over its owners: today, a week before and per
 * day of the sparkline, without a value on a day before the history of the organization.
 */
function organizationNotMet(data: ComplianceReport, name: string) {
  const owners = data.owners.filter((owner) => owner.owner === name)
  if (owners.length === 0) {
    return
  }
  const sum = (offset: number) =>
    owners.reduce((total, owner) => {
      const day = owner.days.at(offset)
      return total + (day ? notMet(day) : 0)
    }, 0)
  const days = data.days.slice(-sparklineDays)
  const [since] = owners
    .flatMap(({ recorded_since }) => recorded_since ?? [])
    .sort()
  return {
    now: sum(-1),
    before: comparedDays(data) ? sum(-1 - changeDays) : undefined,
    start: days[0]?.date ?? '',
    end: days.at(-1)?.date ?? '',
    values: days.map(({ date }, index) =>
      since === undefined || date < since ? null : sum(index - days.length),
    ),
  }
}

function notMetCell(
  name: string,
  change: ReturnType<typeof organizationNotMet>,
) {
  if (change === undefined) {
    return 'No history'
  }
  const text =
    change.before === undefined
      ? String(change.now)
      : html`${change.now}, ${difference(change.now, change.before, 'a week ago')}`
  return html`<div class="trended"><span>${text}</span><pb-sparkline tone="failed"
    .label=${`Requirements not met of ${name}`} .start=${change.start} .end=${change.end}
    .values=${change.values}></pb-sparkline></div>`
}

/** One link to the Policies page per host on which the organization has an owner. */
function policiesCell(name: string, owners: readonly PolicyOwner[]) {
  const several = owners.length > 1
  return html`${owners.map((owner, index) => {
    const label = several ? `Policies (${owner.host})` : 'Policies'
    return html`${index > 0 ? ' ' : nothing}<a data-route href=${scoped(policiesPath(owner, several))}
      aria-label=${`${label} of ${name}`}>${label}</a>`
  })}`
}

function countCell(organization: string, state: CountedState, count: number) {
  return count === 0
    ? html`<span class="muted">0</span>`
    : html`<a data-route href=${scoped(
        repositoryListPath({ s: [state] }, organization),
      )}>${count}</a>`
}

/**
 * One row per organization of the scope, with its states, its requirements not met and its Policies
 * pages, which follow from all entries so that a scope never hides a second host.
 */
export function organizationsSection(
  entries: readonly RepositoryOverviewEntry[],
  all: readonly RepositoryOverviewEntry[],
  trend: ReadState<TrendRead>,
) {
  const byOrganization = Map.groupBy(entries, (entry) => organizationOf(entry))
  const data = trend.kind === 'loaded' ? trend.value.report : undefined
  const rows = [...byOrganization].map(([name, members]): OrganizationRow => {
    const counts = stateCounts(members)
    const change = data ? organizationNotMet(data, name) : undefined
    return {
      key: name,
      name,
      counts,
      notMet: change?.now,
      cells: [
        html`<a data-route href=${scoped(
          `${routePatterns.overview}?${new URLSearchParams({ org: name })}`,
        )}>${name}</a>`,
        ...countedStates.map((state) => countCell(name, state, counts[state])),
        trend.kind === 'loaded' ? notMetCell(name, change) : '…',
        policiesCell(name, organizationOwners(all, name)),
      ],
    }
  })
  rows.sort(
    (left, right) =>
      right.counts['to-fix'] - left.counts['to-fix'] ||
      right.counts['not-checked'] - left.counts['not-checked'] ||
      compareText(left.name, right.name),
  )
  return html`<pb-widget id="organizations" heading="Organizations">
    <pb-data-table label="Organizations" hide-caption name="overview-organizations"
      .columns=${organizationColumns} .rows=${rows} row-header-column="0"></pb-data-table>
    <p class="muted">Classes belong to an organization: open one to see its classes.</p>
  </pb-widget>`
}

/** The owners of an organization's overview entries, each a host on which the ledger keeps it. */
export function organizationOwners(
  entries: readonly RepositoryOverviewEntry[],
  organization: string,
): PolicyOwner[] {
  const owners = new Map<string, PolicyOwner>()
  for (const entry of entries) {
    const owner =
      organizationOf(entry) === organization
        ? repositoryOwner(entry.repository, entry.platform)
        : undefined
    if (owner) {
      owners.set(JSON.stringify(owner), owner)
    }
  }
  return [...owners.values()]
}

export interface OwnerPolicies {
  owner: PolicyOwner
  policies: PolicyCompliance[]
}

/** Reads the policy summary of each owner of an organization. */
export function readClasses(
  owners: readonly PolicyOwner[],
  signal: AbortSignal,
): Promise<OwnerPolicies[]> {
  return Promise.all(
    owners.map(async (owner) => ({
      owner,
      policies: (await policySummary(owner, signal)).policies,
    })),
  )
}

const classKinds = {
  all: 'Every repository',
  attribute: 'By properties',
  repositories: 'Listed repositories',
} as const

interface ClassRow extends DataTableRow {
  id: string
  policy: string
  members: number
}

const classColumns: DataTableColumn<ClassRow>[] = [
  {
    label: 'Class',
    share: 22,
    overflow: 'wrap',
    compare: (left, right) => compareText(left.id, right.id),
    sorted: 'ascending',
  },
  {
    label: 'Policy',
    share: 30,
    compare: (left, right) => compareText(left.policy, right.policy),
  },
  { label: 'Kind', share: 18, overflow: 'wrap' },
  {
    label: 'Members',
    share: 12,
    holds: 'number',
    compare: (left, right) => left.members - right.members,
  },
  { label: 'Unknown properties', share: 18, overflow: 'wrap' },
]

function classRows(
  organization: string,
  read: readonly OwnerPolicies[],
  chosen: string | undefined,
) {
  return read.flatMap(({ policies }) =>
    policies.flatMap((policy) =>
      policy.classes.map((entry): ClassRow => {
        const label = policyLabel(policy)
        const href = `${routePatterns.repositories}?${new URLSearchParams({
          org: organization,
          class: classValue(policy, entry.id),
        })}`
        return {
          key: `${label} ${entry.id}`,
          id: entry.id,
          policy: label,
          members: entry.members,
          cells: [
            classValue(policy, entry.id) === chosen
              ? html`<strong>${entry.id}</strong> <span class="muted">(chosen)</span>`
              : entry.id,
            label,
            classKinds[entry.type],
            entry.members === 0
              ? '0'
              : html`<a data-route href=${scoped(href)}>${entry.members}</a>`,
            entry.unknown === undefined
              ? ''
              : counted(
                  entry.unknown,
                  entry.unknown === 1 ? 'repository' : 'repositories',
                ),
          ],
        }
      }),
    ),
  )
}

/** The classes of the bound policies of one organization. */
export function classesSection(
  organization: string | undefined,
  state: ReadState<OwnerPolicies[]>,
  retry: () => void,
  chosen?: string,
) {
  let body: TemplateResult
  if (organization === undefined) {
    body = html`<p class="muted">Classes belong to an organization: choose one to see its classes.</p>`
  } else if (state.kind === 'failed') {
    body = html`<pb-error-state heading="Classes unavailable"
      message="Cockpit could not load the classes of this organization." retryable
      @retry=${retry}></pb-error-state>`
  } else if (state.kind === 'loaded') {
    const rows = classRows(organization, state.value, chosen)
    body =
      rows.length === 0
        ? html`<p class="muted">This organization binds no policy.</p>`
        : html`<pb-data-table label="Classes" hide-caption name="overview-classes"
            .columns=${classColumns} .rows=${rows} row-header-column="0"></pb-data-table>`
  } else if (state.kind === 'loading') {
    body = html`<p role="status">Loading the classes…</p>`
  } else {
    body = html`<p class="muted">This organization binds no policy.</p>`
  }
  return html`<pb-widget id="classes" heading="Classes">
    ${body}
  </pb-widget>`
}

/** Reads the hook coverage of the selection over the period. */
export function readLocalChecks(
  query: string,
  period: PeriodDays,
  signal: AbortSignal,
): Promise<HookCoverageReport> {
  return report('hook-coverage', periodQuery(query, period).params, signal)
}

const numbers = new Intl.NumberFormat('en')

/** One sentence on the share of checked commits that had local runs before the push. */
export function localChecksSection(
  query: string | undefined,
  period: PeriodDays,
  state: ReadState<HookCoverageReport>,
  retry: () => void,
) {
  let body: TemplateResult | typeof nothing = nothing
  if (state.kind === 'failed') {
    body = html`<pb-error-state heading="Local checks unavailable"
      message="Cockpit could not load the local checks of this scope." retryable
      @retry=${retry}></pb-error-state>`
  } else if (state.kind === 'loading') {
    body = html`<p role="status">Loading the local checks…</p>`
  } else if (state.kind === 'loaded' && state.value.share !== null) {
    const { commits, share } = state.value
    body = html`<p><pb-share-bar .value=${share} .total=${1}>${Math.round(share * 100)}\u00a0% of the ${numbers.format(commits)}\u00a0${
      commits === 1 ? 'commit' : 'commits'
    } checked in the last ${period}\u00a0days had local runs before the push.</pb-share-bar></p>`
  } else {
    body = html`<p class="muted">No commit was checked in the last ${period}\u00a0days.</p>`
  }
  const link =
    query === undefined
      ? undefined
      : { href: localChecksPath({ period }), label: 'Local checks' }
  return html`<pb-widget id="local-checks" heading="Local checks" .link=${link}>
    ${body}
  </pb-widget>`
}
