import type {
  DayMark,
  Interval,
  RankedItem,
  Series,
} from '../../frontend/src/charts'
import type { TimelineMark } from '../../frontend/src/components/pb-interval-timeline'
import type { RepositoryOverviewEntry } from '../../frontend/src/api/client'

export function respond(
  target: string,
):
  | { status: number; body: unknown; delay?: number; expectedError?: string }
  | undefined
export function withConditions(
  entry: RepositoryOverviewEntry,
): RepositoryOverviewEntry
export function createPolicyFixture(): (
  url: URL,
  method?: string,
  body?: unknown,
) => { status: number; body: unknown } | undefined
export function requiredSetResponse(
  url: URL,
): { status: number; body: unknown } | undefined
/** A waiver as the document of a policy declares it. */
interface PolicyWaiver {
  repository: string
  rule_set: { source: string; path: string; id: string }
  reason: string
  expires: string
}
/** A registered policy state with its document (CON-0031), as far as the tests read it. */
interface PolicyRegistration {
  commit: string
  document: {
    classes: Record<
      string,
      | { type: 'all' }
      | { type: 'attribute'; name: string; values: string[] }
      | { type: 'repositories'; repositories: string[] }
    >
    assignments: { stages: { date: string; minimum_version: string }[] }[]
    waivers: PolicyWaiver[]
  }
}
export const policyRegistrationFixture: PolicyRegistration
export const policyWaivers: readonly PolicyWaiver[]
export const policyDays: { beforeBindings: string; replaced: string }
export const policyOwners: {
  administrator: string
  viewer: string
  empty: string
  large: string
  pending: string
  met: string
  unbound: string
  hidden: string
}
export const fixtureCounts: {
  readonly latestReleases: number
  readonly deployments: number
}
type OverviewVariant = {
  heartbeat: { completed_at: string | null; stale: boolean }
  repositories: RepositoryOverviewEntry[]
}
export const dashboardOverviews: Record<
  'scope-administrator' | 'scope-developer' | 'dashboard-empty',
  OverviewVariant
> &
  Record<string, OverviewVariant | undefined>
export const organizationOverviews: Record<
  'organizations-several' | 'organizations-one' | 'organizations-none',
  {
    heartbeat: { completed_at: string | null; stale: boolean }
    repositories: RepositoryOverviewEntry[]
  }
>
export const readOnlyRepository: string
export const sharedRowRepository: string
export const pagedHistoryRepository: string
export const unsteadyRerunsRepository: string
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
export const historyRepository: string
export const youngHistoryRepository: string
export const youngOwner: { platform: string; host: string; owner: string }
export const acmeRepositories: readonly string[]
export const propertyFixture: { name: string; value: string }
export const hiddenPolicy: { source: string; path: string; ref: string }
export const policySource: { source: string; path: string; ref: string }
export const historyDays: {
  recorded: string
  withRun: string
  beforeHistory: string
}
export const reviewTargets: {
  policies: string
  policiesViewer: string
  policiesEmpty: string
  policiesUnbound: string
  policiesHidden: string
  organizationsPolicies: string
  policiesLarge: string
  policiesPending: string
  policiesMet: string
  policiesOnDay: string
  policiesBeforeBindings: string
  deploymentFilters: string
  deploymentsByRepository: string
  runDeciding: string
  runMissing: string
  rulesAdoption: string
  rulesOrganizations: string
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
  repositorySomeSections: string
  repositoryLenient: string
  repositoryException: string
  repositoryPending: string
  repositoryHooksOnly: string
  repositoryNeverIntegrated: string
  repositoryIgnored: string
  repositoryIgnoredToFix: string
  repositoryIgnoredInOrder: string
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
  repositoryDeleted: string
  repositoryUnknown: string
  repositoryArchived: string
  repositoryYoungHistory: string
  repositoryHistoryPaged: string
  commit: string
  commitVerdict: string
  commitVerification: string
  commitUnknown: string
  commitPushed: string
  commitPushedOnce: string
  commitDelivered: string
  commitLocalOnly: string
  commitBusy: string
  commitMatrix: string
  release: string
  releaseFilters: string
  releasesNoMatch: string
  repositoryFilters: string
  repositoriesFailingRules: string
  repositoriesNoMatch: string
  repositoriesToFix: string
  repositoriesOnDay: string
  repositoriesNotChecked: string
  repositoriesNeverSetUp: string
  repositoriesExempt: string
  repositoriesInOrder: string
  repositoriesWaived: string
  repositoriesDelivery: string
  repositoriesDeliveryVerdicts: string
  repositoriesArchived: string
  repositoriesDeleted: string
  repositoriesUnverified: string
  repositoriesReusedName: string
  repositoriesAsideDelivery: string
  repositoryAssignment: string
  attestation: string
  attestationUnverified: string
  attestationUnverifiedLocal: string
  attestationPassed: string
  attestationError: string
  attestationHook: string
  attestationUnlinkedHook: string
  attestationLong: string
  advisoryReview: string
  rule: string
  ruleLong: string
  ruleEncoded: string
  ruleVersions: string
  ruleFiles: string
  ruleFailing: string
  ruleNeverFailed: string
  ruleOlder: string
  ruleArchived: string
  ruleMissing: string
  ruleSet: string
  ruleSetLagging: string
  ruleSetUnrequired: string
  ruleSetBehind: string
  ruleSetMet: string
  ruleSetManyBehind: string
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
  bars?: boolean
  series: Series[]
  markers?: DayMark[]
}

interface RankedBarsCase {
  heading: string
  headings: { label: string; value: string; note?: string }
  noun: string
  unit?: string
  items: RankedItem[]
}

interface IntervalTimelineCase {
  heading: string
  labelHeading: string
  start: string
  end: string
  markers?: TimelineMark[]
  rows: {
    key: string
    label: string
    href?: string
    group?: string
    tall?: boolean
    intervals: Interval[]
  }[]
}

export const chartFixtures: {
  timeSeries: ChartCases<TimeSeriesCase> & {
    line: TimeSeriesCase
    outcomes: TimeSeriesCase
  }
  sparkline: Record<
    'typical' | 'level' | 'partial' | 'short',
    {
      label: string
      tone: 'passed' | 'failed' | 'not-run'
      start: string
      end: string
      values: (number | null)[]
    }
  >
  dailyBars: ChartCases<TimeSeriesCase>
  rankedBars: ChartCases<RankedBarsCase> & { share: RankedBarsCase }
  shareBar: Record<
    'typical' | 'zero' | 'full' | 'oneOfMany' | 'allButOne',
    { value: number; total: number }
  >
  intervalTimeline: ChartCases<IntervalTimelineCase> & {
    history: IntervalTimelineCase
  }
}
