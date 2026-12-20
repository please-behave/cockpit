import { repositoryOverview } from './repositories.mjs'

/**
 * The repositories the ledger reports on for the scopes of the overview, all, mine and an owner:
 * exactly those of the repository overview, so that today's day of a report agrees with it. Those
 * archived today count only with `include_archived=true`.
 */
const entries = {
  false: repositoryOverview.repositories.filter((entry) => !entry.archived),
  true: repositoryOverview.repositories,
}
export const overviewEntries = (archived) => entries[archived]
const ownRepositories = (archived) =>
  new Set(
    overviewEntries(archived)
      .filter((entry) =>
        ['push', 'maintain', 'admin'].includes(entry.viewer_permission),
      )
      .map((entry) => entry.repository),
  )
const own = { false: ownRepositories(false), true: ownRepositories(true) }
/** The viewer's own repositories: at least push access, as the cockpit's `mine` filter reads it. */
export const mineRepositories = (archived) => own[archived]
export const ownerRepositories = ({ platform, host, owner }, archived) =>
  overviewEntries(archived)
    .filter(
      (entry) =>
        entry.platform === platform &&
        entry.repository.startsWith(`${host}/${owner}/`),
    )
    .map((entry) => entry.repository)
