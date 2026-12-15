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
    'Repositories (assignment)',
    reviewTargets.repositoryAssignment,
    'pb-repositories',
    tableRows,
    'Repository rows of one assignment with one outcome',
  ],
]
