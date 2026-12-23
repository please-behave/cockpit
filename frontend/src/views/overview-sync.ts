import type { RepositoryOverviewEntry } from '../api/client'
import { compareText } from '../repository-health'
import { organizationOf } from '../scope'

/** The notice names at most this many organizations. */
export const staleShown = 3

const newest = (entries: readonly RepositoryOverviewEntry[]) =>
  entries
    .flatMap(({ heartbeat_completed_at: at }) => (at === null ? [] : [at]))
    .toSorted()
    .at(-1)

/**
 * The organizations whose newest synchronization is stale. The ledger applies its threshold to each
 * entry and reports a stale one as unknown; an organization is stale when all its entries are and no
 * synchronization as old as its newest still counts as fresh elsewhere.
 */
export function staleOrganizations(
  entries: readonly RepositoryOverviewEntry[],
  all: readonly RepositoryOverviewEntry[],
) {
  const oldestFresh = all
    .flatMap(({ state, archived, heartbeat_completed_at: at }) =>
      state === 'unknown' || archived || at === null ? [] : [at],
    )
    .toSorted()[0]
  const organizations = Map.groupBy(entries, organizationOf)
  return [...organizations]
    .flatMap(([organization, members]) => {
      const completed = newest(members)
      const stale =
        members.every(({ state }) => state === 'unknown') &&
        (completed === undefined ||
          oldestFresh === undefined ||
          completed < oldestFresh)
      return stale ? [{ organization, completed }] : []
    })
    .toSorted(
      (a, b) =>
        compareText(a.completed ?? '', b.completed ?? '') ||
        compareText(a.organization, b.organization),
    )
}
