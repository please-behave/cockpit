import { html, nothing } from 'lit'
import type {
  PolicyOutcome,
  RepositoryOverviewEntry,
  RuleIdentity,
  RuleSetCompliance,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-widget'
import { repositoryReference } from '../components/repository-reference'
import type { OpenLists } from '../open-lists'
import { compareSince } from '../repository-state'
import { scoped } from '../scope'
import { unmetReasons } from '../unmet-sets'
import { compareVersions } from '../version-order'
import { inUseSince } from './in-use-since'
import { outcomeLabels } from './repository-history'
import { notMetFragment } from './router'
import { type Checks, notPassed, runCell } from './rule-set-history'
import { changesPath } from './rule-set-changes'
import {
  type Registered,
  sameSet,
  type SetRequirement,
} from './rule-set-requirement'

/** Rules named in a reason before the rest is counted. */
const namedRules = 3

interface NotMetRow extends DataTableRow {
  repository: string
  outcome: PolicyOutcome
  /** Since when it is not met; null where the ledger does not say, undefined where it never does. */
  since: string | null | undefined
}

const sameRepository = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase()

/** The minimum version in force for the repositories of an organization, unless its requirements differ. */
function neededIn(
  repository: string,
  requirements: readonly SetRequirement[],
): string | undefined {
  const minima = new Set(
    requirements
      .filter(({ owner }) =>
        repository
          .toLowerCase()
          .startsWith(`${owner.host}/${owner.owner}/`.toLowerCase()),
      )
      .flatMap(({ assignment }) => assignment.stage?.minimum_version ?? []),
  )
  const [only, ...others] = minima
  return others.length === 0 ? only : undefined
}

function outdatedReason(
  set: RuleIdentity,
  registered: Registered,
  uses: string | undefined,
  needs: string | undefined,
) {
  const words = html`${uses ? `uses ${uses}` : nothing}${uses && needs ? ', ' : nothing}${needs ? `needs ${needs} or newer` : nothing}`
  const changes =
    needs && changesPath(set, registered.versions, uses ?? null, needs)
  return html`Version too old${uses || needs ? ': ' : nothing}${
    changes ? html`<a data-route href=${scoped(changes)}>${words}</a>` : words
  }`
}

function failingReason(binding: RuleSetCompliance | undefined) {
  if (binding && !binding.registered) {
    return html`Not passed in full: version ${binding.version} is not registered`
  }
  return html`Not passed in full${notPassed(binding?.non_passing_members ?? [], namedRules)}`
}

/** The age belongs to all Rule Sets the repository does not meet, so it is known only when this is the one. */
function unmetSince(entry: RepositoryOverviewEntry) {
  const since = entry.policy?.unmet_since
  return since === undefined || unmetReasons(entry).length === 1 ? since : null
}

const ignoredNote = html` <span class="muted">· Ignored, so the Overview does not count it</span>`

/** What the rows are read from. */
interface NotMetReads {
  entries: readonly RepositoryOverviewEntry[]
  bindings: readonly RuleSetCompliance[]
  requirements: readonly SetRequirement[]
  registered: Registered
  checks: Checks
}

/** Every repository that does not meet the requirement in force, with the reason, the oldest first. */
export function notMetRows(
  set: RuleIdentity,
  { entries, bindings, requirements, registered, checks }: NotMetReads,
): NotMetRow[] {
  return entries
    .filter(({ archived }) => !archived)
    .flatMap((entry): NotMetRow[] => {
      const { repository } = entry
      const reason = unmetReasons(entry).find((found) =>
        sameSet(found.set, set),
      )
      if (!reason) {
        return []
      }
      const { outcome } = reason
      const own = bindings
        .filter((binding) => sameRepository(binding.repository, repository))
        .sort((a, b) => compareVersions(b.version, a.version))
      const since = unmetSince(entry)
      const reasons = {
        outdated: () =>
          outdatedReason(
            set,
            registered,
            own[0]?.version,
            neededIn(repository, requirements),
          ),
        failing: () => failingReason(own.find(({ complete }) => !complete)),
      }
      return [
        {
          key: repository,
          repository,
          outcome,
          since,
          cells: [
            repositoryReference(repository),
            html`${
              outcome === 'outdated' || outcome === 'failing'
                ? reasons[outcome]()
                : outcomeLabels[outcome][0]
            }${entry.monitoring === 'ignored' ? ignoredNote : nothing}`,
            inUseSince(since),
            runCell(repository, checks),
          ],
        },
      ]
    })
    .sort(
      (a, b) =>
        compareSince(a.since ?? undefined, b.since ?? undefined) ||
        a.repository.localeCompare(b.repository),
    )
}

const sincePosition = 2
const columns: DataTableColumn<NotMetRow>[] = [
  {
    key: 'repository',
    label: 'Repository',
    share: 26,
    overflow: 'wrap',
    holds: 'repository',
  },
  { key: 'reason', label: 'Reason', share: 38, overflow: 'wrap' },
  { key: 'since', label: 'Not met since', share: 14, holds: 'date' },
  { key: 'run', label: 'Latest CI run', share: 22, overflow: 'wrap' },
]

/** Not met: the repositories behind the requirement in force; absent when there is none. */
export function notMetBlock(rows: readonly NotMetRow[], open: OpenLists) {
  if (rows.length === 0) {
    return nothing
  }
  const shown = rows.slice(0, open.rowsOf(notMetFragment, rows.length))
  // An older ledger does not state since when a requirement is not met.
  const dated = rows.some(({ since }) => since !== undefined)
  return html`<pb-widget id=${notMetFragment} heading="Not met" .count=${rows.length}>
    <pb-data-table label="Not met" hide-caption
      name=${dated ? 'rule-set-not-met' : 'rule-set-not-met-undated'}
      .columns=${dated ? columns : columns.toSpliced(sincePosition, 1)}
      .rows=${
        dated
          ? shown
          : shown.map((row) => ({
              ...row,
              cells: row.cells.toSpliced(sincePosition, 1),
            }))
      } row-header-column="0"></pb-data-table>
    ${open.button(notMetFragment, rows.length, 'repositories')}
  </pb-widget>`
}
