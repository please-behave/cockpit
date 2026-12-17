import type {
  ComplianceReport,
  ExemptionReport,
  HookCoverageReport,
  HookFrictionReport,
  PointInTimeReport,
  PolicyOwner,
  PolicyVersion,
  ReportedRule,
  RuleEffectivenessReport,
  RuleIdentity,
  ViolationReport,
} from '../api/client'
import { ruleSelectionNames } from './report-request'
import type { ReportName } from './router'

export type ReportData =
  | { report: 'compliance'; data: ComplianceReport }
  | { report: 'violations'; data: ViolationReport }
  | { report: 'exemptions'; data: ExemptionReport }
  | { report: 'rule-effectiveness'; data: RuleEffectivenessReport }
  | { report: 'hook-friction'; data: HookFrictionReport }
  | { report: 'hook-coverage'; data: HookCoverageReport }
  | { report: 'point-in-time'; data: PointInTimeReport }

/** The ledger objects a report names: owners, repositories, Rule Sets, rule versions, policy versions and the provider IDs of actors. */
interface ReportReferences {
  owners: PolicyOwner[]
  repositories: string[]
  rule_sets: RuleIdentity[]
  rules: ReportedRule[]
  policies: PolicyVersion[]
  actors: { id: string; name: string }[]
}

export interface ReportExport {
  report: ReportName
  title: string
  /** The ledger's query parameters of the scope, or of the repository and date. */
  scope: Record<string, string>
  /** The rule version at one execution point that a rule effectiveness report selected for its daily series. */
  selection?: Record<string, string>
  period: { from: string; to: string } | { date: string }
  generated_at: string
  /** Visible repositories in scope (why:DEC-0037). */
  repositories: number
  references: ReportReferences
  /** The complete answer of the ledger, including entries a table does not show. */
  data: ReportData['data']
}

function unique<T>(values: readonly T[], key: (value: T) => string): T[] {
  return [...new Map(values.map((value) => [key(value), value])).values()]
}

const setKey = ({ source, path, id }: RuleIdentity) =>
  JSON.stringify([source, path, id])
const policyKey = ({ source, path, ref, version }: PolicyVersion) =>
  JSON.stringify([source, path, ref, version])

type Collected = Omit<ReportReferences, 'owners'>

function emptyReferences(): Collected {
  return {
    repositories: [],
    rule_sets: [],
    rules: [],
    policies: [],
    actors: [],
  }
}

const ruleKey = ({ source, path, id, version }: ReportedRule) =>
  JSON.stringify([source, path, id, version])

function ruleReferences(content: ReportData): ReportedRule[] {
  switch (content.report) {
    case 'rule-effectiveness':
      return [
        ...content.data.failed.entries,
        ...content.data.never_failed.entries,
        ...(content.data.series ? [content.data.series] : []),
      ].map((entry) => entry.rule)
    case 'hook-friction':
      return content.data.rules.entries.map((entry) => entry.rule)
    default:
      return []
  }
}

function repositoryReferences(content: ReportData): string[] {
  switch (content.report) {
    case 'violations':
      return content.data.violations.map((entry) => entry.repository)
    case 'hook-coverage':
      return [
        ...content.data.by_repository.entries,
        ...content.data.by_sender.entries,
      ].map((entry) => entry.repository)
    default:
      return []
  }
}

function exemptionReferences(data: ExemptionReport): Collected {
  const collected = emptyReferences()
  for (const exemption of data.exemptions) {
    collected.repositories.push(exemption.repository)
    if (exemption.kind !== 'waived') {
      collected.actors.push({ id: exemption.actor, name: exemption.actor_name })
      continue
    }
    collected.rule_sets.push(exemption.set)
    if (exemption.waiver) {
      collected.policies.push(exemption.waiver.policy)
    }
  }
  return collected
}

function pointInTimeReferences(
  data: PointInTimeReport,
  repository: string | undefined,
): Collected {
  return {
    repositories: repository && data.repositories === 1 ? [repository] : [],
    rule_sets: data.sets.map((entry) => entry.set),
    rules: [],
    policies: [
      ...data.policies.map(({ source, path, ref, version }) => ({
        source,
        path,
        ref,
        version,
      })),
      ...data.sets.map((entry) => entry.policy),
    ],
    actors: [],
  }
}

function collect(content: ReportData, repository?: string): Collected {
  switch (content.report) {
    case 'violations':
      return {
        ...emptyReferences(),
        repositories: repositoryReferences(content),
        rule_sets: content.data.violations.map((entry) => entry.set),
      }
    case 'hook-coverage':
      return {
        ...emptyReferences(),
        repositories: repositoryReferences(content),
      }
    case 'rule-effectiveness':
    case 'hook-friction':
      return { ...emptyReferences(), rules: ruleReferences(content) }
    case 'exemptions':
      return exemptionReferences(content.data)
    case 'point-in-time':
      return pointInTimeReferences(content.data, repository)
    default:
      return emptyReferences()
  }
}

function reportReferences(
  content: ReportData,
  scopeRepository?: string,
): ReportReferences {
  const { repositories, rule_sets, rules, policies, actors } = collect(
    content,
    scopeRepository,
  )
  return {
    owners:
      content.report === 'compliance'
        ? content.data.owners.map(({ platform, host, owner }) => ({
            platform,
            host,
            owner,
          }))
        : [],
    repositories: [...new Set(repositories)].sort(),
    rule_sets: unique(rule_sets, setKey),
    rules: unique(rules, ruleKey).sort((left, right) =>
      ruleKey(left).localeCompare(ruleKey(right)),
    ),
    policies: unique(policies, policyKey),
    actors: unique(actors, (actor) => actor.id),
  }
}

export function reportExport(
  title: string,
  content: ReportData,
  query: URLSearchParams,
  now: Date,
): ReportExport {
  const scope = Object.fromEntries(query)
  const { from, to, date, ...withSelection } = scope
  const scopeOnly = Object.fromEntries(
    Object.entries(withSelection).filter(
      ([name]) => !(ruleSelectionNames as readonly string[]).includes(name),
    ),
  )
  const selection = Object.fromEntries(
    Object.entries(withSelection).filter(([name]) =>
      (ruleSelectionNames as readonly string[]).includes(name),
    ),
  )
  const period =
    content.report === 'point-in-time'
      ? { date: date ?? '' }
      : { from: from ?? '', to: to ?? '' }
  return {
    report: content.report,
    title,
    scope: scopeOnly,
    ...(Object.keys(selection).length > 0 ? { selection } : {}),
    period,
    generated_at: now.toISOString(),
    repositories: content.data.repositories,
    references: reportReferences(content, scopeOnly.repository),
    data: content.data,
  }
}

function exportFileName(document: ReportExport): string {
  const period =
    'date' in document.period
      ? document.period.date
      : `${document.period.from}-to-${document.period.to}`
  return `report-${document.report}-${period}.json`
}

/** Saves the export as a JSON file through a temporary object URL. */
export function downloadExport(document: ReportExport, owner: Document) {
  const blob = new Blob([`${JSON.stringify(document, null, 2)}\n`], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const link = owner.createElement('a')
  link.href = url
  link.download = exportFileName(document)
  owner.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
