import type { Interval, RankedItem, Series } from '../../frontend/src/charts'
import type {
  PolicyRegistration,
  PolicyWaiver,
  RepositoryOverviewEntry,
} from '../../frontend/src/api/client'

export function respond(
  target: string,
):
  | { status: number; body: unknown; delay?: number; expectedError?: string }
  | undefined
export function createPolicyFixture(): (
  url: URL,
  method?: string,
  body?: unknown,
) => { status: number; body: unknown } | undefined
export const policyRegistrationFixture: PolicyRegistration
export const policyWaivers: readonly PolicyWaiver[]
export const policyOwners: {
  administrator: string
  viewer: string
  empty: string
  large: string
  pending: string
  met: string
}
export const fixtureCounts: {
  readonly latestReleases: number
  readonly deployments: number
}
export const dashboardOverviews: Record<
  'scope-administrator' | 'scope-developer' | 'dashboard-empty',
  {
    heartbeat: { completed_at: string | null; stale: boolean }
    repositories: RepositoryOverviewEntry[]
  }
>
export const organizationOverviews: Record<
  'organizations-several' | 'organizations-one' | 'organizations-none',
  {
    heartbeat: { completed_at: string | null; stale: boolean }
    repositories: RepositoryOverviewEntry[]
  }
>
export const readOnlyRepository: string
export const pagedHistoryRepository: string
export const unpolicedRepository: string
export const unpolicedAdministeredRepository: string
export const unclassifiedRepository: string
/** The page of the repository a target names, at the address the cockpit writes. */
export function repositoryPage(target: string): string
export const statusPillLabels: readonly string[]
export const historyDaysAgo: number
export const reportOwner: { platform: string; host: string; owner: string }
export const invisibleOwner: { platform: string; host: string; owner: string }
export const reportRepository: string
export const reportRuleSet: { source: string; path: string; id: string }
export const reportedRule: {
  rule_source: string
  rule_path: string
  rule_id: string
  rule_version: string
  execution_point: string
}
export const reportTargets: {
  compliance: string
  complianceBeforeHistory: string
  complianceInvisible: string
  violations: string
  violationsCapped: string
  exemptions: string
  exemptionsOwner: string
  ruleEffectiveness: string
  ruleEffectivenessSelected: string
  ruleEffectivenessCapped: string
  ruleEffectivenessEmpty: string
  hookFriction: string
  hookFrictionCapped: string
  hookFrictionEmpty: string
  hookCoverage: string
  hookCoverageCapped: string
  hookCoverageEmpty: string
}
export const historyRepository: string
export const youngHistoryRepository: string
export const youngOwner: { platform: string; host: string; owner: string }
export const acmeRepositories: readonly string[]
export const propertyFixture: { name: string; value: string }
export const policySource: { source: string; path: string; ref: string }
export const historyDays: { recorded: string; beforeHistory: string }
export const reportFixtureCounts: {
  readonly acmeRepositories: number
  readonly policyRepositories: number
  readonly acmeViolations: number
  readonly policyViolations: number
  readonly acmeExemptions: number
}

export const reviewTargets: {
  policies: string
  policiesViewer: string
  policiesEmpty: string
  policiesLarge: string
  policiesPending: string
  policiesMet: string
  deploymentFilters: string
  deploymentsByRepository: string
  runDeciding: string
  runMissing: string
  rulesAdoption: string
  ruleFilters: string
  rulesArchived: string
  rulesOlderVersion: string
  navigation: string
  scopeAdministrator: string
  scopeDeveloper: string
  scopeUnknownOrganization: string
  organizations: string
  organizationsNone: string
  repository: string
  repositoryHooks: string
  repositoryPoints: string
  repositoryLong: string
  repositoryOtherHost: string
  repositorySomeSections: string
  repositoryLenient: string
  repositoryException: string
  repositoryPending: string
  repositoryNeverIntegrated: string
  repositoryIgnored: string
  repositoryStageSoon: string
  repositoryWaiverSoon: string
  repositoryPolicyMet: string
  repositoryStageLater: string
  repositoryUnpolicedAdministered: string
  repositoryUnpoliced: string
  repositoryUnclassified: string
  repositoryCiError: string
  repositoryWaived: string
  repositoryWaiverExpired: string
  repositoryUnverified: string
  releaseUnverified: string
  repositoryArchived: string
  repositoryYoungHistory: string
  repositoryHistoryPaged: string
  commit: string
  commitVerification: string
  commitUnknown: string
  commitPushed: string
  commitPushedOnce: string
  commitDelivered: string
  commitLocalOnly: string
  commitBusy: string
  release: string
  releaseFilters: string
  releasesNoMatch: string
  repositoryFilters: string
  repositoriesNoMatch: string
  repositoriesToFix: string
  repositoriesNotChecked: string
  repositoriesNeverSetUp: string
  repositoriesExempt: string
  repositoriesInOrder: string
  repositoriesDelivery: string
  repositoriesArchived: string
  repositoryAssignment: string
  attestation: string
  attestationPassed: string
  attestationError: string
  attestationHook: string
  attestationUnlinkedHook: string
  attestationLong: string
  advisoryReview: string
  rule: string
  ruleLong: string
  ruleVersions: string
  ruleFiles: string
  ruleFailing: string
  ruleNeverFailed: string
  ruleOlder: string
  ruleArchived: string
  ruleMissing: string
  ruleSet: string
  ruleSetUnrequired: string
}

export const fixtureTargets: {
  newestByPoint: string[]
  repositoryOverview: string
  completedRuleSets: string
  repositoryPolicies: string[]
  history: string
  releases: string
  deployments: string
  releaseHistory: string
  releaseDetails: string[]
  rules: string
  ruleSets: string
  ruleSetDetails: string[]
  ruleSetCompliance: string[]
  details: string[]
  ruleDetails: string[]
}

interface ChartCases<Case> {
  typical: Case
  empty: Case
  dense: Case
}

interface TimeSeriesCase {
  heading: string
  start: string
  end: string
  forecastFrom?: string
  valueLabel: string
  stacked: boolean
  series: Series[]
}

export const chartFixtures: {
  timeSeries: ChartCases<TimeSeriesCase> & { line: TimeSeriesCase }
  rankedBars: ChartCases<{
    heading: string
    labelHeading: string
    valueHeading: string
    items: RankedItem[]
  }>
  intervalTimeline: ChartCases<{
    heading: string
    labelHeading: string
    start: string
    end: string
    rows: { key: string; label: string; href?: string; intervals: Interval[] }[]
  }>
}
