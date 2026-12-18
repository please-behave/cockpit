import { reviewTargets } from './fixtures.mjs'
import { monitoringEntries as chips } from './review-monitoring-cases.mjs'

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
    'Dashboard (policy links)',
    '/?status=passed',
    'pb-dashboard',
    'pb-section:has(> h3)',
    'Organization sections of the repository map: the Policies link only for owners with a policy or an administrator, none for owners without',
  ],
  [
    'Repository (no policy, administrator)',
    `/repositories/detail${reviewTargets.repositoryUnpolicedAdministered}`,
    'pb-repository',
    'section > p',
    'Policy section that says no policy applies, with the link to the organization policies page for an administrator of the owner',
  ],
  [
    'Repository (waived)',
    `/repositories/detail${reviewTargets.repositoryWaived}`,
    'pb-repository',
    tableRows,
    'Policy chip Waived with required Rule Sets and table rows of a repository with two waived sets, each waiver with its reason, expiry and readiness for the expiry',
  ],
  [
    'Repository (unverified members)',
    `/repositories/detail${reviewTargets.repositoryUnverified}`,
    'pb-repository',
    tableRows,
    'A failing required Rule Set whose non-passing members are passing results that the ledger cannot verify, with the reasons unregistered and mismatch',
  ],
  [
    'Repository (expired waiver)',
    `/repositories/detail${reviewTargets.repositoryWaiverExpired}`,
    'pb-repository',
    tableRows,
    'Policy chip Missing with a required Rule Set whose waiver has expired and no longer applies',
  ],
  [
    'Repository (policy hint)',
    `/repositories/detail${reviewTargets.repositoryWaiverSoon}`,
    'pb-repository',
    tableRows,
    'Policy chip At risk with the hint at a waiver expiring within 30 days',
  ],
  [
    'Repository (policy stage soon)',
    `/repositories/detail${reviewTargets.repositoryStageSoon}`,
    'pb-repository',
    chips,
    'Policy chip At risk with the hint at a stage taking effect within 30 days for a repository with no stage in force',
  ],
  [
    'Repository (policy met)',
    `/repositories/detail${reviewTargets.repositoryPolicyMet}`,
    'pb-repository',
    chips,
    'Policy chip Met with every required Rule Set met',
  ],
  [
    'Repository (policy none)',
    `/repositories/detail${reviewTargets.repositoryStageLater}`,
    'pb-repository',
    chips,
    'Policy chip None with the first stage more than 30 days ahead',
  ],
  [
    'Repositories (assignment)',
    reviewTargets.repositoryAssignment,
    'pb-repositories',
    tableRows,
    'Repository rows of one assignment with one outcome',
  ],
]
