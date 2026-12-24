import { html, nothing, type TemplateResult } from 'lit'
import type { RepositoryOverviewEntry, RequiredSet } from '../api/client'
import { dateMarkup } from '../components/pb-date'
import '../components/pb-relative-time'
import '../components/pb-time'
import { anchorOf } from '../glossary'
import { counted } from '../line-breaks'
import {
  repositoryState,
  repositoryStateLabels,
  type StateVerdict,
} from '../repository-state'
import { scoped } from '../scope'
import { requiredNow, unmet } from './repository-policy'
import { routePatterns } from './router'
import { stateReason } from './state-reason'
import { compareText } from '../repository-health'
import { dayOf } from '../time-zone'

const are = (count: number) => (count === 1 ? 'is' : 'are')

const glossaryEntry = `${routePatterns.glossary}#${anchorOf('Requirements')}`

function requirements(count: number) {
  return html`<span class="nowrap">${count}\u00a0<a data-route href=${scoped(glossaryEntry)}>${count === 1 ? 'requirement' : 'requirements'}</a></span>`
}

/** Every one of the requirements in force, with the verb that follows. */
function all(count: number) {
  return count === 1
    ? html`its ${requirements(count)} is`
    : html`all ${requirements(count)} are`
}

/** The oldest day since which a requirement is open; "at least", where the ledger does not know every day. */
function oldestOpen(open: readonly RequiredSet[]): TemplateResult {
  const which = open.length === 1 ? '' : ' the oldest'
  const days = open.flatMap(({ since }) => (since ? dayOf(since) : []))
  const [oldest] = days.sort(compareText)
  if (oldest === undefined) {
    return html``
  }
  const least = days.length < open.length ? ' at least' : ''
  return html`,${which}${least} since ${dateMarkup(oldest)}`
}

function checked(entry: RepositoryOverviewEntry): TemplateResult {
  const check = entry.latest_check
  const waiting = entry.pending_since
    ? html` for <pb-relative-time duration .value=${entry.pending_since}></pb-relative-time>`
    : nothing
  if (entry.state === 'overdue') {
    return html`the latest commit has been unchecked${waiting}, which is no finding under lenient monitoring`
  }
  if (entry.state === 'pending' || check === null) {
    return html`the latest commit has been waiting for a CI run${waiting}, within its grace period`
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
    return html`${all(total)} ${met === total ? 'met' : 'waived'}`
  }
  const rest = [
    waived > 0 && counted(waived, 'waived'),
    open > 0 && counted(open, 'not met'),
  ].filter((part) => part !== false)
  return html`${counted(met, 'of')} ${requirements(total)} ${are(met)} met, ${rest.join(' and ')}`
}

/** The failing rules that the verdict names. */
const namedRules = 3

function reason(entry: RepositoryOverviewEntry, state: StateVerdict) {
  const since = state.since
    ? html`, since <pb-time .value=${state.since}></pb-time>`
    : nothing
  return html`${stateReason(entry, state, namedRules)}${since}.`
}

/**
 * One sentence that states the state of a repository with its numbers and since when; the state is
 * the one of the repository list, the numbers count the requirements in force. An ignored repository adds
 * the sentence it would have under Full monitoring.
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
  if (state.state === 'exempt') {
    const underFull = { ...entry, monitoring: 'full' as const }
    return html`${label}: this repository is ignored and the Overview does not count it. Without the exemption it would be ${repositoryVerdict(underFull, sets, withPolicy)}`
  }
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
