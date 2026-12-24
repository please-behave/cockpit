import { html, nothing, type TemplateResult } from 'lit'
import type { RepositoryOverviewEntry } from '../api/client'
import type { DataTableRow } from '../components/pb-data-table'
import '../components/pb-relative-time'
import {
  changeKind,
  changeOutcome,
  type NextChange,
  nextChange,
} from '../coming-up'
import { dateMarkup } from '../components/pb-date'
import { shortName } from '../components/pb-short-name'
import '../components/pb-status-pill'
import { repositoryReference } from '../components/repository-reference'
import {
  compareText,
  hasWaiver,
  waitingNote,
  waiverExpiryHint,
  waiverList,
  waiverNote,
} from '../repository-health'
import {
  compareSince,
  reasonLabels,
  repositoryState,
  repositoryStateLabels,
  repositoryStates,
  stateRank,
  unmetSentence,
  type RepositoryState,
  type StateReason,
} from '../repository-state'
import { isMine, organizationOf, scoped } from '../scope'
import { runPath } from './evidence-address'
import {
  type CommitResult,
  deploymentCell,
  noneYet,
  releaseCell,
} from './repositories-delivery'
import { stateReason } from './state-reason'
import { nothingRequired, unmetSetKeys } from '../unmet-sets'

export interface RepositoryRow extends DataTableRow {
  entry: RepositoryOverviewEntry
  name: string
  state: RepositoryState | undefined
  reason: StateReason | undefined
  sentence: string
  /** The date of the next change of the policy, and whether the repository is ready for it. */
  due: string | undefined
  ready: 'yes' | 'no' | undefined
  /** "none" while no policy requires anything of the repository. */
  required: 'none' | ''
  /** "yes" while a waiver is in force for the repository. */
  waived: 'yes' | ''
  /** The required Rule Sets the repository does not meet, waived ones left out. */
  unmet: readonly string[]
  /** The reason cell while the list is filtered to a date of a next change. */
  upcoming: string | TemplateResult
  /** The reason cell while the list is filtered to repositories with a waiver. */
  waivers: string | TemplateResult
  monitoring: RepositoryOverviewEntry['monitoring']
  organization: string
  archived: boolean
  mine: boolean
  stateRank: number
  /** Since when the state holds, where the overview carries it. */
  since: string | undefined
  evidenceAt: number
  releasedAt: number
  deployedAt: number
  /** What a release of the latest commit would be today, once that is read. */
  commit: CommitResult | undefined
  /** The cells of each view, in the order of its columns. */
  views: Record<ListView, readonly (string | TemplateResult)[]>
}

export function compareNames(left: RepositoryRow, right: RepositoryRow) {
  return compareText(left.name, right.name) || compareText(left.key, right.key)
}

/** The rank of the state, then the longest in it first, then the name: the default order of the list. */
export function compareStates(left: RepositoryRow, right: RepositoryRow) {
  return (
    left.stateRank - right.stateRank ||
    compareSince(left.since, right.since) ||
    compareNames(left, right)
  )
}

/** The newest release first, then the name: the default order of the delivery view. */
export function compareDelivery(left: RepositoryRow, right: RepositoryRow) {
  return right.releasedAt - left.releasedAt || compareNames(left, right)
}

export type ListView = 'state' | 'delivery'

export const monitoringLabels = {
  full: 'Full',
  lenient: 'Lenient',
  ignored: 'Ignored',
} satisfies Record<RepositoryOverviewEntry['monitoring'], string>

/** The failing rules that a row names. */
const namedRules = 2

/** The reason of a state as text, for the order; for requirements it names every one that is not met. */
function reasonSentence(
  entry: RepositoryOverviewEntry,
  state: ReturnType<typeof repositoryState>,
) {
  return state?.reason === 'requirement'
    ? unmetSentence(entry)
    : (state?.sentence ?? '')
}

/** The reason of a state with since when it holds, where the overview carries it. */
function reasonMarkup(
  sentence: string | TemplateResult,
  since: string | undefined,
) {
  return since
    ? html`${sentence}<span class="muted"> · since <pb-relative-time .value=${since}></pb-relative-time></span>`
    : sentence
}

/**
 * The reason cell of a row: the reason of its state, or, for an In order row, since when its latest commit
 * waits for a CI run and what a waiver excuses, in muted text, the waiver as a hint in the allowed color when
 * it ends within 30 days and the repository is not ready.
 */
function reasonCell(
  entry: RepositoryOverviewEntry,
  state: ReturnType<typeof repositoryState>,
  now: Date,
) {
  if (state?.state !== 'in-order') {
    return state
      ? reasonMarkup(stateReason(entry, state, namedRules, true), state.since)
      : ''
  }
  const hint = waiverExpiryHint(entry, now)
  const waiver = hint ?? waiverNote(entry)
  const waiting = waitingNote(entry)
  return html`${waiver ? html`<div class=${hint ? 'hint' : 'muted'}>${waiver}</div>` : nothing}${
    waiting ? html`<div class="muted">${waiting}</div>` : nothing
  }`
}

/** The verdict of the latest CI run, its commit as the link to the run, then its age. */
function checkCell(check: RepositoryOverviewEntry['latest_check']) {
  return check
    ? html`<pb-status-pill .status=${check.overall}></pb-status-pill> <a data-route aria-label=${`CI run of ${check.commit.slice(0, 7)}`} href=${scoped(runPath(check.id))}><code>${check.commit.slice(0, 7)}</code></a> <span class="muted">· <pb-relative-time .value=${check.received_at}></pb-relative-time></span>`
    : noneYet
}

function receiptTime(fact: { received_at: string } | null) {
  return fact ? Date.parse(fact.received_at) : Number.MIN_SAFE_INTEGER
}

/** What a row says about a change of its requirements. */
export function changeFields(
  change: NextChange | undefined,
): Pick<RepositoryRow, 'due' | 'ready' | 'upcoming'> {
  return {
    due: change?.date,
    ready: change && (change.ready ? 'yes' : 'no'),
    upcoming: change
      ? html`${changeKind(change)} ${dateMarkup(change.date)}${changeOutcome(change)}`
      : '',
  }
}

export function repositoryRow(
  entry: RepositoryOverviewEntry,
  now = new Date(),
): RepositoryRow {
  const { repository } = entry
  const state = repositoryState(entry)
  const change = nextChange(entry)
  const reference = repositoryReference(repository, { showOwner: false })
  const stateCell = state
    ? html`<pb-status-pill .status=${repositoryStateLabels[state.state]}></pb-status-pill>`
    : ''
  return {
    key: repository,
    entry,
    name: shortName(repository),
    state: state?.state,
    reason: state?.reason,
    sentence: reasonSentence(entry, state),
    ...changeFields(change),
    required: nothingRequired(entry) ? 'none' : '',
    waived: hasWaiver(entry) ? 'yes' : '',
    unmet: unmetSetKeys(entry),
    waivers: hasWaiver(entry) ? waiverList(entry, now) : '',
    monitoring: entry.monitoring,
    organization: organizationOf(entry),
    archived: entry.archived,
    mine: isMine(entry),
    filters: {
      ...(state
        ? {
            s: {
              value: state.state,
              label: repositoryStateLabels[state.state],
            },
          }
        : {}),
      ...(state?.reason
        ? { reason: { value: state.reason, label: reasonLabels[state.reason] } }
        : {}),
      ...(entry.monitoring === 'full'
        ? {}
        : {
            mon: {
              value: entry.monitoring,
              label: monitoringLabels[entry.monitoring],
            },
          }),
    },
    stateRank: state ? stateRank(state.state) : repositoryStates.length,
    since: state?.since,
    commit: undefined,
    evidenceAt: receiptTime(entry.latest_check),
    releasedAt: receiptTime(entry.latest_release),
    deployedAt: receiptTime(entry.latest_deployment),
    cells: [],
    views: {
      state: [
        reference,
        stateCell,
        reasonCell(entry, state, now),
        checkCell(entry.latest_check),
        entry.monitoring === 'full' ? '' : monitoringLabels[entry.monitoring],
      ],
      delivery: [
        reference,
        releaseCell(entry),
        deploymentCell(entry),
        stateCell,
      ],
    },
  }
}

/** The row named with its organization, which tells apart what several organizations call the same. */
export function withOwner(row: RepositoryRow): RepositoryRow {
  const reference = repositoryReference(row.key)
  return {
    ...row,
    name: `${row.organization}/${row.name}`,
    views: {
      state: row.views.state.with(0, reference),
      delivery: row.views.delivery.with(0, reference),
    },
  }
}
