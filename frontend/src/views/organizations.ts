import { type CSSResult, css, html, nothing } from 'lit'
import {
  type PolicyOwner,
  policySummary,
  readAge,
  type RepositoryOverviewEntry,
  repositoryOverview,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import { countingNotes, glossaryLink } from '../components/counting-notes'
import { disclosureStyles } from '../styles/controls'
import { counted, keepTogether } from '../line-breaks'
import { compareText } from '../repository-health'
import { CockpitView } from './cockpit-view'
import { unmetRequirements } from './policy-requirements'
import { policiesPath, repositoryOwner } from './router'
import { scoped } from '../scope'

interface Organization {
  owner: PolicyOwner
  repositories: number
}

/** What the policy summary of an organization says: its registered bound policies and what is not met. */
type Summary = { policies: number; unmet: number } | 'failed'

interface Listing {
  organizations: Organization[]
  /** Filled as the reads return, keyed like the rows. */
  summaries: Map<string, Summary>
}

interface OrganizationRow extends DataTableRow {
  name: string
  repositories: number
  policies: number
  unmet: number
}

/** How many policy summaries are read at once. */
const summaryConcurrency = 6

const keyOf = (owner: PolicyOwner) => policiesPath(owner, true)

/** The distinct owners of the overview entries that have a platform, sorted by name. */
function organizationsOf(
  entries: readonly RepositoryOverviewEntry[],
): Organization[] {
  const organizations = new Map<string, Organization>()
  for (const entry of entries) {
    const owner = repositoryOwner(entry.repository, entry.platform)
    if (!owner) {
      continue
    }
    const key = keyOf(owner)
    const organization = organizations.get(key) ?? { owner, repositories: 0 }
    organization.repositories += 1
    organizations.set(key, organization)
  }
  return [...organizations.values()].sort(
    (left, right) =>
      compareText(left.owner.owner, right.owner.owner) ||
      compareText(left.owner.host, right.owner.host) ||
      compareText(left.owner.platform, right.owner.platform),
  )
}

async function readSummary(
  owner: PolicyOwner,
  signal: AbortSignal,
): Promise<Summary> {
  try {
    const { policies } = await policySummary(owner, signal)
    return { policies: policies.length, unmet: unmetRequirements(policies) }
  } catch {
    return 'failed'
  }
}

/** Reads the summary of each organization, a few at a time, and reports each as it returns. */
async function readSummaries(
  organizations: readonly Organization[],
  signal: AbortSignal,
  found: (key: string, summary: Summary) => void,
) {
  const pending = [...organizations]
  const worker = async () => {
    for (
      let next = pending.shift();
      next && !signal.aborted;
      next = pending.shift()
    ) {
      found(keyOf(next.owner), await readSummary(next.owner, signal))
    }
  }
  await Promise.all(Array.from({ length: summaryConcurrency }, worker))
}

const columns: DataTableColumn<OrganizationRow>[] = [
  {
    label: 'Organization',
    share: 40,
    overflow: 'wrap',
    compare: (left, right) =>
      compareText(left.name, right.name) || compareText(left.key, right.key),
    sorted: 'ascending',
  },
  {
    label: 'Repositories',
    share: 18,
    compare: (left, right) => left.repositories - right.repositories,
  },
  {
    label: 'Policies',
    share: 18,
    overflow: 'wrap',
    compare: (left, right) => left.policies - right.policies,
  },
  {
    label: 'Requirements not met',
    share: 24,
    overflow: 'wrap',
    compare: (left, right) => left.unmet - right.unmet,
  },
]

/** The cells for the policies and the requirements not met: loading, failed, or what the summary says. */
function summaryCells(summary: Summary | undefined, href: string) {
  if (summary === undefined) {
    return ['…', '…'] as const
  }
  if (summary === 'failed') {
    return ['Could not be read', 'Could not be read'] as const
  }
  const { policies, unmet } = summary
  if (policies === 0) {
    return [html`<span class="muted">None</span>`, ''] as const
  }
  return [
    String(policies),
    unmet === 0
      ? html`<span class="muted">0</span>`
      : html`<a data-route href=${scoped(href)}>${unmet}</a>`,
  ] as const
}

function organizationRows({ organizations, summaries }: Listing) {
  const names = organizations.map(({ owner }) => owner.owner)
  return organizations.map(({ owner, repositories }): OrganizationRow => {
    const shared = names.filter((other) => other === owner.owner).length > 1
    const name = shared ? `${owner.owner} (${owner.host})` : owner.owner
    const href = policiesPath(owner, shared)
    const key = keyOf(owner)
    const summary = summaries.get(key)
    const known = typeof summary === 'object' ? summary : undefined
    return {
      key,
      name,
      repositories,
      // Unknown numbers sort below every known one.
      policies: known?.policies ?? -1,
      unmet: known?.policies ? known.unmet : -1,
      cells: [
        html`<a data-route href=${scoped(href)}>${name}</a>`,
        String(repositories),
        ...summaryCells(summary, href),
      ],
    }
  })
}

/** How many organizations have a policy and where requirements are not met, once every summary has returned. */
function listVerdict({ organizations, summaries }: Listing) {
  if (summaries.size < organizations.length) {
    return 'Reading the policies of each organization…'
  }
  const read = [...summaries.values()].filter((summary) => summary !== 'failed')
  const unread = summaries.size - read.length
  const failed =
    unread > 0
      ? `${counted(unread, unread === 1 ? 'organization' : 'organizations')} could not be read.`
      : ''
  if (read.length === 0) {
    return failed
  }
  const governed = read.filter(({ policies }) => policies > 0).length
  const open = read.filter(({ unmet }) => unmet > 0)
  const shortfall = open.reduce((total, summary) => total + summary.unmet, 0)
  return [
    `${governed} of ${read.length} organizations ${governed === 1 ? 'has' : 'have'} a policy.`,
    shortfall > 0
      ? `${shortfall === 1 ? '1 requirement is' : `${shortfall} requirements are`} not met in ${open.length} of them.`
      : '',
    failed,
  ]
    .filter(Boolean)
    .join(' ')
}

export class OrganizationsView extends CockpitView<Listing> {
  static override styles = [
    CockpitView.styles as CSSResult,
    disclosureStyles,
    css`
      @layer components {
        .verdict { display: grid; gap: var(--space-1); }
        .verdict p { margin-block: 0; }
        pb-data-table { margin-block-start: var(--space-3); }
      }
    `,
  ]

  protected override readonly refreshable = true

  /** The reads of the summaries that go on after the table is shown. */
  private summaryRequest: AbortController | undefined
  private fillingSummaries = false

  protected override get reading() {
    return this.fillingSummaries
  }

  protected override get headingVisible() {
    return false
  }

  protected override heading() {
    return 'Policies'
  }

  override disconnectedCallback() {
    this.summaryRequest?.abort()
    super.disconnectedCallback()
  }

  protected override async read(signal: AbortSignal, refresh: boolean) {
    const { repositories } = await repositoryOverview(signal)
    const organizations = organizationsOf(repositories)
    const listing: Listing = { organizations, summaries: new Map() }
    const [only] = organizations
    if (organizations.length === 1 && only) {
      this.dispatchEvent(
        new CustomEvent<string>('route-replace', {
          bubbles: true,
          composed: true,
          detail: policiesPath(only.owner),
        }),
      )
      return listing
    }
    const found = (key: string, summary: Summary) => {
      listing.summaries.set(key, summary)
      this.requestUpdate()
    }
    if (refresh) {
      // The rows keep their numbers until the new ones are complete.
      await readSummaries(organizations, signal, found)
      this.summaryRequest?.abort()
    } else {
      this.summaryRequest?.abort()
      void this.fillSummaries(organizations, found)
    }
    return listing
  }

  private async fillSummaries(
    organizations: readonly Organization[],
    found: (key: string, summary: Summary) => void,
  ) {
    const request = new AbortController()
    this.summaryRequest = request
    this.fillingSummaries = true
    await readSummaries(organizations, request.signal, found)
    if (this.summaryRequest === request) {
      this.fillingSummaries = false
    }
    if (!request.signal.aborted) {
      this.includeAge(readAge(request.signal))
    }
  }

  protected override content(listing?: Listing) {
    if (listing === undefined) {
      return html`${nothing}`
    }
    if (listing.organizations.length === 0) {
      return html`<pb-empty-state heading="No organizations"
        message="No organization is visible to you."></pb-empty-state>`
    }
    return html`<section class="verdict" aria-label="Verdict">
        <p id="verdict">${keepTogether(listVerdict(listing))}</p>
      </section>
      <pb-data-table label="Organizations" hide-caption name="organizations"
        .columns=${columns} .rows=${organizationRows(listing)} row-header-column="0"></pb-data-table>
      ${countingNotes([
        html`Policies leaves out a bound policy that is not registered yet, which requires nothing.`,
        html`Requirements not met counts each ${glossaryLink('Requirements', 'requirement')} once per repository.`,
      ])}`
  }
}

customElements.define('pb-organizations', OrganizationsView)
