import { html, nothing, type TemplateResult } from 'lit'
import type {
  PointInTimeReport,
  ReleaseDetail,
  RuleIdentity,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import { versionedName } from '../components/pb-rule-set-chip'
import { scoped } from '../scope'
import { policyRepository } from './policy-source'
import { ruleSetPath } from './router'

type DaySet = PointInTimeReport['sets'][number]
type Evidence = NonNullable<ReleaseDetail['evidence']>
type BoundSet = Evidence['rule_sets'][number]

const sameSet = (left: RuleIdentity, right: RuleIdentity) =>
  left.source === right.source &&
  left.path === right.path &&
  left.id === right.id

/** The Rule Sets that a stage required on the day; a Rule Set no stage required any more is left out. */
export function requiredOn(report: PointInTimeReport) {
  return report.sets.filter(({ outcome }) => outcome !== 'not_required')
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

type RequirementRow = DataTableRow

const columns: DataTableColumn<RequirementRow>[] = [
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
  index: number,
): RequirementRow {
  return {
    key: String(index),
    cells: [
      html`<a data-route href=${scoped(ruleSetPath(required.set))}>${versionedName(required.set.id, required.minimum_version)}</a>`,
      waiverCell(required),
      `${versionedName(policyRepository(required.policy), required.policy.version)} · ${classesOf(report, required)}`,
      reportDateMarkup(required.stage_date),
    ],
  }
}

/** The table of the Rule Sets required on the release day, each with its waiver; the verdict comes from the ledger. */
export function requirementTable(report: PointInTimeReport): TemplateResult {
  return html`<pb-data-table label="Required on the day" name="release-requirements" hide-caption
    .columns=${columns} row-header-column="0"
    .rows=${requiredOn(report).map((required, index) => row(report, required, index))}></pb-data-table>`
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
