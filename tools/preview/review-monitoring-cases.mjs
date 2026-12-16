import { reviewTargets } from './fixtures.mjs'

export const monitoringEntries = '[aria-labelledby="monitoring"] pb-fact-chip'

/** @type {[string, string, string, string, string][]} */
export const monitoringCases = [
  [
    'Repository (lenient)',
    `/repositories/detail${reviewTargets.repositoryLenient}`,
    'pb-repository',
    monitoringEntries,
    'Health, Evidence, Policy and Monitoring chips with the lenient setting; its note, who set it and when are in the Monitoring popup',
  ],
  [
    'Repository (exception)',
    `/repositories/detail${reviewTargets.repositoryException}`,
    'pb-repository',
    monitoringEntries,
    'Health, Evidence, Policy and Monitoring chips with the suppressed overdue finding stated next to them',
  ],
  [
    'Repository (ignored)',
    `/repositories/detail${reviewTargets.repositoryIgnored}`,
    'pb-repository',
    monitoringEntries,
    'Health, Evidence, Policy and Monitoring chips with the ignored setting; its note, who set it and when are in the Monitoring popup',
  ],
  [
    'Repository (pending)',
    `/repositories/detail${reviewTargets.repositoryPending}`,
    'pb-repository',
    monitoringEntries,
    'Health, Evidence, Policy and Monitoring chips with the pending evidence state',
  ],
  [
    'Repository (never integrated)',
    `/repositories/detail${reviewTargets.repositoryNeverIntegrated}`,
    'pb-repository',
    monitoringEntries,
    'Health, Evidence, Policy and Monitoring chips with the never integrated evidence state',
  ],
  [
    'Repository (archived)',
    `/repositories/detail${reviewTargets.repositoryArchived}`,
    'pb-repository',
    monitoringEntries,
    'Archived chip next to the heading and the four chips',
  ],
]
