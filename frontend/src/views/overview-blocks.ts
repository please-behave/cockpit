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
import '../components/pb-widget'
import type { ReadState } from '../keyed-read'
import type { OpenLists } from '../open-lists'
import { counted } from '../line-breaks'
import type { PeriodDays } from '../period'
import { compareText } from '../repository-health'
import {
  type CountedState,
  countedStates,
  repositoryStateLabels,
  stateCounts,
} from '../repository-state'
import { inScope, organizationOf, type Scope, scoped } from '../scope'
import { textHeight } from '../text-lines'
import {
  contentWidth,
  errorHeight,
  lineGap,
  tableHeight,
  tileFrame,
} from '../tile-height'
import type { ColumnTile } from '../tile-layout'
import {
  changeChoices,
  type ChangeDays,
  changeDaysOf,
  type ChangeRow,
  changeRowsHeight,
  changedFrom,
  changesProblems,
  decisionLists,
  stateChangeLists,
} from './overview-changes'
import type { TrendRead } from './overview-trend'
import { periodQuery } from './overview-trend'
import {
  repositoryListPath,
  repositoryOwner,
  localChecksPath,
  routePatterns,
} from './router'
import { currentDay } from '../time-zone'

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

/** The difference of two counts in words, against a time such as "a week ago". */
function difference(now: number, before: number, than: string) {
  if (now === before) {
    return html`unchanged since ${than}`
  }
  return html`${counted(Math.abs(now - before), now > before ? 'more' : 'fewer')} than ${than}`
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

/** The daily values of a sparkline: the day a week before and every day since, whatever the period of the trend. */
const sparklineDays = changeDays + 1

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
              html`${difference(today[field], before[field], 'a week ago')}`,
          ),
        }
      : {}),
  }
}

/** One row per list, or the line that no repository changed once both reads answered. */
function listsOrNone(
  lists: readonly ChangeRow[],
  names: ReadState<StateChangesReport>,
  exemptions: ReadState<ExemptionReport>,
  before: string,
) {
  if (lists.length > 0) {
    return html`<dl class="changes">${lists.map(({ content }) => content)}</dl>`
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
  {
    days,
    choose,
    open,
  }: {
    days: ChangeDays
    choose: (days: ChangeDays) => void
    open: OpenLists
  },
): ColumnTile {
  const recorded =
    state.kind === 'loaded' ? state.value.report.recorded_since : undefined
  const today = currentDay()
  const before = changedFrom(today, days, recorded)
  let body: ChangeBody
  if (state.kind === 'failed') {
    body = {
      height: errorHeight,
      content: html`<pb-error-state heading="Changes unavailable"
        message="Cockpit could not load what changed in this scope." retryable ?outage=${state.outage}
        @retry=${retry}></pb-error-state>`,
    }
  } else if (state.kind === 'loaded') {
    body = changeBody(
      recorded,
      { today, days, before },
      names,
      exemptions,
      open,
    )
  } else if (state.kind === 'loading') {
    body = sentence(loadingChanges)
  } else {
    body = sentence(
      html`<p class="muted">Nothing is recorded for this scope.</p>`,
    )
  }
  const content = html`<pb-widget fill id="changes" heading="What changed">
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
    ${body.content}
  </pb-widget>`
  return { id: 'changes', height: tileFrame.control + body.height, content }
}

/** The content of What changed with its height. */
type ChangeBody = Omit<ColumnTile, 'id'>

const sentence = (content: TemplateResult): ChangeBody => ({
  content,
  height: textHeight(content, contentWidth()),
})

const loadingChanges = html`<p role="status">Loading what changed…</p>`

function changeBody(
  recorded: string | null | undefined,
  { today, days, before }: { today: string; days: ChangeDays; before: string },
  names: ReadState<StateChangesReport>,
  exemptions: ReadState<ExemptionReport>,
  open: OpenLists,
): ChangeBody {
  if (!recorded) {
    return sentence(
      html`<p class="muted">Nothing is recorded for this scope yet.</p>`,
    )
  }
  if (recorded >= today) {
    return sentence(
      html`<p>Changes appear from ${reportDateMarkup(addDays(recorded, 1))}.</p>`,
    )
  }
  if (names.kind === 'loading') {
    return sentence(loadingChanges)
  }
  const lists = [
    ...stateChangeLists(names, open),
    ...decisionLists(names, exemptions, before, open),
  ]
  const lines = [
    before > changedFrom(today, days, undefined)
      ? html`<p class="muted">History exists since ${reportDateMarkup(recorded)}, so the changes count from that day.</p>`
      : nothing,
    lists.length > 0 ? nothing : listsOrNone(lists, names, exemptions, before),
    changesProblems(names, exemptions),
  ]
  return {
    content: html`${lines[0]}${listsOrNone(lists, names, exemptions, before)}${lines[2]}`,
    height: [
      lists.length > 0 ? changeRowsHeight(lists) : 0,
      ...lines.map((line) => textHeight(line, contentWidth())),
    ]
      .filter((height) => height > 0)
      .reduce((sum, height) => sum + height + lineGap, -lineGap),
  }
}

interface OrganizationRow extends DataTableRow {
  name: string
  counts: Record<CountedState, number>
  /** Absent while it is loading, could not be read or has no history. */
  notMet: number | undefined
}

const countedTotal = (counts: OrganizationRow['counts']) =>
  countedStates.reduce((sum, state) => sum + counts[state], 0)

/** The share of the counted repositories in order; an organization without one ranks below every share. */
const inOrderShare = ({ counts }: OrganizationRow) =>
  countedTotal(counts) === 0 ? -1 : counts['in-order'] / countedTotal(counts)

const stateColumn = (
  state: CountedState,
): DataTableColumn<OrganizationRow> => ({
  label: repositoryStateLabels[state],
  share: 21,
  compare: (left, right) => left.counts[state] - right.counts[state],
  ...(state === 'in-order'
    ? {
        share: 17,
        compare: (left: OrganizationRow, right: OrganizationRow) =>
          inOrderShare(left) - inOrderShare(right),
      }
    : {}),
  ...(state === 'to-fix' ? { share: 13, sorted: 'descending' as const } : {}),
})

const organizationColumns: DataTableColumn<OrganizationRow>[] = [
  {
    label: 'Organization',
    share: 22,
    compare: (left, right) => compareText(left.name, right.name),
  },
  ...countedStates.map(stateColumn),
  {
    label: `Not met, ${counted(changeDays, 'days')}`,
    share: 27,
    compare: (left, right) => (left.notMet ?? -1) - (right.notMet ?? -1),
  },
]

/**
 * The requirements not met of an organization, summed over its owners: today and, once the history
 * reaches back that far, a week before.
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
  return {
    now: sum(-1),
    before: comparedDays(data) ? sum(-1 - changeDays) : undefined,
  }
}

/** Today's number with the change against a week before, which is read out in words. */
function notMetCell(change: ReturnType<typeof organizationNotMet>) {
  if (change === undefined) {
    return 'No history'
  }
  const { now, before } = change
  if (before === undefined) {
    return String(now)
  }
  const moved = Math.abs(now - before)
  const sign = now > before ? '+' : '−'
  return html`<span class="nowrap">${now} <span class="muted" aria-hidden="true">${moved === 0 ? '±0' : `${sign}${moved}`}</span><span class="visually-hidden">, ${difference(now, before, 'a week ago')}</span></span>`
}

function countCell(organization: string, state: CountedState, count: number) {
  return count === 0
    ? html`<span class="zero">0</span>`
    : html`<a data-route href=${scoped(
        repositoryListPath({ s: [state] }, organization),
      )}>${count}</a>`
}

/** The repositories in order out of those that count. */
function inOrderCell(organization: string, counts: OrganizationRow['counts']) {
  const all = countedTotal(counts)
  const cell = countCell(organization, 'in-order', counts['in-order'])
  return all === 0
    ? cell
    : html`<span class="out-of">${cell}\u00a0of\u00a0${all}</span>`
}

const unloaded = { idle: 'No history', loading: '…', failed: 'Unknown' }

/** One row per organization of the scope, with its states and its requirements not met. */
export function organizationsSection(
  entries: readonly RepositoryOverviewEntry[],
  trend: ReadState<TrendRead>,
): ColumnTile {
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
        ...countedStates.map((state) =>
          state === 'in-order'
            ? inOrderCell(name, counts)
            : countCell(name, state, counts[state]),
        ),
        trend.kind === 'loaded' ? notMetCell(change) : unloaded[trend.kind],
      ],
    }
  })
  rows.sort(
    (left, right) =>
      right.counts['to-fix'] - left.counts['to-fix'] ||
      right.counts['not-checked'] - left.counts['not-checked'] ||
      compareText(left.name, right.name),
  )
  const content = html`<pb-widget fill id="organizations" heading="Organizations">
    <pb-data-table label="Organizations" hide-caption name="overview-organizations"
      .columns=${organizationColumns} .rows=${rows} row-header-column="0"></pb-data-table>
  </pb-widget>`
  return {
    id: 'organizations',
    height: tileFrame.plain + tableHeight(organizationColumns, rows),
    content,
  }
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

/** Reads the hook coverage of the selection over the period. */
export function readLocalChecks(
  query: string,
  period: PeriodDays,
  signal: AbortSignal,
): Promise<HookCoverageReport> {
  return report('hook-coverage', periodQuery(query, period).params, signal)
}

const numbers = new Intl.NumberFormat('en')

/** The width of the share bar, which stands in line with its sentence. */
const shareBar = 72

const lineHeight = (line: TemplateResult) =>
  textHeight(line, contentWidth() - shareBar)

/** One line on the share of checked commits that had local runs before the push. */
export function localChecksSection(
  query: string | undefined,
  period: PeriodDays,
  state: ReadState<HookCoverageReport>,
  retry: () => void,
): ColumnTile {
  let line: TemplateResult | typeof nothing = nothing
  let problem: TemplateResult | typeof nothing = nothing
  if (state.kind === 'failed') {
    problem = html`<pb-error-state heading="Local checks unavailable"
      message="Cockpit could not load the local checks of this scope." retryable ?outage=${state.outage}
      @retry=${retry}></pb-error-state>`
  } else if (state.kind === 'loading') {
    line = html`<span role="status">Loading the local checks…</span>`
  } else if (state.kind === 'loaded' && state.value.share !== null) {
    const { commits, share } = state.value
    line = html`<pb-share-bar .value=${share} .total=${1}>${Math.round(share * 100)}\u00a0% of the ${numbers.format(commits)}\u00a0${
      commits === 1 ? 'commit' : 'commits'
    } checked in the last ${period}\u00a0days had local runs before the push.</pb-share-bar>`
  } else {
    line = html`<span class="muted">No commit was checked in the last ${period}\u00a0days.</span>`
  }
  const link =
    query === undefined
      ? undefined
      : { href: localChecksPath({ period }), label: 'Local checks' }
  const content = html`<pb-widget fill id="local-checks" heading="Local checks" .link=${link}>
    ${line === nothing ? nothing : html`<p>${line}</p>`}${problem}
  </pb-widget>`
  const text = line === nothing ? errorHeight : lineHeight(line)
  return { id: 'local-checks', height: tileFrame.link + text, content }
}
