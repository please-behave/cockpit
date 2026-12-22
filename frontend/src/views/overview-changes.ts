import { html, nothing, type TemplateResult } from 'lit'
import {
  type ExemptionReport,
  report,
  type StateChangesReport,
} from '../api/client'
import type { DayState } from '../api/report-types'
import '../components/pb-section'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import {
  type RepositoryState,
  repositoryStateLabels,
} from '../repository-state'
import { scoped } from '../scope'
import { repositoryListPath, repositoryPath } from './router'

/** What changed compares today with the day this many days before. */
export const changeDays = 7

/** The query for the scope from the day a week before `today` through `today`. */
function changePeriod(query: string, today: string) {
  const params = new URLSearchParams(query)
  params.set(
    'from',
    new Date(Date.parse(today) - changeDays * 86_400_000)
      .toISOString()
      .slice(0, 10),
  )
  params.set('to', today)
  return params
}

/** Reads the repositories whose state differs between `today` and the day a week before it. */
export function readStateChanges(
  query: string,
  today: string,
  signal: AbortSignal,
) {
  return report('state-changes', changePeriod(query, today), signal)
}

/** Reads the exemptions in effect on a day of the last week. */
export function readExemptions(
  query: string,
  today: string,
  signal: AbortSignal,
) {
  return report('exemptions', changePeriod(query, today), signal)
}

/** Names at most this many repositories per list. */
const shownNames = 5

const withoutHost = (repository: string) =>
  repository.split('/').slice(1).join('/')

export const repositoryLink = (repository: string) =>
  html`<a data-route href=${scoped(repositoryPath(repository))}>${withoutHost(repository)}</a>`

/** A list of names with its heading and count, and what stands for the names it leaves out. */
function changeList(
  heading: string,
  count: number,
  names: readonly TemplateResult[],
  all: TemplateResult | typeof nothing = nothing,
) {
  const rest = count - names.length
  return html`<div class="change-list">
    <pb-section .count=${count}><h3 slot="heading">${heading}</h3></pb-section>
    <ul>${names.map((name) => html`<li>${name}</li>`)}</ul>
    ${rest > 0 ? html`<p>and ${counted(rest, 'more')}${all}</p>` : nothing}
  </div>`
}

type Matches = (from: DayState, to: DayState) => boolean

interface StateList {
  heading: string
  matches: Matches
  /** The repository list of the state the repositories entered, offered when not all are named. */
  all?: RepositoryState
}

/**
 * The lists from the state changes. A repository appears in one: a new one only under New
 * repositories, and one no longer ignored that is to fix or not checked only under that state.
 */
const stateLists: readonly StateList[] = [
  {
    heading: 'Newly to fix',
    matches: (from, to) =>
      from !== null && from !== 'to_fix' && to === 'to_fix',
    all: 'to-fix',
  },
  {
    heading: 'Back in order',
    matches: (from, to) =>
      (from === 'to_fix' || from === 'not_checked') && to === 'in_order',
    all: 'in-order',
  },
  {
    heading: 'Newly not checked',
    matches: (from, to) =>
      from !== null && from !== 'not_checked' && to === 'not_checked',
    all: 'not-checked',
  },
  { heading: 'New repositories', matches: (from) => from === null },
]

const decisionStateLists: readonly StateList[] = [
  {
    heading: 'Newly ignored',
    matches: (from, to) =>
      from !== null && from !== 'exempt' && to === 'exempt',
  },
  {
    heading: 'No longer ignored',
    matches: (from, to) => from === 'exempt' && to === 'in_order',
  },
]

function namesOfStates(
  changes: StateChangesReport,
  { heading, matches, all }: StateList,
) {
  const names = changes.entries
    .filter(({ from, to }) => matches(from, to))
    .slice(0, shownNames)
  if (names.length === 0) {
    return []
  }
  const count = changes.transitions
    .filter(({ from, to }) => matches(from, to))
    .reduce((sum, { repositories }) => sum + repositories, 0)
  return [
    changeList(
      heading,
      count,
      names.map(({ repository }) => repositoryLink(repository)),
      all
        ? html`. <a data-route href=${scoped(repositoryListPath({ s: [all] }))}>All repositories ${repositoryStateLabels[all].toLowerCase()} today</a>; the list shows today's state, not the change`
        : nothing,
    ),
  ]
}

/** The repositories that changed their state between the two compared days. */
export function stateChangeLists(read: ReadState<StateChangesReport>) {
  return read.kind === 'loaded'
    ? stateLists.flatMap((list) => namesOfStates(read.value, list))
    : []
}

type Waived = Extract<ExemptionReport['exemptions'][number], { kind: 'waived' }>

function waiverList(heading: string, waivers: readonly Waived[]) {
  return waivers.length === 0
    ? []
    : [
        changeList(
          heading,
          waivers.length,
          waivers
            .slice(0, shownNames)
            .map(
              ({ repository, set }) =>
                html`${repositoryLink(repository)} (${set.id})`,
            ),
        ),
      ]
}

function waiverLists(read: ReadState<ExemptionReport>, before: string) {
  if (read.kind !== 'loaded') {
    return []
  }
  const waivers = read.value.exemptions.filter(
    (entry): entry is Waived => entry.kind === 'waived',
  )
  const changedSince = (time: string | null) =>
    time !== null && time.slice(0, 10) > before
  return [
    ...waiverList(
      'Waiver added',
      waivers.filter(
        ({ start, history_start: begun }) => !begun && changedSince(start),
      ),
    ),
    ...waiverList(
      'Waiver ended',
      waivers.filter(({ end }) => changedSince(end)),
    ),
  ]
}

/** What somebody decided after the day `before`: repositories set to Ignored or back, and waivers added or ended. */
export function decisionLists(
  changes: ReadState<StateChangesReport>,
  exemptions: ReadState<ExemptionReport>,
  before: string,
) {
  return [
    ...(changes.kind === 'loaded'
      ? decisionStateLists.flatMap((list) => namesOfStates(changes.value, list))
      : []),
    ...waiverLists(exemptions, before),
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
