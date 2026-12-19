import type {
  ComplianceReport,
  ExemptionReport,
  HookCoverageReport,
  HookFrictionReport,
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
  /** The ledger's query parameters of the scope. */
  scope: Record<string, string>
  /** The rule version at one execution point that a rule effectiveness report selected for its daily series. */
  selection?: Record<string, string>
  period: { from: string; to: string }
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

function collect(content: ReportData): Collected {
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
    default:
      return emptyReferences()
  }
}

function reportReferences(content: ReportData): ReportReferences {
  const { repositories, rule_sets, rules, policies, actors } = collect(content)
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
  const { from, to, ...withSelection } = scope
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
  const period = { from: from ?? '', to: to ?? '' }
  return {
    report: content.report,
    title,
    scope: scopeOnly,
    ...(Object.keys(selection).length > 0 ? { selection } : {}),
    period,
    generated_at: now.toISOString(),
    repositories: content.data.repositories,
    references: reportReferences(content),
    data: content.data,
  }
}

function exportFileName(document: ReportExport): string {
  return `report-${document.report}-${document.period.from}-to-${document.period.to}.json`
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
