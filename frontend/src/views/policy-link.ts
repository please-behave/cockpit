import type { RepositoryOverviewEntry } from '../api/client'
import { policiesPath, repositoryOwner } from './router'

/** An owner's policies page is linked where a policy applies or the viewer administers the owner. */
function linksPolicies(entry: RepositoryOverviewEntry) {
  return Boolean(
    entry.policy || entry.policy_next || entry.viewer_administers_owner,
  )
}

/** The owners whose policies page is linked, each named in full, from every overview entry. */
function linkedOwners(entries: readonly RepositoryOverviewEntry[]) {
  const owners = new Set<string>()
  for (const entry of entries) {
    const owner = repositoryOwner(entry.repository, entry.platform)
    if (owner && linksPolicies(entry)) {
      owners.add(policiesPath(owner, true))
    }
  }
  return owners
}

/** The link of the Policy section of one repository, undefined where the owner's page is not linked. */
export function repositoryPoliciesLink(
  entries: readonly RepositoryOverviewEntry[],
  repository: string,
  platform: string | null,
) {
  const owner = repositoryOwner(repository, platform)
  if (!(owner && linkedOwners(entries).has(policiesPath(owner, true)))) {
    return
  }
  return { href: policiesPath(owner), label: `Policies of ${owner.owner}` }
}

/** The policies link of the one owner of several repositories, undefined when they have several. */
export function soleOwnerPoliciesLink(
  entries: readonly RepositoryOverviewEntry[],
  repositories: readonly RepositoryOverviewEntry[],
) {
  const links = repositories.map((entry) =>
    repositoryPoliciesLink(entries, entry.repository, entry.platform),
  )
  return links.every((link) => link?.href === links[0]?.href)
    ? links[0]
    : undefined
}
