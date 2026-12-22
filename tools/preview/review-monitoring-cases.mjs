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
    'Verdict Exempt for the ignored setting with its reason, and the monitoring line with who set it and when and the Change monitoring button',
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
    'Verdict Not checked for a repository that never reported a CI run, and the monitoring line of a viewer who does not administer it',
  ],
  [
    'Repository (archived)',
    repositoryPage(reviewTargets.repositoryArchived),
    'pb-repository',
    monitoringEntries,
    'Archived badge next to the heading and a verdict without a state',
  ],
]
