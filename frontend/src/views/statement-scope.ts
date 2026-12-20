import type { ClassFilter, RepositoryOverviewEntry } from '../api/client'
import { type Scope, defaultMine } from '../scope'
import { type TrendSelection, trendSelection } from './overview-trend'
import type { Period } from './calendar-period'
import { parseClass, routePatterns } from './router'

/** A custom property of the code host and one of its values. */
interface Property {
  name: string
  value: string
}

/**
 * The repositories a statement covers: one repository, or a set chosen by organization, the
 * viewer's own, a class and a custom property, combined with AND. A policy or a Rule Set is none.
 */
export type StatementScope =
  | { kind: 'repository'; repository: string }
  | {
      kind: 'set'
      org?: string | undefined
      mine?: boolean | undefined
      policyClass?: ClassFilter | undefined
      property?: Property | undefined
    }

const dayLength = 86_400_000
const defaultDays = 90

const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * dayLength).toISOString().slice(0, 10)

/** The period of the address, or the last 90 days up to today. */
export function statementPeriod(search: string, today: string): Period {
  const params = new URLSearchParams(search)
  const from = params.get('from')
  const to = params.get('to')
  return from !== null || to !== null
    ? { from: from ?? '', to: to ?? '' }
    : { from: addDays(today, 1 - defaultDays), to: today }
}

/** A property as `name:value`, split at the first colon; both parts must be present. */
function parseProperty(value: string | null): Property | undefined {
  const at = value?.indexOf(':') ?? -1
  if (value === null || at < 1 || at === value.length - 1) {
    return undefined
  }
  return { name: value.slice(0, at), value: value.slice(at + 1) }
}

/** The scope the address names, or undefined when it names none. */
export function statementScope(search: string): StatementScope | undefined {
  const params = new URLSearchParams(search)
  const repository = params.get('repository')?.trim()
  if (repository) {
    return { kind: 'repository', repository }
  }
  const org = params.get('org') || undefined
  const mine = params.get('mine')
  const classValue = params.get('class')
  const policyClass = classValue === null ? undefined : parseClass(classValue)
  const property = parseProperty(params.get('prop'))
  if (
    org === undefined &&
    mine === null &&
    policyClass === undefined &&
    property === undefined
  ) {
    return undefined
  }
  return {
    kind: 'set',
    org,
    ...(mine === '1' || mine === '0' ? { mine: mine === '1' } : {}),
    policyClass,
    property,
  }
}

/** The organization and mine of a set, with the default of the scope where the address names no mine. */
export function setScope(
  scope: Extract<StatementScope, { kind: 'set' }>,
  entries: readonly RepositoryOverviewEntry[],
): Required<Pick<Scope, 'mine'>> & Scope {
  return { org: scope.org, mine: scope.mine ?? defaultMine(entries) }
}

/** The ledger's query of the report reads for a scope, as the trend selects it, without the period. */
export function statementSelection(
  scope: StatementScope,
  entries: readonly RepositoryOverviewEntry[],
): TrendSelection {
  if (scope.kind === 'repository') {
    return { query: `${new URLSearchParams({ repository: scope.repository })}` }
  }
  const selection = trendSelection(entries, setScope(scope, entries))
  if (selection === undefined || 'hosts' in selection) {
    return selection
  }
  const query = new URLSearchParams(selection.query)
  const { policyClass, property } = scope
  if (policyClass) {
    query.set('class_source', policyClass.policy.source)
    query.set('class_path', policyClass.policy.path)
    query.set('class_ref', policyClass.policy.ref)
    query.set('class_id', policyClass.id)
  }
  if (property) {
    query.set('property', property.name)
    query.set('value', property.value)
  }
  // Every visible repository is a selection of its own, which another filter narrows.
  if (query.size > 1) {
    query.delete('all')
  }
  return { query: `${query}` }
}

/**
 * The outcomes the violation report returns for a query: every outcome for one repository, every
 * unmet one for a selection bounded by an organization, and else only failing, the ledger's default.
 */
export function violationOutcomes(query: string): 'all' | 'unmet' | undefined {
  const params = new URLSearchParams(query)
  if (params.has('repository')) {
    return 'all'
  }
  return params.has('owner') ? 'unmet' : undefined
}

/** The scope in words, for the head of the statement. */
export function scopeWords(
  scope: StatementScope,
  entries: readonly RepositoryOverviewEntry[],
): string {
  if (scope.kind === 'repository') {
    return `the repository ${scope.repository}`
  }
  const { org, mine } = setScope(scope, entries)
  const parts = [
    mine ? 'your repositories' : 'every repository you can see',
    ...(org === undefined ? [] : [`in ${org}`]),
    ...(scope.policyClass ? [`of the class ${scope.policyClass.id}`] : []),
    ...(scope.property
      ? [`whose ${scope.property.name} is ${scope.property.value}`]
      : []),
  ]
  return parts.join(' ')
}

/** The statement for a scope over the last 90 days. */
export function statementPath(scope: Record<string, string> = {}) {
  const query = new URLSearchParams(scope)
  return query.size > 0
    ? `${routePatterns.statement}?${query}`
    : routePatterns.statement
}
