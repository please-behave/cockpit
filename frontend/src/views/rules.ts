import { type CSSResult, css, html, nothing } from 'lit'
import {
  ApiError,
  type RegisteredRule,
  type RegisteredRuleSet,
  type RegistryCursor,
  registeredRuleSets,
  registeredRules,
  rulePageSize,
  ruleSetCompliance,
} from '../api/client'
import {
  dispatchAddedFilter,
  type FilterField,
  filterValues,
  matchesFilter,
  readFilters,
  searchTerms,
} from '../components/filter-state'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-badge'
import '../components/pb-empty-state'
import '../components/pb-filter-bar'
import { versionedName } from '../components/pb-rule-set-chip'
import {
  archivedExplanations,
  explainValue,
} from '../components/value-explanations'
import { CockpitView } from './cockpit-view'
import { registryRuleColumns, type RegistryRuleRow } from './rule-columns'
import { rulePath, ruleSetPath } from './router'

const complianceConcurrency = 6
const ruleFilters: readonly FilterField[] = [
  { key: 'kind', fixed: ['check', 'review'] },
  { key: 'set' },
  { key: 'scope', fixed: ['set', 'local'] },
  { key: 'archived', fixed: ['true', 'false'], preset: ['false'], max: 1 },
]
const searchDelay = 300
const maxSearchTermLength = 256

interface SetRow extends DataTableRow {
  set: RegisteredRuleSet
  repositories: Set<string>
  meeting: number
}

type TermMatches = Map<string, Map<string, RegisteredRule>>
interface Registry {
  sets: SetRow[]
  rules: RegisteredRule[]
  matches: TermMatches
  fields: FilterField[]
}

const compareSetNames = (a: SetRow, b: SetRow) =>
  a.set.name.localeCompare(b.set.name)
const compareUse = (a: SetRow, b: SetRow) =>
  a.repositories.size - b.repositories.size

const ruleSetColumns: DataTableColumn<SetRow>[] = [
  { label: 'Rule Set', share: 28, compare: compareSetNames },
  {
    label: 'Repositories using',
    share: 15,
    compare: compareUse,
    sorted: 'descending',
  },
  {
    label: 'Repositories meeting',
    share: 16,
    compare: (a, b) => a.meeting - b.meeting,
  },
  {
    label: 'Rules',
    share: 8,
    compare: (a, b) => a.set.member_count - b.set.member_count,
  },
  {
    label: 'Description',
    share: 33,
    overflow: 'wrap',
    compare: (a, b) =>
      (a.set.description ?? '').localeCompare(b.set.description ?? ''),
  },
]

function setLabel(set: { name: string; version: string }) {
  return versionedName(set.name, set.version)
}

function archivedBadge(archived: boolean, type: 'Rule Set' | 'Rule') {
  return archived
    ? html` ${explainValue(html`<pb-badge>Archived</pb-badge>`, archivedExplanations, type)}`
    : nothing
}

function count(value: number) {
  return value === 0 ? html`<span class="muted">0</span>` : String(value)
}

async function readSetRow(
  set: RegisteredRuleSet,
  signal: AbortSignal,
): Promise<SetRow> {
  const bindings = await ruleSetCompliance(set, signal)
  const repositories = new Set(bindings.map((binding) => binding.repository))
  const meeting = new Set(
    bindings
      .filter((binding) => binding.complete)
      .map((binding) => binding.repository),
  ).size
  return {
    key: setKey(set),
    set,
    repositories,
    meeting,
    cells: [
      html`<pb-tooltip external-trigger text-value .description=${setLabel(set)}>
        <a data-route href=${ruleSetPath(set, set.version)}>${setLabel(set)}</a>
      </pb-tooltip>${archivedBadge(set.archived, 'Rule Set')}`,
      count(repositories.size),
      count(meeting),
      count(set.member_count),
      set.description ?? '',
    ],
  }
}

function ruleRow(rule: RegisteredRule, shown: RegisteredRule): RegistryRuleRow {
  const href = rulePath(shown, shown === rule ? undefined : shown.version)
  const sets = rule.rule_sets ?? []
  const labels = sets.map(setLabel)
  return {
    key: href,
    shown,
    setNames: labels.join(', '),
    filters: {
      set: sets.map((set) => ({
        value: ruleSetPath(set),
        label: setLabel(set),
      })),
    },
    cells: [
      html`<a data-route href=${href}>${versionedName(shown.name || shown.id, shown.version)}</a>${
        shown === rule
          ? nothing
          : html` <span class="muted">Not the newest version. The newest is ${rule.version}.</span>`
      }${archivedBadge(rule.archived, 'Rule')}`,
      html`<pb-badge tone=${shown.kind}>${shown.kind}</pb-badge>`,
      shown.owner ?? '—',
      shown.description ?? '',
      html`${sets.map((set) => html`<pb-rule-set-chip .label=${setLabel(set)} .href=${ruleSetPath(set, set.version)}></pb-rule-set-chip>`)}`,
    ],
  }
}

function ruleKey({ source, path, id }: RegisteredRule) {
  return JSON.stringify([source, path, id])
}

function versionOrder(version: string) {
  return version.split('.').map(Number)
}

function newer(left: string, right: string) {
  const [leftMajor = 0, leftMinor = 0] = versionOrder(left)
  const [rightMajor = 0, rightMinor = 0] = versionOrder(right)
  return leftMajor - rightMajor || leftMinor - rightMinor
}

function cursorFor({ source, path, id, version, scan }: RegistryCursor) {
  return JSON.stringify({ source, path, id, version, scan })
}

function setKey({
  source,
  path,
  id,
  version,
}: {
  source: string
  path: string
  id: string
  version: string
}) {
  return JSON.stringify([source, path, id, version])
}

async function readPages<T extends RegistryCursor>(
  page: (before: string | null, signal: AbortSignal) => Promise<T[]>,
  signal: AbortSignal,
) {
  const entries: T[] = []
  const cursors = new Set<string>()
  let before: string | null = null
  while (true) {
    const items: T[] = await page(before, signal)
    entries.push(...items)
    if (items.length < rulePageSize) {
      return entries
    }
    const last = items.at(-1)
    if (!last) {
      throw new ApiError('ledger_unavailable')
    }
    before = cursorFor(last)
    if (cursors.has(before)) {
      throw new ApiError('ledger_unavailable')
    }
    cursors.add(before)
  }
}

function matchRule(
  rule: RegisteredRule,
  terms: string[],
  matches: TermMatches,
): RegisteredRule | undefined {
  let older: RegisteredRule | undefined
  const newestFields = [rule.name, rule.id, rule.source, rule.description]
  for (const term of terms) {
    if (newestFields.some((field) => field?.toLowerCase().includes(term))) {
      continue
    }
    const found = matches.get(term)?.get(ruleKey(rule))
    if (!found) {
      return undefined
    }
    if (
      found.version !== rule.version &&
      (!older || newer(found.version, older.version) > 0)
    ) {
      older = found
    }
  }
  return older ?? rule
}

function remainingSetTerms({ set, repositories }: SetRow, terms: string[]) {
  const fields = [set.name, set.id, set.source, ...repositories].map((field) =>
    field.toLowerCase(),
  )
  return terms.filter((term) => !fields.some((field) => field.includes(term)))
}

function matchSetMember(
  rule: RegisteredRule,
  { terms, matches }: { terms: string[]; matches: TermMatches },
  setTerms: Map<string, string[]>,
  matchingSets: Set<string>,
) {
  let shown = matchRule(rule, terms, matches)
  for (const membership of rule.rule_sets ?? []) {
    const key = setKey(membership)
    const remaining = setTerms.get(key)
    if (!remaining) {
      continue
    }
    const hit = matchRule(rule, remaining, matches)
    if (hit) {
      matchingSets.add(key)
      if (!shown || newer(hit.version, shown.version) > 0) {
        shown = hit
      }
    }
  }
  return shown
}

function matchingRows(data: Registry, search: string) {
  const { query, chips } = readFilters(search, data.fields)
  const terms = searchTerms(query)
  const kinds = filterValues(chips, 'kind')
  const scopes = filterValues(chips, 'scope')
  const archived = filterValues(chips, 'archived')
  const selectedSets = filterValues(chips, 'set')
  const candidates = matchesFilter(scopes, 'set')
    ? data.sets.filter(({ set }) =>
        matchesFilter(selectedSets, ruleSetPath(set)),
      )
    : []
  const setTerms = new Map(
    candidates.map((row) => [row.key, remainingSetTerms(row, terms)]),
  )
  const matchingSets = new Set(
    kinds.length === 0
      ? candidates
          .filter((row) => setTerms.get(row.key)?.length === 0)
          .map(({ key }) => key)
      : [],
  )

  const termSearch = { terms, matches: data.matches }
  const rules: RegistryRuleRow[] = []
  for (const rule of data.rules) {
    const memberships = rule.rule_sets ?? []
    const scope = memberships.length > 0 ? 'set' : 'local'
    if (!(matchesFilter(kinds, rule.kind) && matchesFilter(scopes, scope))) {
      continue
    }
    if (
      selectedSets.length > 0 &&
      !memberships.some((set) => setTerms.has(setKey(set)))
    ) {
      continue
    }
    const shown = matchSetMember(rule, termSearch, setTerms, matchingSets)
    if (shown && matchesFilter(archived, String(rule.archived))) {
      rules.push(ruleRow(rule, shown))
    }
  }
  return {
    sets: candidates.filter(
      ({ key, set }) =>
        matchingSets.has(key) && matchesFilter(archived, String(set.archived)),
    ),
    rules,
  }
}

async function readTermMatches(
  terms: string[],
  signal: AbortSignal,
): Promise<TermMatches> {
  const entries = await Promise.all(
    terms.map(async (term) => {
      const found = await readPages(
        (before, pageSignal) => registeredRules(before, pageSignal, term),
        signal,
      )
      return [
        term,
        new Map(found.map((rule) => [ruleKey(rule), rule])),
      ] as const
    }),
  )
  return new Map(entries)
}

function searchedTerms(search: string | undefined) {
  const { query } = readFilters(search ?? '', ruleFilters)
  return [...new Set(searchTerms(query))].filter(
    (term) => term.length <= maxSearchTermLength,
  )
}

export class RulesView extends CockpitView<Registry> {
  static override properties = { search: { attribute: false } }

  declare search: string | undefined

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
      @layer components {
        pb-data-table { margin-block: var(--space-4); }
      }
    `,
  ]

  protected override readonly refreshable = true
  protected override get headingVisible() {
    return false
  }

  private registry: Registry | undefined
  private scheduledTerms = ''
  private searchTimer: number | undefined
  private searchRequest: AbortController | undefined
  private searchFailed = false

  constructor() {
    super()
    this.addEventListener('filter-add', (event) =>
      dispatchAddedFilter(this, this.search ?? '', ruleFilters, event),
    )
  }

  override disconnectedCallback() {
    window.clearTimeout(this.searchTimer)
    this.searchRequest?.abort()
    super.disconnectedCallback()
  }

  protected override updated() {
    super.updated()
    this.readMissingTerms()
  }

  /** A new search term reads the registered versions it matches once typing pauses. */
  private readMissingTerms() {
    const { registry } = this
    const missing = registry
      ? searchedTerms(this.search).filter((term) => !registry.matches.has(term))
      : []
    const scheduled = missing.join('\n')
    if (!registry || scheduled === this.scheduledTerms) {
      return
    }
    this.scheduledTerms = scheduled
    this.searchFailed = false
    window.clearTimeout(this.searchTimer)
    this.searchRequest?.abort()
    if (missing.length === 0) {
      this.requestUpdate()
      return
    }
    const request = new AbortController()
    this.searchRequest = request
    this.searchTimer = window.setTimeout(async () => {
      let found: TermMatches
      try {
        found = await readTermMatches(missing, request.signal)
      } catch {
        if (request.signal.aborted) {
          return
        }
        this.searchFailed = true
        found = new Map(missing.map((term) => [term, new Map()]))
      }
      for (const [term, matches] of found) {
        registry.matches.set(term, matches)
      }
      this.scheduledTerms = ''
      this.requestUpdate()
    }, searchDelay)
    this.requestUpdate()
  }

  protected override heading() {
    return 'Registered rules'
  }

  protected override async read(signal: AbortSignal): Promise<Registry> {
    const controller = new AbortController()
    const request = AbortSignal.any([signal, controller.signal])
    try {
      const [sets, rules, matches] = await Promise.all([
        readPages(registeredRuleSets, request),
        readPages(registeredRules, request),
        readTermMatches(searchedTerms(this.search), request),
      ])
      const keys = new Set(sets.map(setKey))
      for (const rule of rules) {
        // A registration can change between the two scans. Retry from fresh cursors.
        if (
          (sets.length > 0 && rule.rule_sets === undefined) ||
          rule.rule_sets?.some((set) => !keys.has(setKey(set)))
        ) {
          throw new ApiError('ledger_unavailable')
        }
      }
      const rows: SetRow[] = []
      for (let start = 0; start < sets.length; start += complianceConcurrency) {
        rows.push(
          ...(await Promise.all(
            sets
              .slice(start, start + complianceConcurrency)
              .map((set) => readSetRow(set, request)),
          )),
        )
      }
      rows.sort((a, b) => compareUse(b, a) || compareSetNames(a, b))
      const names = new Map(
        sets.map((set) => [ruleSetPath(set), setLabel(set)]),
      )
      this.registry = {
        sets: rows,
        rules,
        matches,
        fields: ruleFilters.map((field) =>
          field.key === 'set'
            ? {
                ...field,
                values: [...names.keys()],
                label: (value) => names.get(value) ?? value,
              }
            : field,
        ),
      }
      return this.registry
    } catch (error) {
      // The ledger can reject a cursor when an earlier registration becomes visible mid-scan.
      if (error instanceof ApiError && error.code === 'invalid_query') {
        throw new ApiError('ledger_unavailable', { cause: error })
      }
      throw error
    } finally {
      controller.abort()
    }
  }

  protected override content(data?: Registry) {
    if (!data) {
      return html``
    }
    const search = this.search ?? ''
    const { sets, rules } = matchingRows(data, search)
    const hasRegistrations = data.sets.length > 0 || data.rules.length > 0
    return html`
      <pb-filter-bar label="Search and filter rules" .fields=${data.fields} .search=${search}></pb-filter-bar>
      <p class="assistive" role="status">${sets.length} matching Rule Sets, ${rules.length} matching rules</p>
      ${this.scheduledTerms ? html`<p role="status">Searching older versions…</p>` : nothing}
      ${this.searchFailed ? html`<p role="status">Older versions could not be searched. Showing the newest versions only.</p>` : nothing}
      ${
        sets.length > 0
          ? html`<pb-data-table label="Rule Sets" name="rule-sets" .columns=${ruleSetColumns}
            .rows=${sets} row-header-column="0"></pb-data-table>`
          : nothing
      }
      ${
        rules.length > 0
          ? html`<pb-data-table label="Rules" name="registered-rules" .columns=${registryRuleColumns}
            .rows=${rules} row-header-column="0"></pb-data-table>`
          : nothing
      }
      ${
        sets.length === 0 && rules.length === 0
          ? html`<pb-empty-state
            heading=${hasRegistrations ? 'No matching rules' : 'No rules'}
            message=${hasRegistrations ? 'Try changing the search or filters.' : 'No rules or Rule Sets have been registered yet.'}>
          </pb-empty-state>`
          : nothing
      }
    `
  }
}

customElements.define('pb-rules', RulesView)
