import { html, nothing, type TemplateResult } from 'lit'
import type {
  PointInTimeReport,
  PolicyOutcome,
  ReleaseDetail,
  ReleaseVerdict,
  RuleIdentity,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import { versionedName } from '../components/pb-rule-set-chip'
import { outcomeLabel } from '../components/pb-status-pill'
import { counted } from '../line-breaks'
import { scoped } from '../scope'
import { compareVersions } from '../version-order'
import { policyRepository } from './policy-source'
import { outcomeLabels } from './repository-history'
import { ruleSetPath } from './router'

type DaySet = PointInTimeReport['sets'][number]
type Evidence = NonNullable<ReleaseDetail['evidence']>
type BoundSet = Evidence['rule_sets'][number]

/** The outcome of a required Rule Set for the release commit, judged by its CI run. */
type CommitOutcome = Exclude<PolicyOutcome, 'no_evidence'>

export interface Requirement {
  required: DaySet
  bound: BoundSet | undefined
  outcome: CommitOutcome
}

const sameSet = (left: RuleIdentity, right: RuleIdentity) =>
  left.source === right.source &&
  left.path === right.path &&
  left.id === right.id

/** The Rule Sets that a stage required on the day; a Rule Set no stage required any more is left out. */
export function requiredOn(report: PointInTimeReport) {
  return report.sets.filter(({ outcome }) => outcome !== 'not_required')
}

function outcomeOf(required: DaySet, bound: BoundSet | undefined) {
  if (required.waiver) {
    return 'waived'
  }
  if (!bound) {
    return 'missing'
  }
  if (compareVersions(bound.version, required.minimum_version) < 0) {
    return 'outdated'
  }
  return bound.registered && bound.complete ? 'met' : 'failing'
}

/**
 * Whether the outcomes per Rule Set add up to the verdict of the ledger; only then does the page
 * show them as its explanation, so that it never states two truths.
 */
export function matchesVerdict(
  entries: readonly Requirement[],
  verdict: ReleaseVerdict,
) {
  const count = (outcome: CommitOutcome) =>
    entries.filter((entry) => entry.outcome === outcome).length
  return (
    verdict.state !== 'not_knowable' &&
    entries.length === verdict.required &&
    count('met') === verdict.met &&
    count('waived') === verdict.waived
  )
}

/** Each required Rule Set with the version the CI run of the release commit bound and its outcome. */
export function requirements(
  report: PointInTimeReport,
  evidence: Evidence,
): Requirement[] {
  return requiredOn(report).map((required) => {
    const bound = evidence.rule_sets.find((set) => sameSet(set, required.set))
    return { required, bound, outcome: outcomeOf(required, bound) }
  })
}

/** The Rule Sets the CI run bound that no stage required on the day. */
export function unrequired(report: PointInTimeReport, evidence: Evidence) {
  const required = requiredOn(report)
  return evidence.rule_sets.filter(
    (set) => !required.some((entry) => sameSet(entry.set, set)),
  )
}

const setName = (set: BoundSet) =>
  versionedName(set.name || set.id, set.version)

function reason({ required, bound, outcome }: Requirement) {
  switch (outcome) {
    case 'waived':
      return html`${required.waiver?.reason} Until ${reportDateMarkup(required.waiver?.expires ?? '')}.`
    case 'missing':
      return 'The CI run did not bind it.'
    case 'outdated':
      return `The CI run bound version ${bound?.version}; ${counted(required.minimum_version, 'or later')} was required.`
    case 'met':
      return `The CI run bound ${bound ? setName(bound) : ''}, and it passed in full.`
    default:
      if (bound && !bound.registered) {
        return `The CI run bound version ${bound.version}, which is not registered.`
      }
      return `Not passed in full: ${(bound?.non_passing_members ?? [])
        .map(
          (member) =>
            `${versionedName(member.id, member.version)} (${member.status === 'PASS' ? 'unverified' : outcomeLabel(member.status)})`,
        )
        .join(', ')}.`
  }
}

type RequirementRow = DataTableRow

const outcomeColumns: DataTableColumn<RequirementRow>[] = [
  { label: 'Rule Set', share: 22, overflow: 'wrap' },
  { label: 'Outcome for this commit', share: 34, overflow: 'wrap' },
  { label: 'Policy and class', share: 28, overflow: 'wrap' },
  { label: 'Required since', share: 16, fullDate: true },
]

const requiredColumns: DataTableColumn<RequirementRow>[] = [
  { label: 'Rule Set', share: 22, overflow: 'wrap' },
  { label: 'Waiver', share: 34, overflow: 'wrap' },
  { label: 'Policy and class', share: 28, overflow: 'wrap' },
  { label: 'Required since', share: 16, fullDate: true },
]

function classesOf(report: PointInTimeReport, required: DaySet) {
  const policy = report.policies.find(
    (entry) =>
      entry.source === required.policy.source &&
      entry.path === required.policy.path &&
      entry.ref === required.policy.ref &&
      entry.version === required.policy.version,
  )
  return policy && policy.classes.length > 0
    ? `class ${policy.classes.join(', ')}`
    : 'no class'
}

function waiverCell({ waiver }: DaySet) {
  return waiver
    ? html`${waiver.reason} <span class="muted">Until ${reportDateMarkup(waiver.expires)}.</span>`
    : 'None'
}

function row(
  report: PointInTimeReport,
  required: DaySet,
  second: TemplateResult | string,
  index: number,
): RequirementRow {
  return {
    key: String(index),
    cells: [
      html`<a data-route href=${scoped(ruleSetPath(required.set))}>${versionedName(required.set.id, required.minimum_version)}</a>`,
      second,
      `${versionedName(policyRepository(required.policy), required.policy.version)} · ${classesOf(report, required)}`,
      reportDateMarkup(required.stage_date),
    ],
  }
}

/**
 * The table of what was required on the release day: with the outcome for the release commit when it
 * matches the verdict of the ledger, else each Rule Set with its waiver only.
 */
export function requirementTable(
  report: PointInTimeReport,
  entries?: readonly Requirement[],
): TemplateResult {
  const rows = entries
    ? entries.map((entry, index) =>
        row(
          report,
          entry.required,
          html`${outcomeLabels[entry.outcome][0]} <span class="muted">${reason(entry)}</span>`,
          index,
        ),
      )
    : requiredOn(report).map((required, index) =>
        row(report, required, waiverCell(required), index),
      )
  return html`<pb-data-table label="Required on the day" name="release-requirements" hide-caption
    .columns=${entries ? outcomeColumns : requiredColumns} row-header-column="0"
    .rows=${rows}></pb-data-table>`
}

/** The Rule Sets the CI run bound without a requirement, each with whether it passed in full. */
export function unrequiredList(sets: BoundSet[]): TemplateResult {
  return sets.length > 0
    ? html`<ul class="unrequired">${sets.map(
        (set) =>
          html`<li><a data-route href=${scoped(ruleSetPath(set, set.version))}>${setName(set)}</a> ·
            ${set.complete ? 'Passed in full' : 'Not passed in full'}</li>`,
      )}</ul>`
    : html`<p>The CI run bound no Rule Set beyond the required ones.</p>`
}

const setKey = ({ set, minimum_version }: DaySet) =>
  JSON.stringify([set.source, set.path, set.id, minimum_version])

const listed = (sets: DaySet[]) =>
  sets
    .map((entry) => versionedName(entry.set.id, entry.minimum_version))
    .join(', ')

/** What was required for one release and not for the other, by Rule Set and the version needed. */
export function comparison(
  current: PointInTimeReport,
  previous: PointInTimeReport,
  names: { release: string; previous: string },
): TemplateResult {
  const now = requiredOn(current)
  const then = requiredOn(previous)
  const added = now.filter(
    (entry) => !then.some((other) => setKey(other) === setKey(entry)),
  )
  const removed = then.filter(
    (entry) => !now.some((other) => setKey(other) === setKey(entry)),
  )
  if (added.length === 0 && removed.length === 0) {
    return html`<p>The same Rule Sets were required for ${names.previous}.</p>`
  }
  return html`${
    added.length > 0
      ? html`<p>Required for ${names.release} and not for ${names.previous}: ${listed(added)}.</p>`
      : nothing
  }${
    removed.length > 0
      ? html`<p>Required for ${names.previous} and not for ${names.release}: ${listed(removed)}.</p>`
      : nothing
  }`
}
