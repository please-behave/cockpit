import { reviewTargets } from './fixtures.mjs'

const tableRows = 'tbody > tr:has(td)'

/** @type {[string, string, string, string, string][]} */
export const policyCases = [
  ...Object.entries({
    Policies: reviewTargets.policies,
    'Policies (viewer)': reviewTargets.policiesViewer,
    'Policies (empty)': reviewTargets.policiesEmpty,
  }).map(([name, path]) => [
    name,
    path,
    'pb-policies',
    path === reviewTargets.policiesEmpty
      ? 'section > p'
      : `.entries > li, ${tableRows}`,
    'Active policy bindings, assignment and class rows of the compliance summary, and binding history',
  ]),
  [
    'Policies (ten assignments)',
    reviewTargets.policiesLarge,
    'pb-policies',
    tableRows,
    'A bound policy with ten assignments, long Rule Set names and readiness counts for the next stage',
  ],
  [
    'Repository (waived)',
    `/repositories/detail${reviewTargets.repositoryWaived}`,
    'pb-repository',
    tableRows,
    'Required Rule Sets and table rows of a repository with an expired and two waived sets, each waiver with its reason, expiry and readiness for the expiry',
  ],
  [
    'Repository (policy hint)',
    `/repositories/detail${reviewTargets.repositoryWaiverSoon}`,
    'pb-repository',
    tableRows,
    'Health explanation with the hint at a waiver expiring within 30 days',
  ],
  [
    'Repositories (assignment)',
    reviewTargets.repositoryAssignment,
    'pb-repositories',
    tableRows,
    'Repository rows of one assignment with one outcome',
  ],
]
