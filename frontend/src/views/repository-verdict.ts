import { html, nothing, type TemplateResult } from 'lit'
import type { RepositoryOverviewEntry, RequiredSet } from '../api/client'
import { dateMarkup } from '../components/pb-date'
import '../components/pb-relative-time'
import '../components/pb-time'
import { counted } from '../line-breaks'
import {
  repositoryState,
  repositoryStateLabels,
  type StateVerdict,
} from '../repository-state'
import { requiredNow, unmet } from './repository-policy'
import { compareText } from '../repository-health'

const are = (count: number) => (count === 1 ? 'is' : 'are')

function requirements(count: number) {
  return counted(count, count === 1 ? 'requirement' : 'requirements')
}

/** Every one of the requirements in force, with the verb that follows. */
function all(count: number) {
  return count === 1
    ? `its ${requirements(count)} is`
    : `all ${requirements(count)} are`
}

/** The oldest day since which a requirement is open, or that it is open since before the history starts. */
function oldestOpen(open: readonly RequiredSet[]): TemplateResult {
  const which = open.length === 1 ? '' : ' the oldest'
  const days = open.map(({ since }) => since?.slice(0, 10))
  const [oldest] = days.includes(undefined)
    ? []
    : (days as string[]).sort(compareText)
  return oldest
    ? html`,${which} since ${dateMarkup(oldest)}`
    : html`,${which} open since before the history starts`
}

function checked(entry: RepositoryOverviewEntry): TemplateResult {
  const check = entry.latest_check
  if (entry.state === 'overdue') {
    return html`the latest commit is unchecked, which is no finding under lenient monitoring`
  }
  if (entry.state === 'pending' || check === null) {
    return html`the latest commit is not checked yet and within its grace period`
  }
  return html`the latest commit was checked <pb-relative-time .value=${check.received_at}></pb-relative-time>`
}

function inOrder(
  entry: RepositoryOverviewEntry,
  sets: readonly RequiredSet[],
  withPolicy: boolean,
): TemplateResult {
  const check = entry.latest_check
  if (!withPolicy) {
    return check
      ? html`the latest CI run passed, reported <pb-relative-time .value=${check.received_at}></pb-relative-time>. No policy applies.`
      : html`no policy applies.`
  }
  const inForce = requiredNow(sets)
  if (inForce.length === 0) {
    return html`no requirement is in force yet, and ${checked(entry)}.`
  }
  return html`${requirementCounts(inForce)}, and ${checked(entry)}.`
}

/** How many of the requirements in force are met, waived and not met. */
function requirementCounts(inForce: readonly RequiredSet[]) {
  const total = inForce.length
  const waived = inForce.filter(({ waiver }) => waiver !== null).length
  const open = unmet(inForce).length
  const met = total - waived - open
  if (met === total || waived === total) {
    return `${all(total)} ${met === total ? 'met' : 'waived'}`
  }
  const rest = [
    waived > 0 && counted(waived, 'waived'),
    open > 0 && counted(open, 'not met'),
  ].filter((part) => part !== false)
  return `${counted(met, 'of')} ${requirements(total)} ${are(met)} met, ${rest.join(' and ')}`
}

function setBy(entry: RepositoryOverviewEntry) {
  const name = entry.monitoring_set_by_name ?? entry.monitoring_set_by
  if (!name) {
    return nothing
  }
  return html` Set by ${name}${
    entry.monitoring_set_at
      ? html` <pb-time .value=${entry.monitoring_set_at}></pb-time>`
      : nothing
  }.`
}

function reason(entry: RepositoryOverviewEntry, state: StateVerdict) {
  const since = state.since
    ? html`, since <pb-time .value=${state.since}></pb-time>`
    : nothing
  return html`${state.sentence}${since}.${state.state === 'exempt' ? setBy(entry) : nothing}`
}

/**
 * One sentence that states the state of a repository with its numbers and since when; the state is
 * the one of the repository list, the numbers are the rows of Required now.
 */
export function repositoryVerdict(
  entry: RepositoryOverviewEntry,
  sets: readonly RequiredSet[],
  withPolicy: boolean,
): TemplateResult {
  const state = repositoryState(entry)
  if (state === undefined) {
    return html`Archived: the repository counts in no state, list or report.`
  }
  const label = repositoryStateLabels[state.state]
  if (state.state === 'in-order') {
    return html`${label}: ${inOrder(entry, sets, withPolicy)}`
  }
  const open = unmet(sets)
  if (state.reason === 'requirement' && open.length > 0) {
    const total = requiredNow(sets).length
    return html`${label}: ${counted(open.length, 'of')} ${requirements(total)} ${are(open.length)} not met${oldestOpen(open)}.`
  }
  return html`${label}: ${reason(entry, state)}`
}
