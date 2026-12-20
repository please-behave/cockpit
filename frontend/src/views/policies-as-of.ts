import { html, nothing } from 'lit'
import type { PoliciesAsOf, PolicyAsOf } from '../api/client'
import { dateMarkup } from '../components/pb-date'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-data-table'
import { counted, keepTogether } from '../line-breaks'
import { scoped } from '../scope'
import { classTypes, definitionText } from './policy-compliance'
import { policyRepositoryLink, sourceLink } from './policy-source'
import { repositoryPath, ruleSetPath } from './router'
import { statementPath } from './statement-scope'

type Assignment = PolicyAsOf['assignments'][number]

/** One stage of a requirement of a policy, in force or still ahead on the day. */
interface StageRow {
  policy: PolicyAsOf
  assignment: Assignment
  stage: { date: string; minimum_version: string }
}

/** The days a statement ending on the day covers, as the statement's default period. */
const statementDays = 90

function statementUpTo(organization: string, day: string) {
  const from = new Date(Date.parse(day) - (statementDays - 1) * 86_400_000)
    .toISOString()
    .slice(0, 10)
  return statementPath({ org: organization, mine: '0', from, to: day })
}

const wasOrWere = (count: number) => (count === 1 ? 'was' : 'were')

function verdict(organization: string, data: PoliciesAsOf, day: string) {
  const since = data.bindings_recorded_since
  if (since === null) {
    return `No policy binding of ${organization} is recorded, so nothing was required of its repositories.`
  }
  if (day < since) {
    return `The policy bindings of ${organization} are recorded from ${since}, so nothing was required on that day.`
  }
  const { policies } = data
  if (policies.length === 0) {
    return `No registered policy was bound for ${organization} at the end of that day, so nothing was required.`
  }
  const assignments = policies.flatMap((policy) => policy.assignments)
  const inForce = assignments.filter(({ stage }) => stage !== null).length
  const bound = `${counted(policies.length, policies.length === 1 ? 'policy' : 'policies')} ${wasOrWere(policies.length)} bound for ${organization} at the end of that day.`
  if (inForce === 0) {
    return `${bound} None of ${assignments.length === 1 ? 'its requirement' : 'their requirements'} had started.`
  }
  return `${bound} ${inForce} of ${counted(assignments.length, assignments.length === 1 ? 'requirement' : 'requirements')} ${wasOrWere(inForce)} in force.`
}

const setLink = ({ assignment }: StageRow) =>
  html`<a data-route href=${scoped(ruleSetPath(assignment.set))}>${assignment.set.id}</a>`

function stageCells(row: StageRow) {
  return [
    html`${setLink(row)} ${keepTogether(`Needs ${row.stage.minimum_version} or newer`)}`,
    html`${policyRepositoryLink(row.policy)} · ${keepTogether(`version ${row.policy.version}`)}`,
    row.assignment.classes.join(', '),
  ] as const
}

const rowKey = ({ policy, assignment, stage }: StageRow) =>
  JSON.stringify([
    policy.source,
    policy.path,
    policy.ref,
    assignment.position,
    stage.date,
  ])

const requiredColumns: DataTableColumn[] = [
  { label: 'Requirement', share: 30, overflow: 'wrap' },
  { label: 'Policy', share: 26, overflow: 'wrap' },
  { label: 'Applies to', share: 22, overflow: 'wrap' },
  { label: 'Required since', share: 22, overflow: 'wrap', holds: 'date' },
]

const aheadColumns: DataTableColumn[] = [
  ...requiredColumns.slice(0, 3),
  { label: 'Required from', share: 22, overflow: 'wrap', holds: 'date' },
]

/** The stage in force of each requirement, or the stages that had not started. */
function stagesOf(policies: readonly PolicyAsOf[], started: boolean) {
  return policies.flatMap((policy) =>
    policy.assignments.flatMap((assignment): StageRow[] => {
      if (started) {
        return assignment.stage
          ? [{ policy, assignment, stage: assignment.stage }]
          : []
      }
      return assignment.stages
        .filter((stage) => !stage.started)
        .map((stage) => ({ policy, assignment, stage }))
    }),
  )
}

function requiredSection(policies: readonly PolicyAsOf[]) {
  const rows = stagesOf(policies, true).map((row) => ({
    key: rowKey(row),
    cells: [
      ...stageCells(row),
      html`required since ${dateMarkup(row.stage.date)}`,
    ],
  }))
  const ahead = stagesOf(policies, false)
    .sort((left, right) => left.stage.date.localeCompare(right.stage.date))
    .map((row) => ({
      key: rowKey(row),
      cells: [
        ...stageCells(row),
        html`required from ${dateMarkup(row.stage.date)}`,
      ],
    }))
  return html`<section id="required-on-day" aria-labelledby="required-on-day-heading">
      <h2 id="required-on-day-heading">Required on that day</h2>
      ${
        rows.length > 0
          ? html`<pb-data-table label="Required on that day" hide-caption name="policy-required-on-day"
            .columns=${requiredColumns} .rows=${rows} row-header-column="0"></pb-data-table>`
          : html`<p>No requirement was in force yet.</p>`
      }
    </section>
    <section id="ahead-on-day" aria-labelledby="ahead-on-day-heading">
      <h2 id="ahead-on-day-heading">Not started by that day</h2>
      ${
        ahead.length > 0
          ? html`<pb-data-table label="Not started by that day" hide-caption name="policy-ahead-on-day"
            .columns=${aheadColumns} .rows=${ahead} row-header-column="0"></pb-data-table>`
          : html`<p>Every stage of these versions had started.</p>`
      }
    </section>`
}

const classColumns: DataTableColumn[] = [
  { label: 'Class', share: 24, overflow: 'wrap' },
  { label: 'Type', share: 24, overflow: 'wrap' },
  { label: 'Definition', share: 52, overflow: 'wrap' },
]

const waiverColumns: DataTableColumn[] = [
  { label: 'Repository', share: 24, overflow: 'wrap' },
  { label: 'Rule Set', share: 16, overflow: 'wrap' },
  { label: 'Reason', share: 30, overflow: 'wrap' },
  { label: 'Expires', share: 16, overflow: 'wrap', holds: 'date' },
  { label: 'On that day', share: 14, overflow: 'wrap' },
]

function policyPart(policy: PolicyAsOf, index: number) {
  const classes = policy.classes.map((entry) => ({
    key: entry.id,
    cells: [entry.id, classTypes[entry.type], definitionText(entry)] as const,
  }))
  const waivers = policy.waivers.map((waiver) => ({
    key: JSON.stringify([waiver.repository, waiver.set.id]),
    cells: [
      html`<a data-route href=${scoped(repositoryPath(waiver.repository, true))}>${waiver.repository}</a>`,
      html`<a data-route href=${scoped(ruleSetPath(waiver.set))}>${waiver.set.id}</a>`,
      waiver.reason,
      dateMarkup(waiver.expires),
      waiver.in_force ? 'In force' : 'Expired',
    ] as const,
  }))
  return html`<section class="policy" aria-labelledby=${`policy-on-day-${index}`}>
    <h3 id=${`policy-on-day-${index}`}>${sourceLink(policy)} · ${keepTogether(`version ${policy.version}`)}</h3>
    <h4>Classes</h4>
    ${
      classes.length > 0
        ? html`<pb-data-table label="Classes" hide-caption name="policy-classes-on-day"
          .columns=${classColumns} .rows=${classes} row-header-column="0"></pb-data-table>`
        : html`<p>This version defines no class.</p>`
    }
    <h4>Waivers</h4>
    ${
      waivers.length > 0
        ? html`<pb-data-table label="Waivers" hide-caption name="policy-waivers-on-day"
          .columns=${waiverColumns} .rows=${waivers} row-header-column="0"></pb-data-table>`
        : html`<p>This version declares no waiver.</p>`
    }
  </section>`
}

/** The policies page as of a past day: what was bound and required then, read-only and without counts. */
export function policiesOnDay(
  organization: string,
  data: PoliciesAsOf,
  day: string,
) {
  const { policies } = data
  return html`<section class="verdict" aria-label="Verdict">
      <p id="verdict">${keepTogether(verdict(organization, data, day))}</p>
      <p id="today-only" class="muted">Who meets and who lags each requirement is
        counted for today only. The
        <a data-route href=${scoped(statementUpTo(organization, day))}>statement up to that day</a>
        shows how the repositories stood.</p>
    </section>
    ${
      policies.length > 0
        ? html`${requiredSection(policies)}
          <section id="policies-on-day" aria-labelledby="policies-on-day-heading">
            <h2 id="policies-on-day-heading">Policies, classes and waivers</h2>
            ${policies.map(policyPart)}
          </section>`
        : nothing
    }`
}
