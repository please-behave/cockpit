import type {
  PolicyOutcome,
  PolicyReason,
  RepositoryOverviewEntry,
} from './api/client'
import { relativeTime } from './relative-time'
import { counted } from './line-breaks'

/** The four states of a repository, in the order of their rank; only Ignored monitoring is Exempt. */
export const repositoryStates = [
  'to-fix',
  'not-checked',
  'in-order',
  'exempt',
] as const

export type RepositoryState = (typeof repositoryStates)[number]

/** The states the overview counts, in the order of its numbers; it leaves out the ignored repositories. */
export const countedStates = [
  'in-order',
  'to-fix',
  'not-checked',
] as const satisfies readonly RepositoryState[]

export type CountedState = (typeof countedStates)[number]

export const repositoryStateLabels = {
  'to-fix': 'To fix',
  'not-checked': 'Not checked',
  'in-order': 'In order',
  exempt: 'Exempt',
} satisfies Record<RepositoryState, string>

/** The reason of each state other than In order, keyed as in the address. */
export const reasonStates = {
  ignored: 'exempt',
  requirement: 'to-fix',
  'ci-failed': 'to-fix',
  'ci-error': 'to-fix',
  never: 'not-checked',
  'no-commit': 'not-checked',
  'not-synced': 'not-checked',
  unchecked: 'not-checked',
} as const satisfies Record<string, Exclude<RepositoryState, 'in-order'>>

export type StateReason = keyof typeof reasonStates

export const reasonLabels = {
  ignored: 'Ignored',
  requirement: 'Requirement not met',
  'ci-failed': 'CI run failed',
  'ci-error': 'CI run ended with an error',
  never: 'Never set up',
  'no-commit': 'No commit observed',
  'not-synced': 'List out of date',
  unchecked: 'Latest commit not checked',
} satisfies Record<StateReason, string>

export interface StateVerdict {
  state: RepositoryState
  reason?: StateReason
  /** One sentence for every state other than In order. */
  sentence?: string
  /** Since when the state holds, where the overview carries it. */
  since?: string
}

/** The outcomes of a requirement in force that make a repository To fix, in the words of the cockpit. */
export const findingOutcomes = {
  missing: 'not adopted',
  outdated: 'version too old',
  failing: 'not passed in full',
} satisfies Partial<Record<PolicyOutcome, string>>

type FindingOutcome = keyof typeof findingOutcomes

function isFinding(outcome: PolicyOutcome): outcome is FindingOutcome {
  return Object.hasOwn(findingOutcomes, outcome)
}

/** The required Rule Sets that a repository does not meet, which make it To fix. */
export const findings = (entry: RepositoryOverviewEntry): PolicyReason[] =>
  (entry.policy?.reasons ?? []).filter(({ outcome }) => isFinding(outcome))

function requirementSentence(
  entry: RepositoryOverviewEntry,
): string | undefined {
  const [first, ...more] = findings(entry)
  if (first === undefined) {
    return undefined
  }
  const text = `${first.set.id}: ${findingOutcomes[first.outcome as FindingOutcome]}`
  return more.length > 0 ? `${text} and ${counted(more.length, 'more')}` : text
}

/** Every Rule Set the repository does not meet, those with the same outcome together, such as "security, license: version too old; release: not adopted". */
export function unmetSentence(entry: RepositoryOverviewEntry): string {
  const outcomes = Map.groupBy(
    findings(entry),
    ({ outcome }) => outcome as FindingOutcome,
  )
  return [...outcomes]
    .map(
      ([outcome, reasons]) =>
        `${reasons.map(({ set }) => set.id).join(', ')}: ${findingOutcomes[outcome]}`,
    )
    .join('; ')
}

/** The oldest time first, an unknown one last. */
export function compareSince(left?: string, right?: string): number {
  if (left && right) {
    return Date.parse(left) - Date.parse(right)
  }
  return Number(Boolean(right)) - Number(Boolean(left))
}

/** The sampled heads since the last CI run beside the latest commit, a lower bound. */
function newerCommits({
  observed_heads_since_evidence: seen,
}: RepositoryOverviewEntry) {
  return seen > 1 ? ` (at least ${counted(seen, 'newer commits')})` : ''
}

function withNote(text: string, note: string | null) {
  return note ? `${text}: ${note}` : text
}

function verdict(
  state: RepositoryState,
  reason: StateReason,
  sentence: string,
  since?: string | null,
): StateVerdict {
  return since
    ? { state, reason, sentence, since }
    : { state, reason, sentence }
}

/** The repositories that take part in no state, count or policy, each hidden in the list until asked for. */
export const asideKinds = ['archived', 'deleted', 'unverified'] as const

export type AsideKind = (typeof asideKinds)[number]

/** Why a repository takes part in no state, count or policy; a deleted one counts as deleted, also when it was archived. */
export function setAside(
  entry: RepositoryOverviewEntry,
): AsideKind | undefined {
  if (entry.deleted_at !== undefined) {
    return 'deleted'
  }
  if (entry.unverified) {
    return 'unverified'
  }
  return entry.archived ? 'archived' : undefined
}

/** The state of a repository, first match wins; one that is set aside has none. */
export function repositoryState(
  entry: RepositoryOverviewEntry,
  now = new Date(),
): StateVerdict | undefined {
  if (setAside(entry) !== undefined) {
    return undefined
  }
  const { since } = entry
  if (entry.monitoring === 'ignored') {
    return verdict(
      'exempt',
      'ignored',
      withNote('Ignored', entry.monitoring_note),
    )
  }
  const requirement = requirementSentence(entry)
  if (requirement !== undefined) {
    return verdict(
      'to-fix',
      'requirement',
      requirement,
      entry.policy?.unmet_since,
    )
  }
  if (entry.latest_check?.overall === 'FAIL') {
    return verdict('to-fix', 'ci-failed', 'The latest CI run failed', since)
  }
  if (entry.latest_check?.overall === 'ERROR') {
    return verdict(
      'to-fix',
      'ci-error',
      'The latest CI run ended with an error',
      since,
    )
  }
  if (entry.state === 'never_integrated') {
    return verdict('not-checked', 'never', 'Never set up', since)
  }
  if (entry.state === 'unknown') {
    return entry.head === null
      ? verdict('not-checked', 'no-commit', 'No commit observed yet', since)
      : verdict(
          'not-checked',
          'not-synced',
          'The repository list is out of date',
          since,
        )
  }
  if (entry.state === 'overdue') {
    if (entry.monitoring === 'lenient') {
      return { state: 'in-order' }
    }
    const waited = relativeTime(
      new Date(now.getTime() - (entry.pending_age_seconds ?? 0) * 1000),
      now,
      true,
    )
    return verdict(
      'not-checked',
      'unchecked',
      `Latest commit not checked for ${waited}${newerCommits(entry)}`,
      since,
    )
  }
  return { state: 'in-order' }
}

export function stateRank(state: RepositoryState): number {
  return repositoryStates.indexOf(state)
}

/** The number of repositories in each state; together they are the repositories that are not set aside. */
export function stateCounts(
  entries: readonly RepositoryOverviewEntry[],
): Record<RepositoryState, number> {
  const counts = Object.fromEntries(
    repositoryStates.map((state) => [state, 0]),
  ) as Record<RepositoryState, number>
  for (const entry of entries) {
    const state = repositoryState(entry)?.state
    if (state !== undefined) {
      counts[state] += 1
    }
  }
  return counts
}
