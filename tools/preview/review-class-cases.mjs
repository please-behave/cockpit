import { policySource } from './fixtures.mjs'

/** The class of the fixture policy with fewer members than its organization. */
const criticalClass = JSON.stringify([
  policySource.source,
  policySource.path,
  policySource.ref,
  'critical',
])

const scoped = (path) =>
  `${path}?${new URLSearchParams({ org: 'acme', mine: '0', class: criticalClass })}`

/** @type {[string, string, string, string, string][]} */
export const classCases = [
  [
    'Overview (class)',
    scoped('/overview'),
    'pb-overview',
    'pb-data-table[name="overview-classes"]',
    'One organization scoped to a class of its policy: the choice of the class, the verdict, numbers, lists and trend of its members and the class marked in Classes',
  ],
  [
    'Repositories (class)',
    scoped('/repositories'),
    'pb-repositories',
    'tbody > tr:has(td)',
    'The list of one class of an organization, chosen in the scope control, without a class chip',
  ],
  [
    'Repositories (one organization)',
    '/repositories?org=acme&mine=0',
    'pb-repositories',
    'tbody > tr:has(td)',
    'The list of one organization with the choice of its classes in the scope control',
  ],
  [
    'Local checks (one organization)',
    '/local-checks?org=acme&mine=0',
    'pb-local-checks',
    '.verdict, pb-ranked-bars, tbody > tr:has(td)',
    'The local checks of one organization with the choice of its classes in the scope control',
  ],
]
