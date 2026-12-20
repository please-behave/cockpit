import { html } from 'lit'
import type {
  PolicyClass,
  PolicyCompliance,
  PolicyRegistration,
} from '../api/client'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-data-table'
import { counted, keepTogether } from '../line-breaks'
import { scoped } from '../scope'
import { registrationOf } from './policy-bindings'
import { sourceLink } from './policy-source'
import { classValue, routePatterns } from './router'

type ClassDefinition = PolicyRegistration['document']['classes'][string]

export function definitionText(definition: ClassDefinition | undefined) {
  if (!definition) {
    return 'Not available: the registered policy could not be read'
  }
  switch (definition.type) {
    case 'all':
      return 'Every repository of the organization except forks'
    case 'attribute':
      return `Property ${definition.name} is ${definition.values.join(' or ')}`
    default:
      return definition.repositories.length > 0
        ? `Listed: ${definition.repositories.join(', ')}`
        : 'Listed: no repository'
  }
}

export const classTypes: Record<PolicyClass['type'], string> = {
  all: 'All repositories',
  attribute: 'Property',
  repositories: 'Repository list',
}

const classColumns: DataTableColumn[] = [
  { label: 'Class', share: 16, overflow: 'wrap' },
  { label: 'Type', share: 16, overflow: 'wrap' },
  { label: 'Definition', share: 30, overflow: 'wrap' },
  { label: 'Repositories', share: 14, holds: 'number' },
  { label: 'Note', share: 24, overflow: 'wrap' },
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

function classRow(
  organization: string,
  policy: PolicyCompliance,
  definitions: PolicyRegistration['document']['classes'] | undefined,
) {
  return (entry: PolicyClass) => ({
    key: entry.id,
    cells: [
      entry.id,
      classTypes[entry.type],
      definitionText(definitions?.[entry.id]),
      entry.members > 0
        ? html`<a data-route href=${scoped(
            `${routePatterns.repositories}?${new URLSearchParams({
              org: organization,
              class: classValue(policy, entry.id),
            })}`,
          )}>${entry.members}</a>`
        : '0',
      classNote(entry),
    ] as const,
  })
}

/** The classes of each registered policy, under the policy and the version the summary evaluates. */
export function classesSection(
  organization: string,
  policies: readonly PolicyCompliance[],
  registrations: readonly PolicyRegistration[] | undefined,
) {
  return policies.map(
    (
      policy,
      index,
    ) => html`<section class="policy" aria-labelledby=${`policy-${index}`}>
      <h4 id=${`policy-${index}`}>${sourceLink(policy)} · ${keepTogether(`version ${policy.version}`)}</h4>
      ${
        policy.classes.length > 0
          ? html`<pb-data-table label="Classes" hide-caption name="policy-classes"
            .columns=${classColumns} .rows=${policy.classes.map(
              classRow(
                organization,
                policy,
                registrationOf(policy, registrations)?.document.classes,
              ),
            )}
            row-header-column="0"></pb-data-table>`
          : html`<p>This policy defines no class.</p>`
      }
    </section>`,
  )
}
