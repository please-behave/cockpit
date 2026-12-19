import { html } from 'lit'
import type { PolicyClass, PolicyCompliance } from '../api/client'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-data-table'
import { counted, keepTogether } from '../line-breaks'
import { sourceLink } from './policy-source'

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

/** The classes of each registered policy, under the policy and the version the summary evaluates. */
export function classesSection(policies: PolicyCompliance[]) {
  return policies.map(
    (
      policy,
      index,
    ) => html`<section class="policy" aria-labelledby=${`policy-${index}`}>
      <h3 id=${`policy-${index}`}>${sourceLink(policy)} · ${keepTogether(`version ${policy.version}`)}</h3>
      ${
        policy.classes.length > 0
          ? html`<pb-data-table label="Classes" name="policy-classes"
            .columns=${classColumns} .rows=${policy.classes.map(classRow)}
            row-header-column="0"></pb-data-table>`
          : html`<p>This policy defines no class.</p>`
      }
    </section>`,
  )
}
