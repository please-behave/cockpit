import { css, html, type CSSResult, type PropertyValues } from 'lit'
import { releases, type ReleaseSummary } from '../api/client'
import {
  dispatchAddedFilter,
  filterValues,
  readFilters,
  type FilterField,
} from '../components/filter-state'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-filter-bar'
import '../components/pb-relative-time'
import { repositoryReference } from '../components/repository-reference'
import '../components/pb-rule-set-summary'
import { outcomeLabel } from '../components/pb-status-pill'
import '../components/pb-tooltip'
import { compareRuleSets, compareStatus } from './deployment-table'
import { CockpitView } from './cockpit-view'
import { releasePath } from './router'
import { scoped } from '../scope'

type ReleaseRow = DataTableRow & { entry: ReleaseSummary }

function releaseColumn(
  label: string,
  share: number,
  compare: (a: ReleaseSummary, b: ReleaseSummary) => number,
  filterKey?: string,
): DataTableColumn<ReleaseRow> {
  return {
    label,
    share,
    compare: (a, b) => compare(a.entry, b.entry),
    ...(filterKey ? { filterKey } : {}),
  }
}

const compareVersion = (a: ReleaseSummary, b: ReleaseSummary) =>
  a.version.localeCompare(b.version, undefined, { numeric: true })
const compareReported = (a: ReleaseSummary, b: ReleaseSummary) =>
  Date.parse(a.received_at) - Date.parse(b.received_at)
const compareReleaseEvidence = (a: ReleaseSummary, b: ReleaseSummary) =>
  compareStatus(
    a.evidence?.overall ?? 'No evidence',
    b.evidence?.overall ?? 'No evidence',
  )
const compareReleaseRuleSets = (a: ReleaseSummary, b: ReleaseSummary) =>
  compareRuleSets(
    a.evidence?.completed_rule_sets ?? [],
    b.evidence?.completed_rule_sets ?? [],
  )

const overviewColumns: DataTableColumn<ReleaseRow>[] = [
  releaseColumn(
    'Repository',
    28,
    (a, b) => a.repository.localeCompare(b.repository),
    'repository',
  ),
  releaseColumn('Evidence', 12, compareReleaseEvidence, 'evidence'),
  releaseColumn('Newest version', 16, compareVersion),
  releaseColumn('Reported', 12, compareReported),
  releaseColumn('Completed Rule Sets', 18, compareReleaseRuleSets),
  releaseColumn(
    'Sender',
    14,
    (a, b) => a.sender.localeCompare(b.sender),
    'sender',
  ),
]

const historyColumns: DataTableColumn<ReleaseRow>[] = [
  releaseColumn('Version', 20, compareVersion),
  releaseColumn('Commit', 16, (a, b) => a.commit.localeCompare(b.commit)),
  releaseColumn('Reported', 20, compareReported),
  releaseColumn('Evidence', 16, compareReleaseEvidence),
  releaseColumn('Completed Rule Sets', 28, compareReleaseRuleSets),
]

// The ledger bounds each repeatable filter and each text value.
const repeatLimit = 10
const textLimit = 256
const searchTerm = /[^\p{White_Space}]/u
const filterFields: FilterField[] = [
  { key: 'repository', max: repeatLimit },
  { key: 'sender', max: repeatLimit },
  {
    key: 'evidence',
    fixed: ['ERROR', 'FAIL', 'PASS', 'none'],
    label: evidenceLabel,
    max: repeatLimit,
  },
]

function evidenceLabel(value: string) {
  return value === 'none' ? 'No evidence' : outcomeLabel(value)
}

function suggestions(entries: ReleaseSummary[], key: 'repository' | 'sender') {
  return [...new Set(entries.map((entry) => entry[key]))].sort((a, b) =>
    a.localeCompare(b),
  )
}

function needsAttention({ evidence }: ReleaseSummary) {
  return (
    evidence === null ||
    evidence.overall === 'FAIL' ||
    evidence.overall === 'ERROR'
  )
}

function releaseRow(
  entry: ReleaseSummary,
  overview: boolean,
  history: boolean,
): ReleaseRow {
  const version = html`<pb-tooltip text-value external-trigger .description=${entry.version}>
    <a data-route href=${scoped(releasePath(entry.repository, entry.version))}>${entry.version}</a>
  </pb-tooltip>`
  const reported = html`<pb-relative-time .value=${entry.received_at}></pb-relative-time>`
  const status = entry.evidence?.overall ?? 'none'
  const evidence = html`<pb-status-pill .status=${entry.evidence?.overall ?? 'No evidence'}></pb-status-pill>`
  const sets = html`<pb-rule-set-summary .sets=${entry.evidence?.completed_rule_sets ?? []}></pb-rule-set-summary>`
  return {
    key: overview && !history ? entry.repository : entry.version,
    entry,
    ...(overview
      ? {
          filters: {
            repository: { value: entry.repository },
            evidence: { value: status, label: evidenceLabel(status) },
            sender: { value: entry.sender },
          },
        }
      : {}),
    cells: overview
      ? [
          repositoryReference(entry.repository),
          evidence,
          version,
          reported,
          sets,
          html`<pb-tooltip text-value .description=${entry.sender}>${entry.sender}</pb-tooltip>`,
        ]
      : [
          version,
          html`<pb-commit-link .repository=${entry.repository} .commit=${entry.commit}></pb-commit-link>`,
          reported,
          evidence,
          sets,
        ],
  }
}

export function releaseTable(
  entries: ReleaseSummary[],
  label: 'Releases' | 'Release history',
  history = false,
) {
  const overview = label === 'Releases'
  if (entries.length === 0) {
    return html`<pb-empty-state heading="No releases" .message=${
      overview
        ? 'No release has been recorded yet.'
        : 'No release has been recorded for this repository.'
    }></pb-empty-state>`
  }
  return html`<pb-data-table .label=${label} .name=${overview ? 'release-overview' : 'release-history'} hide-caption .columns=${overview ? overviewColumns : historyColumns}
    .rows=${entries.map((entry) => releaseRow(entry, overview, history))} row-header-column="0"></pb-data-table>`
}

interface ReleaseResults {
  search: string
  history: boolean
  entries: ReleaseSummary[]
}

export class ReleasesView extends CockpitView<ReleaseResults> {
  static override properties = { search: { attribute: false } }

  declare search: string | undefined

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
    @layer components {
      :host { overflow-anchor: none; }

      pb-filter-bar { margin-block-end: var(--space-4); }
    }
  `,
  ]

  protected override readonly refreshable = true

  constructor() {
    super()
    this.addEventListener('filter-add', (event) =>
      dispatchAddedFilter(this, this.search ?? '', filterFields, event),
    )
  }

  protected override willUpdate(changed: PropertyValues<this>) {
    if (this.hasUpdated && changed.has('search')) {
      void this.load()
    }
  }

  protected override get headingVisible() {
    return false
  }

  protected override heading() {
    return 'Releases'
  }

  protected override async read(signal: AbortSignal) {
    const search = this.search ?? ''
    const { chips, query } = readFilters(search, filterFields)
    const q = [...query].slice(0, textLimit).join('')
    const repositories = filterValues(chips, 'repository')
    const [history] = repositories.length === 1 ? repositories : []
    const entries = await releases(history ?? null, signal, {
      repository: repositories,
      sender: filterValues(chips, 'sender'),
      evidence: filterValues(chips, 'evidence'),
      ...(searchTerm.test(q) ? { q } : {}),
    })
    if (history === undefined) {
      entries.sort(
        (a, b) =>
          Number(needsAttention(b)) - Number(needsAttention(a)) ||
          a.repository.localeCompare(b.repository),
      )
    }
    return { search, history: history !== undefined, entries }
  }

  protected override content(results?: ReleaseResults) {
    const search = this.search ?? ''
    const { chips, query } = readFilters(search, filterFields)
    const fields = filterFields.map((field) =>
      field.key === 'repository' || field.key === 'sender'
        ? { ...field, values: suggestions(results?.entries ?? [], field.key) }
        : field,
    )
    const entries = results?.search === search ? results.entries : undefined
    const noMatches =
      entries?.length === 0 && (chips.length > 0 || searchTerm.test(query))
    const table = noMatches
      ? html`<pb-empty-state heading="No matching releases" message="Try changing the filters."></pb-empty-state>`
      : entries && releaseTable(entries, 'Releases', results?.history)
    return html`
      <pb-filter-bar label="Search and filter releases" .fields=${fields} .search=${search}></pb-filter-bar>
      ${table}
    `
  }
}

customElements.define('pb-releases', ReleasesView)
