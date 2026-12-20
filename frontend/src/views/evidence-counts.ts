import { deployments, releases, repositoryOverview } from '../api/client'
import { repositoryInScope } from '../scope'

/** How many entries the tabs Releases and Deployments hold for the scope of the address, before any filter. */
export interface EvidenceCounts {
  releases: number
  deployments: number
}

/** Reads the counts of the tabs; the responses come from the cache that the tabs read through. */
export async function evidenceCounts(
  signal: AbortSignal,
): Promise<EvidenceCounts> {
  const [overview, latest, current] = await Promise.all([
    repositoryOverview(signal),
    releases(null, signal),
    deployments(signal),
  ])
  const included = repositoryInScope(overview.repositories)
  return {
    releases: latest.filter(({ repository }) => included(repository)).length,
    deployments: current.filter(({ repository }) => included(repository))
      .length,
  }
}
