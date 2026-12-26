import { repositoryPage, reviewTargets } from './fixtures.mjs'

export const monitoringEntries = '#verdict, #facts'

/** @type {[string, string, string, string, string][]} */
export const monitoringCases = [
  [
    'Repository (lenient)',
    repositoryPage(reviewTargets.repositoryLenient),
    'pb-repository',
    monitoringEntries,
    'Verdict Not checked for a lenient repository whose list is out of date, which Lenient does not excuse, and the monitoring line with its reason, who set it and when and the Change monitoring button',
  ],
  [
    'Repository (exception)',
    repositoryPage(reviewTargets.repositoryException),
    'pb-repository',
    monitoringEntries,
    'Verdict In order for a lenient repository whose latest commit is unchecked, saying that this is no finding, and the monitoring line with who set the monitoring and when',
  ],
  [
    'Repository (ignored)',
    repositoryPage(reviewTargets.repositoryIgnored),
    'pb-repository',
    monitoringEntries,
    'Verdict Exempt that says the repository would be Not checked without the exemption, and the monitoring line with the reason, who set it and when',
  ],
  [
    'Repository (ignored, to fix)',
    repositoryPage(reviewTargets.repositoryIgnoredToFix),
    'pb-repository',
    monitoringEntries,
    'Verdict Exempt that says the repository would be To fix without the exemption, with the count of the unmet requirements',
  ],
  [
    'Repository (ignored, in order)',
    repositoryPage(reviewTargets.repositoryIgnoredInOrder),
    'pb-repository',
    monitoringEntries,
    'Verdict Exempt that says the repository would be In order without the exemption',
  ],
  [
    'Repository (pending)',
    repositoryPage(reviewTargets.repositoryPending),
    'pb-repository',
    monitoringEntries,
    'Verdict In order while the latest commit is within its grace period',
  ],
  [
    'Repository (never integrated)',
    repositoryPage(reviewTargets.repositoryNeverIntegrated),
    'pb-repository',
    monitoringEntries,
    'Verdict Not checked for a repository that never reported a CI run, the monitoring line of a viewer who does not administer it, the next steps, and one line each for the empty parts of Checks and Delivery',
  ],
  [
    'Repository (never set up, local run)',
    repositoryPage(reviewTargets.repositoryHooksOnly),
    'pb-repository',
    monitoringEntries,
    'The next steps of a repository without a CI run whose local run stays visible under Checks, with one line for the empty parts',
  ],
  [
    'Repository (archived)',
    repositoryPage(reviewTargets.repositoryArchived),
    'pb-repository',
    monitoringEntries,
    'Archived badge next to the heading and a verdict without a state',
  ],
  [
    'Repository (deleted)',
    repositoryPage(reviewTargets.repositoryDeleted),
    'pb-repository',
    monitoringEntries,
    'Deleted badge with its explanation and since when, in place of the verdict',
  ],
  [
    'Repository (unverified)',
    repositoryPage(reviewTargets.repositoryUnknown),
    'pb-repository',
    monitoringEntries,
    'Unverified badge with its explanation, in place of the verdict',
  ],
]
