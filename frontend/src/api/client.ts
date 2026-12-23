import type {
  CountOptions,
  ExemptionReport,
  HookCoverageReport,
  HookFrictionReport,
  PageOptions,
  RuleEffectivenessReport,
  RuleFailures,
  RuleSetVersionsReport,
  StateChangesReport,
} from './report-types'
import type {
  PoliciesAsOf,
  PolicyRegistration,
  PolicySummary,
} from './policy-types'
import type {
  ReleaseDetail,
  ReleaseFilters,
  ReleasesReport,
  ReleaseVerdict,
} from './release-types'
// Browser API v1: why/contracts/browser/.
type Overall = 'PASS' | 'FAIL' | 'ERROR'

export interface RepositoryOverview {
  heartbeat: { completed_at: string | null; stale: boolean }
  repositories: RepositoryOverviewEntry[]
}

interface PolicySnapshot {
  outcome: PolicyOutcome
  reasons: {
    set: { source: string; path: string; id: string }
    outcome: Exclude<PolicyOutcome, 'met'>
    /** Present for a waived set only. */
    reason?: string
    expires?: string
  }[]
}

export interface RepositoryOverviewEntry {
  repository: string
  platform: string | null
  managed: boolean
  archived: boolean
  state: 'unknown' | 'never_integrated' | 'current' | 'pending' | 'overdue'
  status_token:
    | 'status-not-run'
    | 'status-failed'
    | 'status-passed'
    | 'status-allowed'
    | 'status-warning'
  heartbeat_completed_at: string | null
  latest_check: {
    id: string
    commit: string
    overall: Overall
    received_at: string
  } | null
  head: {
    branch: string
    commit: string
    committed_at: string
    observed_at: string
    direct_evidence: boolean
  } | null
  /** Since when the status holds; absent or null when the history starts later. */
  since?: string | null
  pending_since: string | null
  pending_age_seconds: number | null
  overdue_step: number | null
  overdue_steps: number | null
  observed_heads_since_evidence: number
  last_evidence_at: string | null
  latest_release: {
    version: string
    commit: string
    received_at: string
  } | null
  latest_deployment: { owner: string; name: string; received_at: string } | null
  monitoring: 'full' | 'lenient' | 'ignored'
  monitoring_note: string | null
  monitoring_set_by: string | null
  monitoring_set_by_name: string | null
  monitoring_set_at: string | null
  viewer_administers: boolean
  viewer_permission?: ViewerPermission | null
  viewer_administers_owner?: boolean
  /** The CODEOWNERS path on the default branch; null when none or not reported yet. */
  ownership_file?: string | null
  policy?: (PolicySnapshot & { unmet_since?: string | null }) | null
  /** The next change of the summary, also when `policy` is null. */
  policy_next?: (PolicySnapshot & { date: string }) | null
}

type ViewerPermission = 'pull' | 'triage' | 'push' | 'maintain' | 'admin'

export interface PolicyOwner {
  platform: string
  host: string
  owner: string
}

export interface PolicySource {
  source: string
  path: string
  ref: string
}

interface PolicyActor {
  policy: PolicySource
  actor: string
  actor_name: string
  occurred_at: string
}

/**
 * A registered state of a policy (why:DEC-0065): the identifier that reads it, the commit that first registered
 * its content and the time of its registration. The version is optional and decides nothing.
 */
interface PolicyStateFields {
  registration: string
  version: string | null
  commit: string
  registered_at: string
}

export interface PolicyBinding extends PolicyActor {
  registration: PolicyStateFields | null
}

export interface PolicyBindingEvent extends PolicyActor {
  id: string
  event: 'bound' | 'unbound'
}

export interface PolicyBindings {
  bindings: PolicyBinding[]
  history: PolicyBindingEvent[]
  next_before: string | null
  viewer_administers_owner: boolean
}

export interface Summary {
  id: string
  received_at: string
  sender: string
  /** How the gateway authenticated the sender; null or absent for runs stored before it was recorded. */
  auth_method?: AuthMethod | null
  repository: string
  commit?: string
  linked_commit?: string
  agent?: string
  context?: string
  execution_points: string[]
  overall: Overall
  warn_count: number
  not_run_count: number
  result_count: number
}

export interface CommitAttestation extends Summary {
  results: {
    id: string
    name?: string
    description?: string
    kind: 'check' | 'review' | 'integrity'
    status: Overall | 'NOT_RUN' | 'WARN'
    verification: Verification
    rule?: RuleIdentity & { version?: string }
  }[]
}

export interface Attestation extends CommitAttestation {
  rule_sets?: BoundRuleSet[]
  /** The address of the CI run that produced the run; null or absent when none was stored. */
  ci_run_url?: string | null
}

export type Verification =
  | { status: 'verified' }
  | { status: 'unverified'; reason: 'unregistered' | 'mismatch' }

export interface RuleIdentity {
  source: string
  path: string
  id: string
}

export interface BoundRuleSet extends RuleIdentity {
  version: string
  description?: string
  execution_points: string[]
}

interface RuleSetRegistration extends RuleIdentity {
  version: string
  name: string
}

export type CompletedRuleSet = RuleSetRegistration

export interface RepositoryRuleSets {
  repository: string
  sets: CompletedRuleSet[]
}

export interface ReleaseSummary {
  repository: string
  version: string
  commit: string
  received_at: string
  sender: string
  auth_method: 'api_key' | 'github_oidc'
  evidence: { overall: Overall; completed_rule_sets: CompletedRuleSet[] } | null
  /** Present only when the list was read with the verdict. */
  verdict?: ReleaseVerdict
}

export interface DeploymentTarget {
  owner: string
  name: string
}

export type Deployment = Pick<
  ReleaseSummary,
  'repository' | 'sender' | 'auth_method' | 'received_at'
> & {
  id: string
  target: DeploymentTarget
} & (
    | ((
        | { version: string; reported_commit: null }
        | { version: null; reported_commit: string }
      ) &
        (
          | {
              state: 'evidence'
              commit: string
              evidence: NonNullable<ReleaseSummary['evidence']>
            }
          | { state: 'no_evidence'; commit: string; evidence: null }
        ))
    | {
        state: 'release_not_recorded'
        version: string
        reported_commit: null
        commit: null
        evidence: null
      }
  )

export type AuthMethod = ReleaseSummary['auth_method']

interface Registration extends RuleIdentity {
  version: string
  name?: string
  description?: string
  owner?: string
  rule_sets?: RuleSetRegistration[]
}

export interface RegistryCursor extends RuleIdentity {
  version: string
  scan: { through: number; registrations: number }
}

export interface RegisteredRule extends Registration, RegistryCursor {
  kind: 'check' | 'review'
  archived: boolean
  /** Present when the summary describes an older version than the newest. */
  latest_version?: string
}

export interface RegisteredRuleSet extends RuleSetRegistration, RegistryCursor {
  description?: string
  member_count: number
  archived: boolean
}

export interface RegisteredRuleSetVersion extends RuleIdentity {
  version: string
  name?: string
  description?: string
  knowledge?: Record<string, unknown>
  members: (RuleIdentity & {
    version: string
    digest: string
    enabled: boolean
    /** Absent for a registration that did not report it. */
    execution_points?: string[]
    file_change_triggers?: unknown
  })[]
  digest: string
  commit: string
  registered_at: string
}

export interface RuleSetCompliance {
  repository: string
  version: string
  registered: boolean
  complete: boolean
  non_passing_members: NonPassingMember[]
}

/** A member that blocks completeness; a `PASS` with `verification` is unverified. */
export type NonPassingMember = RuleIdentity & { version: string } & (
    | { status: Exclude<Attestation['results'][number]['status'], 'PASS'> }
    | {
        status: 'PASS'
        verification: Extract<
          Attestation['results'][number]['verification'],
          { status: 'unverified' }
        >['reason']
      }
  )

/** Maps a file path to its registered hash. */
export type FileManifest = Record<string, string>

/** The runs of a rule version at one execution point, aggregated by the ledger. */
interface RuleResult {
  execution_point: string
  runs: number
  failures: number
  last_failure_at?: string
  never_failed: boolean
}

export type RegisteredVersion = Registration & {
  knowledge?: Record<string, unknown>
  /** The parsed rule.toml and both manifests exist only for versions registered under the v2 digest. */
  definition?: Record<string, unknown>
  files?: FileManifest
  shared_files?: FileManifest
  digest: string
  commit: string
  registered_at: string
  results: RuleResult[]
} & ({ kind: 'check' } | { kind: 'review'; blocking: boolean; prompt: string })

const errorCodes = {
  401: 'unauthorized',
  503: 'ledger_unavailable',
} as const

type ApiErrorCode =
  | (typeof errorCodes)[keyof typeof errorCodes]
  | 'attestation_not_found'
  | 'rule_not_found'
  | 'rule_set_not_found'
  | 'release_not_found'
  | 'policy_state_not_found'
  | 'invalid_commit'
  | 'invalid_release'
  | 'invalid_rule_set_identity'
  | 'invalid_identifier'
  | 'invalid_query'
  | 'invalid_monitoring'
  | 'invalid_policy_binding'
  | 'policy_binding_limit'
  | 'repository_not_found'
  | 'forbidden'
  | 'invalid_rule_identity'
  | 'timeout'
  | 'request_failed'

export class ApiError extends Error {
  readonly code: ApiErrorCode

  constructor(code: ApiErrorCode, options?: ErrorOptions) {
    super(code, options)
    this.code = code
    this.name = 'ApiError'
  }
}

// Leave time for the cockpit's five-second ledger request to report its own outcome.
const requestTimeout = 10_000

interface Exchange {
  badRequest: Extract<ApiErrorCode, `invalid_${string}`>
  notFound?: Extract<ApiErrorCode, `${string}_not_found`>
  conflict?: 'policy_binding_limit'
  init?: RequestInit
}

async function send(
  path: string,
  signal: AbortSignal,
  { badRequest, notFound, conflict, init }: Exchange,
): Promise<Response> {
  const deadline = new AbortController()
  const timeout = window.setTimeout(() => deadline.abort(), requestTimeout)
  try {
    signal.throwIfAborted()
    const response = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      signal: AbortSignal.any([signal, deadline.signal]),
    })
    signal.throwIfAborted()
    if (response.status === 401) {
      // The server sends the viewer to sign-in and back to this page.
      window.location.assign(window.location.pathname + window.location.search)
    }

    if (!response.ok) {
      if (response.status === 400) {
        throw new ApiError(badRequest)
      }
      if (response.status === 403) {
        throw new ApiError('forbidden')
      }
      if (response.status === 404 && notFound) {
        throw new ApiError(notFound)
      }
      if (response.status === 409 && conflict) {
        throw new ApiError(conflict)
      }
      const code = errorCodes[response.status as keyof typeof errorCodes]
      throw new ApiError(code ?? 'request_failed')
    }
    return response
  } catch (error) {
    signal.throwIfAborted()
    if (deadline.signal.aborted) {
      throw new ApiError('timeout', { cause: error })
    }
    if (error instanceof ApiError) {
      throw error
    }
    throw new ApiError('request_failed', { cause: error })
  } finally {
    window.clearTimeout(timeout)
  }
}

const freshSignals = new WeakSet<AbortSignal>()
const readAges = new WeakMap<AbortSignal, number>()

/** Makes the reads made with `signal` bypass the server's cache of REQ-0066. */
export function readFresh(signal: AbortSignal): void {
  freshSignals.add(signal)
}

/** The age in seconds of the oldest response read with `signal`, as the server's `Age` states it; zero without one. */
export function readAge(signal: AbortSignal): number {
  return readAges.get(signal) ?? 0
}

function recordAge(signal: AbortSignal, response: Response) {
  const age = Number(response.headers.get('Age') ?? 0)
  if (Number.isFinite(age) && age > readAge(signal)) {
    readAges.set(signal, age)
  }
}

export async function read<T>(
  path: string,
  signal: AbortSignal,
  badRequest: Extract<ApiErrorCode, `invalid_${string}`> = 'invalid_identifier',
  notFound: Extract<
    ApiErrorCode,
    `${string}_not_found`
  > = 'attestation_not_found',
): Promise<T> {
  const response = await send(path, signal, {
    badRequest,
    notFound,
    ...(freshSignals.has(signal)
      ? { init: { headers: { 'Cache-Control': 'no-cache' } } }
      : {}),
  })
  recordAge(signal, response)
  return (await response.json()) as T
}

export type MonitoringWrite =
  | { repository: string; mode: 'lenient' | 'ignored'; note: string }
  | { repository: string }

/** Sets the monitoring mode and note, or clears the setting when only the repository is given. */
export async function writeMonitoring(
  body: MonitoringWrite,
  signal: AbortSignal,
): Promise<void> {
  await send(
    `/v1/repositories/monitoring${'mode' in body ? '' : '/clear'}`,
    signal,
    {
      badRequest: 'invalid_monitoring',
      notFound: 'repository_not_found',
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    },
  )
}

/** The newest attestation of one execution point and context; no `execution_point` for attestations without one. */
export type PointSummary = Summary & { execution_point?: string }

export function newestByExecutionPoint(
  repository: string,
  signal: AbortSignal,
): Promise<PointSummary[]> {
  return read(
    `/v1/attestations/newest-by-point?${new URLSearchParams({ repository })}`,
    signal,
    'invalid_query',
  )
}

/** Names an assignment of the policy compliance summary, optionally with one outcome. */
export interface AssignmentFilter {
  policy: PolicySource
  position: number
  outcome?: PolicyOutcome
}

/** A class of a policy, whose members the overview read keeps. */
export interface ClassFilter {
  policy: PolicySource
  id: string
}

export function repositoryOverview(
  signal: AbortSignal,
  {
    includeArchived = false,
    assignment,
    policyClass,
    property,
  }: {
    includeArchived?: boolean
    assignment?: AssignmentFilter | undefined
    policyClass?: ClassFilter | undefined
    /** A custom property value of the code host, which the ledger applies as it is today. */
    property?: { name: string; value: string } | undefined
  } = {},
): Promise<RepositoryOverview> {
  const query = new URLSearchParams()
  if (property) {
    query.set('property', property.name)
    query.set('value', property.value)
  }
  if (policyClass) {
    query.set('class_source', policyClass.policy.source)
    query.set('class_path', policyClass.policy.path)
    query.set('class_ref', policyClass.policy.ref)
    query.set('class_id', policyClass.id)
  }
  if (includeArchived) {
    query.set('include_archived', 'true')
  }
  if (assignment) {
    const { policy, position, outcome } = assignment
    query.set('policy_source', policy.source)
    query.set('policy_path', policy.path)
    query.set('policy_ref', policy.ref)
    query.set('assignment', String(position))
    if (outcome) {
      query.set('outcome', outcome)
    }
  }
  return read(
    `/v1/repositories/overview${query.size > 0 ? `?${query}` : ''}`,
    signal,
    'invalid_query',
  )
}

export function policyBindings(
  owner: PolicyOwner,
  signal: AbortSignal,
  before?: string,
): Promise<PolicyBindings> {
  const { platform, host, owner: name } = owner
  const query = new URLSearchParams({ platform, host, owner: name })
  if (before) {
    query.set('before', before)
  }
  return read(`/v1/policy-bindings?${query}`, signal, 'invalid_query')
}

export async function writePolicyBinding(
  owner: PolicyOwner,
  policy: PolicySource,
  action: 'bind' | 'unbind',
  signal: AbortSignal,
): Promise<void> {
  await send(
    `/v1/policy-bindings${action === 'unbind' ? '/remove' : ''}`,
    signal,
    {
      badRequest: 'invalid_policy_binding',
      conflict: 'policy_binding_limit',
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ owner, policy }),
      },
    },
  )
}

export type PolicyOutcome =
  | 'no_evidence'
  | 'missing'
  | 'outdated'
  | 'failing'
  | 'waived'
  | 'met'

export function policySummary(
  owner: PolicyOwner,
  signal: AbortSignal,
): Promise<PolicySummary> {
  const { platform, host, owner: name } = owner
  return read(
    `/v1/policy-bindings/summary?${new URLSearchParams({ platform, host, owner: name })}`,
    signal,
    'invalid_query',
  )
}

/** What the policies of an owner required at the end of a past day. */
export function policiesAsOf(
  owner: PolicyOwner,
  date: string,
  signal: AbortSignal,
): Promise<PoliciesAsOf> {
  const { platform, host, owner: name } = owner
  return read(
    `/v1/policy-bindings/as-of?${new URLSearchParams({ platform, host, owner: name, date })}`,
    signal,
    'invalid_query',
  )
}

export interface RequiredSet {
  set: { source: string; path: string; id: string }
  minimum: {
    version: string
    date: string
    policy: PolicyState
    assignment: number
  } | null
  bound_version: string | null
  outcome: PolicyOutcome | null
  /** Since when the outcome holds; absent or null when the history starts later. */
  since?: string | null
  non_passing_members: NonPassingMember[]
  waiver: {
    reason: string
    expires: string
    policy: PolicyState
    ready: boolean
  } | null
  announced: { date: string; minimum_version: string; ready: boolean }[]
}

export interface RepositoryPolicy {
  sets: RequiredSet[]
  /** The CI run the outcomes rest on; null without one. */
  latest_check?: RepositoryOverviewEntry['latest_check']
}

export function repositoryPolicy(
  repository: string,
  signal: AbortSignal,
): Promise<RepositoryPolicy> {
  return read(
    `/v1/repositories/policy?${new URLSearchParams({ repository })}`,
    signal,
    'invalid_query',
  )
}

export interface MonitoringEvent {
  id: string
  event: 'set' | 'clear'
  mode: 'lenient' | 'ignored' | null
  note: string | null
  actor: string
  actor_name: string
  occurred_at: string
}

export function monitoringHistory(
  repository: string,
  limit: number,
  signal: AbortSignal,
  before?: string,
): Promise<MonitoringEvent[]> {
  const query = new URLSearchParams({ repository, limit: String(limit) })
  if (before !== undefined) {
    query.set('before', before)
  }
  return read(
    `/v1/repositories/monitoring-history?${query}`,
    signal,
    'invalid_query',
  )
}

export function completedRuleSets(
  signal: AbortSignal,
): Promise<RepositoryRuleSets[]> {
  return read('/v1/repositories/completed-rule-sets', signal)
}

function readRuns<T>(path: string, options: PageOptions, signal: AbortSignal) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(options)) {
    for (const item of [value ?? []].flat()) {
      query.append(key, String(item))
    }
  }
  const suffix = query.size > 0 ? `?${query}` : ''
  return read<T>(`/v1/attestations${path}${suffix}`, signal, 'invalid_query')
}

export const attestationPage = (options: PageOptions, signal: AbortSignal) =>
  readRuns<Summary[]>('', options, signal)

export const attestationCount = (options: CountOptions, signal: AbortSignal) =>
  readRuns<{ total: number }>('/count', options, signal)

const pageSize = 100

async function readPages<T>(
  path: string,
  query: URLSearchParams,
  signal: AbortSignal,
  { key, cursor }: { key: (entry: T) => string; cursor: (entry: T) => string },
): Promise<T[]> {
  const entries = new Map<string, T>()
  const cursors = new Set<string>()
  while (true) {
    const page = await read<T[]>(`${path}?${query}`, signal, 'invalid_query')
    for (const entry of page) {
      // The newest entry for a key can change while pages are in flight.
      const identity = key(entry)
      if (!entries.has(identity)) {
        entries.set(identity, entry)
      }
    }
    if (page.length < pageSize) {
      return [...entries.values()]
    }
    const last = page.at(-1)
    if (!last) {
      throw new ApiError('ledger_unavailable')
    }
    const before = cursor(last)
    if (cursors.has(before)) {
      throw new ApiError('ledger_unavailable')
    }
    cursors.add(before)
    query.set('before', before)
  }
}

export function releases(
  repository: string | null,
  signal: AbortSignal,
  filters: ReleaseFilters = {},
): Promise<ReleaseSummary[]> {
  const path = repository === null ? '/v1/releases/latest' : '/v1/releases'
  const query = new URLSearchParams({ limit: String(pageSize) })
  for (const [key, values] of Object.entries(filters)) {
    for (const value of [values ?? []].flat()) {
      query.append(key, value)
    }
  }
  if (repository !== null) {
    query.set('repository', repository)
  }

  return readPages<ReleaseSummary>(path, query, signal, {
    key: (entry) => (repository === null ? entry.repository : entry.version),
    cursor: (entry) =>
      JSON.stringify({ repository: entry.repository, version: entry.version }),
  })
}

export function repositoryReleases(
  repository: string,
  count: number,
  signal: AbortSignal,
  { verdict = false } = {},
): Promise<ReleaseSummary[]> {
  const query = new URLSearchParams({ limit: String(count), repository })
  if (verdict) {
    query.set('verdict', 'true')
  }
  return read<ReleaseSummary[]>(
    `/v1/releases?${query}`,
    signal,
    'invalid_query',
  )
}

export function deployments(
  signal: AbortSignal,
  repository?: string,
): Promise<Deployment[]> {
  const query = new URLSearchParams({ limit: String(pageSize) })
  if (repository !== undefined) {
    query.set('repository', repository)
  }
  return readPages<Deployment>('/v1/deployments', query, signal, {
    key: ({ target, repository: name }) =>
      JSON.stringify([target.owner, target.name, name]),
    cursor: ({ id }) => id,
  })
}

export function getCommitDetail(
  repository: string,
  commit: string,
  signal: AbortSignal,
): Promise<CommitAttestation[]> {
  const query = new URLSearchParams({ repository, commit })
  return read(`/v1/commits/detail?${query}`, signal, 'invalid_commit')
}

/** A push record states which commits a pre-push run sent out, not that the remote accepted them. */
export interface CommitPush {
  received_at: string
  sender: string
  /** Null for records whose truncation is unknown. */
  truncated: boolean | null
  pre_push: { id: string; execution_points: string[]; overall: Overall } | null
  ref_updates: {
    ref: string
    old: string | null
    new: string
    check: { id: string; overall: Overall } | null
  }[]
  commits: {
    commit: string
    runs: { execution_point: string; count: number; not_passed: number }[]
  }[]
}

export function getCommitPushes(
  repository: string,
  commit: string,
  signal: AbortSignal,
): Promise<CommitPush[]> {
  const query = new URLSearchParams({ repository, commit })
  return read(`/v1/commits/pushes?${query}`, signal, 'invalid_commit')
}

export function getRelease(
  repository: string,
  version: string,
  signal: AbortSignal,
): Promise<ReleaseDetail> {
  const query = new URLSearchParams({ repository, version })
  return read(
    `/v1/releases/detail?${query}`,
    signal,
    'invalid_release',
    'release_not_found',
  )
}

export async function getAttestation(
  id: string,
  signal: AbortSignal,
): Promise<Attestation> {
  // These segments resolve to a different endpoint instead of reaching the identifier handler.
  if (['', '.', '..', 'newest-by-point'].includes(id)) {
    throw new ApiError('invalid_identifier')
  }

  return await read(`/v1/attestations/${encodeURIComponent(id)}`, signal)
}

const rulePageSize = 100

/** Reads archived rules too; the Rules view filters them. A search term matches every registered version. */
export function registeredRules(
  before: string | null,
  signal: AbortSignal,
  search?: string,
): Promise<RegisteredRule[]> {
  return registryPage('/v1/rules', before, signal, search)
}

function cursorFor({ source, path, id, version, scan }: RegistryCursor) {
  return JSON.stringify({ source, path, id, version, scan })
}

/** Follows the registry cursors until a page is not full. */
export async function readRegistryPages<T extends RegistryCursor>(
  page: (before: string | null, signal: AbortSignal) => Promise<T[]>,
  signal: AbortSignal,
) {
  const entries: T[] = []
  const cursors = new Set<string>()
  let before: string | null = null
  while (true) {
    const items: T[] = await page(before, signal)
    entries.push(...items)
    if (items.length < rulePageSize) {
      return entries
    }
    const last = items.at(-1)
    if (!last) {
      throw new ApiError('ledger_unavailable')
    }
    before = cursorFor(last)
    if (cursors.has(before)) {
      throw new ApiError('ledger_unavailable')
    }
    cursors.add(before)
  }
}

export function registeredRuleSets(
  before: string | null,
  signal: AbortSignal,
): Promise<RegisteredRuleSet[]> {
  return registryPage('/v1/rule-sets', before, signal)
}

function registryPage<T>(
  path: string,
  before: string | null,
  signal: AbortSignal,
  search?: string,
): Promise<T[]> {
  const query = new URLSearchParams({
    limit: String(rulePageSize),
    include_archived: 'true',
  })
  if (search !== undefined) {
    query.set('q', search)
  }
  if (before !== null) {
    query.set('before', before)
  }
  return read(`${path}?${query}`, signal, 'invalid_query')
}

export function ruleSetCompliance(
  { source, path, id }: RuleIdentity,
  signal: AbortSignal,
): Promise<RuleSetCompliance[]> {
  return read(
    `/v1/rule-sets/compliance?${new URLSearchParams({ source, path, id })}`,
    signal,
    'invalid_query',
  )
}

export function registeredRuleSetVersions(
  identity: URLSearchParams,
  signal: AbortSignal,
): Promise<RegisteredRuleSetVersion[]> {
  return read(
    `/v1/rule-sets/detail?${identity}`,
    signal,
    'invalid_rule_set_identity',
    'rule_set_not_found',
  )
}

export function registeredVersions(
  identity: URLSearchParams,
  signal: AbortSignal,
): Promise<RegisteredVersion[]> {
  return read(
    `/v1/rules/detail?${identity}`,
    signal,
    'invalid_rule_identity',
    'rule_not_found',
  )
}

/** The reports of why:DEC-0067. The point in time takes a repository and a date instead of a scope and a period. */
export type ReportKind = keyof ReportResponses

export interface ReportDay {
  date: string
  without_history: number
  statuses: Record<RepositoryOverviewEntry['state'], number>
  verdicts: { pass: number; fail: number; error: number }
  outcomes: Record<PolicyOutcome, number>
  monitoring: { lenient: number; ignored: number }
  /** The repositories with history by their state at the end of the day; absent for policy and Rule Set scopes. */
  states?: Record<'in_order' | 'to_fix' | 'not_checked' | 'exempt', number>
}

export interface ComplianceReport {
  repositories: number
  /** The first day recorded for the repositories in scope, or null when nothing is recorded. */
  recorded_since?: string | null
  days: ReportDay[]
  owners: (PolicyOwner & {
    repositories: number
    /** The first day recorded for the owner's repositories in scope. */
    recorded_since?: string | null
    days: ReportDay[]
  })[]
}

export interface Violation {
  repository: string
  set: RuleIdentity
  start: string
  end: string | null
  history_start: boolean
  /** The outcome of the interval: any with `outcomes=all`, an unmet one with `outcomes=unmet`, else failing. */
  outcome?: PolicyOutcome
  /** The outcome that ends the interval, `not_required` once no stage requires the Rule Set; null while open. */
  next_outcome?: PolicyOutcome | 'not_required' | null
}

export interface ViolationReport {
  repositories: number
  recorded_since?: string | null
  violations: Violation[]
}

export interface PolicyState extends PolicySource, PolicyStateFields {}

export interface PointInTimeReport {
  repositories: 0 | 1
  history: boolean
  status: {
    state: RepositoryOverviewEntry['state']
    verdict: Overall | null
    step: number | null
  } | null
  monitoring: { mode: 'lenient' | 'ignored'; note: string } | null
  /** The check attestation in force at the end of the day; null when none had been recorded by then. */
  check?: RepositoryOverviewEntry['latest_check']
  policies: (PolicyState & { classes: string[] })[]
  sets: {
    set: RuleIdentity
    minimum_version: string
    stage_date: string
    policy: PolicyState
    assignment: number
    waiver: { reason: string; expires: string } | null
    outcome: PolicyOutcome | 'not_required' | null
  }[]
}

export type {
  CountOptions,
  PageOptions,
  Exemption,
  ExemptionReport,
  HookCoverageReport,
  HookFrictionPoint,
  HookFrictionReport,
  RuleEffectivenessReport,
  RuleFailureEntry,
  RuleFailures,
  RuleSetVersionsReport,
  StateChangesReport,
} from './report-types'
export type {
  PoliciesAsOf,
  PolicyAsOf,
  PolicyAssignment,
  PolicyClass,
  PolicyCompliance,
  PolicyRegistration,
  PolicySummary,
  PolicyWaiver,
} from './policy-types'
export type {
  ReleaseDetail,
  ReleaseFilters,
  RequiredRuleSet,
  ReleasesReport,
  ReleaseVerdict,
} from './release-types'

interface ReportResponses {
  compliance: ComplianceReport
  violations: ViolationReport
  exemptions: ExemptionReport
  'rule-effectiveness': RuleEffectivenessReport
  'hook-friction': HookFrictionReport
  'hook-coverage': HookCoverageReport
  releases: ReleasesReport
  'state-changes': StateChangesReport
  'rule-set-versions': RuleSetVersionsReport
}

/** Reads a report for the scope and period in `query`, which the ledger validates. */
export function report<Kind extends ReportKind>(
  kind: Kind,
  query: URLSearchParams,
  signal: AbortSignal,
): Promise<ReportResponses[Kind]> {
  return read(`/v1/reports/${kind}?${query}`, signal, 'invalid_query')
}

/** The visible repositories in which one rule failed in a period, read through the cache like a report. */
export function ruleFailures(
  query: URLSearchParams,
  signal: AbortSignal,
): Promise<RuleFailures> {
  return read(`/v1/rules/failures?${query}`, signal, 'invalid_query')
}

export function pointInTimeReport(
  repository: string,
  date: string,
  signal: AbortSignal,
): Promise<PointInTimeReport> {
  return read(
    `/v1/reports/point-in-time?${new URLSearchParams({ repository, date })}`,
    signal,
    'invalid_query',
  )
}

/** Reads one registered policy state whole (CON-0031). */
export function policyRegistration(
  { source, path, ref, registration }: PolicySource & { registration: string },
  signal: AbortSignal,
): Promise<PolicyRegistration> {
  return read(
    `/v1/policy-registrations/detail?${new URLSearchParams({ source, path, ref, registration })}`,
    signal,
    'invalid_query',
  )
}
