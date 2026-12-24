import { html, nothing } from 'lit'
import type { RepositoryOverviewEntry } from '../api/client'
import '../components/pb-time'
import { counted } from '../line-breaks'
import { compareText } from '../repository-health'
import { organizationOf, scoped } from '../scope'
import { unmetItems } from './overview-unmet'
import { repositoryPath } from './router'
import type { StatementScope } from './statement-scope'

/**
 * When the repository list was synchronized: the newest time of each organization, and of several
 * the oldest, so that every list is at least as new. `unknown` counts the organizations without one.
 */
export function syncOf(members: readonly RepositoryOverviewEntry[]) {
  const newest = [...Map.groupBy(members, organizationOf).values()].map(
    (entries) =>
      entries
        .flatMap(({ heartbeat_completed_at: at }) => (at === null ? [] : [at]))
        .toSorted()
        .at(-1),
  )
  const known = newest.filter((at) => at !== undefined).toSorted()
  return {
    at: known[0],
    organizations: newest.length,
    unknown: newest.length - known.length,
  }
}

/** The sentence on the age of the repository list, for the head. */
export function listSynced(members: readonly RepositoryOverviewEntry[]) {
  const { at, organizations, unknown } = syncOf(members)
  if (organizations === 0) {
    return nothing
  }
  if (at === undefined) {
    return ' When the repository list was synced is not recorded.'
  }
  const missing =
    unknown > 0
      ? `, except for ${counted(unknown, unknown === 1 ? 'organization' : 'organizations')} without a recorded sync`
      : ''
  return html` The repository list was synced <pb-time long .value=${at}></pb-time>${
    organizations - unknown > 1 ? ' or later' : ''
  }${missing}.`
}

/** The repositories the statement covers, folded on the page and in full in print. */
export function coveredList(
  members: readonly RepositoryOverviewEntry[] | undefined,
) {
  if (!members || members.length === 0) {
    return nothing
  }
  return html`<details id="covered">
    <summary>Repositories covered</summary>
    <ul>${members
      .toSorted((left, right) => compareText(left.repository, right.repository))
      .map(
        ({ repository }) =>
          html`<li><a data-route href=${scoped(repositoryPath(repository))}>${repository}</a></li>`,
      )}</ul>
  </details>`
}

/** Rule Sets named in the summary. */
const namedSets = 3

/** The Rule Sets that the most repositories do not meet today, each number leading to them. */
export function mostNotMetToday(
  members: readonly RepositoryOverviewEntry[],
  scope: Extract<StatementScope, { kind: 'set' }>,
) {
  const items = unmetItems(members.filter(({ archived }) => !archived))
    .toSorted(
      (left, right) =>
        right.value - left.value || compareText(left.label, right.label),
    )
    .slice(0, namedSets)
  if (items.length === 0) {
    return nothing
  }
  // The repository list has no filter for a custom property.
  const listed = scope.property === undefined
  return html`<p id="most-not-met">Most often not met today: ${items.map(
    ({ label, href, value, valueHref }, index) => {
      const count = counted(value, value === 1 ? 'repository' : 'repositories')
      return html`${index > 0 ? ', ' : ''}<a data-route href=${scoped(href)}>${label}</a> in
        ${listed ? html`<a data-route href=${scoped(valueHref)}>${count}</a>` : count}`
    },
  )}.</p>`
}
