import { html, nothing, type TemplateResult } from 'lit'
import {
  type ComplianceReport,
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
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-error-state'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import type { PeriodDays } from '../period'
import { compareText } from '../repository-health'
import {
  type RepositoryState,
  repositoryStateLabels,
  stateCounts,
} from '../repository-state'
import { inScope, organizationOf, type Scope, scoped } from '../scope'
import {
  type ChangedState,
  changeDays,
  changedNames,
  changedNamesProblem,
} from './overview-changes'
import type { TrendRead } from './overview-trend'
import { periodQuery } from './overview-trend'
import { policyLabel } from './policy-source'
import {
  classValue,
  repositoryListPath,
  repositoryOwner,
  localChecksPath,
  routePatterns,
} from './router'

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

interface Measure {
  one: string
  many: string
  /** The state the line counts, whose repositories it names when the four states are known. */
  changed?: ChangedState
  /** The count of a day; with `states` from the four states of both compared days, else undefined where it needs them. */
  value: (day: ReportDay, states: boolean) => number | undefined
}

const notMet = (day: ReportDay) =>
  day.outcomes.outdated + day.outcomes.failing + day.outcomes.missing

const notMetMeasure: Measure = {
  one: 'requirement not met',
  many: 'requirements not met',
  value: notMet,
}

/** The counts of What changed in their order. */
const measures: readonly Measure[] = [
  {
    one: 'repository to fix',
    many: 'repositories to fix',
    changed: { state: 'to_fix', phrase: 'to fix', list: 'to-fix' },
    value: (day, states) => (states ? day.states?.to_fix : undefined),
  },
  {
    one: 'repository not checked',
    many: 'repositories not checked',
    changed: {
      state: 'not_checked',
      phrase: 'not checked',
      list: 'not-checked',
    },
    value: (day, states) => (states ? day.states?.not_checked : undefined),
  },
  notMetMeasure,
  {
    one: 'requirement without a CI run',
    many: 'requirements without a CI run',
    value: (day) => day.outcomes.no_evidence,
  },
  {
    one: 'requirement waived',
    many: 'requirements waived',
    value: (day) => day.outcomes.waived,
  },
  {
    one: 'repository never set up',
    many: 'repositories never set up',
    value: (day) => day.statuses.never_integrated,
  },
  {
    one: 'repository not checked for too long',
    many: 'repositories not checked for too long',
    value: (day) => day.statuses.overdue,
  },
  {
    one: 'repository exempt',
    many: 'repositories exempt',
    changed: { state: 'exempt', phrase: 'exempt', list: 'exempt' },
    value: (day, states) =>
      (states ? day.states?.exempt : undefined) ??
      day.monitoring.lenient + day.monitoring.ignored,
  },
]

/** The difference of two counts in words, against a day or a phrase such as "a week ago". */
function difference(
  now: number,
  before: number,
  than: TemplateResult | string,
) {
  if (now === before) {
    return html`unchanged since ${than}`
  }
  return html`${Math.abs(now - before)} ${now > before ? 'more' : 'fewer'} than ${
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

/** The sentence the verdict gains from the requirements not met of What changed. */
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
  return html` ${counted(now, now === 1 ? notMetMeasure.one : notMetMeasure.many)}, ${difference(now, before, 'a week ago')}.`
}

function changeLines(
  data: ComplianceReport,
  names: ReadState<StateChangesReport>,
) {
  const since = data.recorded_since ?? null
  if (since === null) {
    return html`<p class="muted">Nothing is recorded for this scope yet.</p>`
  }
  const days = comparedDays(data)
  if (!days) {
    return html`<p>Changes appear from ${reportDateMarkup(addDays(since, changeDays))}.</p>`
  }
  const states = Boolean(days.today.states && days.before.states)
  const lines = measures.flatMap((measure) => {
    const now = measure.value(days.today, states)
    const before = measure.value(days.before, states)
    return now === undefined ||
      before === undefined ||
      (now === 0 && before === 0)
      ? []
      : [
          html`<li>${counted(now, now === 1 ? measure.one : measure.many)}, ${difference(
            now,
            before,
            reportDateMarkup(days.before.date),
          )}${states && measure.changed ? changedNames(names, measure.changed) : nothing}</li>`,
        ]
  })
  return html`${
    lines.length > 0
      ? html`<ul class="changes">${lines}</ul>`
      : html`<p class="muted">Every count is zero today and a week ago.</p>`
  }${changedNamesProblem(names)}`
}

/** What changed in the last week, from the compliance read of the trend. */
export function changesSection(
  state: ReadState<TrendRead>,
  retry: () => void,
  names: ReadState<StateChangesReport>,
) {
  let body: TemplateResult
  if (state.kind === 'failed') {
    body = html`<pb-error-state heading="Changes unavailable"
      message="Cockpit could not load what changed in this scope." retryable
      @retry=${retry}></pb-error-state>`
  } else if (state.kind === 'loaded') {
    body = changeLines(state.value.report, names)
  } else if (state.kind === 'loading') {
    body = html`<p role="status">Loading what changed…</p>`
  } else {
    body = html`<p class="muted">Nothing is recorded for this scope.</p>`
  }
  return html`<section aria-labelledby="changes">
    <h2 id="changes">What changed</h2>
    ${body}
  </section>`
}

/** The states in the order of the four numbers of the overview. */
const countedStates: readonly RepositoryState[] = [
  'in-order',
  'to-fix',
  'not-checked',
  'exempt',
]

interface OrganizationRow extends DataTableRow {
  name: string
  counts: Record<RepositoryState, number>
  notMet: number | undefined
}

const stateColumn = (
  state: RepositoryState,
): DataTableColumn<OrganizationRow> => ({
  label: repositoryStateLabels[state],
  share: 12,
  compare: (left, right) => left.counts[state] - right.counts[state],
  ...(state === 'to-fix' ? { sorted: 'descending' as const } : {}),
})

const organizationColumns: DataTableColumn<OrganizationRow>[] = [
  {
    label: 'Organization',
    share: 28,
    compare: (left, right) => compareText(left.name, right.name),
  },
  ...countedStates.map(stateColumn),
  {
    label: 'Requirements not met',
    share: 24,
    compare: (left, right) => (left.notMet ?? -1) - (right.notMet ?? -1),
  },
]

/** The requirements not met of an organization today and a week before, summed over its owners. */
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
  return {
    now: sum(-1),
    before: comparedDays(data) ? sum(-1 - changeDays) : undefined,
  }
}

function notMetCell(change: ReturnType<typeof organizationNotMet>) {
  if (change === undefined) {
    return 'No history'
  }
  return change.before === undefined
    ? String(change.now)
    : html`${change.now}, ${difference(change.now, change.before, 'a week ago')}`
}

function countCell(
  organization: string,
  state: RepositoryState,
  count: number,
) {
  return count === 0
    ? html`<span class="muted">0</span>`
    : html`<a data-route href=${scoped(
        repositoryListPath({ s: [state] }, organization),
      )}>${count}</a>`
}

/** One row per organization of the scope, with its states and its requirements not met. */
export function organizationsSection(
  entries: readonly RepositoryOverviewEntry[],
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
        trend.kind === 'loaded' ? notMetCell(change) : '…',
      ],
    }
  })
  rows.sort(
    (left, right) =>
      right.counts['to-fix'] - left.counts['to-fix'] ||
      right.counts['not-checked'] - left.counts['not-checked'] ||
      compareText(left.name, right.name),
  )
  return html`<section aria-labelledby="organizations">
    <h2 id="organizations">Organizations</h2>
    <pb-data-table label="Organizations" hide-caption name="overview-organizations"
      .columns=${organizationColumns} .rows=${rows} row-header-column="0"></pb-data-table>
    <p class="muted">Classes belong to an organization: open one to see its classes.</p>
  </section>`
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

function classRows(organization: string, read: readonly OwnerPolicies[]) {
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
            entry.id,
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
) {
  let body: TemplateResult
  if (organization === undefined) {
    body = html`<p class="muted">Classes belong to an organization: choose one to see its classes.</p>`
  } else if (state.kind === 'failed') {
    body = html`<pb-error-state heading="Classes unavailable"
      message="Cockpit could not load the classes of this organization." retryable
      @retry=${retry}></pb-error-state>`
  } else if (state.kind === 'loaded') {
    const rows = classRows(organization, state.value)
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
  return html`<section aria-labelledby="classes">
    <h2 id="classes">Classes</h2>
    ${body}
  </section>`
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
    body = html`<p>${Math.round(share * 100)}\u00a0% of the ${numbers.format(commits)}\u00a0${
      commits === 1 ? 'commit' : 'commits'
    } checked in the last ${period}\u00a0days had local runs before the push.</p>`
  } else {
    body = html`<p class="muted">No commit was checked in the last ${period}\u00a0days.</p>`
  }
  return html`<section aria-labelledby="local-checks">
    <h2 id="local-checks">Local checks</h2>
    ${body}
    ${
      query === undefined
        ? nothing
        : html`<p><a data-route href=${scoped(localChecksPath({ period }))}>Local checks</a></p>`
    }
  </section>`
}
