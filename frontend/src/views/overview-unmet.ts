import { html, nothing } from 'lit'
import type { PolicyOutcome, RepositoryOverviewEntry } from '../api/client'
import type { RankedItem } from '../charts'
import '../components/pb-ranked-bars'
import '../components/pb-widget'
import { setKey, unmetReasons } from '../unmet-sets'
import { outcomeLabels } from './repository-history'
import { repositoryListPath, ruleSetPath } from './router'

/** The block draws at most this many Rule Sets; its table holds all of them. */
const drawn = 5

/** Every repository that is not ignored is in one of these states, so the list holds what was counted. */
const listedStates = ['to-fix', 'not-checked', 'in-order'] as const

const title = 'Which requirement do the most repositories not meet?'

/** One item per required Rule Set that at least one repository does not meet today. */
export function unmetItems(
  entries: readonly RepositoryOverviewEntry[],
): RankedItem[] {
  const sets = new Map<
    string,
    {
      set: Parameters<typeof ruleSetPath>[0]
      count: number
      outcomes: Map<PolicyOutcome, number>
    }
  >()
  for (const entry of entries) {
    for (const { set, outcome } of unmetReasons(entry)) {
      const key = setKey(set)
      const found = sets.get(key) ?? { set, count: 0, outcomes: new Map() }
      found.count += 1
      found.outcomes.set(outcome, (found.outcomes.get(outcome) ?? 0) + 1)
      sets.set(key, found)
    }
  }
  return [...sets].map(([key, { set, count, outcomes }]) => ({
    key,
    label: set.id,
    href: ruleSetPath(set),
    value: count,
    valueHref: repositoryListPath({ s: listedStates, unmet: key }),
    note: [...outcomes]
      .sort(([, a], [, b]) => b - a)
      .map(([outcome, total]) => `${total} ${outcomeLabels[outcome][0]}`)
      .join(' · '),
  }))
}

export function mostNotMet(items: readonly RankedItem[]) {
  if (items.length === 0) {
    return nothing
  }
  return html`<pb-widget id="most-not-met" heading="Most often not met">
    <pb-ranked-bars hide-heading .heading=${title} .items=${items}
      label-heading="Rule Set" value-heading="Repositories" .limit=${drawn}></pb-ranked-bars>
  </pb-widget>`
}
