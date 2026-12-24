import {
  evidenceRoute,
  releaseRoute,
  replacedEvidenceList,
  replacedReleaseAddress,
} from './evidence-address'
import { isPlainClick } from '../components/plain-click'
import { replacedReportAddress } from './report-address'
import type {
  AssignmentFilter,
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
  replacedClassAddress,
  noOrganization,
  scopeKeys,
  scopeSearch,
  type ScopeChange,
  withoutScope,
} from '../scope'
import { currentDay } from '../time-zone'

export type Route =
  | { view: 'overview'; search: string }
  | { view: 'history'; search: string }
  | {
      view: 'repositories'
      search: string
      /** The past day whose states the list shows, up to yesterday. */
      on?: string
    }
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
  | { view: 'moved' }
  | {
      view: 'policies'
      organization: string
      /** The host and platform the address names, where the organization alone is not enough. */
      host?: string
      platform?: string
      /** Absent for the default period. */
      period?: PeriodDays
      /** The past day the page shows; absent for today. */
      on?: string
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
  | { view: 'commit'; repository: string; commit: string; matrix?: true }
  | { view: 'rules'; search: string }
  | { view: 'rule'; search: string; version: string | null; query: string }
  | {
      view: 'rule-set'
      search: string
      version: string | null
      /** The whole query, which carries the page filters beside the identity. */
      query: string
    }
  | { view: 'not-found' }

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

/** A valid calendar date in the form YYYY-MM-DD. */
function isCalendarDate(value: string | null): value is string {
  return (
    value !== null &&
    calendarDate.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)
  )
}

/** A past day the repository and policies pages can show: a valid calendar date before today. */
function pastDay(value: string | null): string | undefined {
  return isCalendarDate(value) && value < currentDay() ? value : undefined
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
  /** A Rule Set the repository does not meet, as `setKey` writes it. */
  unmet?: string
  required?: 'none'
  /** The past day whose states the list shows. */
  on?: string
}

/**
 * What each health of the dashboard means on the repository list; without a reason, every reason of the state.
 * The health exception is no state of its own: it names the monitoring mode lenient.
 */
const healthFilters = {
  failed: { s: 'to-fix' },
  warning: { s: 'not-checked', reason: ['unchecked'] },
  'not-run': { s: 'not-checked', reason: ['not-synced', 'no-commit'] },
  passed: { s: 'in-order' },
} satisfies Record<
  Exclude<DashboardHealth, 'exception'>,
  { s: RepositoryState; reason?: readonly StateReason[] }
>

function isStateHealth(
  value: DashboardHealth,
): value is Exclude<DashboardHealth, 'exception'> {
  return Object.hasOwn(healthFilters, value)
}

function reasonsOf(state: RepositoryState): StateReason[] {
  return (Object.keys(reasonStates) as StateReason[]).filter(
    (reason) => reasonStates[reason] === state,
  )
}

/**
 * The list filter of a selection of dashboard healths. Because the filter keys narrow each other,
 * a state without reasons beside one with reasons lists all of its own reasons, and the health
 * exception beside other healths is dropped, because the monitoring mode it names would narrow their states.
 */
export function healthListFilter(
  health: readonly DashboardHealth[],
): RepositoryListFilter {
  const states = health.filter(isStateHealth)
  if (states.length === 0) {
    return health.length === 0
      ? { mon: ['full', 'lenient'] }
      : { mon: ['lenient'] }
  }
  const selected = states.map(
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
  for (const key of ['due', 'ready', 'unmet', 'required', 'on'] as const) {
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

/** The repositories, or those in one state, at the end of a day; for today the list of today. */
export function repositoriesOnDay(
  day: string,
  state?: RepositoryState,
  organization?: string,
) {
  return repositoryListPath(
    {
      ...(state ? { s: [state] } : {}),
      ...(day < currentDay() ? { on: day } : {}),
    },
    organization,
  )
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
  moved: '/moved',
  policies: /^\/policies\/(?<organization>[^/]+)$/u,
  release:
    /^\/releases\/(?<organization>[^/]+)\/(?<name>[^/]+)\/(?<version>.+)$/u,
  commit: '/commits/detail',
  rules: '/rules',
  rule: '/rules/detail',
  ruleSet: '/rule-sets/detail',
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
  if (path === routePatterns.moved) {
    return { view: 'moved' }
  }
  if (path === routePatterns.statement) {
    return { view: 'statement' }
  }
  if (path === routePatterns.glossary) {
    return { view: 'glossary' }
  }
  if (path === routePatterns.commit) {
    const params = new URLSearchParams(search)
    const matrix = params.get('results') === 'matrix' || undefined
    params.delete('results')
    const values = exactParameters(params.toString(), ['repository', 'commit'])
    return values
      ? { view: 'commit', ...values, ...(matrix && { matrix }) }
      : undefined
  }
  return undefined
}

function ruleRoute(path: string, search: string): Route | undefined {
  if (path !== routePatterns.rule && path !== routePatterns.ruleSet) {
    return undefined
  }
  const identity = new URLSearchParams(search)
  const version = identity.get('version')
  identity.delete('version')
  if (path === routePatterns.rule) {
    for (const key of ['period', 'sort', 'dir', ...ruleFilterKeys]) {
      identity.delete(key)
    }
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

/** The parameters of a policies page; an invalid period or day counts as absent. */
const policiesKeys = ['platform', 'host', 'period', 'on']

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
  const on = pastDay(params.get('on'))
  return {
    view: 'policies',
    organization,
    ...(platform && host ? { platform, host } : {}),
    ...(period === defaultPeriod ? {} : { period }),
    ...(on === undefined ? {} : { on }),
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
    period ?? (on === undefined ? undefined : coveringPeriod(on, currentDay()))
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
  if (searchView === 'repositories') {
    const on = pastDay(params.get('on'))
    return { view: searchView, search, ...(on === undefined ? {} : { on }) }
  }
  if (searchView) {
    return { view: searchView, search }
  }
  return (
    evidenceRoute(path, search) ??
    parameterRoute(path, search) ??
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
  'lags',
  'sort',
  'dir',
  'period',
  'compare',
]

/** The key of the version filter of Who runs it; `version` names the version of the rule page. */
export const ruleVersionFilter = 'ran'

/** The page filters of the rule detail; they are not part of its identity. */
export const ruleFilterKeys = [ruleVersionFilter, 'result', 'verified', 'q']

export function rulePath(identity: RuleIdentity, version?: string): string {
  return registryPath('/rules/detail', identity, version)
}

export function ruleSetPath(identity: RuleIdentity, version?: string): string {
  return registryPath('/rule-sets/detail', identity, version)
}

/** The fragment of the repositories that do not meet a Rule Set on its page. */
export const notMetFragment = 'not-met'

/** The page of a Rule Set at the repositories that do not meet it. */
export const notMetPath = (identity: RuleIdentity) =>
  `${ruleSetPath(identity)}#${notMetFragment}`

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
  overdue: ['unchecked'],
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
  if (
    !legacyListKeys.some((key) => params.has(key)) &&
    !params.getAll('reason').includes(lenientReason)
  ) {
    return undefined
  }
  const health = params
    .getAll('health')
    .filter(
      (value): value is DashboardHealth =>
        value === 'exception' || Object.hasOwn(healthFilters, value),
    )
  const {
    s = [],
    reason = [],
    mon = [],
  } = health.length > 0 ? healthListFilter(health) : {}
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
  const monitoring = [...params.getAll('monitoring'), ...mon]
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
  replaceLenientReason(params)
  return params
}

/** The reason lenient of the earlier states: Lenient became a monitoring mode that is no state. */
const lenientReason = 'lenient'

/** Names the monitoring mode lenient where the address asked for the reason lenient, and drops the state Exempt that came with it. */
function replaceLenientReason(params: URLSearchParams) {
  const reasons = params.getAll('reason')
  if (!reasons.includes(lenientReason)) {
    return
  }
  const kept = reasons.filter((reason) => reason !== lenientReason)
  params.delete('reason')
  for (const reason of kept) {
    params.append('reason', reason)
  }
  if (kept.length === 0) {
    const states = params.getAll('s').filter((state) => state !== 'exempt')
    params.delete('s')
    for (const state of states) {
      params.append('s', state)
    }
  }
  if (!params.getAll('mon').includes('lenient')) {
    params.append('mon', 'lenient')
  }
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
    replacedReportAddress(url, currentDay(), {
      patterns: routePatterns,
      repositoryPath,
      policiesPath,
      rulePath,
      ruleSetPath,
    }) ||
    replacedOverviewAddress(url) ||
    replacedListAddress(url)
  ) {
    window.history.replaceState(window.history.state, '', url)
  }
  if (replacedClassAddress(url)) {
    window.history.replaceState(window.history.state, '', url)
  }
}

let entryCount = 0

/**
 * The state of a history entry: only an identifier of the entry, so a view can be kept for the return to
 * that entry. No page reads it, and it says nothing of the page the viewer came from.
 */
function newEntry() {
  entryCount += 1
  return { entry: `${Date.now().toString(36)}-${entryCount}` }
}

function entryOf(state: unknown): string | undefined {
  const entry = (state as { entry?: unknown } | null)?.entry
  return typeof entry === 'string' ? entry : undefined
}

export class Router {
  constructor(
    private readonly host: HTMLElement,
    /** Opens a path for a history entry; traversal is true for Back and Forward. */
    private readonly navigate: (
      path: string,
      entry: string,
      traversal: boolean,
    ) => void,
  ) {}

  connect() {
    this.host.addEventListener('click', this.click)
    window.addEventListener('popstate', this.traverse)
    this.pop()
  }

  disconnect() {
    this.host.removeEventListener('click', this.click)
    window.removeEventListener('popstate', this.traverse)
  }

  selectVersion(version: string) {
    const url = new URL(window.location.href)
    url.searchParams.set('version', version)
    window.history.replaceState(window.history.state, '', url)
    this.pop()
  }

  /** Writes the section of the page into the address, with a history entry to return from. */
  openSection(section: string) {
    const url = new URL(window.location.href)
    url.hash = section
    if (url.href === window.location.href) {
      return
    }
    window.history.pushState(newEntry(), '', url)
    this.pop()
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
      window.history.pushState(newEntry(), '', url)
    } else {
      window.history.replaceState(window.history.state, '', url)
    }
    this.pop()
  }

  /** Opens the path in place of the current history entry, so Back skips the view that was there. */
  replace(path: string) {
    const url = new URL(path, window.location.origin)
    url.search = scopeSearch(url.search, currentScope())
    window.history.replaceState(newEntry(), '', url)
    this.pop()
  }

  /** Writes the scope into the address; a choice of the viewer adds a history entry. */
  changeScope({ scope, history }: ScopeChange) {
    this.write(scopeSearch(window.location.search, scope), history)
  }

  private readonly traverse = () => this.pop(true)

  private pop(traversal = false) {
    normalizeAddress()
    let entry = entryOf(window.history.state)
    if (entry === undefined) {
      const state = newEntry()
      window.history.replaceState(state, '', window.location.href)
      entry = state.entry
    }
    this.navigate(
      window.location.pathname + window.location.search,
      entry,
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
    window.history.pushState(newEntry(), '', url)
    this.pop()
    window.scrollTo(0, 0)
  }
}
