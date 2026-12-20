import { ownerName, shortName } from '../components/pb-short-name'
import { repositoryPath, routePatterns } from './router'

/** The crumbs above every evidence page of a repository: the repository list, its organization and itself. */
export function repositoryCrumbs(repository: string) {
  const organization = ownerName(repository)
  return [
    { label: 'Repositories', href: routePatterns.repositories },
    {
      label: organization,
      href: `${routePatterns.repositories}?${new URLSearchParams({ org: organization })}`,
    },
    { label: shortName(repository), href: repositoryPath(repository) },
  ]
}

/** The checkpoints of Git hooks on the developer's machine. */
export const localCheckpoints = new Set([
  'pre-commit',
  'commit-msg',
  'pre-push',
])

/** The checkpoint whose run the requirements of a repository rest on. */
export const ciCheckpoint = 'check'
