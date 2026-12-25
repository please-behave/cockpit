import { html, nothing, type TemplateResult } from 'lit'
import type {
  ComplianceReport,
  PointInTimeReport,
  PolicyAsOf,
  PolicyOwner,
  ReportDay,
  RuleIdentity,
  PolicyOutcome,
  Violation,
  ViolationReport,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import { shortName } from '../components/pb-short-name'
import { repositoryReference } from '../components/repository-reference'
import { counted, keepTogether, wrappingVersionedMarkup } from '../line-breaks'
import {
  type RepositoryState,
  repositoryStateLabels,
} from '../repository-state'
import { scoped } from '../scope'
import type { DayMark } from '../charts'
import { requirementMark, trendContent } from './overview-trend'
import { requiredOn } from './release-requirements'
import { runInForce } from './repository-day'
import { dayOf } from '../time-zone'
import { durationOf, reportDateText } from './report-format'
import type { Period } from './calendar-period'
import { outcomeLabels } from './repository-history'
import { dayLabel, stretchDays, stretchSummary } from './statement-stretches'
import {
  policyLabel,
  policyState,
  type VisibleRepositories,
} from './policy-source'
import { policiesPath, ruleSetPath } from './router'

/** The policies of one owner of a set of repositories at the end of the period; absent when they could not be read. */
export interface OwnerRequirements {
  owner: PolicyOwner
  asOf: { policies: PolicyAsOf[] } | undefined
}

/** What was required of the scope at the end of the period: of one repository, or of a set per owner. */
export type Required =
  | { kind: 'repository'; repository: string; report: PointInTimeReport }
  | { kind: 'set'; owners: OwnerRequirements[] }

const stateFields: [RepositoryState, keyof NonNullable<ReportDay['states']>][] =
  [
    ['in-order', 'in_order'],
    ['to-fix', 'to_fix'],
    ['not-checked', 'not_checked'],
    ['exempt', 'exempt'],
  ]

const setLink = (set: RuleIdentity, version?: string) =>
  html`<a data-route href=${scoped(ruleSetPath(set))}>${wrappingVersionedMarkup(set.id, version)}</a>`

type StatedDay = ReportDay & { states: NonNullable<ReportDay['states']> }

/** The days of the period on which the states of the repositories with history are recorded. */
function stateDays(report: ComplianceReport): StatedDay[] {
  return report.days.filter(
    (day): day is StatedDay =>
      day.states !== undefined && day.without_history < report.repositories,
  )
}

function movement(label: string, start: number, end: number) {
  if (start === end) {
    return `${label} stayed at ${start}`
  }
  return `${label} ${end < start ? 'fell' : 'rose'} from ${start} to ${end}`
}

/** The direction of the period in one sentence: how To fix and In order moved. */
function direction(first: StatedDay, last: StatedDay) {
  const start = first.states
  const end = last.states
  return html`From ${reportDateMarkup(first.date)} to ${reportDateMarkup(last.date)},
    ${keepTogether(movement(repositoryStateLabels['to-fix'], start.to_fix, end.to_fix))} and
    ${keepTogether(movement(repositoryStateLabels['in-order'], start.in_order, end.in_order))}.`
}

const historyStarts = (
  report: { recorded_since?: string | null },
  period: Period,
) =>
  report.recorded_since && report.recorded_since > period.from
    ? html`<p>History starts ${reportDateMarkup(report.recorded_since)}.</p>`
    : nothing

/** Section 1: the four states at the start and the end of the period and their direction. */
export function summaryContent(report: ComplianceReport, period: Period) {
  if (report.repositories === 0) {
    return html`<p>No repository you can see belongs to this scope.</p>`
  }
  const days = stateDays(report)
  const first = days[0]
  const last = days.at(-1)
  if (!first || !last) {
    return html`<p>Nothing is recorded for this scope in this period.</p>`
  }
  const columns: DataTableColumn[] = [
    { label: 'State', share: 40 },
    { label: `On ${reportDateText(first.date)}`, share: 30, holds: 'date' },
    { label: `On ${reportDateText(last.date)}`, share: 30, holds: 'date' },
  ]
  const rows: DataTableRow[] = stateFields.map(([state, field]) => ({
    key: state,
    cells: [
      repositoryStateLabels[state],
      `${first.states[field]}`,
      `${last.states[field]}`,
    ],
  }))
  if (first.without_history > 0 || last.without_history > 0) {
    rows.push({
      key: 'no-history',
      cells: [
        'No history yet',
        `${first.without_history}`,
        `${last.without_history}`,
      ],
    })
  }
  return html`<p id="direction">${direction(first, last)}</p>
    <pb-data-table label="States of the repositories" hide-caption name="statement-states"
      .columns=${columns} .rows=${rows} row-header-column="0"></pb-data-table>
    ${historyStarts(report, period)}`
}

/** The days in the period on which a requirement started, for the markers of the chart. */
export function requirementMarkers(required: Required): DayMark[] {
  if (required.kind === 'repository') {
    return requiredOn(required.report).map((entry) =>
      requirementMark(entry.stage_date, entry.set.id, entry.minimum_version),
    )
  }
  return required.owners.flatMap(({ asOf }) =>
    (asOf?.policies ?? []).flatMap((policy) =>
      policy.assignments.flatMap(({ set, stage }) =>
        stage
          ? [requirementMark(stage.date, set.id, stage.minimum_version)]
          : [],
      ),
    ),
  )
}

/** Section 3: the requirements per day by outcome, marked where a requirement started. */
export function developmentContent(
  report: ComplianceReport,
  period: Period,
  markers: readonly DayMark[],
) {
  return trendContent(
    { report, ...period },
    'requirements',
    html`<p>No repository you can see belongs to this scope.</p>`,
    { markers, inDocument: true },
  )
}

const requiredColumns: DataTableColumn[] = [
  { label: 'Requirement', share: 34, overflow: 'wrap' },
  { label: 'Applies to', share: 36, overflow: 'wrap' },
  { label: 'Required since', share: 30, holds: 'date' },
]

function policyPart(policy: PolicyAsOf, visible: VisibleRepositories) {
  const rows: DataTableRow[] = policy.assignments.flatMap(
    ({ position, set, classes, stage }) =>
      stage
        ? [
            {
              key: `${position}`,
              cells: [
                setLink(set, stage.minimum_version),
                classes.length > 0
                  ? classes.join(', ')
                  : 'Every repository of the policy',
                reportDateMarkup(stage.date),
              ],
            },
          ]
        : [],
  )
  return html`<h4>${policyLabel(policy)}, ${policyState(policy, visible, 'long')}</h4>
    ${
      rows.length > 0
        ? html`<pb-data-table label="Requirements" hide-caption name="statement-required"
          .columns=${requiredColumns} .rows=${rows} row-header-column="0"></pb-data-table>`
        : html`<p>No requirement of this policy is in force.</p>`
    }`
}

/** The policies page of an owner as of the last day of the period. */
function policiesOnLastDay(owner: PolicyOwner, period: Period) {
  const query = new URLSearchParams({
    platform: owner.platform,
    host: owner.host,
    on: period.to,
  })
  return html`<p><a data-route href=${scoped(`${policiesPath(owner)}?${query}`)}>Policies of ${owner.host}/${owner.owner} as of ${reportDateText(period.to)}</a></p>`
}

function ownerPart(
  { owner, asOf }: OwnerRequirements,
  several: boolean,
  period: Period,
  visible: VisibleRepositories,
) {
  const name = `${owner.host}/${owner.owner}`
  let body: TemplateResult
  if (!asOf) {
    body = html`<p>The requirements of ${name} could not be read.</p>`
  } else if (asOf.policies.length === 0) {
    body = html`<p>No registered policy was bound to ${name} at the end of the period.</p>`
  } else {
    body = html`${asOf.policies.map((policy) => policyPart(policy, visible))}`
  }
  return html`${several ? html`<h3>${name}</h3>` : nothing}${body}${policiesOnLastDay(owner, period)}`
}

const repositoryColumns: DataTableColumn[] = [
  { label: 'Requirement', share: 30, overflow: 'wrap' },
  { label: 'Policy', share: 44, overflow: 'wrap' },
  { label: 'Required since', share: 26, holds: 'date' },
]

function repositoryRequired(
  repository: string,
  report: PointInTimeReport,
  period: Period,
  visible: VisibleRepositories,
) {
  if (!report.history) {
    return html`<p>The recorded history of ${shortName(repository)} starts after ${reportDateMarkup(period.to)}.</p>`
  }
  const sets = requiredOn(report)
  const rows: DataTableRow[] = sets.map((entry, index) => ({
    key: `${index}`,
    cells: [
      setLink({ ...entry.set }, entry.minimum_version),
      html`${policyLabel(entry.policy)}, ${policyState(entry.policy, visible, 'dated')}`,
      reportDateMarkup(entry.stage_date),
    ],
  }))
  return html`<p>On ${reportDateMarkup(period.to)}, ${shortName(repository)}
      ${
        report.policies.length === 0
          ? 'was bound to no policy.'
          : html`was bound to ${report.policies.map(
              (policy, index) =>
                html`${index > 0 ? '; ' : ''}${policyLabel(policy)} at ${policyState(policy, visible, 'long')}${
                  policy.classes.length > 0
                    ? ` as ${policy.classes.join(', ')}`
                    : ''
                }`,
            )}.`
      }</p>
    ${runInForce(repository, report, reportDateMarkup(period.to))}
    ${
      rows.length > 0
        ? html`<pb-data-table label="Requirements" hide-caption name="statement-required-repository"
          .columns=${repositoryColumns} .rows=${rows} row-header-column="0"></pb-data-table>`
        : html`<p>Nothing was required of ${shortName(repository)}.</p>`
    }`
}

/** Section 2: the policies in force with their states and the requirements with their dates. */
export function requiredContent(
  required: Required,
  period: Period,
  visible: VisibleRepositories,
) {
  if (required.kind === 'repository') {
    return repositoryRequired(
      required.repository,
      required.report,
      period,
      visible,
    )
  }
  if (required.owners.length === 0) {
    return html`<p>No organization you can see belongs to this scope.</p>`
  }
  const several = required.owners.length > 1
  return html`${required.owners.map((part) => ownerPart(part, several, period, visible))}`
}

/** The table holds this many stretches; the section says how many there are. */
const stretchLimit = 100

const stretchColumns: DataTableColumn[] = [
  { label: 'Repository', share: 21, overflow: 'wrap', holds: 'repository' },
  { label: 'Rule Set', share: 12, overflow: 'wrap' },
  { label: 'Outcome', share: 13, overflow: 'wrap' },
  { label: 'From', share: 17, overflow: 'wrap', holds: 'date' },
  { label: 'To', share: 17, overflow: 'wrap', holds: 'date' },
  { label: 'Days', share: 6, holds: 'number' },
  { label: 'What followed', share: 14, overflow: 'wrap' },
]

function followed(violation: Violation) {
  const next = violation.next_outcome
  if (violation.end === null) {
    return html`<span class="muted">Nothing yet</span>`
  }
  if (next === undefined || next === null) {
    return html`<span class="muted">Ended; the ledger does not state what followed</span>`
  }
  return next === 'not_required' ? 'No longer required' : outcomeLabels[next][0]
}

function stretchRow(
  violation: Violation,
  index: number,
  now: Date,
): DataTableRow {
  return {
    key: `${index}`,
    cells: [
      repositoryReference(violation.repository),
      setLink(violation.set),
      outcomeLabels[violation.outcome ?? 'failing'][0],
      violation.history_start
        ? html`${reportDateMarkup(dayOf(violation.start))} <span class="muted">or earlier</span>`
        : reportDateMarkup(dayOf(violation.start)),
      violation.end === null
        ? html`<span class="muted">Still open</span>`
        : reportDateMarkup(dayOf(violation.end)),
      dayLabel(stretchDays(violation, now)),
      followed(violation),
    ],
  }
}

/** The stretches by outcome, the most frequent first, as "3 not passed in full and 2 no CI run". */
function byOutcome(stretches: readonly Violation[]) {
  const counts = new Map<PolicyOutcome, number>()
  for (const { outcome = 'failing' } of stretches) {
    counts.set(outcome, (counts.get(outcome) ?? 0) + 1)
  }
  return outcomeList.format(
    [...counts]
      .toSorted(([, left], [, right]) => right - left)
      .map(([outcome, count]) =>
        counted(count, inSentence(outcomeLabels[outcome][0])),
      ),
  )
}

const outcomeList = new Intl.ListFormat('en', { type: 'conjunction' })

/** A label inside a sentence: its first letter in lower case, so "No CI run" reads "no CI run". */
const inSentence = (label: string) =>
  `${label.slice(0, 1).toLowerCase()}${label.slice(1)}`

/**
 * Section 4: every stretch of an outcome other than met, the longest first. `outcomes` is what the
 * report was asked for: every outcome for one repository, every unmet one for a selection bounded by
 * an organization, and else only failing.
 */
export function notMetContent(
  report: ViolationReport,
  period: Period,
  outcomes: 'all' | 'unmet' | undefined,
  now: Date,
) {
  const repositoryScope = outcomes === 'all'
  const stretches = report.violations
    .filter((violation) => violation.outcome !== 'met')
    .toSorted(
      (left, right) =>
        durationOf(right.start, right.end, now) -
        durationOf(left.start, left.end, now),
    )
  const shown = stretches.slice(0, stretchLimit)
  const scopeNote = outcomes
    ? nothing
    : html`<p>For this selection the ledger returns only the stretches in which a required Rule Set was not passed in full; every unmet outcome is on the statement of an organization or of a repository.</p>`
  const shownNote =
    shown.length < stretches.length
      ? html`<p role="note">The ${shown.length} longest of ${counted(stretches.length, 'stretches')} are shown.</p>`
      : nothing
  const count =
    repositoryScope || stretches.length === 0
      ? shownNote
      : html`<p>${counted(stretches.length, stretches.length === 1 ? 'stretch' : 'stretches')}: ${byOutcome(stretches)}.</p>${shownNote}`
  return html`${scopeNote}${count}${stretchSummary(stretches, repositoryScope, now)}
    ${
      shown.length > 0
        ? html`<pb-data-table label="Stretches not met" hide-caption name="statement-not-met"
          .columns=${stretchColumns} .rows=${shown.map((violation, index) => stretchRow(violation, index, now))} row-header-column="0"></pb-data-table>`
        : html`<p>${
            {
              all: 'Every requirement was met throughout this period.',
              unmet: 'No required Rule Set was left unmet in this period.',
              failing: 'No required Rule Set failed in this period.',
            }[outcomes ?? 'failing']
          }</p>`
    }
    ${historyStarts(report, period)}`
}
