import { html, nothing, type TemplateResult } from 'lit'
import { report, type StateChangesReport } from '../api/client'
import type { DayState } from '../api/report-types'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import type { RepositoryState } from '../repository-state'
import { scoped } from '../scope'
import { repositoryListPath, repositoryPath } from './router'

/** A state that What changed counts in a line of its own, with its phrase and its repository list. */
export interface ChangedState {
  state: Exclude<DayState, null>
  phrase: string
  list: RepositoryState
}

/** What changed compares today with the day this many days before. */
export const changeDays = 7

/** Reads the repositories whose state differs between `today` and the day a week before it. */
export function readStateChanges(
  query: string,
  today: string,
  signal: AbortSignal,
) {
  const params = new URLSearchParams(query)
  params.set(
    'from',
    new Date(Date.parse(today) - changeDays * 86_400_000)
      .toISOString()
      .slice(0, 10),
  )
  params.set('to', today)
  return report('state-changes', params, signal)
}

/** Names at most this many repositories per list under a line. */
const shownNames = 5

const withoutHost = (repository: string) =>
  repository.split('/').slice(1).join('/')

function changeCount(
  changes: StateChangesReport,
  matches: (from: DayState, to: DayState) => boolean,
) {
  return changes.transitions
    .filter(({ from, to }) => matches(from, to))
    .reduce((sum, { repositories }) => sum + repositories, 0)
}

function nameList(
  label: string,
  changes: StateChangesReport,
  matches: (from: DayState, to: DayState) => boolean,
  all: TemplateResult | typeof nothing,
) {
  const count = changeCount(changes, matches)
  if (count === 0) {
    return nothing
  }
  const names = changes.entries
    .filter(({ from, to }) => matches(from, to))
    .slice(0, shownNames)
  const rest = count - names.length
  return html`<li>${label}: ${names.map(
    ({ repository }, index) =>
      html`${index > 0 ? ', ' : ''}<a data-route href=${scoped(repositoryPath(repository))}>${withoutHost(repository)}</a>`,
  )}${rest > 0 ? html` and ${counted(rest, 'more')}${all}` : nothing}.</li>`
}

/** The repositories that entered and left a state between the two compared days, under its line. */
export function changedNames(
  read: ReadState<StateChangesReport>,
  { state, phrase, list }: ChangedState,
) {
  if (read.kind !== 'loaded') {
    return nothing
  }
  const changes = read.value
  const all = html`. <a data-route href=${scoped(repositoryListPath({ s: [list] }))}>All repositories ${phrase} today</a>; the list shows today's state, not the change`
  const entered = nameList(
    `Newly ${phrase}`,
    changes,
    (from, to) => to === state && from !== state,
    all,
  )
  const left = nameList(
    `No longer ${phrase}`,
    changes,
    (from, to) => from === state && to !== state,
    nothing,
  )
  return entered === nothing && left === nothing
    ? nothing
    : html`<ul class="changed-names">${entered}${left}</ul>`
}

/** The one sentence that stands for the names when their read failed. */
export function changedNamesProblem(read: ReadState<StateChangesReport>) {
  return read.kind === 'failed'
    ? html`<p class="muted">The repositories behind the changes could not be read.</p>`
    : nothing
}
