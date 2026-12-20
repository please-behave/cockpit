import { coveringPeriod, defaultPeriod } from '../period'
import { scopeKeys } from '../scope'
import type * as Router from './router'

/** The page builders of the router, which this module cannot import without a cycle. */
export interface ReportTargets {
  patterns: typeof Router.routePatterns
  repositoryPath: typeof Router.repositoryPath
  policiesPath: typeof Router.policiesPath
  rulePath: typeof Router.rulePath
  ruleSetPath: typeof Router.ruleSetPath
}

/** The scope of a former report address, as its ledger parameters named it. */
type ReportScope =
  | { kind: 'none' }
  | { kind: 'owner'; platform: string; host: string; owner: string }
  | { kind: 'repository'; repository: string }
  | { kind: 'all' }
  | { kind: 'mine' }
  | { kind: 'class'; value: string }
  | { kind: 'property'; value: string }
  | { kind: 'policy' }
  | { kind: 'rule-set'; source: string; path: string; id: string }

const groups = {
  owner: ['platform', 'host', 'owner'],
  repository: ['repository'],
  class: ['class_source', 'class_path', 'class_ref', 'class_id'],
  property: ['property', 'value'],
  policy: ['policy_source', 'policy_path', 'policy_ref'],
  'rule-set': ['rule_set_source', 'rule_set_path', 'rule_set_id'],
} as const

const calendarDate = /^\d{4}-\d{2}-\d{2}$/u

function isCalendarDate(value: string | null): value is string {
  return (
    value !== null &&
    calendarDate.test(value) &&
    new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)
  )
}

function scopeOf(kind: keyof typeof groups, values: string[]): ReportScope {
  const [first = '', second = '', third = ''] = values
  switch (kind) {
    case 'owner':
      return { kind, platform: first, host: second, owner: third }
    case 'repository':
      return { kind, repository: first }
    case 'class':
      return { kind, value: JSON.stringify(values) }
    case 'property':
      return { kind, value: `${first}:${second}` }
    case 'policy':
      return { kind }
    default:
      return { kind: 'rule-set', source: first, path: second, id: third }
  }
}

/** The one scope the parameters name in full; undefined for none in full or for more than one. */
function reportScope(params: URLSearchParams): ReportScope | undefined {
  const value = (key: string) => params.get(key)?.trim() ?? ''
  const named: ReportScope[] = []
  for (const [kind, keys] of Object.entries(groups)) {
    if (!keys.some((key) => params.has(key))) {
      continue
    }
    const values = keys.map(value)
    if (!values.every(Boolean) || params.getAll(keys[0]).length !== 1) {
      return undefined
    }
    named.push(scopeOf(kind as keyof typeof groups, values))
  }
  // A report's own all=true and mine=true were its scope; mine=0 and mine=1 are the cockpit's.
  if (params.get('all') === 'true') {
    named.push({ kind: 'all' })
  }
  if (params.get('mine') === 'true') {
    named.push({ kind: 'mine' })
  }
  if (named.length > 1) {
    return undefined
  }
  return named[0] ?? { kind: 'none' }
}

/** The period of the history that covers the report's days, when they are valid. */
function coveredPeriod(params: URLSearchParams, today: string) {
  const from = params.get('from')
  const to = params.get('to')
  return isCalendarDate(from) && isCalendarDate(to) && from <= to && to <= today
    ? coveringPeriod(from, today)
    : undefined
}

function withPeriod(
  path: string,
  query: Record<string, string>,
  period: number | undefined,
  hash = '',
) {
  const search = new URLSearchParams(query)
  if (period !== undefined && period !== defaultPeriod) {
    search.set('period', String(period))
  }
  return `${path}${search.size > 0 ? `?${search}` : ''}${hash}`
}

/** The statement for the scope of a report, with its days, at one section. */
function statement(
  scope: ReportScope,
  params: URLSearchParams,
  section: string,
): string | undefined {
  const query: Record<string, string> = {}
  switch (scope.kind) {
    case 'owner':
      Object.assign(query, { org: scope.owner, mine: '0' })
      break
    case 'repository':
      query.repository = scope.repository
      break
    case 'all':
      query.mine = '0'
      break
    case 'mine':
      query.mine = '1'
      break
    case 'class':
      Object.assign(query, { class: scope.value, mine: '0' })
      break
    case 'property':
      Object.assign(query, { prop: scope.value, mine: '0' })
      break
    default:
      return undefined
  }
  const search = new URLSearchParams(query)
  for (const key of ['from', 'to']) {
    const day = params.get(key)
    if (day) {
      search.set(key, day)
    }
  }
  return `/statement?${search}#${section}`
}

/** The scope parameter of a list page for the organization, every visible or the viewer's own. */
function listScope(scope: ReportScope): Record<string, string> | undefined {
  switch (scope.kind) {
    case 'owner':
      return { org: scope.owner }
    case 'all':
      return { mine: '0' }
    case 'mine':
      return { mine: '1' }
    case 'none':
      return {}
    default:
      return undefined
  }
}

/** The Rule Set page at one of its blocks, with the period of its history. */
function ruleSetAt(
  scope: Extract<ReportScope, { kind: 'rule-set' }>,
  period: number | undefined,
  block: string,
  targets: ReportTargets,
) {
  const [base = '', query = ''] = targets.ruleSetPath(scope).split('?')
  return withPeriod(
    base,
    Object.fromEntries(new URLSearchParams(query)),
    period,
    `#${block}`,
  )
}

type Redirect = (
  scope: ReportScope,
  params: URLSearchParams,
  today: string,
  targets: ReportTargets,
) => string | undefined

const viaStatement =
  (section: string): Redirect =>
  (scope, params) =>
    statement(scope, params, section)

const compliance: Redirect = (scope, params, today, targets) => {
  const period = coveredPeriod(params, today)
  if (scope.kind === 'repository') {
    return targets.repositoryPath(scope.repository, true, { period })
  }
  if (scope.kind === 'rule-set') {
    return ruleSetAt(scope, period, 'met-over-time', targets)
  }
  if (scope.kind === 'class' || scope.kind === 'property') {
    return statement(scope, params, 'development')
  }
  const list = listScope(scope)
  return list && scope.kind !== 'none'
    ? withPeriod(targets.patterns.overview, list, period)
    : undefined
}

const exemptions: Redirect = (scope, params, _today, targets) => {
  if (scope.kind === 'owner') {
    return `${targets.policiesPath(scope, true)}#exemptions`
  }
  if (scope.kind === 'repository') {
    return `${targets.repositoryPath(scope.repository, true)}#history`
  }
  return scope.kind === 'none'
    ? undefined
    : statement(scope, params, 'exemptions')
}

const ruleEffectiveness: Redirect = (scope, params, today, targets) => {
  const period = coveredPeriod(params, today)
  const [source, path, id] = ['rule_source', 'rule_path', 'rule_id'].map(
    (key) => params.get(key)?.trim() ?? '',
  )
  if (source && path && id) {
    return targets.rulePath(
      { source, path, id },
      params.get('rule_version')?.trim() || undefined,
    )
  }
  if (scope.kind === 'rule-set') {
    return ruleSetAt(scope, period, 'rules-in-version', targets)
  }
  if (scope.kind === 'class' || scope.kind === 'property') {
    return statement(scope, params, 'rules')
  }
  const list = listScope(scope)
  return list ? withPeriod(targets.patterns.rules, list, period) : undefined
}

const localChecks: Redirect = (scope, params, today, targets) => {
  const period = coveredPeriod(params, today)
  if (scope.kind === 'repository') {
    return withPeriod(
      targets.patterns.localChecks,
      { repository: scope.repository },
      period,
    )
  }
  if (scope.kind === 'class' || scope.kind === 'property') {
    return statement(scope, params, 'rules')
  }
  const list = listScope(scope)
  return list
    ? withPeriod(targets.patterns.localChecks, list, period)
    : undefined
}

const pointInTime: Redirect = (scope, params, today, targets) => {
  if (scope.kind !== 'repository') {
    return
  }
  const date = params.get('date')
  const on = isCalendarDate(date) && date < today ? date : undefined
  return targets.repositoryPath(scope.repository, true, { on })
}

/** Each former report: where its scopes lead, and its entry on /moved for every other address. */
const reports = new Map<string, { redirect: Redirect; entry: string }>([
  ['compliance', { redirect: compliance, entry: 'compliance' }],
  ['violations', { redirect: viaStatement('not-met'), entry: 'violations' }],
  ['exemptions', { redirect: exemptions, entry: 'exemptions' }],
  [
    'rule-effectiveness',
    { redirect: ruleEffectiveness, entry: 'rule-effectiveness' },
  ],
  ['hook-friction', { redirect: localChecks, entry: 'hook-friction' }],
  ['hook-coverage', { redirect: localChecks, entry: 'hook-coverage' }],
  ['point-in-time', { redirect: pointInTime, entry: 'point-in-time' }],
])

/** The entry on /moved for an address of a report that no page answers. */
function movedEntry(report: string, scope: ReportScope | undefined) {
  if (report === 'rule-effectiveness' && scope?.kind === 'repository') {
    return 'rule-numbers-of-a-repository'
  }
  if (
    report.startsWith('hook-') &&
    (scope?.kind === 'policy' || scope?.kind === 'rule-set')
  ) {
    return 'local-checks-by-policy'
  }
  return reports.get(report)?.entry
}

/** The page that answers a report address now; undefined for an address outside the reports. */
function reportTarget(
  url: URL,
  today: string,
  targets: ReportTargets,
): string | undefined {
  const prefix = '/reports'
  if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) {
    return undefined
  }
  const report = url.pathname.slice(prefix.length + 1)
  const scope = reportScope(url.searchParams)
  const found =
    scope &&
    reports.get(report)?.redirect(scope, url.searchParams, today, targets)
  if (found) {
    return found
  }
  const entry = movedEntry(report, scope)
  return entry
    ? `${targets.patterns.moved}#report-${entry}`
    : targets.patterns.moved
}

/** Replaces a report address by the page that answers it, keeping the cockpit's scope. */
export function replacedReportAddress(
  url: URL,
  today: string,
  targets: ReportTargets,
): boolean {
  const target = reportTarget(url, today, targets)
  if (target === undefined) {
    return false
  }
  const replaced = new URL(target, url)
  for (const key of scopeKeys) {
    if (replaced.searchParams.has(key)) {
      continue
    }
    for (const value of url.searchParams.getAll(key)) {
      // A report's own mine=true was its scope, which the target already carries.
      if (key !== 'mine' || value !== 'true') {
        replaced.searchParams.append(key, value)
      }
    }
  }
  url.pathname = replaced.pathname
  url.search = replaced.search
  url.hash = replaced.hash
  return true
}
