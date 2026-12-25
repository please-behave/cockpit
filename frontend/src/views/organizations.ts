import { type CSSResult, css, html, nothing, type PropertyValues } from 'lit'
import {
  type ExemptionReport,
  type PolicyCompliance,
  type PolicyOwner,
  policySummary,
  readAge,
  type RepositoryOverviewEntry,
  report,
  repositoryOverview,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-error-state'
import '../components/pb-widget'
import { countingNotes, glossaryLink } from '../components/counting-notes'
import { disclosureStyles } from '../styles/controls'
import { KeyedRead } from '../keyed-read'
import { counted, keepTogether } from '../line-breaks'
import { OpenLists } from '../open-lists'
import { compareText } from '../repository-health'
import { currentDay } from '../time-zone'
import { CockpitView } from './cockpit-view'
import { comingUpAcross, exemptionsAcross } from './organizations-blocks'
import { unmetRequirements } from './policy-requirements'
import { policiesPath, repositoryOwner } from './router'
import { scoped } from '../scope'

interface Organization {
  owner: PolicyOwner
  repositories: number
}

/** What the policy summary of an organization says: its registered bound policies and what is not met. */
type Summary =
  | { registered: PolicyCompliance[]; policies: number; unmet: number }
  | 'failed'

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
    return {
      registered: policies,
      policies: policies.length,
      unmet: unmetRequirements(policies),
    }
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

/** The organizations with the name and address the page shows, which hold the host where a name repeats. */
function named({ organizations, summaries }: Listing) {
  const names = organizations.map(({ owner }) => owner.owner)
  return organizations.map(({ owner, repositories }) => {
    const shared = names.filter((other) => other === owner.owner).length > 1
    const key = keyOf(owner)
    return {
      key,
      name: shared ? `${owner.owner} (${owner.host})` : owner.owner,
      href: policiesPath(owner, shared),
      repositories,
      summary: summaries.get(key),
    }
  })
}

function organizationRows(listing: Listing) {
  return named(listing).map((organization): OrganizationRow => {
    const { key, name, href, repositories, summary } = organization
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
        section + pb-data-table { margin-block-start: var(--space-3); }
        pb-widget { margin-block-start: var(--space-4); }
        .see-all { margin-block: var(--space-3) 0; }
      }
    `,
  ]

  protected override readonly refreshable = true

  private readonly open = new OpenLists(this)
  private readonly exemptions = new KeyedRead<ExemptionReport>(this)
  /** Whether more than one organization is listed, which the exemptions of all of them wait for. */
  private several = false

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

  /** Reads the exemptions apart from the page once more than one organization is known. */
  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    const today = this.several ? currentDay() : undefined
    this.exemptions.follow(today, (signal) =>
      report(
        'exemptions',
        new URLSearchParams({
          all: 'true',
          from: currentDay(),
          to: currentDay(),
        }),
        signal,
      ),
    )
  }

  protected override async read(signal: AbortSignal, refresh: boolean) {
    const { repositories } = await repositoryOverview(signal)
    const organizations = organizationsOf(repositories)
    const listing: Listing = { organizations, summaries: new Map() }
    this.several = organizations.length > 1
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
      ])}
      ${this.across(listing)}`
  }

  /** What starts next and what is exempt over all listed organizations. */
  private across(listing: Listing) {
    const organizations = named(listing)
    const read = organizations.flatMap(({ name, href, summary }) =>
      typeof summary === 'object'
        ? [{ name, href, policies: summary.registered }]
        : [],
    )
    const unread = organizations
      .filter(({ summary }) => summary === 'failed')
      .map(({ name }) => name)
    return html`${comingUpAcross(
      read,
      unread,
      listing.summaries.size === organizations.length,
      this.open,
    )}
      <pb-widget id="exemptions" heading="Exemptions">${this.exemptionsBlock()}</pb-widget>`
  }

  private exemptionsBlock() {
    const { state } = this.exemptions
    switch (state.kind) {
      case 'loaded':
        return exemptionsAcross(state.value, this.open)
      case 'failed':
        return html`<pb-error-state heading="Exemptions unavailable"
          message="Cockpit could not load the exemptions of the organizations." retryable ?outage=${state.outage}
          @retry=${this.exemptions.retry}></pb-error-state>`
      default:
        return html`<p>Loading the exemptions…</p>`
    }
  }
}

customElements.define('pb-organizations', OrganizationsView)
