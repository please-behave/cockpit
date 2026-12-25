import { html } from 'lit'
import type { PolicyAsOf, PolicyClass, PolicyCompliance } from '../api/client'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-data-table'
import { counted } from '../line-breaks'
import { scoped, classValue } from '../scope'
import { samePolicy } from './policy-bindings'
import {
  policyState,
  sourceLink,
  type VisibleRepositories,
} from './policy-source'
import { routePatterns } from './router'

type ClassDefinition = PolicyAsOf['classes'][number]

/** The ledger lists only the repositories the viewer can see, so an empty list does not say that the class lists none. */
export function definitionText(definition: ClassDefinition) {
  switch (definition.type) {
    case 'all':
      return 'Every repository of the organization except forks'
    case 'attribute':
      return `Property ${definition.name} is ${definition.values.join(' or ')}`
    default:
      return definition.repositories.length > 0
        ? `Listed: ${definition.repositories.join(', ')}`
        : 'Listed: no repository you can see'
  }
}

/** What the summary says of a class whose policy could not be read. */
const classTypes: Record<PolicyClass['type'], string> = {
  all: 'All repositories',
  attribute: 'Property',
  repositories: 'Repository list',
}

const classColumns = (noted: boolean): DataTableColumn[] => [
  { label: 'Class', share: 16, overflow: 'wrap' },
  { label: 'Definition', share: 30, overflow: 'wrap' },
  { label: 'Repositories', share: 14, holds: 'number' },
  ...(noted ? [{ label: 'Note', share: 24, overflow: 'wrap' as const }] : []),
]

/** Why the number of repositories of a class can be too low. */
function classNote({ type, unknown = 0 }: PolicyClass) {
  return type === 'attribute' && unknown > 0
    ? `Properties unknown for ${counted(unknown, unknown === 1 ? 'repository' : 'repositories')}`
    : ''
}

/** The note, linked to the repositories it counts where the repository list finds exactly as many. */
function noteCell(entry: PolicyClass, organization: string, listed: number) {
  const note = classNote(entry)
  return note && entry.unknown === listed
    ? html`<a data-route href=${scoped(
        `${routePatterns.repositories}?${new URLSearchParams({
          org: organization,
          mine: '0',
          properties: 'unknown',
        })}`,
      )}>${note}</a>`
    : note
}

function classRow(
  organization: string,
  policy: PolicyCompliance,
  definitions: readonly ClassDefinition[] | undefined,
  noted: boolean,
  unknownListed: number,
) {
  const definitionOf = (entry: PolicyClass) => {
    const definition = definitions?.find(({ id }) => id === entry.id)
    return definition
      ? definitionText(definition)
      : `${classTypes[entry.type]}; the registered policy could not be read`
  }
  return (entry: PolicyClass) => ({
    key: entry.id,
    cells: [
      entry.id,
      definitionOf(entry),
      entry.members > 0
        ? html`<a data-route href=${scoped(
            `${routePatterns.repositories}?${new URLSearchParams({
              org: organization,
              class: classValue(policy, entry.id),
            })}`,
          )}>${entry.members}</a>`
        : '0',
      ...(noted ? [noteCell(entry, organization, unknownListed)] : []),
    ],
  })
}

/**
 * The classes of each registered policy, under the policy and the state the summary evaluates.
 * `unknownListed` counts the repositories of the owner that the repository list marks with unknown properties.
 */
export function classesSection(
  organization: string,
  policies: readonly PolicyCompliance[],
  required: readonly PolicyAsOf[] | undefined,
  unknownListed: number,
  visible: VisibleRepositories,
) {
  return policies.map((policy, index) => {
    const noted = policy.classes.some((entry) => classNote(entry) !== '')
    return html`<section class="policy" aria-labelledby=${`policy-${index}`}>
      <h4 id=${`policy-${index}`}>${sourceLink(policy, visible)} · ${policyState(policy, visible)}</h4>
      ${
        policy.classes.length > 0
          ? html`<pb-data-table label="Classes" hide-caption name="policy-classes"
              .columns=${classColumns(noted)} .rows=${policy.classes.map(
                classRow(
                  organization,
                  policy,
                  required?.find(
                    (entry) =>
                      samePolicy(entry, policy) &&
                      entry.registration === policy.registration,
                  )?.classes,
                  noted,
                  unknownListed,
                ),
              )}
            row-header-column="0"></pb-data-table>`
          : html`<p>This policy defines no class.</p>`
      }
    </section>`
  })
}
