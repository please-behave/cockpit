import { html, nothing, type TemplateResult } from 'lit'
import type { RuleUsage, RuleUsageEntry } from '../api/rule-usage'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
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
import '../components/pb-share-bar'
import '../components/pb-status-pill'
import '../components/pb-time'
import '../components/pb-widget'
import { isPlainClick } from '../components/plain-click'
import { repositoryReference } from '../components/repository-reference'
import {
  explainValue,
  statusExplanations,
} from '../components/value-explanations'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import { compareVersions } from '../version-order'
import { runPath } from './evidence-address'
import { ruleFilterKeys, ruleVersionFilter } from './router'
import { verificationCell } from './run-results'

const fields = (versions: readonly string[]): FilterField[] => [
  { key: 'version', values: versions },
  { key: 'verified', fixed: ['yes', 'no'] },
]

/** The filters as the filter bar reads them, out of the address of the page. */
function barSearch(query: string) {
  const address = new URLSearchParams(query)
  const bar = new URLSearchParams()
  for (const value of address.getAll(ruleVersionFilter)) {
    bar.append('version', value)
  }
  for (const key of ['verified', 'q']) {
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

type Row = DataTableRow & { entry: RuleUsageEntry }

const columns: DataTableColumn<Row>[] = [
  {
    label: 'Repository',
    share: 30,
    overflow: 'wrap',
    holds: 'repository',
    compare: (a, b) => a.entry.repository.localeCompare(b.entry.repository),
  },
  {
    label: 'Version',
    share: 11,
    holds: 'status',
    sorted: 'ascending',
    compare: (a, b) => compareVersions(a.entry.version, b.entry.version),
  },
  {
    label: 'Result',
    share: 14,
    holds: 'status',
    compare: (a, b) => a.entry.status.localeCompare(b.entry.status),
  },
  {
    label: 'Verification',
    share: 27,
    holds: 'status',
    overflow: 'wrap',
    compare: (a, b) =>
      a.entry.verification.status.localeCompare(b.entry.verification.status),
  },
  {
    label: 'Latest CI run',
    share: 18,
    holds: 'date',
    compare: (a, b) => a.entry.received_at.localeCompare(b.entry.received_at),
  },
]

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
    html`<pb-time .href=${runPath(entry.attestation)} .value=${entry.received_at}></pb-time>`,
  ],
})

/** The listed entries the filters of the address leave, older versions first. */
function filtered(entries: readonly RuleUsageEntry[], query: string) {
  const { query: text, chips } = readFilters(barSearch(query), fields([]))
  const versions = filterValues(chips, 'version')
  const verified = filterValues(chips, 'verified')
  const terms = searchTerms(text)
  return entries.filter(
    (entry) =>
      matchesFilter(versions, entry.version) &&
      matchesFilter(
        verified,
        entry.verification.status === 'verified' ? 'yes' : 'no',
      ) &&
      terms.every((term) => entry.repository.toLowerCase().includes(term)),
  )
}

/** How many repositories ran the rule; with entries left out, at least that many. */
function sentence({ entries, total, versions }: RuleUsage, shown: string) {
  const distinct = new Set(entries.map(({ repository }) => repository)).size
  const inShown =
    versions.find(({ version }) => compareVersions(version, shown) === 0)
      ?.repositories ?? 0
  const one = distinct === 1 && total <= entries.length
  const share = one
    ? `${inShown === 1 ? '' : 'not '}in version ${shown}`
    : `${inShown === 0 ? 'none' : inShown} of them in version ${shown}`
  return html`${total > entries.length ? 'At least ' : ''}${counted(distinct, one ? 'repository' : 'repositories')}
    ran this rule in ${one ? 'its' : 'their'} latest CI run, ${share}.`
}

/** A share bar per version; its number sets the version filter. */
function shares(usage: RuleUsage, query: string) {
  const total = usage.versions.reduce((sum, v) => sum + v.repositories, 0)
  return html`<ul class="shares">${usage.versions.map(
    ({ version, repositories }) => {
      const params = new URLSearchParams(barSearch(query))
      params.delete('version')
      if (version) {
        params.append('version', version)
      }
      const search = pageSearch(query, `?${params}`)
      const choose = (event: MouseEvent) => {
        if (isPlainClick(event)) {
          event.preventDefault()
          changeAddress(event.currentTarget as Element, {
            search,
            history: 'push',
          })
        }
      }
      const number = version
        ? html`<a href=${search} @click=${choose}>${counted(repositories, repositories === 1 ? 'repository' : 'repositories')}</a>`
        : counted(
            repositories,
            repositories === 1 ? 'repository' : 'repositories',
          )
      return html`<li><span>${version ? `Version ${version}` : 'No version'}</span>
        <pb-share-bar .value=${repositories} .total=${total}>${number}</pb-share-bar></li>`
    },
  )}</ul>`
}

function list(usage: RuleUsage, query: string) {
  const rows = filtered(usage.entries, query).map(row)
  const unlisted = usage.total - usage.entries.length
  return html`
    ${shares(usage, query)}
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
        ? html`<pb-data-table label="Who runs it" hide-caption name="rule-usage"
            .columns=${columns} .rows=${rows} row-header-column="0"></pb-data-table>`
        : html`<pb-empty-state heading="No matching repositories"
            message="Try changing the filters."></pb-empty-state>`
    }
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
  retry: () => void,
): TemplateResult {
  let content: TemplateResult
  if (state.kind === 'failed') {
    content = html`<pb-error-state heading="Who runs this rule could not be read"
      message="Try again in a moment." @retry=${retry}></pb-error-state>`
  } else if (state.kind !== 'loaded') {
    content = html`<p role="status">Loading…</p>`
  } else if (state.value.entries.length === 0) {
    return html`<p id="who-runs">No repository you can see ran this rule in its latest CI run.</p>`
  } else {
    content = html`<p class="runs-it">${sentence(state.value, shown)}</p>${list(state.value, query)}`
  }
  return html`<pb-widget id="who-runs" heading="Who runs it">${content}</pb-widget>`
}
