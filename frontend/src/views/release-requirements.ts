import { html, nothing, type TemplateResult } from 'lit'
import type {
  PointInTimeReport,
  PolicyOutcome,
  ReleaseDetail,
  RepositoryOverviewEntry,
  RequiredRuleSet,
  RuleIdentity,
} from '../api/client'
import type { CommitRequiredRuleSet } from '../api/commit-verdict'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import { versionedName } from '../components/pb-rule-set-chip'
import { shortName } from '../components/pb-short-name'
import { memberVerificationText } from '../components/value-explanations'
import { changeKind, nextChange } from '../coming-up'
import { anchorOf, notHeld } from '../glossary'
import { counted, wrappingVersionedMarkup } from '../line-breaks'
import { unmetText } from '../repository-health'
import { scoped } from '../scope'
import { compareVersions } from '../version-order'
import { policyRepository, policyState } from './policy-source'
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
function failingRules({ non_passing_members }: CommitRequiredRuleSet) {
  if (!non_passing_members?.length) {
    return nothing
  }
  return html` Not passed: ${non_passing_members.map(
    (member, index) =>
      html`${index > 0 ? ', ' : ''}<a data-route href=${scoped(rulePath(member, member.version))}>${member.id} ${member.version}</a> ${member.status}${memberVerificationText(member)}`,
  )}.`
}

function reason(entry: CommitRequiredRuleSet, outcome: CommitOutcome) {
  const { bound, waiver, minimum_version } = entry
  switch (outcome) {
    case 'waived':
      return waiver ? waiverText(waiver) : nothing
    case 'missing':
      return 'The CI run did not bind it.'
    case 'outdated':
      return `The CI run bound version ${bound?.version}; ${counted(minimum_version, 'or later')} was required.`
    case 'met':
      return `The CI run bound version ${bound?.version}, and it passed in full.`
    default:
      return html`The CI run bound version ${bound?.version}, and it did not pass in full.${failingRules(entry)}`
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

/** A row of the required Rule Sets: the Rule Set, what is said for the commit and the policy. */
function row(
  entry: Pick<RequiredRuleSet, 'set' | 'minimum_version' | 'policy'>,
  outcome: TemplateResult,
  index: number,
): DataTableRow {
  return {
    key: String(index),
    cells: [
      html`<a data-route href=${scoped(ruleSetPath(entry.set))}>${wrappingVersionedMarkup(entry.set.id, entry.minimum_version)}</a>`,
      outcome,
      html`${policyRepository(entry.policy)} · ${policyState(entry.policy)}`,
    ],
  }
}

const table = (rows: DataTableRow[]) =>
  html`<pb-data-table label="Required on the day" name="release-requirements" hide-caption
    .columns=${columns} row-header-column="0" .rows=${rows}></pb-data-table>`

/** The limit of every verdict: the cockpit states evidence and decides nothing. */
export const blocksNothing = () =>
  html`<p class="records muted">The cockpit records what was shown. It blocks nothing: whether the release
    may ship stays your decision.
    <a data-route href=${scoped(`${routePatterns.glossary}#${anchorOf(notHeld.heading)}`)}>${notHeld.heading}</a></p>`

/** The table of the Rule Sets required on the release day, as the ledger's verdict lists them. */
export function requirementTable(
  sets: readonly CommitRequiredRuleSet[],
): TemplateResult {
  return table(
    sets.map((entry, index) => {
      const outcome = outcomeOf(entry)
      return row(
        entry,
        html`${outcomeLabels[outcome][0]} <span class="muted">${reason(entry, outcome)}</span>`,
        index,
      )
    }),
  )
}

/**
 * The Rule Sets of the release day for a commit without a CI run. The outcome the report records
 * belongs to the CI run of the repository on that day, so only a waiver is stated.
 */
function unjudgedTable(sets: readonly DaySet[]) {
  return table(
    sets.map((entry, index) =>
      row(
        entry,
        entry.waiver
          ? html`${outcomeLabels.waived[0]} <span class="muted">${waiverText(entry.waiver)}</span>`
          : html`Not knowable: no CI run is recorded for this commit`,
        index,
      ),
    ),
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
      Whether this release met ${one ? 'it' : 'them'} cannot be said.</p>${unjudgedTable(sets)}`
}

/** The next change of the repository's requirements and whether its latest CI run is ready for it. */
export function upcoming(entry: RepositoryOverviewEntry | undefined) {
  const change = entry && nextChange(entry)
  if (!(entry && change)) {
    return nothing
  }
  const kind = changeKind({
    requirementStarts: !change.waiverEnds,
    waiverEnds: change.waiverEnds,
  }).toLowerCase()
  const [first, ...more] = change.unmet
  const name = shortName(entry.repository)
  return html`<p class="next">Next: ${kind} ${reportDateMarkup(change.date)}.
    ${
      change.ready || !first
        ? html`${name} is ready for it.`
        : html`${name} is not ready: ${unmetText(first, more.length)}.`
    }
    Readiness is judged on the latest CI run of the repository, not on this release.</p>`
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
