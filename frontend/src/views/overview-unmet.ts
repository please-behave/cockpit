import { html } from 'lit'
import type { PolicyOutcome, RepositoryOverviewEntry } from '../api/client'
import type { RankedItem } from '../charts'
import type { RankingHeadings } from '../components/pb-ranked-bars'
import '../components/pb-ranked-bars'
import '../components/pb-widget'
import { counted } from '../line-breaks'
import { setKey, unmetReasons } from '../unmet-sets'
import { outcomeLabels } from './repository-history'
import { repositoryListPath, ruleSetPath } from './router'

/** Every repository that is not ignored is in one of these states, so the list holds what was counted. */
const listedStates = ['to-fix', 'not-checked', 'in-order'] as const

export const unmetHeadings: RankingHeadings = {
  label: 'Rule Set',
  value: 'Repositories',
  note: 'Reason',
}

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
      .map(([outcome, total]) => counted(total, outcomeLabels[outcome][0]))
      .join(', '),
  }))
}

export function mostNotMet(items: readonly RankedItem[]) {
  return html`<pb-widget id="most-not-met" heading="Most often not met" fill>
    <pb-ranked-bars heading="Which requirement do the most repositories not meet?" .items=${items}
      .headings=${unmetHeadings} noun="Rule Sets"></pb-ranked-bars>
  </pb-widget>`
}
