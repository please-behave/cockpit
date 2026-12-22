import { repositoryPage, reviewTargets } from './fixtures.mjs'
import { monitoringEntries as chips } from './review-monitoring-cases.mjs'

const tableRows = 'tbody > tr:has(td)'

/** @type {[string, string, string, string, string][]} */
export const policyCases = [
  ...Object.entries({
    Policies: reviewTargets.policies,
    'Policies (viewer)': reviewTargets.policiesViewer,
  }).map(([name, path]) => [
    name,
    path,
    'pb-policies',
    `#verdict, ${tableRows}, .binding-history summary`,
    'Verdict, the requirements in force and coming up, the exemptions, the policies with their classes and the folded binding history',
  ]),
  [
    'Policies (empty)',
    reviewTargets.policiesEmpty,
    'pb-policies',
    '#verdict, #what-a-policy-does p',
    'Verdict of an organization without a bound policy and what a policy does, without exemptions, for a viewer who cannot bind',
  ],
  [
    'Policies (unbound, lenient)',
    reviewTargets.policiesUnbound,
    'pb-policies',
    `#verdict, #bind-policy, ${tableRows}`,
    'An organization without a bound policy for an administrator, with Bind policy above its monitoring exemption and its history',
  ],
  [
    'Policies (not registered)',
    reviewTargets.policiesPending,
    'pb-policies',
    `#verdict, ${tableRows}`,
    'Verdict of a bound policy that its repository has not registered yet, and its row as not registered yet',
  ],
  [
    'Policies (all met)',
    reviewTargets.policiesMet,
    'pb-policies',
    '#verdict, #required-now summary, #coming-up > p',
    'Verdict with every requirement met, the requirements collapsed to one line, and no upcoming requirement',
  ],
  [
    'Policies (as of a day)',
    reviewTargets.policiesOnDay,
    'pb-policies',
    `#verdict, #today-only, ${tableRows}`,
    'A past day: the bar naming it, the version in force then that was later replaced, its requirements in force and not yet started, its classes and an expired waiver, read-only and without counts',
  ],
  [
    'Policies (before the bindings)',
    reviewTargets.policiesBeforeBindings,
    'pb-policies',
    '#verdict, #today-only',
    'A day before the first recorded binding: the sentence that nothing was required then',
  ],
  [
    'Policies (ten assignments)',
    reviewTargets.policiesLarge,
    'pb-policies',
    tableRows,
    'A bound policy with ten requirements, long Rule Set names and the readiness for each upcoming requirement',
  ],
  [
    'Repository (no policy, administrator)',
    repositoryPage(reviewTargets.repositoryUnpolicedAdministered),
    'pb-repository',
    'section > p',
    'Requirements section that says no policy applies, with the link to the organization policies page for an administrator of the owner',
  ],
  [
    'Repository (no policy)',
    repositoryPage(reviewTargets.repositoryUnpoliced),
    'pb-repository',
    '#verdict, #requirements > p',
    'Verdict In order without a policy, and the Requirements section that says no policy applies',
  ],
  [
    'Repository (no class)',
    repositoryPage(reviewTargets.repositoryUnclassified),
    'pb-repository',
    '#verdict, #requirements > p',
    'A bound policy that selects the repository through none of its classes, with the CI run the outcomes rest on',
  ],
  [
    'Repository (waived)',
    repositoryPage(reviewTargets.repositoryWaived),
    'pb-repository',
    tableRows,
    'Verdict In order with two requirements waived, each row with the waiver reason, its end and the readiness for that day',
  ],
  [
    'Repository (unverified members)',
    repositoryPage(reviewTargets.repositoryUnverified),
    'pb-repository',
    tableRows,
    'A requirement not passed in full whose non-passing members are passing results that the ledger cannot verify, with the reasons unregistered and mismatch',
  ],
  [
    'Repository (expired waiver)',
    repositoryPage(reviewTargets.repositoryWaiverExpired),
    'pb-repository',
    tableRows,
    'Verdict To fix with a requirement not adopted whose waiver has expired and no longer applies',
  ],
  [
    'Repository (policy hint)',
    repositoryPage(reviewTargets.repositoryWaiverSoon),
    'pb-repository',
    tableRows,
    'Monitoring line with the At risk hint at a waiver expiring within 30 days',
  ],
  [
    'Repository (policy stage soon)',
    repositoryPage(reviewTargets.repositoryStageSoon),
    'pb-repository',
    chips,
    'Monitoring line with the At risk hint at a stage taking effect within 30 days for a repository with no requirement in force',
  ],
  [
    'Repository (policy met)',
    repositoryPage(reviewTargets.repositoryPolicyMet),
    'pb-repository',
    chips,
    'Verdict In order with every requirement met, collapsed into one line',
  ],
  [
    'Repository (policy none)',
    repositoryPage(reviewTargets.repositoryStageLater),
    'pb-repository',
    chips,
    'Verdict In order with no requirement in force yet and the first upcoming requirement more than 30 days ahead',
  ],
  [
    'Repositories (assignment)',
    reviewTargets.repositoryAssignment,
    'pb-repositories',
    tableRows,
    'Repository rows of one assignment with one outcome',
  ],
]
