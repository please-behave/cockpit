import type {
  ComplianceReport,
  DeploymentsReport,
  ExemptionReport,
  RepositoryOverviewEntry,
  RuleEffectivenessReport,
  ViolationReport,
} from '../api/client'
import type { Period } from './calendar-period'
import type { Required } from './statement-sections'
import type { StatementReleases } from './statement-later'
import { syncOf } from './statement-population'
import { timeZone } from '../time-zone'

/** The data of the sections, each absent while it loads or when its read failed. */
export interface StatementParts {
  compliance: ComplianceReport | undefined
  required: Required | undefined
  /** The repositories covered, as the overview holds them today. */
  members: RepositoryOverviewEntry[] | undefined
  violations: ViolationReport | undefined
  notChecked: { reason: string; repositories: string[] }[] | undefined
  exemptions: ExemptionReport | undefined
  releases: StatementReleases | undefined
  deployments: DeploymentsReport | undefined
  rules: RuleEffectivenessReport | undefined
}

/** The exemptions without the people who set them, unless names were asked for. */
function withoutNames(report: ExemptionReport): ExemptionReport {
  return {
    ...report,
    exemptions: report.exemptions.map((exemption) => {
      if (exemption.kind === 'waived') {
        const { waiver } = exemption
        if (waiver === null) {
          return exemption
        }
        const { sender: _sender, ...kept } = waiver
        return { ...exemption, waiver: kept as typeof waiver }
      }
      const { actor: _actor, actor_name: _name, ...kept } = exemption
      return kept as typeof exemption
    }),
  }
}

/** The releases or deployments without who reported them, unless names were asked for. */
function withoutSenders<T extends { entries: { sender: string }[] }>(
  report: T,
): T {
  return {
    ...report,
    entries: report.entries.map(({ sender: _sender, ...kept }) => kept),
  } as T
}

/** A part as read, or without names unless they were asked for; null when it is missing. */
function shared<T>(
  part: T | undefined,
  names: boolean,
  strip: (value: T) => T,
) {
  if (part === undefined) {
    return null
  }
  return names ? part : strip(part)
}

/** The JSON document of the statement: every section with its daily values, the scope, the period and the time of production. */
export function statementExport(
  parts: StatementParts,
  context: {
    scope: Record<string, string>
    words: string
    period: Period
    produced: string
    names: boolean
  },
) {
  const { names } = context
  return {
    title: 'Statement for a period',
    scope: context.scope,
    scope_words: context.words,
    period: context.period,
    time_zone: timeZone(),
    generated_at: context.produced,
    contains_names: names,
    repositories: parts.compliance?.repositories ?? null,
    repositories_covered:
      parts.members?.map(({ repository }) => repository) ?? null,
    repository_list_synced_at: parts.members
      ? (syncOf(parts.members).at ?? null)
      : null,
    sections: {
      summary: parts.compliance ?? null,
      what_was_required: parts.required ?? null,
      how_it_developed: parts.compliance?.days ?? null,
      what_was_not_met: parts.violations
        ? {
            ...parts.violations,
            // The ledger states no outcome where it returns only failing stretches.
            violations: parts.violations.violations.map((violation) => ({
              ...violation,
              outcome: violation.outcome ?? 'failing',
            })),
          }
        : null,
      what_could_not_be_judged: parts.notChecked ?? null,
      exemptions: shared(parts.exemptions, names, withoutNames),
      releases: shared(parts.releases, names, withoutSenders),
      deployments: shared(parts.deployments, names, withoutSenders),
      rules_that_ran: parts.rules ?? null,
    },
  }
}

/** Saves the document as statement-<from>-to-<to>.json through a temporary object URL. */
export function downloadStatement(
  document: ReturnType<typeof statementExport>,
  owner: Document,
) {
  const blob = new Blob([`${JSON.stringify(document, null, 2)}\n`], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const link = owner.createElement('a')
  link.href = url
  link.download = `statement-${document.period.from}-to-${document.period.to}.json`
  owner.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
