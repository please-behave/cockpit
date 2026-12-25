import { html, nothing, type TemplateResult } from 'lit'
import type { RuleUsage, RuleUsageEntry } from '../api/rule-usage'
import type {
  DataTableColumn,
  DataTableOrder,
  DataTableRow,
} from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-error-state'
import {
  type FilterChange,
  type FilterField,
  filterValues,
  matchesFilter,
  readFilters,
  searchTerms,
} from '../components/filter-state'
import '../components/pb-filter-bar'
import '../components/pb-presets'
import '../components/pb-relative-time'
import '../components/pb-share-bar'
import { outcomeLabel } from '../components/pb-status-pill'
import '../components/pb-widget'
import { isPlainClick } from '../components/plain-click'
import { repositoryReference } from '../components/repository-reference'
import {
  explainValue,
  statusExplanations,
} from '../components/value-explanations'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import type { OpenLists } from '../open-lists'
import { compareVersions } from '../version-order'
import { listOrder, comparisonOf } from './list-order'
import { runPath } from './evidence-address'
import { inUseSince } from './in-use-since'
import { ruleFilterKeys, ruleVersionFilter } from './router'
import { verificationCell } from './run-results'

const fields = (versions: readonly string[]): FilterField[] => [
  { key: 'version', values: versions },
  {
    key: 'result',
    fixed: ['PASS', 'WARN', 'FAIL', 'ERROR', 'NOT_RUN'],
    label: outcomeLabel,
  },
  { key: 'verified', fixed: ['yes', 'no'] },
]

/** The filters as the filter bar reads them, out of the address of the page. */
function barSearch(query: string) {
  const address = new URLSearchParams(query)
  const bar = new URLSearchParams()
  for (const value of address.getAll(ruleVersionFilter)) {
    bar.append('version', value)
  }
  for (const key of ['result', 'verified', 'q']) {
    for (const value of address.getAll(key)) {
      bar.append(key, value)
    }
  }
  return `?${bar}`
}

/** The address of the page with the filters that the filter bar wrote. */
function pageSearch(query: string, bar: string) {
  const address = new URLSearchParams(query)
  for (const key of ruleFilterKeys) {
    address.delete(key)
  }
  for (const [key, value] of new URLSearchParams(bar)) {
    address.append(key === 'version' ? ruleVersionFilter : key, value)
  }
  return `?${address}`
}

function changeAddress(target: EventTarget, change: FilterChange) {
  target.dispatchEvent(
    new CustomEvent<FilterChange>('filter-change', {
      detail: change,
      bubbles: true,
      composed: true,
    }),
  )
}

/** The address of the page with one filter of the list set to these values, the others kept. */
function filterSearch(query: string, key: string, values: readonly string[]) {
  const params = new URLSearchParams(barSearch(query))
  params.delete(key)
  for (const value of values) {
    params.append(key, value)
  }
  return pageSearch(query, `?${params}`)
}

/** Follows a link to a filter of the list in place, so that the page keeps its scroll position. */
function chooseFilter(event: MouseEvent) {
  const link = event
    .composedPath()
    .find((node) => node instanceof HTMLAnchorElement)
  if (link && isPlainClick(event)) {
    event.preventDefault()
    changeAddress(link, { search: new URL(link.href).search, history: 'push' })
  }
}

type Row = DataTableRow & { entry: RuleUsageEntry }

const columns: DataTableColumn<Row>[] = [
  {
    key: 'repository',
    label: 'Repository',
    share: 30,
    overflow: 'wrap',
    holds: 'repository',
    compare: (a, b) => a.entry.repository.localeCompare(b.entry.repository),
  },
  {
    key: 'version',
    label: 'Version',
    share: 11,
    holds: 'status',
    compare: (a, b) => compareVersions(a.entry.version, b.entry.version),
  },
  {
    key: 'result',
    label: 'Result',
    share: 14,
    holds: 'status',
    compare: (a, b) => a.entry.status.localeCompare(b.entry.status),
  },
  {
    key: 'verification',
    label: 'Verification',
    share: 27,
    holds: 'status',
    overflow: 'wrap',
    compare: (a, b) =>
      a.entry.verification.status.localeCompare(b.entry.verification.status),
  },
  {
    key: 'run',
    label: 'Latest CI run',
    share: 18,
    holds: 'date',
    compare: (a, b) => a.entry.received_at.localeCompare(b.entry.received_at),
  },
]

/** The position of the column, after Version, and what the others give up for it. */
const sincePosition = 2
const sinceColumn: DataTableColumn<Row> = {
  key: 'since',
  label: 'In use since',
  share: 14,
  holds: 'date',
  compare: (a, b) =>
    (a.entry.version_first_run_at ?? '').localeCompare(
      b.entry.version_first_run_at ?? '',
    ),
}
const columnsWithSince = columns
  .map((column) => ({
    ...column,
    share: (column.share * (100 - sinceColumn.share)) / 100,
  }))
  .toSpliced(sincePosition, 0, sinceColumn)

/** An older ledger does not state since when a version is in use. */
const statesSince = (entries: readonly RuleUsageEntry[]) =>
  entries.some(({ version_first_run_at: since }) => since !== undefined)

const columnsOf = (entries: readonly RuleUsageEntry[]) =>
  statesSince(entries) ? columnsWithSince : columns

const row = (entry: RuleUsageEntry): Row => ({
  entry,
  key: JSON.stringify([entry.repository, entry.version]),
  cells: [
    repositoryReference(entry.repository),
    entry.version || html`<span class="muted">None</span>`,
    explainValue(
      html`<pb-status-pill .status=${entry.status}></pb-status-pill>`,
      statusExplanations,
      entry.status,
    ),
    verificationCell(entry),
    html`<pb-relative-time .href=${runPath(entry.attestation)} .value=${entry.received_at}></pb-relative-time>`,
  ],
})

/** The order the address names, or the default: older versions first. */
const usageOrder = (
  entries: readonly RuleUsageEntry[],
  query: string,
): DataTableOrder =>
  listOrder(columnsOf(entries), query, {
    key: 'version',
    direction: 'ascending',
  })

const isUnverified = ({ verification }: RuleUsageEntry) =>
  verification.status !== 'verified'

/** The listed rows the filters of the address leave, in its order, and whether it names a filter. */
function shownRowsOf(entries: readonly RuleUsageEntry[], query: string) {
  const { query: text, chips } = readFilters(barSearch(query), fields([]))
  const versions = filterValues(chips, 'version')
  const results = filterValues(chips, 'result')
  const verified = filterValues(chips, 'verified')
  const terms = searchTerms(text)
  const compare = comparisonOf(columnsOf(entries), usageOrder(entries, query))
  const rows = entries
    .filter(
      (entry) =>
        matchesFilter(versions, entry.version) &&
        matchesFilter(results, entry.status) &&
        matchesFilter(verified, isUnverified(entry) ? 'no' : 'yes') &&
        terms.every((term) => entry.repository.toLowerCase().includes(term)),
    )
    .map(row)
    .map((shown) =>
      statesSince(entries)
        ? {
            ...shown,
            cells: shown.cells.toSpliced(
              sincePosition,
              0,
              inUseSince(shown.entry.version_first_run_at),
            ),
          }
        : shown,
    )
    .sort(
      (a, b) =>
        compare(a, b) || a.entry.repository.localeCompare(b.entry.repository),
    )
  return { rows, filtered: chips.length > 0 || terms.length > 0 }
}

const repositoryCount = (count: number) =>
  counted(count, count === 1 ? 'repository' : 'repositories')

const repositoriesIn = (entries: readonly RuleUsageEntry[]) =>
  new Set(entries.map(({ repository }) => repository)).size

/** In how many repositories the latest CI run failed the rule or could not run it, each leading to them. */
function failedNow({ entries, total }: RuleUsage, query: string) {
  const parts = (
    [
      ['FAIL', 'failed in'],
      ['ERROR', 'could not run in'],
    ] as const
  )
    .map(([status, verb]) => ({
      status,
      verb,
      count: repositoriesIn(entries.filter((entry) => entry.status === status)),
    }))
    .filter(({ count }) => count > 0)
  const cut = total > entries.length
  if (parts.length === 0) {
    if (total === 1) {
      return 'It did not fail there.'
    }
    return `It failed in none of ${cut ? 'those listed' : 'them'}.`
  }
  return html`It ${parts.map(
    ({ status, verb, count }, index) =>
      html`${index > 0 ? ' and ' : ''}${verb}${cut ? ' at least' : ''}
        <a href=${filterSearch(query, 'result', [status])} @click=${chooseFilter}>${repositoryCount(count)}</a>`,
  )}.`
}

/** How many repositories ran the rule; with entries left out, at least that many. */
function sentence(usage: RuleUsage, shown: string, query: string) {
  const { entries, total, versions } = usage
  const distinct = repositoriesIn(entries)
  const inShown =
    versions.find(({ version }) => compareVersions(version, shown) === 0)
      ?.repositories ?? 0
  const one = distinct === 1 && total <= entries.length
  const share = one
    ? `${inShown === 1 ? '' : 'not '}in version ${shown}`
    : `${inShown === 0 ? 'none' : inShown} of them in version ${shown}`
  return html`${total > entries.length ? 'At least ' : ''}${counted(distinct, one ? 'repository' : 'repositories')}
    included this rule in ${one ? 'its' : 'their'} latest CI run, ${share}. ${failedNow(usage, query)}`
}

/** A share bar per version; its number sets the version filter. */
function shares(usage: RuleUsage, query: string) {
  const total = usage.versions.reduce((sum, v) => sum + v.repositories, 0)
  return html`<ul class="shares">${usage.versions.map(
    ({ version, repositories }) => {
      const label = repositoryCount(repositories)
      const number = version
        ? html`<a href=${filterSearch(query, 'version', [version])} @click=${chooseFilter}>${label}</a>`
        : label
      return html`<li><span>${version ? `Version ${version}` : 'No version'}</span>
        <pb-share-bar .value=${repositories} .total=${total}>${number}</pb-share-bar></li>`
    },
  )}</ul>`
}

/** All entries or only the unverified ones; how many are unverified is not known while entries are not listed. */
function verificationPresets({ entries, total }: RuleUsage, query: string) {
  const chosen = new URLSearchParams(query).getAll('verified').filter(Boolean)
  const address = (values: readonly string[]) =>
    `/rules/detail${filterSearch(query, 'verified', values)}`
  return html`<pb-presets label="Repositories shown" @click=${chooseFilter} .items=${[
    {
      label: 'All',
      count: total,
      href: address([]),
      current: chosen.length === 0,
    },
    {
      label: 'Unverified',
      ...(total > entries.length
        ? {}
        : { count: entries.filter(isUnverified).length }),
      href: address(['no']),
      current: chosen.length === 1 && chosen[0] === 'no',
    },
  ]}></pb-presets>`
}

const usageList = 'who-runs-it'

function list(usage: RuleUsage, query: string, lists: OpenLists) {
  const { rows, filtered } = shownRowsOf(usage.entries, query)
  const unlisted = usage.total - usage.entries.length
  const noun =
    repositoriesIn(usage.entries) === usage.entries.length
      ? 'repositories'
      : 'entries'
  return html`
    ${shares(usage, query)}
    ${verificationPresets(usage, query)}
    <pb-filter-bar label="Search and filter repositories"
      .fields=${fields(usage.versions.map(({ version }) => version).filter(Boolean))}
      .search=${barSearch(query)}
      @filter-change=${(event: CustomEvent<FilterChange>) => {
        event.stopPropagation()
        const { search, history } = event.detail
        changeAddress((event.currentTarget as Element).parentNode as Node, {
          search: pageSearch(query, search),
          history,
        })
      }}></pb-filter-bar>
    ${
      rows.length > 0
        ? html`<pb-data-table label="Who runs it" hide-caption name=${statesSince(usage.entries) ? 'rule-usage-since' : 'rule-usage'}
            addressed-order .order=${usageOrder(usage.entries, query)} .columns=${columnsOf(usage.entries)}
            .rows=${filtered ? rows : rows.slice(0, lists.rowsOf(usageList, rows.length))} row-header-column="0"></pb-data-table>`
        : html`<pb-empty-state heading="No matching repositories"
            message="Try changing the filters."></pb-empty-state>`
    }
    ${filtered ? nothing : lists.button(usageList, rows.length, noun, usage.total)}
    ${
      unlisted > 0
        ? html`<p class="muted unlisted">${counted(unlisted, unlisted === 1 ? 'entry is' : 'entries are')} not listed: the
            list holds the first ${usage.entries.length}, one per repository and version,
            so a version can show fewer rows than its number.</p>`
        : nothing
    }`
}

/** Which repositories run the rule today and in which version, as their newest CI runs say. */
export function whoRunsItBlock(
  state: ReadState<RuleUsage>,
  shown: string,
  query: string,
  lists: OpenLists,
  retry: () => void,
): TemplateResult {
  let content: TemplateResult
  if (state.kind === 'failed') {
    content = html`<pb-error-state heading="Who runs this rule could not be read"
      message="Try again in a moment." retryable ?outage=${state.outage} @retry=${retry}></pb-error-state>`
  } else if (state.kind !== 'loaded') {
    content = html`<p role="status">Loading…</p>`
  } else if (state.value.entries.length === 0) {
    return html`<p id="who-runs">No repository you can see included this rule in its latest CI run.</p>`
  } else {
    content = html`<p class="runs-it">${sentence(state.value, shown, query)}</p>${list(state.value, query, lists)}`
  }
  return html`<pb-widget id="who-runs" heading="Who runs it">${content}</pb-widget>`
}
