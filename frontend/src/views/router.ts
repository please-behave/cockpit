import {
  evidenceRoute,
  releaseRoute,
  replacedEvidenceList,
  replacedReleaseAddress,
} from './evidence-address'
import type {
  AssignmentFilter,
  ClassFilter,
  PolicyOutcome,
  PolicyOwner,
  PolicySource,
  RepositoryOverviewEntry,
  RuleIdentity,
} from '../api/client'
import type { FilterChange } from '../components/filter-state'
import { ownerName, shortName } from '../components/pb-short-name'
import type { DashboardHealth } from '../repository-health'
import {
  reasonStates,
  type RepositoryState,
  type StateReason,
} from '../repository-state'
import {
  coveringPeriod,
  defaultPeriod,
  periodOf,
  type PeriodDays,
} from '../period'
import {
  currentScope,
  noOrganization,
  scopeKeys,
  scopeSearch,
  type ScopeChange,
  withoutScope,
} from '../scope'

export type Route =
  | { view: 'overview'; search: string }
  | { view: 'history'; search: string }
  | { view: 'repositories'; search: string }
  | { view: 'releases'; search: string }
  | { view: 'deployments'; search: string }
  | { view: 'local-checks'; search: string }
  | {
      view: 'repository'
      organization: string
      name: string
      host?: string
      /** Absent for the default period. */
      period?: PeriodDays
      /** A past day the page shows, up to yesterday. */
      on?: string
    }
  | { view: 'organizations' }
  | { view: 'glossary' }
  | { view: 'statement' }
  | {
      view: 'policies'
      organization: string
      /** The host and platform the address names, where the organization alone is not enough. */
      host?: string
      platform?: string
      /** Absent for the default period. */
      period?: PeriodDays
    }
  | {
      view: 'release'
      organization: string
      name: string
      /** The host the address names, where the organization and name alone are not enough. */
      host?: string
      version: string
    }
  | { view: 'detail'; id: string }
  | { view: 'commit'; repository: string; commit: string }
  | { view: 'rules'; search: string }
  | { view: 'rule'; search: string; version: string | null; query: string }
  | {
      view: 'rule-set'
      search: string
      version: string | null
      /** The whole query, which carries the page filters beside the identity. */
      query: string
    }
  | { view: 'reports' }
  | { view: 'report'; report: ReportName; search: string }
  | { view: 'not-found' }

/** The reports of the catalog (why:DEC-0048), by their path below `/reports/`. */
export type ReportName =
  | 'compliance'
  | 'violations'
  | 'exemptions'
  | 'rule-effectiveness'
  | 'hook-friction'
  | 'hook-coverage'
  | 'point-in-time'

interface CommitOrigin {
  commitFrom: string
}

export type Origin = 'history' | CommitOrigin

function commitOriginView(path: string) {
  const { view } = routeFor(path)
  return view === 'detail' || view === 'history' || view === 'repository'
    ? view
    : undefined
}

function originOf(state: unknown): Origin | undefined {
  const origin = (state as { origin?: unknown } | null)?.origin
  if (origin === 'history') {
    return origin
  }
  const commitFrom = (origin as Partial<CommitOrigin> | null)?.commitFrom
  if (typeof commitFrom === 'string' && commitOriginView(commitFrom)) {
    return { commitFrom }
  }
  return undefined
}

function isPlainClick(event: MouseEvent): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  )
}

/**
 * The page of a repository: its organization and short name; `host` is written only when the
 * caller knows that another host holds the same organization and name.
 */
/** The page of a repository; the period is omitted when it is the default. */
export function repositoryPath(
  repository: string,
  withHost = false,
  {
    period,
    on,
  }: { period?: PeriodDays | undefined; on?: string | undefined } = {},
) {
  const path = `${routePatterns.repositories}/${encodeURIComponent(ownerName(repository))}/${encodeURIComponent(shortName(repository))}`
  const query = new URLSearchParams()
  if (withHost) {
    query.set('host', repository.split('/')[0] ?? '')
  }
  if (period !== undefined && period !== defaultPeriod) {
    query.set('period', String(period))
  }
  if (on) {
    query.set('on', on)
  }
  return query.size > 0 ? `${path}?${query}` : path
}

const calendarDate = /^\d{4}-\d{2}-\d{2}$/u

const todayUtc = () => new Date().toISOString().slice(0, 10)

/** A valid calendar date in the form YYYY-MM-DD. */
function isCalendarDate(value: string | null): value is string {
  return (
    value !== null &&
    calendarDate.test(value) &&
    new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)
  )
}

/** A past day the repository page can show: a valid calendar date before today (UTC). */
function pastDay(value: string | null): string | undefined {
  return isCalendarDate(value) && value < todayUtc() ? value : undefined
}

/** The one repository a report address names as its whole scope, or undefined. */
function reportRepository(params: URLSearchParams) {
  const repository = params.get('repository')?.trim()
  const otherScope = [...params.keys()].some(
    (key) =>
      ['platform', 'host', 'owner'].includes(key) ||
      key.startsWith('policy_') ||
      key.startsWith('rule_set_'),
  )
  return repository && params.getAll('repository').length === 1 && !otherScope
    ? repository
    : undefined
}

/** The statement for a scope over the last 90 days. */
export function statementPath(scope: Record<string, string> = {}) {
  const query = new URLSearchParams(scope)
  return query.size > 0
    ? `${routePatterns.statement}?${query}`
    : routePatterns.statement
}

/** The policies page of an organization; `full` also names its host and platform. */
export function policiesPath(
  { platform, host, owner }: PolicyOwner,
  full = false,
) {
  const path = `/policies/${encodeURIComponent(owner)}`
  return full ? `${path}?${new URLSearchParams({ platform, host })}` : path
}

export function repositoryOwner(
  repository: string,
  platform: string | null,
): PolicyOwner | undefined {
  const [host, owner, name, extra] = repository.split('/')
  if (!(platform && host && owner && name) || extra !== undefined) {
    return
  }
  return { platform, host, owner }
}

/** The state filters of the repository list, as its address names them. */
export interface RepositoryListFilter {
  s?: readonly RepositoryState[]
  reason?: readonly StateReason[]
  mon?: readonly RepositoryOverviewEntry['monitoring'][]
  /** The date of the next change of a repository's policy. */
  due?: string
  ready?: 'yes' | 'no'
}

/** What each health of the dashboard means on the repository list; without a reason, every reason of the state. */
const healthFilters = {
  failed: { s: 'to-fix' },
  warning: { s: 'not-checked', reason: ['unchecked'] },
  'not-run': { s: 'not-checked', reason: ['not-synced', 'no-commit'] },
  exception: { s: 'exempt', reason: ['lenient'] },
  passed: { s: 'in-order' },
} satisfies Record<
  DashboardHealth,
  { s: RepositoryState; reason?: readonly StateReason[] }
>

function reasonsOf(state: RepositoryState): StateReason[] {
  return (Object.keys(reasonStates) as StateReason[]).filter(
    (reason) => reasonStates[reason] === state,
  )
}

/**
 * The list filter of a selection of dashboard healths. Because the filter keys narrow each other,
 * a state without reasons beside one with reasons lists all of its own reasons.
 */
export function healthListFilter(
  health: readonly DashboardHealth[],
): RepositoryListFilter {
  if (health.length === 0) {
    return { mon: ['full', 'lenient'] }
  }
  const selected = health.map(
    (value): { s: RepositoryState; reason?: readonly StateReason[] } =>
      healthFilters[value],
  )
  const s = [...new Set(selected.map((filter) => filter.s))]
  if (selected.every((filter) => filter.reason === undefined)) {
    return { s }
  }
  const reason = selected.flatMap(
    (filter) => filter.reason ?? reasonsOf(filter.s),
  )
  return { s, reason: [...new Set(reason)] }
}

export function repositoryListPath(
  filter: RepositoryListFilter,
  organization?: string,
) {
  const params = new URLSearchParams()
  for (const key of ['s', 'reason', 'mon'] as const) {
    for (const value of filter[key] ?? []) {
      params.append(key, value)
    }
  }
  for (const key of ['due', 'ready'] as const) {
    const value = filter[key]
    if (value !== undefined) {
      params.set(key, value)
    }
  }
  if (organization !== undefined) {
    params.set('org', organization || noOrganization)
  }
  if (import.meta.env.MODE === 'preview') {
    const preview = new URLSearchParams(location.search)
    if (preview.has('preview')) {
      for (const key of [
        'preview',
        'seed',
        'repositories',
        'attestations',
        'delay',
      ]) {
        const value = preview.get(key)
        if (value !== null) {
          params.set(key, value)
        }
      }
    }
  }
  return `${routePatterns.repositories}?${params}`
}

/** Encodes an assignment as the value of the repository list's assignment filter. */
export function assignmentValue(
  { source, path, ref }: PolicySource,
  position: number,
) {
  return JSON.stringify([source, path, ref, position])
}

export function parseAssignment(value: string): AssignmentFilter | undefined {
  try {
    const parsed: unknown = JSON.parse(value)
    if (Array.isArray(parsed) && parsed.length === 4) {
      const [source, path, ref, position] = parsed
      if (
        [source, path, ref].every((part) => typeof part === 'string' && part) &&
        Number.isSafeInteger(position) &&
        position >= 0
      ) {
        return { policy: { source, path, ref }, position }
      }
    }
  } catch {
    // A hand-edited value that is not JSON names no assignment.
  }
  return undefined
}

/** The class of a policy as one value of the list parameter class. */
export function classValue({ source, path, ref }: PolicySource, id: string) {
  return JSON.stringify([source, path, ref, id])
}

export function parseClass(value: string): ClassFilter | undefined {
  try {
    const parsed: unknown = JSON.parse(value)
    if (Array.isArray(parsed)) {
      const [source, path, ref, id] = parsed as unknown[]
      if (
        parsed.length === 4 &&
        typeof source === 'string' &&
        typeof path === 'string' &&
        typeof ref === 'string' &&
        typeof id === 'string' &&
        source &&
        path &&
        ref &&
        id
      ) {
        return { policy: { source, path, ref }, id }
      }
    }
  } catch {
    // A hand-edited value that is not JSON names no class.
  }
  return undefined
}

/** The repository list of one requirement of a policy, optionally of one outcome. */
export function assignmentListPath(
  policy: PolicySource,
  position: number,
  outcome?: PolicyOutcome,
) {
  return `${routePatterns.repositories}?${new URLSearchParams({
    assignment: assignmentValue(policy, position),
    ...(outcome === undefined ? {} : { outcome }),
  })}`
}

export function commitPath(repository: string, commit: string) {
  return `${routePatterns.commit}?${new URLSearchParams({ repository, commit })}`
}

export const routePatterns = {
  overview: '/overview',
  localChecks: '/local-checks',
  evidence: '/evidence',
  repositories: '/repositories',
  repository: /^\/repositories\/(?<organization>[^/]+)\/(?<name>[^/]+)$/u,
  organizations: '/policies',
  glossary: '/glossary',
  statement: '/statement',
  policies: /^\/policies\/(?<organization>[^/]+)$/u,
  release:
    /^\/releases\/(?<organization>[^/]+)\/(?<name>[^/]+)\/(?<version>.+)$/u,
  commit: '/commits/detail',
  rules: '/rules',
  rule: '/rules/detail',
  ruleSet: '/rule-sets/detail',
  reports: '/reports',
  complianceReport: '/reports/compliance',
  violationReport: '/reports/violations',
  exemptionReport: '/reports/exemptions',
  ruleEffectivenessReport: '/reports/rule-effectiveness',
  hookFrictionReport: '/reports/hook-friction',
  hookCoverageReport: '/reports/hook-coverage',
  pointInTimeReport: '/reports/point-in-time',
  attestation: /^\/runs\/(?<id>[^/]+)$/u,
} as const

const searchViews = new Map<
  string,
  'overview' | 'history' | 'repositories' | 'rules' | 'local-checks'
>([
  [routePatterns.overview, 'overview'],
  [routePatterns.localChecks, 'local-checks'],
  [routePatterns.repositories, 'repositories'],
  [routePatterns.rules, 'rules'],
])

function exactParameters<Key extends string>(
  search: string,
  keys: readonly Key[],
): Record<Key, string> | undefined {
  const params = new URLSearchParams(search)
  const entries = keys.map((key) => [key, params.get(key)] as const)
  return params.size === keys.length && entries.every(([, value]) => value)
    ? (Object.fromEntries(entries) as Record<Key, string>)
    : undefined
}

function parameterRoute(path: string, search: string): Route | undefined {
  if (path === routePatterns.organizations) {
    return { view: 'organizations' }
  }
  if (path === routePatterns.statement) {
    return { view: 'statement' }
  }
  if (path === routePatterns.glossary) {
    return { view: 'glossary' }
  }
  if (path === routePatterns.commit) {
    const values = exactParameters(search, ['repository', 'commit'])
    return values ? { view: 'commit', ...values } : undefined
  }
  return undefined
}

const reportNames = new Map<string, ReportName>([
  [routePatterns.complianceReport, 'compliance'],
  [routePatterns.violationReport, 'violations'],
  [routePatterns.exemptionReport, 'exemptions'],
  [routePatterns.ruleEffectivenessReport, 'rule-effectiveness'],
  [routePatterns.hookFrictionReport, 'hook-friction'],
  [routePatterns.hookCoverageReport, 'hook-coverage'],
  [routePatterns.pointInTimeReport, 'point-in-time'],
])

function reportRoute(path: string, search: string): Route | undefined {
  if (path === routePatterns.reports) {
    return { view: 'reports' }
  }
  const report = reportNames.get(path)
  return report ? { view: 'report', report, search } : undefined
}

export function reportPath(report: ReportName, query?: URLSearchParams) {
  const path = `${routePatterns.reports}/${report}`
  return query?.size ? `${path}?${query}` : path
}

function ruleRoute(path: string, search: string): Route | undefined {
  if (path !== routePatterns.rule && path !== routePatterns.ruleSet) {
    return undefined
  }
  const identity = new URLSearchParams(search)
  const version = identity.get('version')
  identity.delete('version')
  if (path === routePatterns.rule) {
    identity.delete('period')
    return { view: 'rule', search: identity.toString(), version, query: search }
  }
  for (const key of ruleSetFilterKeys) {
    identity.delete(key)
  }
  return {
    view: 'rule-set',
    search: identity.toString(),
    version,
    query: search,
  }
}

/** A decoded path segment; empty when it is malformed. */
function decoded(value: string) {
  try {
    return decodeURIComponent(value)
  } catch (error) {
    if (error instanceof URIError) {
      return ''
    }
    throw error
  }
}

/** The parameters of a policies page; an invalid period counts as absent. */
const policiesKeys = ['platform', 'host', 'period']

/** The policies page of an organization; host and platform are optional and come together. */
function policiesRoute(path: string, search: string): Route | undefined {
  const organization = decoded(
    routePatterns.policies.exec(path)?.groups?.organization ?? '',
  )
  const params = new URLSearchParams(search)
  const keys = [...params.keys()]
  const platform = params.get('platform') || undefined
  const host = params.get('host') || undefined
  if (
    !organization ||
    keys.some((key) => !policiesKeys.includes(key)) ||
    new Set(keys).size !== keys.length ||
    (platform === undefined) !== (host === undefined) ||
    (params.has('platform') && platform === undefined) ||
    (params.has('host') && host === undefined)
  ) {
    return undefined
  }
  const period = periodOf(params.get('period'))
  return {
    view: 'policies',
    organization,
    ...(platform && host ? { platform, host } : {}),
    ...(period === defaultPeriod ? {} : { period }),
  }
}

function repositoryRoute(path: string, search: string): Route | undefined {
  const groups = routePatterns.repository.exec(path)?.groups
  const organization = decoded(groups?.organization ?? '')
  const name = decoded(groups?.name ?? '')
  if (!(organization && name)) {
    return undefined
  }
  const params = new URLSearchParams(search)
  const keys = [...params.keys()]
  if (
    keys.some((key) => !repositoryKeys.includes(key)) ||
    new Set(keys).size !== keys.length ||
    params.get('host') === ''
  ) {
    return undefined
  }
  const host = params.get('host') ?? undefined
  const period = params.has('period')
    ? periodOf(params.get('period'))
    : undefined
  const on = pastDay(params.get('on'))
  // Without a chosen period the history of a past day reaches back to that day, so the timeline marks it.
  const shown =
    period ?? (on === undefined ? undefined : coveringPeriod(on, todayUtc()))
  return {
    view: 'repository',
    organization,
    name,
    ...(host === undefined ? {} : { host }),
    ...(shown === undefined || shown === defaultPeriod
      ? {}
      : { period: shown }),
    ...(on === undefined ? {} : { on }),
  }
}

/** The parameters of a repository page; an invalid period or day counts as absent. */
const repositoryKeys = ['host', 'period', 'on']

function detailRoute(path: string): Route | undefined {
  const detail = routePatterns.attestation.exec(path)?.groups?.id
  if (!detail) {
    return undefined
  }
  try {
    return { view: 'detail', id: decodeURIComponent(detail) }
  } catch (error) {
    if (!(error instanceof URIError)) {
      throw error
    }
    return { view: 'detail', id: '' }
  }
}

/** Reads the view of an address; the scope parameters belong to no view's own query. */
export function routeFor(location: string): Route {
  const query = location.indexOf('?')
  const path = query === -1 ? location : location.slice(0, query)
  const full = query === -1 ? '' : location.slice(query)
  const params = new URLSearchParams(full)
  const search = scopeKeys.some((key) => params.has(key))
    ? withoutScope(full)
    : full
  const searchView = searchViews.get(path)
  if (searchView) {
    return { view: searchView, search }
  }
  return (
    evidenceRoute(path, search) ??
    parameterRoute(path, search) ??
    reportRoute(path, search) ??
    ruleRoute(path, search) ??
    policiesRoute(path, search) ??
    repositoryRoute(path, search) ??
    releaseRoute(path, search) ??
    detailRoute(path) ?? { view: 'not-found' }
  )
}

/** Page filters, order and period of the Rule Set detail; they are not part of its identity. */
export const ruleSetFilterKeys = [
  'q',
  'bound',
  'passed',
  'sort',
  'dir',
  'period',
]

export function rulePath(identity: RuleIdentity, version?: string): string {
  return registryPath('/rules/detail', identity, version)
}

export function ruleSetPath(identity: RuleIdentity, version?: string): string {
  return registryPath('/rule-sets/detail', identity, version)
}

function registryPath(
  route: string,
  { source, path, id }: RuleIdentity,
  version?: string,
): string {
  const query = new URLSearchParams({ source, path, id })
  if (version !== undefined) {
    query.set('version', version)
  }
  return `${route}?${query}`
}

const statusReasons = {
  never_integrated: ['never'],
  overdue: ['unchecked', 'lenient'],
  unknown: ['not-synced', 'no-commit'],
  current: [],
  pending: [],
} satisfies Record<RepositoryOverviewEntry['state'], StateReason[]>

const policyReasons: Record<string, StateReason[]> = {
  violates: ['requirement'],
}

const legacyListKeys = [
  'organization',
  'health',
  'status',
  'policy',
  'monitoring',
]

/**
 * The parameters of the repository list before the four states, written as the parameters that
 * replace them; undefined when the query names none of them.
 */
export function replacedListParameters(
  search: string,
): URLSearchParams | undefined {
  const params = new URLSearchParams(search)
  if (!legacyListKeys.some((key) => params.has(key))) {
    return undefined
  }
  const health = params
    .getAll('health')
    .filter((value): value is DashboardHealth =>
      Object.hasOwn(healthFilters, value),
    )
  const { s = [], reason = [] } =
    health.length > 0 ? healthListFilter(health) : {}
  const reasons = [
    ...reason,
    ...params
      .getAll('status')
      .flatMap((value) =>
        Object.hasOwn(statusReasons, value)
          ? statusReasons[value as keyof typeof statusReasons]
          : [],
      ),
    ...params.getAll('policy').flatMap((value) => policyReasons[value] ?? []),
  ]
  const organizations = params.getAll('organization')
  const monitoring = params.getAll('monitoring')
  for (const key of legacyListKeys) {
    params.delete(key)
  }
  // The repository list named its organization with the filter `organization`, which the scope
  // parameter `org` replaces; the scope names one organization at most.
  const [organization] = organizations
  if (organizations.length === 1 && organization) {
    params.set('org', organization)
  }
  for (const [key, values] of [
    ['s', s],
    ['reason', [...new Set(reasons)]],
    ['mon', monitoring],
  ] as const) {
    for (const value of values) {
      params.append(key, value)
    }
  }
  return params
}

/** Addresses of earlier releases that named a repository by its canonical name. */
const replacedRepositoryPaths = ['/repositories/detail']

/** The page of a repository from the addresses of earlier releases that named it by its canonical name. */
function replacedRepositoryAddress(url: URL): boolean {
  if (!replacedRepositoryPaths.includes(url.pathname)) {
    return false
  }
  const repository = url.searchParams.get('repository')
  if (!repository) {
    return false
  }
  const target = new URL(repositoryPath(repository, true), url)
  url.searchParams.delete('repository')
  for (const [key, value] of url.searchParams) {
    target.searchParams.append(key, value)
  }
  url.pathname = target.pathname
  url.search = target.search
  return true
}

/** The repository page in place of the point in time and the repository scope of the compliance report. */
/** The owner of a compliance report address whose scope is exactly one owner and a period. */
function reportOwnerScope(params: URLSearchParams) {
  const owner = params.get('owner')
  const keys = [...params.keys()]
  return keys.length === 5 &&
    ['platform', 'host', 'owner', 'from', 'to'].every(
      (key) => params.getAll(key).length === 1 && params.get(key),
    )
    ? owner
    : null
}

/** The overview of an organization with the period that covers a report period, or undefined for an invalid one. */
function organizationTrendPath(params: URLSearchParams, today: string) {
  const owner = reportOwnerScope(params)
  const from = params.get('from')
  const to = params.get('to')
  if (
    owner === null ||
    !(isCalendarDate(from) && isCalendarDate(to) && from <= to && to <= today)
  ) {
    return
  }
  const query = new URLSearchParams({ org: owner })
  const period = coveringPeriod(from, today)
  if (period !== defaultPeriod) {
    query.set('period', String(period))
  }
  return `${routePatterns.overview}?${query}`
}

/** The page of local checks of the scope in the address, or of one repository, over a period. */
export function localChecksPath(
  options: { repository?: string; period?: PeriodDays } = {},
) {
  const query = new URLSearchParams()
  if (options.repository !== undefined) {
    query.set('repository', options.repository)
  }
  if (options.period !== undefined && options.period !== defaultPeriod) {
    query.set('period', String(options.period))
  }
  return query.size === 0
    ? routePatterns.localChecks
    : `${routePatterns.localChecks}?${query}`
}

/** The page of local checks for an owner or repository scope of a hook report, or undefined for another scope. */
function hookReportReplacement(params: URLSearchParams, today: string) {
  if (params.size === 0) {
    return routePatterns.localChecks
  }
  const owner = reportOwnerScope(params)
  const repository = reportRepository(params)
  const from = params.get('from')
  const to = params.get('to')
  const valid =
    isCalendarDate(from) && isCalendarDate(to) && from <= to && to <= today
  if (!valid || (owner === null && repository === undefined)) {
    return
  }
  if (repository !== undefined && params.size !== 3) {
    return
  }
  const query = new URLSearchParams(
    owner === null ? { repository: repository ?? '' } : { org: owner },
  )
  const period = coveringPeriod(from, today)
  if (period !== defaultPeriod) {
    query.set('period', String(period))
  }
  return `${routePatterns.localChecks}?${query}`
}

/**
 * The rules page for a rule effectiveness report whose scope it shows: one organization, every
 * visible repository or the viewer's own, over the period that covers the report's dates. Any
 * other scope, a rule selection or a ranking keeps the report.
 */
function rulesReplacement(params: URLSearchParams, today: string) {
  if (params.size === 0) {
    return routePatterns.rules
  }
  const from = params.get('from')
  const to = params.get('to')
  if (
    !(isCalendarDate(from) && isCalendarDate(to) && from <= to && to <= today)
  ) {
    return
  }
  const owner = reportOwnerScope(params)
  const selection = [...params.keys()].filter(
    (key) => key !== 'from' && key !== 'to',
  )
  const only = (key: 'all' | 'mine') =>
    selection.length === 1 &&
    selection[0] === key &&
    params.getAll(key).length === 1 &&
    params.get(key) === 'true'
  let scope: Record<string, string> | undefined
  if (owner !== null) {
    scope = { org: owner }
  } else if (only('all')) {
    scope = { mine: '0' }
  } else if (only('mine')) {
    scope = { mine: '1' }
  }
  if (scope === undefined) {
    return
  }
  const query = new URLSearchParams(scope)
  const period = coveringPeriod(from, today)
  if (period !== defaultPeriod) {
    query.set('period', String(period))
  }
  return `${routePatterns.rules}?${query}`
}

const ruleSetScopeKeys = ['rule_set_source', 'rule_set_path', 'rule_set_id']

/**
 * The Rule Set page at one of its blocks for a report whose scope is exactly one Rule Set and a
 * period, with the period that covers the report's dates; undefined for any other address.
 */
function ruleSetReplacement(
  params: URLSearchParams,
  today: string,
  block: string,
) {
  const from = params.get('from')
  const to = params.get('to')
  const keys = [...ruleSetScopeKeys, 'from', 'to']
  if (
    params.size !== keys.length ||
    !keys.every((key) => params.getAll(key).length === 1 && params.get(key)) ||
    !(isCalendarDate(from) && isCalendarDate(to) && from <= to && to <= today)
  ) {
    return
  }
  const [source = '', path = '', id = ''] = ruleSetScopeKeys.map(
    (key) => params.get(key) ?? '',
  )
  const target = new URL(
    ruleSetPath({ source, path, id }),
    'https://cockpit.invalid',
  )
  const period = coveringPeriod(from, today)
  if (period !== defaultPeriod) {
    target.searchParams.set('period', String(period))
  }
  return `${target.pathname}${target.search}#${block}`
}

/** The pages that replace a report scoped to one organization or the viewer's selection, by report path. */
const scopedReportReplacements = new Map<
  string,
  (params: URLSearchParams, today: string) => string | undefined
>([
  [
    routePatterns.complianceReport,
    (params, today) =>
      organizationTrendPath(params, today) ??
      ruleSetReplacement(params, today, 'met-over-time'),
  ],
  [routePatterns.hookCoverageReport, hookReportReplacement],
  [routePatterns.hookFrictionReport, hookReportReplacement],
  [
    routePatterns.ruleEffectivenessReport,
    (params, today) =>
      rulesReplacement(params, today) ??
      ruleSetReplacement(params, today, 'rules-in-version'),
  ],
])

function replacedReportAddress(url: URL): boolean {
  const params = url.searchParams
  const repository = reportRepository(params)
  const today = todayUtc()
  let target = scopedReportReplacements.get(url.pathname)?.(params, today)
  const owner = reportOwnerScope(params)
  if (owner && url.pathname === routePatterns.exemptionReport) {
    target = `${policiesPath({ platform: params.get('platform') ?? '', host: params.get('host') ?? '', owner }, true)}#exemptions`
  }
  if (repository && url.pathname === routePatterns.pointInTimeReport) {
    const date = params.get('date')
    target =
      isCalendarDate(date) && date <= today
        ? repositoryPath(repository, true, { on: pastDay(date) })
        : undefined
  } else if (repository && url.pathname === routePatterns.complianceReport) {
    const from = params.get('from')
    const to = params.get('to')
    target =
      isCalendarDate(from) && isCalendarDate(to) && from <= to && to <= today
        ? repositoryPath(repository, true, {
            period: coveringPeriod(from, today),
          })
        : undefined
  }
  if (target === undefined) {
    return false
  }
  const replaced = new URL(target, url)
  for (const key of scopeKeys) {
    // A report's own `mine=true` is its scope, which the target already carries.
    if (replaced.searchParams.has(key)) {
      continue
    }
    for (const value of url.searchParams.getAll(key)) {
      replaced.searchParams.append(key, value)
    }
  }
  url.pathname = replaced.pathname
  url.search = replaced.search
  url.hash = replaced.hash
  return true
}

/** The policies page of an organization from the address of earlier releases, which named its owner in full. */
function replacedPoliciesAddress(url: URL): boolean {
  if (url.pathname !== '/organizations/policies') {
    return false
  }
  const keys = ['platform', 'host', 'owner'] as const
  const [platform, host, owner] = keys.map((key) => url.searchParams.get(key))
  if (
    !(platform && host && owner) ||
    keys.some((key) => url.searchParams.getAll(key).length !== 1)
  ) {
    return false
  }
  const target = new URL(policiesPath({ platform, host, owner }, true), url)
  for (const key of keys) {
    url.searchParams.delete(key)
  }
  for (const [key, value] of url.searchParams) {
    target.searchParams.append(key, value)
  }
  url.pathname = target.pathname
  url.search = target.search
  return true
}

function replacedOverviewAddress(url: URL): boolean {
  if (url.pathname !== '/') {
    return false
  }
  url.pathname = routePatterns.overview
  url.searchParams.delete('status')
  return true
}

function replacedListAddress(url: URL): boolean {
  if (url.pathname !== routePatterns.repositories) {
    return false
  }
  const replaced = replacedListParameters(url.search)
  if (replaced === undefined) {
    return false
  }
  url.search = replaced.toString()
  return true
}

/** Replaces the addresses of earlier releases: `/` by the overview with its scope, the old list filters, repository and policies pages. */
function normalizeAddress() {
  const url = new URL(window.location.href)
  if (
    replacedRepositoryAddress(url) ||
    replacedReleaseAddress(url) ||
    replacedEvidenceList(url) ||
    replacedPoliciesAddress(url) ||
    replacedReportAddress(url) ||
    replacedOverviewAddress(url) ||
    replacedListAddress(url)
  ) {
    window.history.replaceState(window.history.state, '', url)
  }
}

export class Router {
  constructor(
    private readonly host: HTMLElement,
    private readonly navigate: (
      path: string,
      origin?: Origin,
      traversal?: boolean,
    ) => void,
  ) {}

  connect() {
    this.host.addEventListener('click', this.click)
    window.addEventListener('popstate', this.traverse)
    this.pop(false)
  }

  disconnect() {
    this.host.removeEventListener('click', this.click)
    window.removeEventListener('popstate', this.traverse)
  }

  selectVersion(version: string) {
    const url = new URL(window.location.href)
    url.searchParams.set('version', version)
    window.history.replaceState(window.history.state, '', url)
    this.pop(false)
  }

  /** Changes the query of the view and keeps the scope of the address. */
  changeFilters({ search, history }: FilterChange) {
    this.write(scopeSearch(search, currentScope()), history)
  }

  private write(search: string, history: FilterChange['history']) {
    const url = new URL(window.location.href)
    const tab = url.searchParams.get('tab')
    // A list inside a tab of the Evidence page writes its own query; the tab stays first.
    url.search =
      url.pathname === routePatterns.evidence && tab !== null
        ? `${new URLSearchParams([['tab', tab], ...[...new URLSearchParams(search)].filter(([key]) => key !== 'tab')])}`
        : search
    if (url.href === window.location.href) {
      return
    }
    if (history === 'push') {
      window.history.pushState(window.history.state, '', url)
    } else {
      window.history.replaceState(window.history.state, '', url)
    }
    this.pop(false)
  }

  /** Opens the path in place of the current history entry, so Back skips the view that was there. */
  replace(path: string) {
    const url = new URL(path, window.location.origin)
    url.search = scopeSearch(url.search, currentScope())
    window.history.replaceState(null, '', url)
    this.pop(false)
  }

  /** Writes the scope into the address; a choice of the viewer adds a history entry. */
  changeScope({ scope, history }: ScopeChange) {
    this.write(scopeSearch(window.location.search, scope), history)
  }

  private readonly traverse = () => this.pop(true)

  private pop(traversal: boolean) {
    normalizeAddress()
    this.navigate(
      window.location.pathname + window.location.search,
      originOf(window.history.state),
      traversal,
    )
  }

  private readonly click = (event: MouseEvent) => {
    if (!isPlainClick(event)) {
      return
    }

    const link = event
      .composedPath()
      .find((node) => node instanceof HTMLAnchorElement)
    if (
      !link?.hasAttribute('data-route') ||
      link.hasAttribute('download') ||
      (link.target && link.target !== '_self')
    ) {
      return
    }

    const url = new URL(link.href)
    if (url.origin !== window.location.origin || url.hash) {
      return
    }

    event.preventDefault()
    if (
      url.pathname === window.location.pathname &&
      url.search === window.location.search
    ) {
      return
    }
    window.history.pushState(this.stateFor(url.pathname + url.search), '', url)
    this.pop(false)
    window.scrollTo(0, 0)
  }

  private stateFor(target: string) {
    const from = window.location.pathname + window.location.search
    const current = routeFor(from).view
    const next = routeFor(target).view
    if (next === 'detail' && current === 'history') {
      return { origin: current }
    }
    if (next === 'commit' && commitOriginView(from)) {
      return { origin: { commitFrom: from } }
    }
    return null
  }
}
