import { html, nothing, type TemplateResult } from 'lit'
import {
  type ExemptionReport,
  report,
  type StateChangesReport,
} from '../api/client'
import type { DayState } from '../api/report-types'
import '../components/pb-status-pill'
import { anchorOf } from '../glossary'
import type { ReadState } from '../keyed-read'
import type { OpenLists } from '../open-lists'
import { counted } from '../line-breaks'
import {
  type RepositoryState,
  repositoryStateLabels,
} from '../repository-state'
import { scoped } from '../scope'
import { repositoryListPath, repositoryPath } from './router'
import { flowHeight, lineWidth } from '../text-lines'
import { contentWidth, lineGap } from '../tile-height'
import { dayOf } from '../time-zone'

/** How many days What changed may go back, the first choice being yesterday. */
export const changeChoices = [1, 7, 30] as const
export type ChangeDays = (typeof changeChoices)[number]
export const defaultChange: ChangeDays = 7

/** The days an address names; any value that is no choice counts as absent. */
export function changeDaysOf(value: string | null): ChangeDays {
  return (
    changeChoices.find((choice) => String(choice) === value) ?? defaultChange
  )
}

/** The day `days` before `today`, or the first recorded day where the history starts later. */
export function changedFrom(
  today: string,
  days: ChangeDays,
  recorded: string | null | undefined,
) {
  const wanted = new Date(Date.parse(today) - days * 86_400_000)
    .toISOString()
    .slice(0, 10)
  return recorded && recorded > wanted ? recorded : wanted
}

function changePeriod(query: string, from: string, today: string) {
  const params = new URLSearchParams(query)
  params.set('from', from)
  params.set('to', today)
  return params
}

/** Reads the repositories whose state differs between `from` and `today`. */
export function readStateChanges(
  query: string,
  from: string,
  today: string,
  signal: AbortSignal,
) {
  return report('state-changes', changePeriod(query, from, today), signal)
}

/** Reads the exemptions in effect on a day of the compared period. */
export function readExemptions(
  query: string,
  from: string,
  today: string,
  signal: AbortSignal,
) {
  return report('exemptions', changePeriod(query, from, today), signal)
}

export const withoutHost = (repository: string) =>
  repository.split('/').slice(1).join('/')

export const repositoryLink = (repository: string) =>
  html`<a data-route href=${scoped(repositoryPath(repository))}>${withoutHost(repository)}</a>`

/** Names a kind of change shows before the reader asks for all of them. */
const shownNames = 2

/** What happened, as the end of a sentence that starts with a number of one or of several. */
type Kind = readonly [one: string, several: string]

/** One row of What changed, with its texts for the height it takes. */
export interface ChangeRow {
  content: TemplateResult
  label: string
  names: readonly TemplateResult[]
  rest: readonly unknown[]
}

const partGap = 16

/** The height of the rows, whose names stand beside the widest label. */
export function changeRowsHeight(rows: readonly ChangeRow[]) {
  const labels = Math.max(...rows.map(({ label }) => lineWidth(label)))
  const width = contentWidth() - labels - partGap
  return rows.reduce(
    (sum, { names, rest }) => sum + flowHeight(names, rest, width, partGap),
    (rows.length - 1) * lineGap,
  )
}

/** A number with what happened, the first names behind it, and what stands for the names no read carries. */
function changeList(
  open: OpenLists,
  [one, several]: Kind,
  count: number,
  names: readonly TemplateResult[],
  { note = nothing, all = nothing }: { note?: unknown; all?: unknown } = {},
): ChangeRow {
  const list = anchorOf(several)
  const kind = count === 1 ? one : several
  const shown = open.isOpen(list) ? names : names.slice(0, shownNames)
  const unlisted = count - names.length
  const more =
    names.length > shownNames
      ? open.moreButton(list, count - shownNames, kind)
      : nothing
  const whole = open.isOpen(list) || names.length <= shownNames
  const rest = [
    more,
    whole ? nothing : note,
    unlisted > 0 && whole
      ? html`<p>and ${counted(unlisted, 'more')} not listed${all}</p>`
      : nothing,
  ]
  const content = html`<div class="change-list">
    <dt><span class="strong">${count}</span> ${kind}</dt>
    <dd>
      <ul>${shown.map((name) => html`<li>${name}</li>`)}</ul>
      ${rest}
    </dd>
  </div>`
  return {
    content,
    label: `${count} ${kind}`,
    names: shown,
    rest: rest.filter((part) => part !== nothing),
  }
}

type Matches = (from: DayState, to: DayState) => boolean

interface StateList {
  kind: Kind
  matches: Matches
  /** The repository list of the state the repositories entered, offered when not all are named. */
  all?: RepositoryState
  /** Shows the state of each repository today and the count per state. */
  outcomes?: boolean
}

/**
 * The lists from the state changes. A repository appears in one: a new one only as
 * new, and one no longer ignored that is to fix or not checked only under that state.
 */
const stateLists: readonly StateList[] = [
  {
    kind: ['newly to fix', 'newly to fix'],
    matches: (from, to) =>
      from !== null && from !== 'to_fix' && to === 'to_fix',
    all: 'to-fix',
  },
  {
    kind: ['back in order', 'back in order'],
    matches: (from, to) =>
      (from === 'to_fix' || from === 'not_checked') && to === 'in_order',
    all: 'in-order',
  },
  {
    kind: ['newly not checked', 'newly not checked'],
    matches: (from, to) =>
      from !== null && from !== 'not_checked' && to === 'not_checked',
    all: 'not-checked',
  },
  {
    kind: ['new repository', 'new repositories'],
    matches: (from) => from === null,
    outcomes: true,
  },
]

const decisionStateLists: readonly StateList[] = [
  {
    kind: ['newly ignored', 'newly ignored'],
    matches: (from, to) =>
      from !== null && from !== 'exempt' && to === 'exempt',
  },
  {
    kind: ['no longer ignored', 'no longer ignored'],
    matches: (from, to) => from === 'exempt' && to === 'in_order',
  },
]

export const todayStates = {
  in_order: 'in-order',
  to_fix: 'to-fix',
  not_checked: 'not-checked',
  exempt: 'exempt',
} as const satisfies Record<NonNullable<DayState>, RepositoryState>

const stateLabel = (state: DayState) =>
  state === null ? '' : repositoryStateLabels[todayStates[state]]

/** How many of the new repositories are in each state today. */
function newStates(changes: StateChangesReport) {
  const parts = (Object.keys(todayStates) as NonNullable<DayState>[]).flatMap(
    (state) => {
      const count = changes.transitions
        .filter(({ from, to }) => from === null && to === state)
        .reduce((sum, { repositories }) => sum + repositories, 0)
      return count > 0 ? [`${count} ${stateLabel(state)}`] : []
    },
  )
  return html`<span class="muted">${parts.join(', ')}</span>`
}

function namesOfStates(
  open: OpenLists,
  changes: StateChangesReport,
  { kind, matches, all, outcomes }: StateList,
) {
  const names = changes.entries.filter(({ from, to }) => matches(from, to))
  if (names.length === 0) {
    return []
  }
  const count = changes.transitions
    .filter(({ from, to }) => matches(from, to))
    .reduce((sum, { repositories }) => sum + repositories, 0)
  const states =
    outcomes && (names.length <= shownNames || open.isOpen(anchorOf(kind[1])))
  return [
    changeList(
      open,
      kind,
      count,
      names.map(({ repository, to }) =>
        states
          ? html`${repositoryLink(repository)} <pb-status-pill .status=${stateLabel(to)}></pb-status-pill>`
          : repositoryLink(repository),
      ),
      {
        ...(outcomes ? { note: newStates(changes) } : {}),
        ...(all
          ? {
              all: html`. <a data-route href=${scoped(repositoryListPath({ s: [all] }))}>All repositories ${repositoryStateLabels[all].toLowerCase()} today</a>; the list shows today's state, not the change`,
            }
          : {}),
      },
    ),
  ]
}

/** The repositories that changed their state between the two compared days. */
export function stateChangeLists(
  read: ReadState<StateChangesReport>,
  open: OpenLists,
) {
  return read.kind === 'loaded'
    ? stateLists.flatMap((list) => namesOfStates(open, read.value, list))
    : []
}

type Waived = Extract<ExemptionReport['exemptions'][number], { kind: 'waived' }>

function waiverList(open: OpenLists, kind: Kind, waivers: readonly Waived[]) {
  return waivers.length === 0
    ? []
    : [
        changeList(
          open,
          kind,
          waivers.length,
          waivers.map(
            ({ repository, set }) =>
              html`${repositoryLink(repository)} (${set.id})`,
          ),
        ),
      ]
}

function waiverLists(
  read: ReadState<ExemptionReport>,
  before: string,
  open: OpenLists,
) {
  if (read.kind !== 'loaded') {
    return []
  }
  const waivers = read.value.exemptions.filter(
    (entry): entry is Waived => entry.kind === 'waived',
  )
  const changedSince = (time: string | null) =>
    time !== null && dayOf(time) > before
  return [
    ...waiverList(
      open,
      ['waiver added', 'waivers added'],
      waivers.filter(
        ({ start, history_start: begun }) => !begun && changedSince(start),
      ),
    ),
    ...waiverList(
      open,
      ['waiver ended', 'waivers ended'],
      waivers.filter(({ end }) => changedSince(end)),
    ),
  ]
}

/** What somebody decided after the day `before`: repositories set to Ignored or back, and waivers added or ended. */
export function decisionLists(
  changes: ReadState<StateChangesReport>,
  exemptions: ReadState<ExemptionReport>,
  before: string,
  open: OpenLists,
) {
  return [
    ...(changes.kind === 'loaded'
      ? decisionStateLists.flatMap((list) =>
          namesOfStates(open, changes.value, list),
        )
      : []),
    ...waiverLists(exemptions, before, open),
  ]
}

/** The sentences that stand for the lists whose reads failed. */
export function changesProblems(
  changes: ReadState<StateChangesReport>,
  exemptions: ReadState<ExemptionReport>,
) {
  return html`${
    changes.kind === 'failed'
      ? html`<p class="muted">The repositories behind the changes could not be read.</p>`
      : nothing
  }${
    exemptions.kind === 'failed'
      ? html`<p class="muted">The waivers that changed could not be read.</p>`
      : nothing
  }`
}
