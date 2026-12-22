import {
  dashboardOverviews,
  organizationOverviews,
  repositoryOverview,
} from './repositories.mjs'

const overviews = { ...dashboardOverviews, ...organizationOverviews }

/** Whether a `preview` value names a variant of the Overview's repository overview. */
export const isOverviewVariant = (preview) =>
  Object.hasOwn(overviews, preview ?? '')

/** The overview a `preview` variant of the Overview stands for, the base overview for any other value. */
export const variantOverview = (preview) =>
  isOverviewVariant(preview) ? overviews[preview] : repositoryOverview

const cache = new Map()
function cached(key, compute) {
  if (!cache.has(key)) {
    cache.set(key, compute())
  }
  return cache.get(key)
}

/**
 * The repositories the ledger reports on for the scopes of the overview, all, mine and an owner:
 * exactly those of the overview the page shows, so that today's day of a report agrees with it.
 * Those archived today count only with `include_archived=true`.
 */
export const overviewEntries = (archived, preview) =>
  cached(`entries ${archived} ${preview}`, () =>
    variantOverview(preview).repositories.filter(
      (entry) => archived || !entry.archived,
    ),
  )

/** The viewer's own repositories: at least push access, as the cockpit's `mine` filter reads it. */
export const mineRepositories = (archived, preview) =>
  cached(
    `mine ${archived} ${preview}`,
    () =>
      new Set(
        overviewEntries(archived, preview)
          .filter((entry) =>
            ['push', 'maintain', 'admin'].includes(entry.viewer_permission),
          )
          .map((entry) => entry.repository),
      ),
  )

export const ownerRepositories = (
  { platform, host, owner },
  archived,
  preview,
) =>
  overviewEntries(archived, preview)
    .filter(
      (entry) =>
        entry.platform === platform &&
        entry.repository.startsWith(`${host}/${owner}/`),
    )
    .map((entry) => entry.repository)

/** The overview entries of a variant by repository, archived ones included, for what a day records today. */
export const entriesByRepository = (preview) =>
  cached(
    `map ${preview}`,
    () =>
      new Map(
        variantOverview(preview).repositories.map((entry) => [
          entry.repository,
          entry,
        ]),
      ),
  )
