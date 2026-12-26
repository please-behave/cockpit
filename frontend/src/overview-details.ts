import type { RepositoryOverviewEntry } from './api/client'
import type { ReadState } from './keyed-read'

/**
 * Whether the ledger can state later changes and head verdicts, which it is then asked for apart from
 * the page; an older one is not asked. It shows by a field that every entry of a newer ledger carries.
 */
export const offersDetails = (entries: readonly RepositoryOverviewEntry[]) =>
  entries.some(({ properties_coverage: coverage }) => coverage !== undefined)

/** Tells entries apart: a deleted repository whose name leads to another one shares its name with that one. */
export const entryKey = ({
  repository,
  repository_id: identity,
}: Pick<RepositoryOverviewEntry, 'repository' | 'repository_id'>) =>
  identity === undefined ? repository : `${repository}#${identity}`

/** The entries with the later changes and the head verdicts of a read made apart, once it is there. */
export function withDetails(
  entries: readonly RepositoryOverviewEntry[],
  details: ReadState<readonly RepositoryOverviewEntry[]>,
): readonly RepositoryOverviewEntry[] {
  if (details.kind !== 'loaded') {
    return entries
  }
  const read = new Map(
    details.value.map((entry) => [entryKey(entry), entry] as const),
  )
  return entries.map((entry) => {
    const found = read.get(entryKey(entry))
    const verdict =
      found?.head?.commit === entry.head?.commit
        ? found?.head?.verdict
        : undefined
    return {
      ...entry,
      ...(found?.policy_changes && { policy_changes: found.policy_changes }),
      head: entry.head && { ...entry.head, ...(verdict && { verdict }) },
    }
  })
}
