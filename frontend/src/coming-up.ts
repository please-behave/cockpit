import type {
  PolicyOutcome,
  PolicyReason,
  RepositoryOverviewEntry,
} from './api/client'
import { counted } from './line-breaks'
import { compareText, hintWindowDays } from './repository-health'
import { findingOutcomes } from './repository-state'
import { currentDay } from './time-zone'
import { setKey } from './unmet-sets'

/** How far ahead the overview looks for a requirement that starts or a waiver that ends, in days. */
export const comingUpDays = 90

const dayLength = 86_400_000

/** The words of an outcome that leaves a repository not ready for its next change. */
const unmetOutcomes = {
  ...findingOutcomes,
  no_evidence: 'no evidence',
} satisfies Partial<Record<PolicyOutcome, string>>

interface StartingSet {
  set: PolicyReason['set']
  version: string
}

/** A change of a repository's policy on one date. */
export interface NextChange {
  date: string
  /** The outcome of the change is met or waived. */
  ready: boolean
  requirementStarts: boolean
  /** The Rule Sets whose requirement starts; empty where the ledger names none. */
  starting: StartingSet[]
  /** A waived Rule Set of the current summary expires on the date of the change. */
  waiverEnds: boolean
  /** The waived Rule Sets that expire on the date of the change. */
  endingWaivers: string[]
  /** The Rule Sets the repository will not meet, waived ones left out. */
  unmet: PolicyReason[]
}

export function nextChange(
  entry: RepositoryOverviewEntry,
): NextChange | undefined {
  const next = entry.policy_next
  if (!next) {
    return undefined
  }
  const endingWaivers = (entry.policy?.reasons ?? [])
    .filter(
      ({ outcome, expires }) => outcome === 'waived' && expires === next.date,
    )
    .map(({ set }) => set.id)
  return {
    date: next.date,
    ready: next.outcome === 'met' || next.outcome === 'waived',
    requirementStarts: endingWaivers.length === 0,
    starting: [],
    waiverEnds: endingWaivers.length > 0,
    endingWaivers,
    unmet: next.reasons.filter(({ outcome }) => outcome !== 'waived'),
  }
}

/**
 * Every later change of a repository's policy, by date, where the ledger names them, else its next one.
 * A repository is ready for a date when it is for each Rule Set that changes on it.
 */
export function laterChanges(entry: RepositoryOverviewEntry): NextChange[] {
  const changes = entry.policy_changes
  if (!changes) {
    const next = nextChange(entry)
    return next ? [next] : []
  }
  return [...Map.groupBy(changes, ({ date }) => date)].map(([date, sets]) => {
    const starting = sets.filter(({ kind }) => kind === 'stage')
    const ending = sets.filter(({ kind }) => kind === 'waiver_end')
    const missed = sets.flatMap(({ set, outcome, ready }) =>
      ready || outcome === 'met'
        ? []
        : [[setKey(set), { set, outcome }] as const],
    )
    return {
      date,
      ready: sets.every(({ ready }) => ready),
      requirementStarts: starting.length > 0,
      starting: starting.map(({ set, minimum_version: version }) => ({
        set,
        version,
      })),
      waiverEnds: ending.length > 0,
      endingWaivers: ending.map(({ set }) => set.id),
      unmet: [...new Map(missed).values()],
    }
  })
}

/** Whether a calendar date lies from today through the last day of the window, in the time zone of the ledger. */
export function isComingUp(
  date: string,
  now: Date,
  window = comingUpDays,
): boolean {
  const days = (Date.parse(date) - Date.parse(currentDay(now))) / dayLength
  return days >= 0 && days <= window
}

/** The dates of the next 30 days on which a waiver ends for a repository that is not ready, one per repository, earliest first. */
export function unreadyWaiverEnds(
  entries: readonly RepositoryOverviewEntry[],
  now: Date,
): string[] {
  return entries
    .flatMap((entry) => {
      const change = nextChange(entry)
      return change?.waiverEnds &&
        !change.ready &&
        isComingUp(change.date, now, hintWindowDays)
        ? [change.date]
        : []
    })
    .sort(compareText)
}

/** What happens on a date: a requirement starts, a waiver ends, or both. */
export function changeKind({
  requirementStarts,
  waiverEnds,
}: {
  requirementStarts: boolean
  waiverEnds: boolean
}): string {
  if (requirementStarts && waiverEnds) {
    return 'Requirement starts and waiver ends'
  }
  return waiverEnds ? 'Waiver ends' : 'Requirement starts'
}

interface UnmetSet {
  id: string
  count: number
}

interface EndingWaiver {
  repository: string
  /** The waived Rule Sets that expire. */
  sets: string[]
}

export interface ComingUpDate {
  date: string
  requirementStarts: boolean
  /** The Rule Sets whose requirement starts, required of the most repositories first; empty where the ledger names none. */
  starting: StartingSet[]
  waiverEnds: boolean
  /** The repositories whose next change is the end of a waiver on the date, by name. */
  waivers: EndingWaiver[]
  ready: number
  notReady: number
  /** The unmet Rule Sets of the repositories that are not ready, most frequent first. */
  unmet: UnmetSet[]
}

/** Each Rule Set in one version once, the most frequent first. */
function mostFrequent(sets: readonly StartingSet[]): StartingSet[] {
  const groups = Map.groupBy(sets, ({ set, version }) =>
    JSON.stringify([setKey(set), version]),
  )
  return [...groups.values()]
    .sort(
      (left, right) =>
        right.length - left.length ||
        compareText(left[0]?.set.id ?? '', right[0]?.set.id ?? ''),
    )
    .flatMap(([first]) => first ?? [])
}

/** The dates of the window on which a change of a repository falls, earliest first. */
export function comingUp(
  entries: readonly RepositoryOverviewEntry[],
  now: Date,
): ComingUpDate[] {
  const dates = new Map<string, ComingUpDate>()
  const unmet = new Map<string, Map<string, number>>()
  const changes = entries.flatMap((entry) =>
    laterChanges(entry)
      .filter(({ date }) => isComingUp(date, now))
      .map((change) => ({ entry, change })),
  )
  for (const { entry, change } of changes) {
    const day = dates.get(change.date) ?? {
      date: change.date,
      requirementStarts: false,
      starting: [],
      waiverEnds: false,
      waivers: [],
      ready: 0,
      notReady: 0,
      unmet: [],
    }
    day.requirementStarts ||= change.requirementStarts
    day.starting.push(...change.starting)
    if (change.waiverEnds) {
      day.waiverEnds = true
      day.waivers.push({
        repository: entry.repository,
        sets: change.endingWaivers,
      })
    }
    if (change.ready) {
      day.ready += 1
    } else {
      day.notReady += 1
      const sets = unmet.get(change.date) ?? new Map<string, number>()
      for (const { set } of change.unmet) {
        sets.set(set.id, (sets.get(set.id) ?? 0) + 1)
      }
      unmet.set(change.date, sets)
    }
    dates.set(change.date, day)
  }
  return [...dates.values()]
    .map((day) => ({
      ...day,
      starting: mostFrequent(day.starting),
      waivers: day.waivers.sort((left, right) =>
        compareText(left.repository, right.repository),
      ),
      unmet: [...(unmet.get(day.date) ?? new Map<string, number>())]
        .map(([id, count]) => ({ id, count }))
        .sort(
          (left, right) =>
            right.count - left.count || compareText(left.id, right.id),
        ),
    }))
    .sort((left, right) => compareText(left.date, right.date))
}

/** What a repository does not meet at its next change, such as "security not adopted and 1 more"; undefined when it is ready. */
export function changeShortfall(change: NextChange): string | undefined {
  const [first, ...more] = change.unmet
  if (change.ready || first === undefined) {
    return undefined
  }
  const words = unmetOutcomes[first.outcome as keyof typeof unmetOutcomes]
  const text = `${first.set.id} ${words ?? first.outcome}`
  return more.length > 0 ? `${text} and ${counted(more.length, 'more')}` : text
}

/** The sentence of a repository's next change after its date, such as ": security not adopted and 1 more". */
export function changeOutcome(change: NextChange): string {
  return `: ${changeShortfall(change) ?? 'ready'}`
}
