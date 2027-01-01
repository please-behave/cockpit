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

function requirementSentence(entry: RepositoryOverviewEntry): string {
  // The ledger gives this reason only where a required Rule Set is not met.
  const [first, ...more] = findings(entry) as [PolicyReason, ...PolicyReason[]]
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

function uncheckedSentence(entry: RepositoryOverviewEntry, now: Date): string {
  const waited = relativeTime(
    new Date(now.getTime() - (entry.pending_age_seconds ?? 0) * 1000),
    now,
    true,
  )
  return `Latest commit not checked for ${waited}${newerCommits(entry)}`
}

function withNote(text: string, note: string | null) {
  return note ? `${text}: ${note}` : text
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

/** The one sentence of each reason. */
const sentences: Record<
  StateReason,
  (entry: RepositoryOverviewEntry, now: Date) => string
> = {
  ignored: ({ monitoring_note }) => withNote('Ignored', monitoring_note),
  requirement: requirementSentence,
  'ci-failed': () => 'The latest CI run failed',
  'ci-error': () => 'The latest CI run ended with an error',
  never: () => 'Never set up',
  'no-commit': () => 'No commit observed yet',
  'not-synced': () => 'The repository list is out of date',
  unchecked: uncheckedSentence,
}

/**
 * The state of a repository as the ledger determines it, under its own monitoring mode or another one
 * (why:DEC-0083). One that is set aside has none.
 */
export function repositoryState(
  entry: RepositoryOverviewEntry,
  now = new Date(),
  mode = entry.monitoring,
): StateVerdict | undefined {
  const condition = entry.conditions?.[mode]
  if (setAside(entry) !== undefined || condition === undefined) {
    return undefined
  }
  const state = condition.state.replace('_', '-') as RepositoryState
  if (condition.reason === null) {
    return { state }
  }
  const reason = condition.reason.replace('_', '-') as StateReason
  const sentence = sentences[reason](entry, now)
  return condition.since
    ? { state, reason, sentence, since: condition.since }
    : { state, reason, sentence }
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
