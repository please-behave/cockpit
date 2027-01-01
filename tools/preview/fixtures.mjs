import { conditioned } from './conditions.mjs'
import { asRequested } from './fixtures/overview-details.mjs'
import { ruleSetVersionsResponse } from './fixtures/rule-set-versions.mjs'
import {
  createPolicyFixture,
  overviewResponse,
  policyDays,
  policyOwners,
  policySource,
  requiredSetFixtures,
} from './fixtures/policies.mjs'
import {
  previewLists,
  refreshReads,
  volumeResponse,
} from './fixtures/activity.mjs'
import {
  attestationRoute,
  code,
  expectedError,
  json,
  localRuleSource,
  longName,
  longOwner,
  matchesIdentity,
  sha,
  uuid,
} from './fixtures/base.mjs'
import {
  archivedRepository,
  dashboardOverviews,
  deletedRepository,
  organizationOverviews,
  repositoryOverview,
  unknownRepository,
  unpolicedAdministeredRepository,
  unpolicedRepository,
} from './fixtures/repositories.mjs'
import { volumeRequest } from './volume.mjs'
import {
  completedRuleSets,
  missingRule,
  missingSet,
  registryRead,
  ruleDetail,
  ruleSummaries,
  setCompliance,
  setHistories,
  setScan,
  setSummaries,
  unverifiedRepository,
} from './fixtures/rule-sets.mjs'
import {
  attestationCount,
  attestations,
  busyCommitId,
  commitDetail,
  commitId,
  commitPushes,
  commitRepository,
  deliveredCommitId,
  details,
  history,
  hookOnlyRepository,
  hookOnlyRuns,
  latestCheckDetail,
  localOnlyCommitId,
  matrixCommitId,
  newestByPoint,
  pointRepository,
  pushCommitId,
  pushedCommit,
  unverifiedLocalRunId,
  unverifiedRunId,
  verificationCommitId,
} from './fixtures/attestations.mjs'
import {
  currentDeployments,
  deployOwner,
  deploymentFixtures,
  deploymentPage,
  latestReleases,
  releaseDetail,
  releaseFacts,
  releasePage,
  releaseRepository,
  commitVerdict,
  unreleasedSets,
} from './fixtures/releases.mjs'
import { identity, rules, scan } from './fixtures/rules.mjs'
import {
  requiredSetQuery,
  requiredSetResponse,
} from './fixtures/required-sets.mjs'
import { ruleUsage } from './fixtures/rule-usage.mjs'
import {
  propertyHolders,
  reportRoutes,
  unclassifiedRepository,
} from './fixtures/reports.mjs'
import {
  monitoringHistoryResponse,
  pagedHistoryRepository,
} from './fixtures/monitoring-history.mjs'
export {
  dashboardOverviews,
  organizationOverviews,
  readOnlyRepository,
  unpolicedAdministeredRepository,
  unpolicedRepository,
} from './fixtures/repositories.mjs'
export {
  createPolicyFixture,
  policyDays,
  policyOwners,
  hiddenPolicy,
  policyRegistrationFixture,
  policyWaivers,
} from './fixtures/policies.mjs'
export { sharedRowRepository } from './fixtures/base.mjs'
export { pagedHistoryRepository } from './fixtures/monitoring-history.mjs'
export { chartFixtures, statusPillLabels } from './fixtures/charts.mjs'
export {
  historyDays,
  historyDaysAgo,
  historyRepository,
  invisibleOwner,
  reportOwner,
  reportRepository,
  reportRuleSet,
  unclassifiedRepository,
  youngHistoryRepository,
  youngOwner,
  acmeRepositories,
  propertyFixture,
} from './fixtures/reports.mjs'
export { requiredSetResponse } from './fixtures/required-sets.mjs'
export { policySource } from './fixtures/policies.mjs'
export { isOverviewVariant } from './fixtures/overview-scopes.mjs'
export { unsteadyRerunsRepository } from './fixtures/report-hooks.mjs'

/** The newest CI run of a commit, as the commit read returns it. */
const ciRunOf = (repository, commit) =>
  commitDetail(new URLSearchParams({ repository, commit })).body.find((run) =>
    run.execution_points.includes('check'),
  )

export { withConditions } from './conditions.mjs'

const policyFixture = createPolicyFixture()

/** Answers a read API request path with the status and JSON body of the fixture, or undefined for other paths. */
export function respond(target, policies = policyFixture) {
  const url = new URL(target, 'http://preview.invalid')
  const slow =
    refreshReads.has(url.pathname) &&
    url.searchParams.get('preview') === 'slow-refresh'
  if (slow) {
    url.searchParams.delete('preview')
  }
  const response = conditioned(
    url,
    requiredSetResponse(url) ?? policies(url) ?? fixtureResponse(url),
  )
  return slow && response ? { ...response, delay: 750 } : response
}

/** Applies the custom property filter, which combines with every other filter with AND. */
function propertyResponse(searchParams, overview) {
  const named = ['property', 'value'].filter((name) => searchParams.get(name))
  if (named.length === 0) {
    return overviewResponse(searchParams, overview)
  }
  if (named.length === 1) {
    return code(400, 'invalid_query')
  }
  const holders = propertyHolders(
    searchParams.get('property'),
    searchParams.get('value'),
  )
  const archived = searchParams.get('include_archived') === 'true'
  return overviewResponse(searchParams, {
    ...overview,
    repositories: overview.repositories.filter(
      (entry) =>
        holders.includes(entry.repository) && (archived || !entry.archived),
    ),
  })
}

/** Every read of a page with this variant fails as it does while the ledger cannot be reached. */
export const outageResponse = ({ pathname, searchParams }) =>
  pathname.startsWith('/v1/') && searchParams.get('preview') === 'outage'
    ? expectedError(503, 'ledger_unavailable', 'Ledger outage')
    : undefined

function overviewFixtureResponse(searchParams) {
  const preview = searchParams.get('preview')
  if (preview === 'repositories-error') {
    return expectedError(503, 'ledger_unavailable', 'Repository overview error')
  }
  if (Object.hasOwn(dashboardOverviews, preview)) {
    return asRequested(
      searchParams,
      propertyResponse(searchParams, dashboardOverviews[preview]),
    )
  }
  if (Object.hasOwn(organizationOverviews, preview)) {
    return propertyResponse(searchParams, organizationOverviews[preview])
  }
  return propertyResponse(searchParams, repositoryOverview)
}

function previewListResponse(pathname, searchParams) {
  const preview = searchParams.get('preview')
  if (!previewLists.has(pathname)) {
    return
  }
  if (preview === 'empty') {
    return json(200, pathname === '/v1/attestations/count' ? { total: 0 } : [])
  }
  if (preview !== 'error') {
    return
  }
  if (pathname.startsWith('/v1/attestations')) {
    return expectedError(503, 'ledger_unavailable', 'Attestation list error')
  }
  const hidden = hiddenBlockReads[pathname]
  return hidden
    ? expectedError(503, 'ledger_unavailable', hidden)
    : code(503, 'ledger_unavailable')
}

/** The blocks that read a list beside the page of the error case; their failed read shows and logs nothing. */
const hiddenBlockReads = {
  '/v1/releases/latest': 'Tab counts and Go to index, not shown on failure',
  '/v1/deployments': 'Tab counts, not shown on failure',
  '/v1/rules': 'Go to index, not shown on failure',
  '/v1/rule-sets': 'Go to index, not shown on failure',
}

function volumeFixtureResponse(pathname, searchParams) {
  const volume = pathname.startsWith('/v1')
    ? volumeRequest(searchParams)
    : undefined
  return volume ? volumeResponse(pathname, searchParams, volume) : undefined
}

const missingRun = '00000000-0000-4000-8000-00000000ffff'

function ruleSetDetailResponse(searchParams) {
  const [source, path, id] = ['source', 'path', 'id'].map((name) =>
    searchParams.get(name),
  )
  if (searchParams.size !== 3 || !source || !path || !id) {
    return code(400, 'invalid_rule_set_identity')
  }
  const versions = setHistories.find(
    ([set]) => set.source === source && set.path === path && set.id === id,
  )
  if (matchesIdentity(missingSet, source, path, id)) {
    return expectedError(404, 'rule_set_not_found', 'Unregistered Rule Set')
  }
  return versions ? json(200, versions) : code(404, 'rule_set_not_found')
}

function ruleSetComplianceResponse(searchParams) {
  const adoptionPreview = searchParams.get('preview') === 'rules-adoption'
  if (adoptionPreview) {
    searchParams.delete('preview')
  }
  return setCompliance(searchParams, adoptionPreview)
}

function repositoryPolicyResponse(searchParams) {
  const repository = searchParams.get('repository')
  const entry = repositoryOverview.repositories.find(
    (candidate) => candidate.repository === repository && !candidate.archived,
  )
  return repository
    ? json(200, {
        sets: requiredSetFixtures[repository] ?? [],
        latest_check: entry?.latest_check ?? null,
      })
    : code(400, 'invalid_query')
}

/** The runs a read takes: the shared history, else those of the repository kept apart from it. */
const runsOf = (searchParams) =>
  searchParams.get('repository') === hookOnlyRepository ? hookOnlyRuns : history

const routes = new Map([
  [
    '/v1/repositories/overview',
    ({ searchParams }) => overviewFixtureResponse(searchParams),
  ],
  [
    '/v1/attestations/newest-by-point',
    ({ searchParams }) => newestByPoint(searchParams, runsOf(searchParams)),
  ],
  [
    '/v1/attestations',
    ({ searchParams }) =>
      attestations(
        searchParams,
        runsOf(searchParams),
        repositoryOverview.repositories,
      ),
  ],
  [
    '/v1/attestations/count',
    ({ searchParams }) =>
      attestationCount(
        searchParams,
        runsOf(searchParams),
        repositoryOverview.repositories,
      ),
  ],
  [
    '/v1/releases/latest',
    ({ searchParams }) => releasePage(searchParams, true),
  ],
  ['/v1/releases', ({ searchParams }) => releasePage(searchParams, false)],
  ['/v1/commits/detail', ({ searchParams }) => commitDetail(searchParams)],
  ['/v1/commits/pushes', ({ searchParams }) => commitPushes(searchParams)],
  [
    '/v1/repositories/commit-verdict',
    ({ searchParams }) =>
      commitVerdict(searchParams, ciRunOf, (commit) =>
        commit === commitId ? unreleasedSets() : undefined,
      ),
  ],
  ['/v1/releases/detail', ({ searchParams }) => releaseDetail(searchParams)],
  ['/v1/deployments', ({ searchParams }) => deploymentPage(searchParams)],
  [
    '/v1/rules',
    ({ searchParams }) => registryRead(searchParams, ruleSummaries, scan, true),
  ],
  [
    '/v1/rule-sets',
    ({ searchParams }) =>
      registryRead(searchParams, () => setSummaries, setScan, false),
  ],
  [
    '/v1/rule-sets/detail',
    ({ searchParams }) => ruleSetDetailResponse(searchParams),
  ],
  [
    '/v1/rule-sets/compliance',
    ({ searchParams }) => ruleSetComplianceResponse(searchParams),
  ],
  ['/v1/repositories/completed-rule-sets', () => json(200, completedRuleSets)],
  [
    '/v1/repositories/policy',
    ({ searchParams }) => repositoryPolicyResponse(searchParams),
  ],
  [
    '/v1/repositories/monitoring-history',
    ({ searchParams }) => monitoringHistoryResponse(searchParams),
  ],
  ['/v1/rules/detail', ({ searchParams }) => ruleDetail(searchParams)],
  [
    '/v1/viewer/access',
    () =>
      json(200, {
        eligible: true,
        time_zone: 'Europe/Berlin',
        ledger_version: '3.4.0',
      }),
  ],
  ['/v1/rules/usage', ({ searchParams }) => ruleUsage(searchParams)],
  [
    '/v1/reports/rule-set-versions',
    ({ searchParams }) => ruleSetVersionsResponse(searchParams),
  ],
  ...reportRoutes,
])

function fixtureResponse(url) {
  const { pathname, searchParams } = url
  const preview =
    previewListResponse(pathname, searchParams) ??
    volumeFixtureResponse(pathname, searchParams)
  if (preview) {
    return preview
  }
  const route = routes.get(pathname)
  if (route) {
    return route(url)
  }
  const detail = attestationRoute.exec(pathname)?.groups?.id
  if (detail) {
    const id = decodeURIComponent(detail)
    if (id === missingRun) {
      return expectedError(404, 'attestation_not_found', 'Missing run')
    }
    const judged = repositoryOverview.repositories.find(
      ({ latest_check }) => latest_check?.id === id,
    )
    const found = details.get(id) ?? (judged && latestCheckDetail(judged))
    return found ? json(200, found) : code(404, 'attestation_not_found')
  }
  return pathname.startsWith('/v1') ? code(404, 'route_not_found') : undefined
}

export const fixtureTargets = {
  newestByPoint: [...new Set(history.map((summary) => summary.repository))].map(
    (repository) =>
      `/v1/attestations/newest-by-point?${new URLSearchParams({ repository })}`,
  ),
  repositoryOverview: '/v1/repositories/overview',
  completedRuleSets: '/v1/repositories/completed-rule-sets',
  repositoryPolicies: Object.keys(requiredSetFixtures).map(
    (repository) =>
      `/v1/repositories/policy?${new URLSearchParams({ repository })}`,
  ),
  history: '/v1/attestations',
  releases: '/v1/releases/latest',
  deployments: '/v1/deployments',
  releaseHistory: `/v1/releases?${new URLSearchParams({ repository: releaseRepository })}`,
  releaseDetails: releaseFacts.map(
    ({ repository, version }) =>
      `/v1/releases/detail?${new URLSearchParams({ repository, version })}`,
  ),
  rules: '/v1/rules',
  ruleSets: '/v1/rule-sets',
  ruleSetDetails: setSummaries.map(
    ({ source, path, id }) =>
      `/v1/rule-sets/detail?${new URLSearchParams({ source, path, id })}`,
  ),
  ruleSetCompliance: setSummaries.map(
    ({ source, path, id }) =>
      `/v1/rule-sets/compliance?${new URLSearchParams({ source, path, id })}`,
  ),
  details: [...details.keys()].map((id) => `/v1/attestations/${id}`),
  ruleDetails: rules.map(
    ([first]) =>
      `/v1/rules/detail?${new URLSearchParams({ source: first.source, path: first.path, id: first.id })}`,
  ),
}

/**
 * The page of the repository a target names, at the address the cockpit writes; the host is added
 * where the repository list does not hold the repository, so that the address still names it.
 */
export function repositoryPage(target) {
  const repository = new URLSearchParams(target).get('repository') ?? ''
  const [host = '', organization = '', name = ''] = repository.split('/')
  const path = `/repositories/${encodeURIComponent(organization)}/${encodeURIComponent(name)}`
  return repositoryOverview.repositories.some(
    (entry) => entry.repository === repository,
  )
    ? path
    : `${path}?${new URLSearchParams({ host })}`
}

// Use populated detail cases, including the repository with evidence in every section.
// Owners outside the repository overview are named in full, as the overview cannot resolve them.
const policiesPage = (owner) =>
  owner === policyOwners.administrator
    ? `/policies/${owner}`
    : `/policies/${owner}?${new URLSearchParams({ platform: 'github', host: 'github.com' })}`

export const reviewTargets = {
  policies: policiesPage(policyOwners.administrator),
  policiesViewer: policiesPage(policyOwners.viewer),
  policiesEmpty: policiesPage(policyOwners.empty),
  policiesLarge: policiesPage(policyOwners.large),
  policiesPending: policiesPage(policyOwners.pending),
  policiesMet: policiesPage(policyOwners.met),
  policiesUnbound: policiesPage(policyOwners.unbound),
  policiesHidden: policiesPage(policyOwners.hidden),
  policiesOnDay: `${policiesPage(policyOwners.administrator)}?${new URLSearchParams({ on: policyDays.replaced })}`,
  policiesBeforeBindings: `${policiesPage(policyOwners.administrator)}?${new URLSearchParams({ on: policyDays.beforeBindings })}`,
  releaseFilters: `/evidence?${new URLSearchParams([
    ['tab', 'releases'],
    ['repository', 'github.com/acme/missing-evidence'],
    ['repository', 'github.com/acme/failing-evidence'],
    ['reported-by', 'ci@example.com'],
    ['check', 'none'],
    ['check', 'FAIL'],
    ['q', 'acme 1.0'],
  ])}`,
  releasesNoMatch: '/evidence?tab=releases&reported-by=unrecorded-sender',
  releaseHistory: `/evidence?tab=releases&repository=${encodeURIComponent('github.com/acme/long-history')}`,
  repositoryFilters: `/repositories?${new URLSearchParams([
    ['mon', 'ignored'],
    ['archived', ''],
  ])}`,
  repositoriesFailingRules:
    '/repositories?mine=0&s=to-fix&preview=overview-details',
  repositoriesNoMatch: '/repositories?mon=ignored&s=in-order',
  repositoriesToFix: '/repositories?s=to-fix',
  repositoriesOnDay: `/repositories?${new URLSearchParams({ on: policyDays.replaced, mine: '0' })}`,
  repositoriesNotChecked: '/repositories?s=not-checked',
  repositoriesNeverSetUp: '/repositories?s=not-checked&reason=never',
  repositoriesExempt: '/repositories?s=exempt',
  repositoriesInOrder: '/repositories?s=in-order',
  repositoriesWaived: '/repositories?waived=yes',
  repositoriesDelivery: '/repositories?view=delivery',
  repositoriesDeliveryVerdicts:
    '/repositories?mine=0&view=delivery&preview=overview-details',
  repositoriesArchived: '/repositories?archived=true',
  repositoriesDeleted: '/repositories?mine=0&deleted=true',
  repositoriesUnverified: '/repositories?mine=0&unverified=true',
  repositoriesReusedName: '/repositories?mine=0&deleted=&q=widget&sort=name',
  repositoriesAsideDelivery:
    '/repositories?mine=0&view=delivery&deleted=&unverified=&q=widg&sort=name',
  repositoryAssignment: `/repositories?${new URLSearchParams({
    assignment: JSON.stringify([
      policySource.source,
      policySource.path,
      policySource.ref,
      0,
    ]),
    outcome: 'outdated',
  })}`,
  deploymentFilters: `/evidence?${new URLSearchParams([
    ['tab', 'deployments'],
    ['target', JSON.stringify([deployOwner, 'staging'])],
    [
      'target',
      JSON.stringify([deploymentFixtures[8].owner, deploymentFixtures[8].name]),
    ],
    ['check', 'none'],
  ])}`,
  deploymentsByRepository:
    '/evidence?tab=deployments&group=repository&sort=deployed&dir=desc',
  rulesAdoption: '/rules?preview=rules-adoption&archived=',
  rulesOrganizations: '/rules?preview=rules-organizations&mine=0',
  ruleFilters: `/rules?${new URLSearchParams({ q: 'review', kind: 'review' })}`,
  rulesArchived: `/rules?${new URLSearchParams({ archived: '' })}`,
  rulesOlderVersion: `/rules?${new URLSearchParams({ q: 'tabulator' })}`,
  navigation: `/evidence?${new URLSearchParams({ tab: 'deployments', preview: 'navigation' })}`,
  scopeAdministrator: `/?${new URLSearchParams({ preview: 'scope-administrator' })}`,
  scopeDeveloper: `/repositories?${new URLSearchParams({ preview: 'scope-developer' })}`,
  scopeUnknownOrganization: `/repositories?${new URLSearchParams({ org: 'no-such-organization', mine: '0' })}`,
  organizations: `/policies?${new URLSearchParams({ preview: 'organizations-several' })}`,
  organizationsPolicies: `/policies?${new URLSearchParams({ preview: 'organizations-policies' })}`,
  organizationsNone: `/policies?${new URLSearchParams({ preview: 'organizations-none' })}`,
  repository: `?${new URLSearchParams({ repository: releaseRepository })}`,
  repositoryHooks: `?${new URLSearchParams({ repository: 'github.com/acme/widget' })}`,
  repositoryPoints: `?${new URLSearchParams({ repository: pointRepository })}`,
  repositoryLong: `?${new URLSearchParams({ repository: `github.com/${longOwner}/${longName}` })}`,
  repositorySomeSections: `?${new URLSearchParams({ repository: 'github.com/acme/missing-evidence' })}`,
  repositoryLenient: `?${new URLSearchParams({ repository: 'github.com/acme/stale-sync' })}`,
  repositoryException: `?${new URLSearchParams({ repository: 'github.com/acme/lenient-overdue' })}`,
  repositoryIgnored: `?${new URLSearchParams({ repository: 'github.com/acme/never-synced' })}`,
  repositoryIgnoredToFix: `?${new URLSearchParams({ repository: 'github.com/acme/policy-ignored' })}`,
  repositoryIgnoredInOrder: `?${new URLSearchParams({ repository: 'github.com/acme/policy-ignored-met' })}`,
  repositoryStageSoon: `?${new URLSearchParams({ repository: 'github.com/acme/policy-stage-soon' })}`,
  repositoryWaiverSoon: `?${new URLSearchParams({ repository: 'github.com/acme/policy-waiver-soon' })}`,
  repositoryPolicyMet: `?${new URLSearchParams({ repository: 'github.com/acme/policy-met' })}`,
  repositoryStageLater: `?${new URLSearchParams({ repository: 'github.com/acme/policy-stage-later' })}`,
  repositoryUnpolicedAdministered: `?${new URLSearchParams({ repository: unpolicedAdministeredRepository })}`,
  repositoryUnpoliced: `?${new URLSearchParams({ repository: unpolicedRepository })}`,
  repositoryUnclassified: `?${new URLSearchParams({ repository: unclassifiedRepository })}`,
  repositoryCiError: `?${new URLSearchParams({ repository: 'github.com/acme/gadget' })}`,
  repositoryWaived: `?${new URLSearchParams({ repository: 'github.com/acme/policy-waived' })}`,
  repositoryWaiverExpired: `?${new URLSearchParams({ repository: 'github.com/acme/policy-waiver-expired' })}`,
  repositoryUnverified: `?${new URLSearchParams({ repository: unverifiedRepository })}`,
  repositoryPending: `?${new URLSearchParams({ repository: 'github.com/acme/pending' })}`,
  repositoryHooksOnly: `?${new URLSearchParams({ repository: hookOnlyRepository })}`,
  repositoryNeverIntegrated: `?${new URLSearchParams({ repository: 'github.com/acme/no-records' })}`,
  repositoryDeleted: `?${new URLSearchParams({ repository: deletedRepository })}`,
  repositoryUnknown: `?${new URLSearchParams({ repository: unknownRepository })}`,
  repositoryArchived: `?${new URLSearchParams({ repository: archivedRepository })}`,
  repositoryYoungHistory: `?${new URLSearchParams({ repository: 'github.com/acme/policy-outdated' })}`,
  repositoryHistoryPaged: `?${new URLSearchParams({ repository: pagedHistoryRepository })}`,
  commit: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: commitId })}`,
  commitVerdict: `/v1/repositories/commit-verdict?${new URLSearchParams({ repository: commitRepository, commit: commitId })}`,
  commitVerification: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: verificationCommitId })}`,
  commitUnknown: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: sha('f') })}`,
  commitPushed: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: pushCommitId })}`,
  commitPushedOnce: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: pushedCommit('a1') })}`,
  commitDelivered: `/v1/commits/detail?${new URLSearchParams({ repository: releaseRepository, commit: deliveredCommitId })}`,
  commitLocalOnly: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: localOnlyCommitId })}`,
  commitMatrix: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: matrixCommitId })}`,
  commitBusy: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: busyCommitId })}`,
  release: `/v1/releases/detail?${new URLSearchParams({ repository: releaseRepository, version: '2.0' })}`,
  releaseUnverified: `/v1/releases/detail?${new URLSearchParams({ repository: unverifiedRepository, version: '1.0' })}`,
  attestation: `/v1/attestations/${uuid(130)}`,
  attestationUnverified: `/v1/attestations/${unverifiedRunId}`,
  attestationUnverifiedLocal: `/v1/attestations/${unverifiedLocalRunId}`,
  attestationPassed: fixtureTargets.details[1],
  attestationError: fixtureTargets.details[3],
  attestationHook: `/v1/attestations/${history.find((summary) => summary.execution_points.includes('pre-commit'))?.id}`,
  attestationUnlinkedHook: `/v1/attestations/${history.find((summary) => summary.execution_points.includes('commit-msg') && !summary.commit)?.id}`,
  attestationUnauthenticated: `/v1/attestations/${history.find((summary) => summary.auth_method === null)?.id}`,
  attestationLong: `/v1/attestations/${history.find((summary) => summary.repository.includes(longName))?.id}`,
  // The CI run that the requirements of a repository with a policy rest on.
  runDeciding: `/runs/${history.find((summary) => summary.repository === 'github.com/acme/return-navigation' && summary.execution_points.includes('check'))?.id}`,
  runMissing: `/runs/${missingRun}`,
  advisoryReview: `/v1/rules/detail?${new URLSearchParams(identity('reviews/docs', 'docs-review'))}`,
  rule: `/v1/rules/detail?${new URLSearchParams(identity('reviews/design', 'design-review'))}`,
  ruleLong: `/v1/rules/detail?${new URLSearchParams(
    identity(
      'checks/long',
      'rule-with-a-very-long-identifier-that-needs-to-wrap-on-narrow-screens',
    ),
  )}`,
  ruleEncoded: `/v1/rules/detail?${new URLSearchParams(identity('checks/c++&tools', 'encoded-path'))}`,
  ruleVersions: `/v1/rules/detail?${new URLSearchParams(identity('checks/versions', 'three-part-versions'))}`,
  ruleFiles: `/v1/rules/detail?${new URLSearchParams(identity('checks/registered', 'registered-files'))}`,
  ruleFailing: `/v1/rules/detail?${new URLSearchParams(identity('reviews/versioned', 'versioned-review'))}`,
  ruleNeverFailed: `/v1/rules/detail?${new URLSearchParams(identity('checks/style', 'indentation-style'))}`,
  ruleOlder: `/v1/rules/detail?${new URLSearchParams(identity('reviews/versioned', 'versioned-review', '1.0'))}`,
  ruleArchived: `/v1/rules/detail?${new URLSearchParams(identity('checks/local', 'retired-local', undefined, localRuleSource))}`,
  ruleExternal: `/v1/rules/detail?${new URLSearchParams(identity('checks/external', 'external-source', undefined, 'gitlab.com/please-behave/rules'))}`,
  ruleMissing: `/v1/rules/detail?${new URLSearchParams(missingRule)}`,
  ruleSet: `/v1/rule-sets/detail?${new URLSearchParams(identity('sets/baseline', 'baseline'))}`,
  ruleSetLagging: `/v1/rule-sets/detail?${new URLSearchParams([...Object.entries(identity('sets/baseline', 'baseline')), ['lags', 'outdated'], ['lags', 'missing']])}`,
  ruleSetMany: `/v1/rule-sets/detail?${new URLSearchParams(identity('sets/retired', 'retired'))}`,
  ruleSetBehind: `/v1/rule-sets/detail?${requiredSetQuery('rule-set-behind')}`,
  ruleSetMet: `/v1/rule-sets/detail?${requiredSetQuery('rule-set-met')}`,
  ruleSetManyBehind: `/v1/rule-sets/detail?${requiredSetQuery('rule-set-many')}`,
  ruleSetUnrequired: `/v1/rule-sets/detail?${new URLSearchParams(identity('sets/markup', 'markup'))}`,
}

export const fixtureCounts = {
  latestReleases: latestReleases.length,
  deployments: currentDeployments.length,
}
