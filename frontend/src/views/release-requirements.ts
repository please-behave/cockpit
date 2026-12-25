import { html, nothing, type TemplateResult } from 'lit'
import type {
  PointInTimeReport,
  PolicyOutcome,
  ReleaseDetail,
  RepositoryOverviewEntry,
  RequiredRuleSet,
  RuleIdentity,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import { versionedName } from '../components/pb-rule-set-chip'
import { shortName } from '../components/pb-short-name'
import { memberVerificationText } from '../components/value-explanations'
import { nextChange } from '../coming-up'
import { anchorOf, notHeld } from '../glossary'
import { counted, wrappingVersionedMarkup } from '../line-breaks'
import { unmetText } from '../repository-health'
import { scoped } from '../scope'
import { compareVersions } from '../version-order'
import {
  policyRepository,
  policyState,
  type VisibleRepositories,
} from './policy-source'
import { outcomeLabels } from './repository-history'
import { routePatterns, rulePath, ruleSetPath } from './router'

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

const waiverText = (waiver: NonNullable<RequiredRuleSet['waiver']>) =>
  html`${waiver.reason} Until ${reportDateMarkup(waiver.expires)}.`

/** The rules that kept a Rule Set from passing, where the read names them. */
function failingRules({ non_passing_members }: RequiredRuleSet) {
  if (!non_passing_members?.length) {
    return nothing
  }
  return html` · Not passed: ${non_passing_members.map(
    (member, index) =>
      html`${index > 0 ? ', ' : ''}<a data-route href=${scoped(rulePath(member, member.version))}>${member.id} ${member.version}</a> ${member.status}${memberVerificationText(member)}`,
  )}.`
}

/** The version the run used, linked to the page of exactly that version. */
const usedVersion = ({ set, bound }: RequiredRuleSet) =>
  bound
    ? html`used <a data-route href=${scoped(ruleSetPath(set, bound.version))}>${bound.version}</a>`
    : nothing

/** What the outcome rests on, after its word. */
function reason(entry: RequiredRuleSet, outcome: CommitOutcome) {
  const { waiver, minimum_version } = entry
  switch (outcome) {
    case 'waived':
      return waiver ? html`: ${waiverText(waiver)}` : nothing
    case 'missing':
      return nothing
    case 'outdated':
      return html`: needed ${counted(minimum_version, 'or newer')}, ${usedVersion(entry)}`
    case 'met':
      return html`: ${usedVersion(entry)}`
    default:
      return html`: ${usedVersion(entry)}${failingRules(entry)}`
  }
}

const policyColumn: DataTableColumn<DataTableRow> = {
  label: 'Policy',
  share: 30,
  overflow: 'wrap',
}
const columns: DataTableColumn<DataTableRow>[] = [
  { label: 'Rule Set', share: 37, overflow: 'wrap' },
  {
    label: 'Outcome for this commit',
    share: 63,
    overflow: 'wrap',
    holds: 'date',
  },
]

type Required = Pick<RequiredRuleSet, 'set' | 'minimum_version' | 'policy'>

const policyText = ({ policy }: Required, visible: VisibleRepositories) =>
  html`${policyRepository(policy)} · ${policyState(policy, visible)}`

const policyKey = ({ policy }: Required) =>
  JSON.stringify([policy.source, policy.path, policy.ref, policy.commit])

/** The required Rule Sets with what is said of each for the commit; one policy state behind all of them stands once above. */
function table<Entry extends Required>(
  sets: readonly Entry[],
  outcome: (entry: Entry) => TemplateResult,
  visible: VisibleRepositories,
) {
  const [first] = sets
  const onePolicy =
    first !== undefined &&
    sets.every((entry) => policyKey(entry) === policyKey(first))
  const rows: DataTableRow[] = sets.map((entry, index) => ({
    key: String(index),
    cells: [
      html`<a data-route href=${scoped(ruleSetPath(entry.set))}>${wrappingVersionedMarkup(entry.set.id, entry.minimum_version)}</a>`,
      outcome(entry),
      ...(onePolicy ? [] : [policyText(entry, visible)]),
    ],
  }))
  return html`${onePolicy ? html`<p class="policy">Policy: ${policyText(first, visible)}</p>` : nothing}
    <pb-data-table label="Required on the day" name=${onePolicy ? 'release-requirements' : 'release-requirements-policy'} hide-caption
      .columns=${onePolicy ? columns : [...columns.map((column) => ({ ...column, share: column.share * 0.7 })), policyColumn]}
      row-header-column="0" .rows=${rows}></pb-data-table>`
}

/** The limit of every verdict: the cockpit states evidence and decides nothing. */
export const evidenceOnly = () =>
  html`<p class="records muted">Evidence, not an approval.
    <a data-route href=${scoped(`${routePatterns.glossary}#${anchorOf(notHeld.heading)}`)}>${notHeld.heading}</a></p>`

/** What the previous release had for the Rule Set, where it differs. */
function formerly(
  { set }: RequiredRuleSet,
  outcome: CommitOutcome,
  previous: ReleaseDetail | undefined,
) {
  const entry = previous?.verdict.sets?.find((other) => sameSet(other.set, set))
  if (!(previous && entry) || outcomeOf(entry) === outcome) {
    return nothing
  }
  return html`<br><span class="muted">${previous.version}: ${outcomeLabels[outcomeOf(entry)][0]}</span>`
}

/**
 * The table of the Rule Sets required on the release day, as the ledger's verdict lists them, each
 * with the outcome of the previous release where that differs.
 */
export function requirementTable(
  sets: readonly RequiredRuleSet[],
  visible: VisibleRepositories,
  previous?: ReleaseDetail,
): TemplateResult {
  return table(
    sets,
    (entry) => {
      const outcome = outcomeOf(entry)
      return html`${outcomeLabels[outcome][0]}<span class="muted">${reason(entry, outcome)}</span>${formerly(entry, outcome, previous)}`
    },
    visible,
  )
}

/**
 * The Rule Sets of the release day for a commit without a CI run. The outcome the report records
 * belongs to the CI run of the repository on that day, so only a waiver is stated.
 */
function unjudgedTable(sets: readonly DaySet[], visible: VisibleRepositories) {
  return table(
    sets,
    ({ waiver }) =>
      waiver
        ? html`${outcomeLabels.waived[0]}<span class="muted">: ${waiverText(waiver)}</span>`
        : html`Not knowable`,
    visible,
  )
}

/**
 * What the point in time report of the release day says was required when the ledger's verdict lists
 * nothing because it is not knowable.
 */
export function unjudged(
  release: ReleaseDetail,
  day: string,
  report: PointInTimeReport | undefined,
  visible: VisibleRepositories,
): TemplateResult {
  const date = reportDateMarkup(day)
  const name = shortName(release.repository)
  if (!report) {
    return html`<p>What was required on ${date} could not be read.</p>`
  }
  if (!report.history || release.evidence) {
    return html`<p>What was required is not knowable: no state of ${name} is recorded by the end of ${date}.</p>`
  }
  const sets = requiredOn(report)
  if (sets.length === 0) {
    return html`<p>Nothing was required of ${name} on ${date}.</p>`
  }
  const one = sets.length === 1
  return html`<p>${counted(sets.length, one ? 'Rule Set was' : 'Rule Sets were')} required of ${name} on ${date}.
      Whether this release met ${one ? 'it' : 'them'} cannot be said.</p>${unjudgedTable(sets, visible)}`
}

/** The next change of the repository's requirements and whether its latest CI run is ready for it. */
export function upcoming(entry: RepositoryOverviewEntry | undefined) {
  const change = entry && nextChange(entry)
  if (!(entry && change)) {
    return nothing
  }
  const [first, ...more] = change.unmet
  return html`<p class="next">${change.waiverEnds ? 'Waiver ends' : 'Next requirement'} ${reportDateMarkup(change.date)}:
    ${
      change.ready || !first
        ? 'repository ready.'
        : `repository not ready (${unmetText(first, more.length)}).`
    }</p>`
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

/** The Rule Sets the CI run used without a requirement, each with whether it passed in full, or that there is none. */
export function unrequiredList(sets: BoundSet[]): TemplateResult {
  return sets.length > 0
    ? html`<h3>Used without being required</h3><ul class="unrequired">${sets.map(
        (set) =>
          html`<li><a data-route href=${scoped(ruleSetPath(set, set.version))}>${setName(set)}</a> ·
            ${set.complete ? 'Passed in full' : 'Not passed in full'}</li>`,
      )}</ul>`
    : html`<p>No Rule Set was used without being required.</p>`
}

const setKey = ({ set, minimum_version }: DaySet) =>
  JSON.stringify([set.source, set.path, set.id, minimum_version])

const listed = (sets: DaySet[]) =>
  sets
    .map((entry) => versionedName(entry.set.id, entry.minimum_version))
    .join(', ')

/** What was required for one release and not for the other, by Rule Set and the version needed; undefined when both had the same. */
export function comparison(
  current: PointInTimeReport,
  previous: PointInTimeReport,
  names: { release: string; previous: string },
): TemplateResult | undefined {
  const now = requiredOn(current)
  const then = requiredOn(previous)
  const added = now.filter(
    (entry) => !then.some((other) => setKey(other) === setKey(entry)),
  )
  const removed = then.filter(
    (entry) => !now.some((other) => setKey(other) === setKey(entry)),
  )
  if (added.length === 0 && removed.length === 0) {
    return undefined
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
