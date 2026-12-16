import type { RepositoryOverviewEntry } from '../api/client'
import { policiesPath, repositoryOwner } from './router'

/** An owner's policies page is linked where a policy applies or the viewer administers the owner. */
function linksPolicies(entry: RepositoryOverviewEntry) {
  return Boolean(
    entry.policy || entry.policy_next || entry.viewer_administers_owner,
  )
}

/** The policies page paths to link, keyed to the host of their owner, from every overview entry. */
export function linkedPolicyPaths(entries: readonly RepositoryOverviewEntry[]) {
  const paths = new Map<string, string>()
  for (const entry of entries) {
    const owner = repositoryOwner(entry.repository, entry.platform)
    if (owner && linksPolicies(entry)) {
      paths.set(policiesPath(owner), owner.host)
    }
  }
  return paths
}

/** The link of the Policy section of one repository, undefined where the owner's page is not linked. */
export function repositoryPoliciesLink(
  entries: readonly RepositoryOverviewEntry[],
  repository: string,
  platform: string | null,
) {
  const owner = repositoryOwner(repository, platform)
  const href = owner ? policiesPath(owner) : undefined
  if (!(owner && href && linkedPolicyPaths(entries).has(href))) {
    return
  }
  return { href, label: `Policies of ${owner.owner}` }
}
