import type { PolicyOwner, PolicySource, RuleIdentity } from '../api/client'
import { utcDay } from '../charts'
import { policyLabel } from './policy-source'

export type ScopeKind = 'owner' | 'repository' | 'policy' | 'rule-set'

/** The scope of a report: exactly one owner, repository, policy or Rule Set (why:DEC-0048). */
export type Scope =
  | ({ kind: 'owner' } & PolicyOwner)
  | { kind: 'repository'; repository: string }
  | ({ kind: 'policy' } & PolicySource)
  | ({ kind: 'rule-set' } & RuleIdentity)

/** Calendar dates in UTC, both included. */
export interface Period {
  from: string
  to: string
}

const maxPeriodDays = 400
const defaultPeriodDays = 90
const dayLength = 86_400_000

export const scopeKindLabels: Record<ScopeKind, string> = {
  owner: 'Owner',
  repository: 'Repository',
  policy: 'Policy',
  'rule-set': 'Rule Set',
}

/** The ledger's query parameters of each scope, as the report reads take them. */
const scopeParameterNames = {
  owner: ['platform', 'host', 'owner'],
  repository: ['repository'],
  policy: ['policy_source', 'policy_path', 'policy_ref'],
  'rule-set': ['rule_set_source', 'rule_set_path', 'rule_set_id'],
} as const satisfies Record<ScopeKind, readonly string[]>

export function calendarDate(day: Date): string {
  return day.toISOString().slice(0, 10)
}

export function todayUtc(now = new Date()): string {
  return calendarDate(now)
}

function addDays(date: string, days: number): string {
  return calendarDate(new Date(utcDay(date).getTime() + days * dayLength))
}

/** The last `defaultPeriodDays` days up to today. */
function defaultPeriod(now = new Date()): Period {
  const to = todayUtc(now)
  return { from: addDays(to, 1 - defaultPeriodDays), to }
}

export function scopeValues(scope: Scope): string[] {
  switch (scope.kind) {
    case 'owner':
      return [scope.platform, scope.host, scope.owner]
    case 'repository':
      return [scope.repository]
    case 'policy':
      return [scope.source, scope.path, scope.ref]
    default:
      return [scope.source, scope.path, scope.id]
  }
}

function scopeFrom(kind: ScopeKind, values: readonly string[]): Scope {
  const [first = '', second = '', third = ''] = values
  switch (kind) {
    case 'owner':
      return { kind, platform: first, host: second, owner: third }
    case 'repository':
      return { kind, repository: first }
    case 'policy':
      return { kind, source: first, path: second, ref: third }
    default:
      return { kind, source: first, path: second, id: third }
  }
}

/** The scope named by the parameters: one complete group, and no parameter of another group. */
function parseScope(params: URLSearchParams): Scope | undefined {
  const named = (
    Object.entries(scopeParameterNames) as [ScopeKind, readonly string[]][]
  ).filter(([, group]) => group.some((name) => params.has(name)))
  const [only, other] = named
  if (!only || other) {
    return undefined
  }
  const [kind, names] = only
  const values = names.map((name) => params.get(name)?.trim() ?? '')
  return values.every(Boolean) ? scopeFrom(kind, values) : undefined
}

function scopeQuery(scope: Scope): URLSearchParams {
  const values = scopeValues(scope)
  return new URLSearchParams(
    scopeParameterNames[scope.kind].map((name, index) => [
      name,
      values[index] ?? '',
    ]),
  )
}

export function reportQuery(scope: Scope, period: Period): URLSearchParams {
  const query = scopeQuery(scope)
  query.set('from', period.from)
  query.set('to', period.to)
  return query
}

/** The ledger's parameters that select one rule version at one execution point (ledger:CON-0046). */
export const ruleSelectionNames = [
  'rule_source',
  'rule_path',
  'rule_id',
  'rule_version',
  'execution_point',
] as const

/** The selection parameters of an address, as given; the ledger rejects a partial one. */
export function ruleSelectionQuery(search: string): URLSearchParams {
  const params = new URLSearchParams(search)
  return new URLSearchParams(
    ruleSelectionNames.flatMap((name) => {
      const value = params.get(name)
      return value === null ? [] : [[name, value]]
    }),
  )
}

export function scopeLabel(scope: Scope): string {
  switch (scope.kind) {
    case 'owner':
      return `${scope.host}/${scope.owner}`
    case 'repository':
      return scope.repository
    case 'policy':
      return policyLabel(scope)
    default:
      return `${scope.id} (${scope.source}/${scope.path})`
  }
}

function isDate(value: string) {
  try {
    utcDay(value)
    return true
  } catch {
    return false
  }
}

function periodLength({ from, to }: Period): number {
  return (
    Math.round((utcDay(to).getTime() - utcDay(from).getTime()) / dayLength) + 1
  )
}

/** Why the ledger would reject a period, or undefined for a valid one. */
export function periodProblem(
  period: Period,
  today: string,
): { field: 'from' | 'to'; message: string } | undefined {
  if (!isDate(period.from)) {
    return { field: 'from', message: 'Enter the first day of the period.' }
  }
  if (!isDate(period.to)) {
    return { field: 'to', message: 'Enter the last day of the period.' }
  }
  if (period.to > today) {
    return { field: 'to', message: 'The period cannot end after today.' }
  }
  if (period.from > period.to) {
    return {
      field: 'from',
      message: 'The period cannot start after its last day.',
    }
  }
  if (periodLength(period) > maxPeriodDays) {
    return {
      field: 'from',
      message: `The period can have at most ${maxPeriodDays} days.`,
    }
  }
  return undefined
}

/** A scope and period read from the address; `valid` only when the ledger can answer them. */
export interface ReportRequest {
  scope: Scope | undefined
  period: Period
  valid: boolean
}

export function parseReportRequest(
  search: string,
  now = new Date(),
): ReportRequest {
  const params = new URLSearchParams(search)
  const scope = parseScope(params)
  const from = params.get('from')
  const to = params.get('to')
  const period = from && to ? { from, to } : defaultPeriod(now)
  return {
    scope,
    period,
    valid:
      scope !== undefined &&
      Boolean(from && to) &&
      periodProblem(period, todayUtc(now)) === undefined,
  }
}

export interface PointInTimeRequest {
  repository: string
  date: string
  valid: boolean
}

export function parsePointInTimeRequest(
  search: string,
  now = new Date(),
): PointInTimeRequest {
  const params = new URLSearchParams(search)
  const repository = params.get('repository')?.trim() ?? ''
  const date = params.get('date') ?? todayUtc(now)
  return {
    repository,
    date,
    valid:
      Boolean(repository) &&
      params.has('date') &&
      isDate(date) &&
      date <= todayUtc(now),
  }
}
