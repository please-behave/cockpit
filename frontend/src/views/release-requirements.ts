import { html, nothing, type TemplateResult } from 'lit'
import type {
  PointInTimeReport,
  PolicyOutcome,
  ReleaseDetail,
  RequiredRuleSet,
  RuleIdentity,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import { versionedName } from '../components/pb-rule-set-chip'
import { counted } from '../line-breaks'
import { scoped } from '../scope'
import { compareVersions } from '../version-order'
import { policyRepository } from './policy-source'
import { outcomeLabels } from './repository-history'
import { ruleSetPath } from './router'

type DaySet = PointInTimeReport['sets'][number]
type Evidence = NonNullable<ReleaseDetail['evidence']>
type BoundSet = Evidence['rule_sets'][number]

/** The outcome of a required Rule Set for the release commit, in the words of the page. */
type CommitOutcome = Exclude<PolicyOutcome, 'no_evidence'>

const sameSet = (left: RuleIdentity, right: RuleIdentity) =>
  left.source === right.source &&
  left.path === right.path &&
  left.id === right.id

/** The Rule Sets that a stage required on the day; a Rule Set no stage required any more is left out. */
export function requiredOn(report: PointInTimeReport) {
  return report.sets.filter(({ outcome }) => outcome !== 'not_required')
}

/** Names the ledger's facts about a required Rule Set; whether it was met is the ledger's. */
function outcomeOf({
  met,
  waiver,
  bound,
  minimum_version,
}: RequiredRuleSet): CommitOutcome {
  if (met) {
    return 'met'
  }
  if (waiver) {
    return 'waived'
  }
  if (!bound) {
    return 'missing'
  }
  return compareVersions(bound.version, minimum_version) < 0
    ? 'outdated'
    : 'failing'
}

function reason(entry: RequiredRuleSet, outcome: CommitOutcome) {
  const { bound, waiver, minimum_version } = entry
  switch (outcome) {
    case 'waived':
      return html`${waiver?.reason} Until ${reportDateMarkup(waiver?.expires ?? '')}.`
    case 'missing':
      return 'The CI run did not bind it.'
    case 'outdated':
      return `The CI run bound version ${bound?.version}; ${counted(minimum_version, 'or later')} was required.`
    case 'met':
      return `The CI run bound version ${bound?.version}, and it passed in full.`
    default:
      return `The CI run bound version ${bound?.version}, and it did not pass in full.`
  }
}

const columns: DataTableColumn<DataTableRow>[] = [
  { label: 'Rule Set', share: 26, overflow: 'wrap' },
  {
    label: 'Outcome for this commit',
    share: 44,
    overflow: 'wrap',
    holds: 'date',
  },
  { label: 'Policy', share: 30, overflow: 'wrap' },
]

function row(entry: RequiredRuleSet, index: number): DataTableRow {
  const outcome = outcomeOf(entry)
  return {
    key: String(index),
    cells: [
      html`<a data-route href=${scoped(ruleSetPath(entry.set))}>${versionedName(entry.set.id, entry.minimum_version)}</a>`,
      html`${outcomeLabels[outcome][0]} <span class="muted">${reason(entry, outcome)}</span>`,
      versionedName(policyRepository(entry.policy), entry.policy.version),
    ],
  }
}

/** The table of the Rule Sets required on the release day, as the ledger's verdict lists them. */
export function requirementTable(
  sets: readonly RequiredRuleSet[],
): TemplateResult {
  return html`<pb-data-table label="Required on the day" name="release-requirements" hide-caption
    .columns=${columns} row-header-column="0" .rows=${sets.map(row)}></pb-data-table>`
}

/** The Rule Sets the CI run bound that the verdict does not list as required. */
export function unrequired(
  sets: readonly RequiredRuleSet[],
  evidence: Evidence,
) {
  return evidence.rule_sets.filter(
    (bound) => !sets.some((entry) => sameSet(entry.set, bound)),
  )
}

const setName = (set: BoundSet) =>
  versionedName(set.name || set.id, set.version)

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
