import { html } from 'lit'
import type { ReleaseVerdict } from '../api/client'

export type VerdictState = ReleaseVerdict['state']

/** The verdicts in the order of attention: not in full first, evidenced in full last. */
export const verdictStates: readonly VerdictState[] = [
  'not_full',
  'not_knowable',
  'full',
]

/** The words of a release verdict in lists, the same in every list and in the statement. */
export const verdictLabels: Record<VerdictState, string> = {
  full: 'Evidenced in full',
  not_full: 'Not in full',
  not_knowable: 'Not knowable',
}

/** The verdict of a release in a list cell; not knowable looks different from a judged release. */
export function verdictCell({ state }: ReleaseVerdict) {
  return state === 'not_knowable'
    ? html`<span class="muted">${verdictLabels[state]}</span>`
    : verdictLabels[state]
}

/** How many of the verdicts are in each state. */
export function verdictCounts(
  verdicts: readonly ReleaseVerdict[],
): Record<VerdictState, number> {
  const counts = { full: 0, not_full: 0, not_knowable: 0 }
  for (const { state } of verdicts) {
    counts[state] += 1
  }
  return counts
}

/** The verdicts an address selects through the parameter verdict; any other value counts as absent. */
export function selectedVerdicts(search: string): VerdictState[] {
  return new URLSearchParams(search)
    .getAll('verdict')
    .filter((value): value is VerdictState =>
      Object.hasOwn(verdictLabels, value),
    )
}
