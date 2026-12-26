import { html, nothing } from 'lit'
import { repositoryOverview, type RepositoryOverviewEntry } from '../api/client'
import '../components/pb-badge'
import '../components/pb-relative-time'
import { explainValue } from '../components/value-explanations'
import { setAside } from '../repository-state'

const marks = {
  deleted: 'Deleted',
  unverified: 'Unverified',
}

const explanations = {
  Deleted:
    'The last synchronization did not find the repository on the code host. It was deleted, or the collector lost access to it.',
  Unverified:
    'No collector has found a repository of this name. The reports may name a wrong repository or one that is not synchronized yet.',
}

/** What the row of a deleted repository says while its name leads to another one. */
const reusedName = 'The name belongs to another repository now'

/**
 * The deleted or unverified repository of a name that the list does not hold by default. A deleted one
 * whose name leads to another repository is not the one the name stands for. A ledger that rejects the
 * read, as one before release 4.0.0 does, names none.
 */
export async function asideEntry(repository: string, signal: AbortSignal) {
  const overview = await repositoryOverview(signal, {
    includeArchived: true,
    includeDeleted: true,
    includeUnverified: true,
  }).catch(() => undefined)
  return overview?.repositories.find(
    (entry) =>
      entry.repository === repository && entry.repository_id === undefined,
  )
}

/** The mark of a repository that the list holds only on request, instead of a state, and what it says beside it. */
export function asideMark(entry: RepositoryOverviewEntry) {
  const aside = setAside(entry)
  if (aside === undefined || aside === 'archived') {
    return
  }
  const { deleted_at: deletedAt, repository_id: identity } = entry
  const label = marks[aside]
  return {
    badge: explainValue(
      html`<pb-badge tone="neutral">${label}</pb-badge>`,
      explanations,
      label,
    ),
    note: html`${
      deletedAt
        ? html`<span class="muted">since <pb-relative-time .value=${deletedAt}></pb-relative-time></span>`
        : nothing
    }${identity === undefined ? nothing : html`<div>${reusedName}</div>`}`,
    sentence: identity === undefined ? '' : reusedName,
  }
}
