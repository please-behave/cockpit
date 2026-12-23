import { html } from 'lit'
import type { Deployment } from '../api/client'
import { ownerName, shortName } from '../components/pb-short-name'
import { counted } from '../line-breaks'
import { scoped } from '../scope'
import { repositoryPath, routePatterns } from './router'
import { statementPath } from './statement-scope'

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

/** The statement for the scope of a tab, or its choice of repositories when the address names none. */
export const statementLink = () =>
  html`<a data-route class="export" href=${scoped(statementPath())}>Statement for a period</a>`

/** The checkpoints of Git hooks on the developer's machine. */
export const localCheckpoints = new Set([
  'pre-commit',
  'commit-msg',
  'pre-push',
])

/** The checkpoint whose run the requirements of a repository rest on. */
export const ciCheckpoint = 'check'

/** How many targets a release names before it counts the rest. */
const namedTargets = 3

/** The targets that run something, naming three in order and counting the rest. */
export function targetNames(entries: Deployment[]) {
  const names = [...new Set(entries.map(({ target }) => target.name))].sort(
    (a, b) => a.localeCompare(b),
  )
  const named = names.slice(0, namedTargets).join(', ')
  const rest = names.length - namedTargets
  return rest > 0
    ? `${named} and ${counted(rest, rest === 1 ? 'more target' : 'more targets')}`
    : named
}
