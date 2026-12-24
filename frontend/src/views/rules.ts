import { type CSSResult, css, html, nothing, type PropertyValues } from 'lit'
import {
  ApiError,
  type RegisteredRule,
  type RegisteredRuleSet,
  type RepositoryOverviewEntry,
  type RuleSetCompliance,
  registeredRuleSets,
  registeredRules,
  readRegistryPages,
  repositoryOverview,
  ruleSetCompliance,
} from '../api/client'
import {
  dispatchAddressChange,
  dispatchAddedFilter,
  type FilterField,
  filterValues,
  matchesFilter,
  readFilters,
  searchTerms,
} from '../components/filter-state'
import type { DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { kindName } from '../components/pb-badge'
import { countingNotes, glossaryLink } from '../components/counting-notes'
import '../components/pb-empty-state'
import '../components/pb-filter-bar'
import '../components/pb-period-control'
import '../components/pb-scope-switch'
import '../components/pb-presets'
import type { DataTableOrder } from '../components/pb-data-table'
import { organizationsIn } from '../components/pb-scope-switch'
import { KeyedRead } from '../keyed-read'
import { defaultPeriod, type PeriodDays, periodOf } from '../period'
import { versionedName } from '../components/pb-rule-set-chip'
import {
  archivedExplanations,
  explainValue,
} from '../components/value-explanations'
import { compareVersions } from '../version-order'
import { wrappingVersionedMarkup } from '../line-breaks'
import { disclosureStyles } from '../styles/controls'
import { CockpitView } from './cockpit-view'
import { ruleLink } from './rule-columns'
import {
  identityKey,
  inPreset,
  kindLabel,
  type NumberedRuleRow,
  type NumberState,
  numberCells,
  numberedRuleColumns,
  presetItems,
  presetLimit,
  presetOf,
  presetOrder,
  remainingColumns,
  sharedColumns,
  type RuleNumbers,
  type RuleReads,
  readRuleReports,
  rerunsOf,
  ruleNumbers,
  unregisteredRules,
  unverifiedRules,
} from './rule-numbers'
import { rulePath, ruleSetPath } from './router'
import {
  applyDefaultScope,
  effectiveScope,
  inScope,
  type Scope,
  scoped,
  watchScope,
} from '../scope'
import {
  type OwnerPolicies,
  ownersInScope,
  readClasses,
} from './overview-blocks'
import { periodQuery, trendSelection } from './overview-trend'
import {
  adoptionOf,
  defaultSetOrder,
  organizationNames,
  requirementOf,
  ruleSetColumns,
  rulesVerdict,
  type SetMeasures,
  setCells,
  sharedOrganization,
} from './rule-set-adoption'

const complianceConcurrency = 6
const ruleFilters: readonly FilterField[] = [
  { key: 'kind', fixed: ['check', 'review'], label: kindName },
  { key: 'set' },
  { key: 'archived', fixed: ['true', 'false'], preset: ['false'], max: 1 },
]
const searchDelay = 300
const maxSearchTermLength = 256

interface SetRow extends DataTableRow {
  set: RegisteredRuleSet
  repositories: Set<string>
  entries: RuleSetCompliance[]
}

type TermMatches = Map<string, Map<string, RegisteredRule>>
interface Registry {
  overview: RepositoryOverviewEntry[]
  sets: SetRow[]
  rules: RegisteredRule[]
  matches: TermMatches
  fields: FilterField[]
}

const compareSetNames = (a: SetRow, b: SetRow) =>
  a.set.name.localeCompare(b.set.name)
const compareUse = (a: SetRow, b: SetRow) =>
  a.repositories.size - b.repositories.size

const directions = { asc: 'ascending', desc: 'descending' } as const

/** The parameters that keep the order of each table in the address. */
const orderParams = {
  'rule-sets': ['sort', 'dir'],
  'registered-rules': ['rule-sort', 'rule-dir'],
} as const

/** The order of a table the address names, if its column exists. */
function addressedOrder(
  search: string,
  table: keyof typeof orderParams,
  columns: readonly { key?: string }[],
): DataTableOrder | undefined {
  const params = new URLSearchParams(search)
  const [sortParam, dirParam] = orderParams[table]
  const key = params.get(sortParam)
  const dir = params.get(dirParam) ?? 'asc'
  return key !== null &&
    columns.some((column) => column.key === key) &&
    Object.hasOwn(directions, dir)
    ? { key, direction: directions[dir as keyof typeof directions] }
    : undefined
}

/** The rules in order, by the column the order names; without one in the order of the registry. */
function orderedRules(
  rows: NumberedRuleRow[],
  order: DataTableOrder | undefined,
) {
  const compare = numberedRuleColumns.find(
    (column) => column.key === order?.key,
  )?.compare
  if (!(order && compare)) {
    return rows
  }
  const sign = order.direction === 'descending' ? -1 : 1
  return [...rows].sort(
    (a, b) => sign * compare(a, b) || a.name.localeCompare(b.name),
  )
}

/** The Rule Sets in order, by the column the order names and then by name. */
function orderedSets(rows: SetMeasures[], { key, direction }: DataTableOrder) {
  const compare = ruleSetColumns.find((column) => column.key === key)?.compare
  const sign = direction === 'descending' ? -1 : 1
  return [...rows].sort(
    (a, b) =>
      sign * (compare?.(a, b) ?? 0) || a.set.name.localeCompare(b.set.name),
  )
}

/** Whether a repository of a compliance entry belongs to the scope. */
function scopeFilter(
  entries: readonly RepositoryOverviewEntry[],
  scope: Scope,
) {
  const known = new Map(entries.map((entry) => [entry.repository, entry]))
  return (repository: string) =>
    inScope(known.get(repository) ?? { repository }, scope)
}

function setLabel(set: { name: string; version: string }) {
  return versionedName(set.name, set.version)
}

function archivedBadge(archived: boolean, type: 'Rule Set' | 'Rule') {
  return archived
    ? html` ${explainValue(html`<pb-badge>Archived</pb-badge>`, archivedExplanations, type)}`
    : nothing
}

async function readSetRow(
  set: RegisteredRuleSet,
  signal: AbortSignal,
): Promise<SetRow> {
  const entries = await ruleSetCompliance(set, signal)
  return {
    key: setKey(set),
    set,
    repositories: new Set(entries.map((entry) => entry.repository)),
    entries,
    cells: [],
  }
}

function setLink(set: RegisteredRuleSet) {
  return html`<pb-tooltip external-trigger text-value .description=${setLabel(set)}>
      <a data-route href=${scoped(ruleSetPath(set, set.version))}>${wrappingVersionedMarkup(set.name, set.version)}</a>
    </pb-tooltip>${archivedBadge(set.archived, 'Rule Set')}`
}

/** The numbers of the rules from the reads, once they are loaded. */
interface NumberContext {
  state: NumberState
  numbers: Map<string, RuleNumbers>
  reruns: Map<string, number>
}

function numberContext(state: NumberState): NumberContext {
  return {
    state,
    numbers: state.reads ? ruleNumbers(state.reads) : new Map(),
    reruns: state.reads ? rerunsOf(state.reads) : new Map(),
  }
}

function withNumberCells(
  row: Omit<NumberedRuleRow, 'cells'>,
  lead: NumberedRuleRow['cells'],
  state: NumberState,
): NumberedRuleRow {
  const numbered = { ...row, cells: [] }
  return { ...numbered, cells: [...lead, ...numberCells(numbered, state)] }
}

function ruleRow(
  rule: RegisteredRule,
  shown: RegisteredRule,
  context: NumberContext,
  unverifiedOnly: boolean,
): NumberedRuleRow {
  const page = rulePath(shown, shown === rule ? undefined : shown.version)
  const href = unverifiedOnly ? `${page}&verified=no#who-runs` : page
  const sets = rule.rule_sets ?? []
  const identity = identityKey(rule)
  return withNumberCells(
    {
      key: page,
      name: shown.name || shown.id,
      version: shown.version,
      kind: shown.kind,
      owner: shown.owner,
      setNames: sets.map(setLabel).join(', '),
      identity,
      numbers: context.numbers.get(identity),
      reruns: context.reruns.get(identity),
      filters: {
        set: sets.map((set) => ({
          value: ruleSetPath(set),
          label: setLabel(set),
        })),
      },
    },
    [
      html`${ruleLink(shown, href)}${
        shown === rule
          ? nothing
          : html` <span class="muted">Not the newest version. The newest is ${rule.version}.</span>`
      }${archivedBadge(rule.archived, 'Rule')}`,
      kindLabel(shown.kind),
      shown.owner ?? html`<span class="muted">None</span>`,
      html`${sets.map((set) => html`<pb-rule-set-chip .label=${setLabel(set)} .href=${ruleSetPath(set, set.version)}></pb-rule-set-chip>`)}`,
    ],
    context.state,
  )
}

/** A row for an identifier that ran in the period but is not registered. */
function unregisteredRow(
  rule: { source: string; path: string; id: string; version: string },
  context: NumberContext,
): NumberedRuleRow {
  const identity = identityKey(rule)
  return withNumberCells(
    {
      key: `unregistered ${identity}`,
      unregistered: true,
      name: rule.id,
      version: rule.version,
      kind: undefined,
      owner: undefined,
      setNames: '',
      identity,
      numbers: context.numbers.get(identity),
      reruns: context.reruns.get(identity),
    },
    [wrappingVersionedMarkup(rule.id, rule.version), '', '', ''],
    context.state,
  )
}

function ruleKey({ source, path, id }: RegisteredRule) {
  return JSON.stringify([source, path, id])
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
      (!older || compareVersions(found.version, older.version) > 0)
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
      if (!shown || compareVersions(hit.version, shown.version) > 0) {
        shown = hit
      }
    }
  }
  return shown
}

function matchingRows(data: Registry, search: string, context: NumberContext) {
  const { query, chips } = readFilters(search, data.fields)
  const terms = searchTerms(query)
  const kinds = filterValues(chips, 'kind')
  const archived = filterValues(chips, 'archived')
  const selectedSets = filterValues(chips, 'set')
  const candidates = data.sets.filter(({ set }) =>
    matchesFilter(selectedSets, ruleSetPath(set)),
  )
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
  const rules: NumberedRuleRow[] = []
  for (const rule of data.rules) {
    const memberships = rule.rule_sets ?? []
    if (!matchesFilter(kinds, rule.kind)) {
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
      rules.push(
        ruleRow(rule, shown, context, presetOf(search) === 'unverified'),
      )
    }
  }
  const { reads } = context.state
  if (
    reads &&
    kinds.length === 0 &&
    selectedSets.length === 0 &&
    matchesFilter(archived, 'false')
  ) {
    const registered = new Set(data.rules.map(identityKey))
    for (const rule of unregisteredRules(reads, registered)) {
      const id = rule.id.toLowerCase()
      if (terms.every((term) => id.includes(term))) {
        rules.push(unregisteredRow(rule, context))
      }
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
      const found = await readRegistryPages(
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

const ruleNotes = () => [
  html`${glossaryLink('Used by')} and ${glossaryLink('Met by')} count each repository of the scope once.`,
  html`The numbers of a rule count all its versions at every checkpoint in the period:
    ${glossaryLink('Failed')} and ${glossaryLink('Could not run')} apart,
    ${glossaryLink('Rate')} as Failed per run, ${glossaryLink('Last problem')} as the newest day with either,
    and ${glossaryLink('Local reruns')}.`,
]

export class RulesView extends CockpitView<Registry> {
  static override properties = { search: { attribute: false } }

  declare search: string | undefined

  static override styles = [
    CockpitView.styles as CSSResult,
    disclosureStyles,
    css`
      @layer components {
        pb-data-table { margin-block: var(--space-4); }
        .head {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: var(--space-2);
        }
        .verdict { margin-block: var(--space-3); }
      }
    `,
  ]

  protected override readonly refreshable = true
  protected override get headingVisible() {
    return false
  }

  private registry: Registry | undefined
  private unwatchScope?: () => void
  private readonly numbers = new KeyedRead<RuleReads>(this)
  private readonly summaries = new KeyedRead<OwnerPolicies[]>(this)
  private scheduledTerms = ''
  private searchTimer: number | undefined
  private searchRequest: AbortController | undefined
  private searchFailed = false

  constructor() {
    super()
    this.addEventListener('filter-add', (event) =>
      dispatchAddedFilter(this, this.search ?? '', ruleFilters, event),
    )
    this.addEventListener('order-change', (event) => {
      const { key, direction } = (event as CustomEvent<DataTableOrder>).detail
      const table = (event.composedPath()[0] as Element).getAttribute('name')
      const [sortParam, dirParam] =
        orderParams[table === 'registered-rules' ? table : 'rule-sets']
      const params = new URLSearchParams(this.search ?? '')
      params.set(sortParam, key)
      params.set(dirParam, direction === 'descending' ? 'desc' : 'asc')
      dispatchAddressChange(this, `?${params}`)
    })
  }

  override connectedCallback() {
    super.connectedCallback()
    this.unwatchScope = watchScope(() => this.requestUpdate())
  }

  override disconnectedCallback() {
    this.unwatchScope?.()
    window.clearTimeout(this.searchTimer)
    this.searchRequest?.abort()
    super.disconnectedCallback()
  }

  protected override updated() {
    super.updated()
    this.readMissingTerms()
  }

  private get period(): PeriodDays {
    return periodOf(new URLSearchParams(this.search ?? '').get('period'))
  }

  /** Starts the reads of the verdict and the requirements when the scope or the period changed. */
  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    const { registry } = this
    if (!registry) {
      return
    }
    const scope = effectiveScope(registry.overview)
    const selection = trendSelection(registry.overview, scope)
    const query =
      selection && 'query' in selection ? selection.query : undefined
    const { period } = this
    this.numbers.follow(
      query === undefined || registry.rules.length === 0
        ? undefined
        : `${query} ${period} ${periodQuery(query, period).to}`,
      (signal) =>
        readRuleReports(periodQuery(query ?? '', period).params, signal),
    )
    const owners = ownersInScope(registry.overview, scope)
    this.summaries.follow(JSON.stringify(owners), (signal) =>
      readClasses(owners, signal),
    )
  }

  private readonly choosePeriod = (event: Event) => {
    const params = new URLSearchParams(this.search ?? '')
    const period = (event as CustomEvent<PeriodDays>).detail
    params.delete('period')
    if (period !== defaultPeriod) {
      params.set('period', String(period))
    }
    dispatchAddressChange(this, params.size > 0 ? `?${params}` : '')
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
      const [overview, sets, rules, matches] = await Promise.all([
        repositoryOverview(request),
        readRegistryPages(registeredRuleSets, request),
        readRegistryPages(registeredRules, request),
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
      applyDefaultScope(this, overview.repositories)
      this.registry = {
        overview: overview.repositories,
        sets: rows,
        rules: rules.filter((rule) => (rule.rule_sets ?? []).length > 0),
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

  /** The Rule Sets with their measures in scope, in the order of the address. */
  private setTable(data: Registry, sets: readonly SetRow[]) {
    const scope = effectiveScope(data.overview)
    const counts = scopeFilter(data.overview, scope)
    const summaries = this.summaries.state
    const organization = organizationNames(data.sets.map(({ set }) => set))
    const measured = sets.map((row): SetMeasures => {
      const measures = {
        key: row.key,
        set: row.set,
        organization: organization(row.set),
        requirement:
          summaries.kind === 'loaded'
            ? requirementOf(row.set, summaries.value)
            : undefined,
        ...adoptionOf(
          row.entries.filter(({ repository }) => counts(repository)),
        ),
        cells: [],
      }
      return {
        ...measures,
        cells: setCells(
          measures,
          data.rules,
          summaries.kind === 'failed',
          setLink(row.set),
        ),
      }
    })
    const order =
      addressedOrder(this.search ?? '', 'rule-sets', ruleSetColumns) ??
      defaultSetOrder
    const shared = sharedOrganization(measured, order.key)
    const organizations = organizationsIn(data.overview)
    const isOnlyOrganization =
      organizations.length === 1 && organizations[0] === shared
    const left = new Set(shared === undefined ? [] : ['organization'])
    const kept = ruleSetColumns.map(({ key }) => !left.has(key ?? ''))
    return html`${
      shared === undefined || isOnlyOrganization
        ? nothing
        : html`<p id="shared-organization">All Rule Sets shown come from ${shared}.</p>`
    }
      ${summaries.kind === 'failed' ? html`<p>Which policies require them could not be read.</p>` : nothing}
      <pb-data-table label="Rule Sets" name="rule-sets" addressed-order
        .columns=${remainingColumns(ruleSetColumns, left)} .order=${order}
        .rows=${orderedSets(measured, order).map((row) => ({
          ...row,
          cells: row.cells.filter((_, index) => kept[index]),
        }))} row-header-column="0"></pb-data-table>`
  }

  private get numberState(): NumberState {
    const state = this.numbers.state
    return {
      reads: state.kind === 'loaded' ? state.value : undefined,
      failed: state.kind === 'failed',
    }
  }

  private verdict(data: Registry) {
    const state = this.numbers.state
    const sentence = rulesVerdict({
      rules: data.rules,
      sets: data.sets.filter(({ set }) => !set.archived).length,
      period: this.period,
      reads: this.numberState.reads,
    })
    return html`<p id="verdict" class="verdict">${sentence}${
      state.kind === 'failed'
        ? ' How the rules fared in this period could not be read.'
        : nothing
    }</p>`
  }

  /** The rules with their numbers, narrowed to the preset and ordered as the address says. */
  private ruleTable(data: Registry, rules: NumberedRuleRow[]) {
    const search = this.search ?? ''
    const counts = scopeFilter(data.overview, effectiveScope(data.overview))
    const unverified = unverifiedRules(
      data.sets.flatMap(({ entries }) =>
        entries.filter(({ repository }) => counts(repository)),
      ),
    )
    const preset = presetOf(search)
    const shown = rules.filter((row) => inPreset(row, preset, unverified))
    const order =
      addressedOrder(search, 'registered-rules', numberedRuleColumns) ??
      presetOrder[preset]
    const limit = presetLimit(preset, shown.length, this.numberState.reads)
    const shared = sharedColumns(shown, this.numberState, order?.key)
    const left = new Set(shared.map(({ key }) => key))
    const kept = numberedRuleColumns.flatMap((column, index) =>
      left.has(column.key ?? '') ? [] : [index],
    )
    const rows = orderedRules(shown, order).map((row) => ({
      ...row,
      cells: kept.map((index) => row.cells[index] ?? ''),
    }))
    return html`<pb-presets label="Questions about rules" .items=${presetItems(rules, search, unverified)}></pb-presets>
      ${
        shared.length > 0
          ? html`<p id="shared-values">${shared.map(({ sentence }, index) => html`${index > 0 ? ' ' : ''}${sentence}`)}</p>`
          : nothing
      }
      ${
        shown.length > 0
          ? html`<pb-data-table label="Rules" name="registered-rules" addressed-order
              .columns=${remainingColumns(numberedRuleColumns, left)} .order=${order}
              .rows=${rows} row-header-column="0"></pb-data-table>`
          : html`<p>No rule in this scope and period answers this question.</p>`
      }
      ${limit ? html`<p class="limit">${limit}</p>` : nothing}`
  }

  protected override headingExtra(data?: Registry) {
    return html`${
      data
        ? html`<pb-scope-switch .scope=${effectiveScope(data.overview)}
              .organizations=${organizationsIn(data.overview)}></pb-scope-switch>
            <pb-period-control .value=${this.period} @period-select=${this.choosePeriod}></pb-period-control>`
        : nothing
    }${this.refreshControl()}`
  }

  protected override content(data?: Registry) {
    if (!data) {
      return html``
    }
    const search = this.search ?? ''
    const { sets, rules } = matchingRows(
      data,
      search,
      numberContext(this.numberState),
    )
    const hasRegistrations = data.sets.length > 0 || data.rules.length > 0
    return html`
      ${this.verdict(data)}
      <pb-filter-bar label="Search and filter rules" .fields=${data.fields} .search=${search}></pb-filter-bar>
      <p class="assistive" role="status">${sets.length} matching Rule Sets, ${rules.length} matching rules</p>
      ${this.scheduledTerms ? html`<p role="status">Searching older versions…</p>` : nothing}
      ${this.searchFailed ? html`<p role="status">Older versions could not be searched. Showing the newest versions only.</p>` : nothing}
      ${sets.length > 0 ? this.setTable(data, sets) : nothing}
      ${rules.length > 0 ? this.ruleTable(data, rules) : nothing}
      ${sets.length > 0 || rules.length > 0 ? countingNotes(ruleNotes()) : nothing}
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
