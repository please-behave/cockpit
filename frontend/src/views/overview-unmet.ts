import { html } from 'lit'
import type { PolicyOutcome, RepositoryOverviewEntry } from '../api/client'
import { rankItems, type RankedItem } from '../charts'
import {
  type RankingHeadings,
  shownColumns,
} from '../components/pb-ranked-bars'
import '../components/pb-ranked-bars'
import '../components/pb-widget'
import { counted } from '../line-breaks'
import { listButton, tableHeight, tileFrame } from '../tile-height'
import { closedRows, type ColumnTile } from '../tile-layout'
import { setKey, unmetReasons } from '../unmet-sets'
import { notMetPath, repositoryListPath } from './router'

/** Every repository that is not ignored is in one of these states, so the list holds what was counted. */
const listedStates = ['to-fix', 'not-checked', 'in-order'] as const

/** Short words after a count, for the outcomes that leave a requirement not met. */
const shortReasons: Partial<Record<PolicyOutcome, string>> = {
  outdated: 'too old',
  failing: 'not passed',
  missing: 'not adopted',
  no_evidence: 'no CI run',
}

const unmetHeadings: RankingHeadings = {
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
      set: Parameters<typeof notMetPath>[0]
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
    href: notMetPath(set),
    value: count,
    valueHref: repositoryListPath({ s: listedStates, unmet: key }),
    note: [...outcomes]
      .sort(([, a], [, b]) => b - a)
      .map(([outcome, total]) =>
        counted(total, shortReasons[outcome] ?? outcome),
      )
      .join(', '),
  }))
}

/** Its height counts the closed list, which the ranking opens by itself. */
export function mostNotMet(items: readonly RankedItem[]): ColumnTile {
  const shown = rankItems(items).slice(0, closedRows(items.length))
  const height =
    tileFrame.plain +
    tableHeight(
      shownColumns(shown, unmetHeadings),
      shown.map(({ key, label, note }) => ({
        key,
        cells: [html`<a>${label}</a>`, '', note ?? ''],
      })),
    ) +
    (items.length > shown.length ? listButton : 0)
  const content = html`<pb-widget fill id="most-not-met" heading="Most often not met">
    <pb-ranked-bars heading="Which requirement do the most repositories not meet?" .items=${items}
      .headings=${unmetHeadings} noun="Rule Sets"></pb-ranked-bars>
  </pb-widget>`
  return { id: 'most-not-met', height, content }
}
