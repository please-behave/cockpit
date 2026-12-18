import { html, nothing } from 'lit'
import type {
  PolicyAssignment,
  PolicyClass,
  PolicyCompliance,
  PolicyOutcome,
} from '../api/client'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-data-table'
import { dateMarkup } from '../components/pb-date'
import { counted, keepTogether } from '../line-breaks'
import { outcomeLabels, sourceLink } from './policy-source'
import { assignmentListPath, ruleSetPath } from './router'
import { scoped } from '../scope'

const outcomeOrder: PolicyOutcome[] = [
  'met',
  'failing',
  'outdated',
  'missing',
  'no_evidence',
  'waived',
]

const classTypes: Record<PolicyClass['type'], string> = {
  all: 'All repositories',
  attribute: 'Property',
  repositories: 'Repository list',
}

const classColumns: DataTableColumn[] = [
  { label: 'Class', share: 25, overflow: 'wrap' },
  { label: 'Type', share: 20 },
  { label: 'Members', share: 15 },
  { label: 'Note', share: 40, overflow: 'wrap' },
]

const assignmentColumns: DataTableColumn[] = [
  { label: 'Rule Set', share: 13, overflow: 'wrap' },
  { label: 'Classes', share: 13, overflow: 'wrap' },
  { label: 'Stage in force', share: 16, overflow: 'wrap' },
  { label: 'Repositories', share: 12 },
  { label: 'Outcomes', share: 25, overflow: 'wrap' },
  { label: 'Next stage', share: 21, overflow: 'wrap' },
]

function classNote({ type, members, unknown = 0 }: PolicyClass) {
  const notes = [
    ...(members === 0 ? ['Empty: no repository belongs to it'] : []),
    ...(type === 'attribute' && unknown > 0
      ? [
          `Properties unknown for ${counted(unknown, unknown === 1 ? 'repository' : 'repositories')}`,
        ]
      : []),
  ]
  return notes.join('. ')
}

function classRow(entry: PolicyClass) {
  return {
    key: entry.id,
    cells: [
      entry.id,
      classTypes[entry.type],
      String(entry.members),
      classNote(entry),
    ] as const,
  }
}

function outcomesCell(policy: PolicyCompliance, entry: PolicyAssignment) {
  const { outcomes } = entry
  if (outcomes === null) {
    return 'No stage in force'
  }
  return html`${outcomeOrder.map(
    (outcome, index) =>
      html`${index > 0 ? ' · ' : nothing}<a data-route
        href=${scoped(assignmentListPath(policy, entry.position, outcome))}>${counted(outcomes[outcome], outcomeLabels[outcome])}</a>`,
  )}`
}

function nextStage({
  minimum_version,
  date,
  ready,
  not_ready,
}: NonNullable<PolicyAssignment['next']>) {
  return html`${keepTogether(`${minimum_version} ·`)} ${dateMarkup(date)}${keepTogether(`: ${counted(ready, 'ready')}, ${counted(not_ready, 'not ready')}`)}`
}

function assignmentRow(policy: PolicyCompliance, entry: PolicyAssignment) {
  const { stage, next } = entry
  return {
    key: String(entry.position),
    cells: [
      html`<a data-route href=${scoped(ruleSetPath(entry.set))}>${entry.set.id}</a>`,
      entry.classes.join(', '),
      stage
        ? html`${keepTogether(`${stage.minimum_version} ·`)} ${dateMarkup(stage.date)}`
        : 'None yet',
      String(entry.repositories),
      outcomesCell(policy, entry),
      next ? nextStage(next) : 'None announced',
    ] as const,
  }
}

export function complianceSection(policies: PolicyCompliance[]) {
  if (policies.length === 0) {
    return html`<p class="muted">No registered policy is bound to this organization.</p>`
  }
  return policies.map(
    (
      policy,
      index,
    ) => html`<section class="policy" aria-labelledby=${`policy-${index}`}>
      <h3 id=${`policy-${index}`}>${sourceLink(policy)} · ${keepTogether(`version ${policy.version}`)}</h3>
      ${
        policy.assignments.length > 0
          ? html`<pb-data-table label="Assignments" name="policy-assignments"
            .columns=${assignmentColumns}
            .rows=${policy.assignments.map((entry) => assignmentRow(policy, entry))}
            row-header-column="0"></pb-data-table>`
          : html`<p class="muted">This policy assigns no Rule Set.</p>`
      }
      ${
        policy.classes.length > 0
          ? html`<pb-data-table label="Classes" name="policy-classes"
            .columns=${classColumns} .rows=${policy.classes.map(classRow)}
            row-header-column="0"></pb-data-table>`
          : nothing
      }
    </section>`,
  )
}
