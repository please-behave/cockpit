import { css, html, nothing, type CSSResult, type PropertyValues } from 'lit'
import {
  repositoryOverview,
  type AssignmentFilter,
  type PolicyOutcome,
  type RepositoryOverviewEntry,
} from '../api/client'
import {
  dispatchAddedFilter,
  filterValues,
  matchesFilter,
  readFilters,
  searchTerms,
  type FilterChange,
  type FilterField,
} from '../components/filter-state'
import type {
  DataTableColumn,
  DataTableOrder,
} from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-filter-bar'
import '../components/pb-option-group'
import type { Preset } from '../components/pb-presets'
import '../components/pb-presets'
import { organizationsIn, scopeEmptyState } from '../components/pb-scope-switch'
import { laterChanges } from '../coming-up'
import { KeyedRead } from '../keyed-read'
import { counted } from '../line-breaks'
import { offersDetails, withDetails } from '../overview-details'
import { currentDay } from '../time-zone'
import { compareText } from '../repository-health'
import {
  reasonLabels,
  reasonStates,
  repositoryStateLabels,
  repositoryStates,
  stateCounts,
  type RepositoryState,
  type StateReason,
} from '../repository-state'
import {
  applyDefaultScope,
  currentScope,
  defaultMine,
  parseClass,
  type Scope,
  scoped,
  watchScope,
} from '../scope'
import { CockpitView } from './cockpit-view'
import { reportDateText } from './report-format'
import { outcomeLabels, policyLabel } from './policy-source'
import { localChecksPath, parseAssignment, routePatterns } from './router'
import {
  commitCell,
  commitCounts,
  commitLabels,
  commitRank,
  commitResult,
} from './repositories-delivery'
import { ScopeClasses } from './scope-classes'
import { parseSetKey } from '../unmet-sets'
import { soleOwnerPoliciesLink } from './policy-link'
import {
  type RepositoryRow,
  compareNames,
  compareStates,
  compareDelivery,
  type ListView,
  monitoringLabels,
  changeFields,
  repositoryRow,
  withOwner,
} from './repositories-rows'

/** The column of the Delivery view for a ledger that states the verdict of the latest commits. */
const commitColumn: DataTableColumn<RepositoryRow> = {
  key: 'commit',
  label: 'Latest commit, if released',
  share: 23,
  holds: 'run',
  compare: (a, b) =>
    commitRank(a.entry) - commitRank(b.entry) || compareNames(a, b),
}

/** The position of the column, before State, and what the others give up for it. */
const commitPosition = 3
const beside = (100 - commitColumn.share) / 100

const listViews = [
  { value: 'state', label: 'State' },
  { value: 'delivery', label: 'Delivery' },
] as const satisfies readonly { value: ListView; label: string }[]

const nameColumn: DataTableColumn<RepositoryRow> = {
  key: 'name',
  label: 'Repository',
  share: 22,
  holds: 'repository',
  compare: compareNames,
}

const stateColumn: DataTableColumn<RepositoryRow> = {
  key: 'state',
  label: 'State',
  share: 13,
  holds: 'state',
  compare: compareStates,
  filterKey: 's',
}

/** The columns, the table name and the default order of each view; cells follow the columns. */
const views = {
  state: {
    table: 'repositories',
    compare: compareStates,
    columns: [
      nameColumn,
      { ...stateColumn, sorted: 'ascending' },
      {
        key: 'reason',
        label: 'Reason',
        share: 35,
        holds: 'date',
        overflow: 'wrap',
        compare: (a, b) =>
          compareText(a.sentence, b.sentence) || compareStates(a, b),
        filterKey: 'reason',
      },
      {
        key: 'check',
        label: 'Latest CI run',
        share: 19,
        holds: 'run',
        compare: (a, b) => a.evidenceAt - b.evidenceAt,
      },
      {
        key: 'monitoring',
        label: 'Monitoring',
        share: 11,
        compare: (a, b) =>
          compareText(a.monitoring, b.monitoring) || compareNames(a, b),
        filterKey: 'mon',
      },
    ],
  },
  delivery: {
    table: 'repositories-delivery',
    compare: compareDelivery,
    columns: [
      { ...nameColumn, share: 26 },
      {
        key: 'release',
        label: 'Latest release',
        share: 26,
        holds: 'stamp',
        compare: (a, b) => a.releasedAt - b.releasedAt,
        sorted: 'descending',
      },
      {
        key: 'deployment',
        label: 'Latest deployment',
        share: 30,
        holds: 'stamp',
        compare: (a, b) => a.deployedAt - b.deployedAt,
      },
      { ...stateColumn, share: 18 },
    ],
  },
} satisfies Record<
  ListView,
  {
    table: string
    compare: (left: RepositoryRow, right: RepositoryRow) => number
    columns: DataTableColumn<RepositoryRow>[]
  }
>

function columnsOf(
  view: ListView,
  verdicts: boolean,
): DataTableColumn<RepositoryRow>[] {
  const { columns } = views[view]
  return verdicts && view === 'delivery'
    ? columns
        .map((column) => ({ ...column, share: column.share * beside }))
        .toSpliced(commitPosition, 0, commitColumn)
    : columns
}

function listView(search: string): ListView {
  return new URLSearchParams(search).get('view') === 'delivery'
    ? 'delivery'
    : 'state'
}

const directions = { asc: 'ascending', desc: 'descending' } as const

/** The order the address names for the view; an unknown key or direction counts as absent. */
function addressedOrder(
  search: string,
  columns: readonly DataTableColumn<RepositoryRow>[],
): DataTableOrder | undefined {
  const params = new URLSearchParams(search)
  const key = params.get('sort')
  const dir = params.get('dir') ?? 'asc'
  if (
    key === null ||
    !columns.some((column) => column.key === key) ||
    !Object.hasOwn(directions, dir)
  ) {
    return undefined
  }
  return { key, direction: directions[dir as keyof typeof directions] }
}

function orderSearch(search: string, { key, direction }: DataTableOrder) {
  const params = new URLSearchParams(search)
  params.set('sort', key)
  params.set('dir', direction === 'descending' ? 'desc' : 'asc')
  return `?${params}`
}

function viewSearch(search: string, view: ListView) {
  const params = new URLSearchParams(search)
  params.delete('sort')
  params.delete('dir')
  if (view === 'state') {
    params.delete('view')
  } else {
    params.set('view', view)
  }
  const encoded = params.toString()
  return encoded ? `?${encoded}` : ''
}

function labelOf<Labels extends Record<string, string>>(labels: Labels) {
  return (value: string) =>
    Object.hasOwn(labels, value) ? labels[value as keyof Labels] : value
}

const readyLabels = { yes: 'Ready', no: 'Not ready' }

const setName = (value: string) => parseSetKey(value)?.id ?? value

const filterFields: FilterField[] = [
  {
    key: 's',
    fixed: repositoryStates,
    label: labelOf(repositoryStateLabels),
  },
  {
    key: 'reason',
    fixed: Object.keys(reasonStates),
    label: labelOf(reasonLabels),
  },
  {
    key: 'mon',
    fixed: Object.keys(monitoringLabels),
    label: labelOf(monitoringLabels),
  },
  { key: 'archived', fixed: ['true', 'false'], preset: ['false'], max: 1 },
  { key: 'due', max: 1, label: reportDateText },
  {
    key: 'ready',
    fixed: ['yes', 'no'],
    max: 1,
    label: (value) => readyLabels[value as 'yes' | 'no'] ?? value,
  },
  { key: 'unmet', label: setName },
  {
    key: 'properties',
    fixed: ['unknown'],
    max: 1,
    label: () => 'Unknown',
  },
  {
    key: 'commit',
    fixed: Object.keys(commitLabels),
    max: 1,
    label: labelOf(commitLabels),
  },
  { key: 'required', fixed: ['none'], max: 1, label: () => 'Nothing' },
  { key: 'waived', fixed: ['yes'], max: 1, label: () => 'Yes' },
  {
    key: 'assignment',
    max: 1,
    label: (value) => {
      const assignment = parseAssignment(value)
      return assignment
        ? `${counted(assignment.position + 1, 'of')} ${policyLabel(assignment.policy)}`
        : value
    },
  },
  {
    key: 'outcome',
    fixed: Object.keys(outcomeLabels),
    max: 1,
    label: (value) => outcomeLabels[value as PolicyOutcome] ?? value,
  },
]

/** The filters for a ledger that states neither the verdict of the latest commits nor unknown properties. */
const olderFields = filterFields.filter(
  ({ key }) => key !== 'commit' && key !== 'properties',
)

/** The assignment filter that the ledger applies when it reads the overview. */
function assignmentFilter(search: string): AssignmentFilter | undefined {
  const { chips } = readFilters(search, filterFields)
  const [value] = filterValues(chips, 'assignment')
  const assignment = value === undefined ? undefined : parseAssignment(value)
  if (!assignment) {
    return
  }
  const [outcome] = filterValues(chips, 'outcome')
  return Object.hasOwn(outcomeLabels, outcome ?? '')
    ? { ...assignment, outcome: outcome as PolicyOutcome }
    : assignment
}

/** The filters of the overview read; a change reads the overview again. */
const ledgerFilters = (search: string) =>
  JSON.stringify(assignmentFilter(search))

function filterRows(rows: RepositoryRow[], search: string) {
  const { chips, query } = readFilters(search, filterFields)
  const states = filterValues(chips, 's')
  const reasons = filterValues(chips, 'reason')
  const monitoring = filterValues(chips, 'mon')
  const archived = filterValues(chips, 'archived')
  const due = filterValues(chips, 'due')
  const ready = filterValues(chips, 'ready')
  const unmet = filterValues(chips, 'unmet')
  const required = filterValues(chips, 'required')
  const waived = filterValues(chips, 'waived')
  const commit = filterValues(chips, 'commit')
  const properties = filterValues(chips, 'properties')
  const terms = searchTerms(query)
  return rows.filter(
    (row) =>
      matchesFilter(states, row.state ?? '') &&
      matchesFilter(reasons, row.reason ?? '') &&
      matchesFilter(monitoring, row.monitoring) &&
      matchesFilter(archived, String(row.archived)) &&
      matchesFilter(due, row.due ?? '') &&
      matchesFilter(ready, row.ready ?? '') &&
      matchesFilter(required, row.required) &&
      matchesFilter(waived, row.waived) &&
      matchesFilter(commit, row.commit ?? '') &&
      matchesFilter(properties, row.entry.properties_coverage ?? '') &&
      (unmet.length === 0 || row.unmet.some((set) => unmet.includes(set))) &&
      terms.every((term) => row.key.toLowerCase().includes(term)),
  )
}

/** The questions the list answers most often, each a choice of state and reason. */
const presets: readonly {
  label: string
  s?: RepositoryState
  reason?: StateReason
  archived?: true
  required?: 'none'
  waived?: 'yes'
}[] = [
  { label: 'All' },
  { label: 'To fix', s: 'to-fix' },
  { label: 'Not checked', s: 'not-checked' },
  { label: 'Never set up', s: 'not-checked', reason: 'never' },
  { label: 'Nothing required', required: 'none' },
  { label: 'In order', s: 'in-order' },
  { label: 'Waived', waived: 'yes' },
  { label: 'Exempt', s: 'exempt' },
  { label: 'Archived', archived: true },
]

type PresetChoice = (typeof presets)[number]

function presetSearch(search: string, preset: PresetChoice) {
  const params = new URLSearchParams(search)
  params.delete('s')
  params.delete('reason')
  params.delete('archived')
  params.delete('required')
  params.delete('waived')
  if (preset.waived) {
    params.set('waived', preset.waived)
  }
  if (preset.required) {
    params.set('required', preset.required)
  }
  if (preset.archived) {
    params.set('archived', 'true')
  }
  if (preset.s) {
    params.set('s', preset.s)
  }
  if (preset.reason) {
    params.set('reason', preset.reason)
  }
  return params
}

function isCurrentPreset(search: string, preset: PresetChoice) {
  const params = new URLSearchParams(search)
  const values = (key: string) => params.getAll(key).filter(Boolean).join()
  const archived = params.has('archived') ? values('archived') : 'false'
  return (
    values('s') === (preset.s ?? '') &&
    values('reason') === (preset.reason ?? '') &&
    archived === (preset.archived ? 'true' : 'false') &&
    values('required') === (preset.required ?? '') &&
    values('waived') === (preset.waived ?? '')
  )
}

function presetItems(rows: readonly RepositoryRow[], search: string): Preset[] {
  const counts = stateCounts(rows.map(({ entry }) => entry))
  const count = ({ s, reason, archived, required, waived }: PresetChoice) => {
    if (archived) {
      return rows.filter((row) => row.archived).length
    }
    if (required !== undefined) {
      return rows.filter((row) => row.required === required).length
    }
    if (waived !== undefined) {
      return rows.filter((row) => row.waived === waived).length
    }
    if (reason !== undefined) {
      return rows.filter((row) => row.reason === reason).length
    }
    return s === undefined
      ? Object.values(counts).reduce((sum, value) => sum + value)
      : counts[s]
  }
  return presets.map((preset) => ({
    label: preset.label,
    href: `${routePatterns.repositories}?${presetSearch(search, preset)}`,
    count: count(preset),
    current: isCurrentPreset(search, preset),
  }))
}

function onlyArchived(search: string) {
  const values = filterValues(
    readFilters(search, filterFields).chips,
    'archived',
  )
  return values.length === 1 && values[0] === 'true'
}

interface RepositoryList {
  rows: RepositoryRow[]
  /** The `mine` of the scope while the address names none. */
  mineByDefault: boolean
  /** Every repository of the overview, for the choices of the scope and its organization's owners. */
  entries: readonly RepositoryOverviewEntry[]
  /** The class of the scope the rows were read for. */
  policyClass: string | undefined
}

const dueDate = (search: string) =>
  new URLSearchParams(search).get('due') || undefined

/** Whether the list shows or filters by what a release of the latest commits would be. */
const asksVerdicts = (search: string) =>
  listView(search) === 'delivery' || new URLSearchParams(search).has('commit')

/** The position of the Reason column in the State view. */
const reasonColumn = 2

/** What the filter asks about: the next change on a date, or the waivers. */
function askedReason(search: string) {
  const params = new URLSearchParams(search)
  if (params.has('due')) {
    return 'upcoming'
  }
  return params.has('waived') ? 'waivers' : undefined
}

/** The cells of a row in a view; the reason states what the filter asks about. */
function cellsOf(
  row: RepositoryRow,
  view: ListView,
  asked: ReturnType<typeof askedReason>,
  detailed: boolean,
) {
  const cells =
    detailed && view === 'delivery'
      ? row.views.delivery.toSpliced(commitPosition, 0, commitCell(row.entry))
      : row.views[view]
  return asked && view === 'state'
    ? cells.map((cell, index) => (index === reasonColumn ? row[asked] : cell))
    : cells
}

function rowInScope(row: RepositoryRow, scope: Scope) {
  return (
    (scope.org === undefined || row.organization === scope.org) &&
    (!scope.mine || row.mine)
  )
}

export class RepositoriesView extends CockpitView<RepositoryList> {
  static override properties = { search: { attribute: false } }

  declare search: string | undefined

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
      @layer components {
        .choices { margin-block: var(--space-2); }
        pb-filter-bar { margin-block-end: var(--space-2); }
        p { margin-block: 0 var(--space-3); }
      }
    `,
  ]

  protected override readonly refreshable = true
  private unwatchScope?: () => void
  /** Every later change, read only for a list of one date, and apart from it. */
  private readonly changes = new KeyedRead<RepositoryOverviewEntry[]>(this)
  /** The verdicts of the latest commits, read only where the list shows or filters by them. */
  private readonly verdicts = new KeyedRead<RepositoryOverviewEntry[]>(this)
  private readonly classes = new ScopeClasses(this)
  private entries: readonly RepositoryOverviewEntry[] | undefined
  /** The class of the last read; another one reads the list again. */
  private readClass: string | undefined

  override connectedCallback() {
    super.connectedCallback()
    this.unwatchScope = watchScope(() => this.requestUpdate())
  }

  override disconnectedCallback() {
    this.unwatchScope?.()
    super.disconnectedCallback()
  }

  constructor() {
    super()
    this.addEventListener('filter-add', (event) =>
      dispatchAddedFilter(this, this.search ?? '', filterFields, event),
    )
    this.addEventListener('order-change', (event) =>
      this.changeAddress(
        orderSearch(
          this.search ?? '',
          (event as CustomEvent<DataTableOrder>).detail,
        ),
        'replace',
      ),
    )
    this.addEventListener('option-select', (event) =>
      this.changeAddress(
        viewSearch(this.search ?? '', (event as CustomEvent<ListView>).detail),
        'push',
      ),
    )
  }

  private changeAddress(search: string, history: FilterChange['history']) {
    this.dispatchEvent(
      new CustomEvent<FilterChange>('filter-change', {
        detail: { search, history },
        bubbles: true,
        composed: true,
      }),
    )
  }

  protected override get headingVisible() {
    return false
  }

  protected override heading() {
    return 'Repositories'
  }

  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    if (
      changed.has('search') &&
      changed.get('search') !== undefined &&
      ledgerFilters(changed.get('search') ?? '') !==
        ledgerFilters(this.search ?? '')
    ) {
      void this.load()
    }
    if (this.entries) {
      const scope = currentScope()
      if (scope.class !== this.readClass) {
        this.readClass = scope.class
        void this.load()
      }
      this.classes.follow(this.entries, scope)
      const detailed = offersDetails(this.entries)
      const search = this.search ?? ''
      this.verdicts.follow(
        detailed && asksVerdicts(search) ? currentDay() : undefined,
        async (signal) =>
          (
            await repositoryOverview(signal, {
              includeArchived: true,
              detail: 'verdict',
            })
          ).repositories,
      )
      this.changes.follow(
        detailed && dueDate(search) ? currentDay() : undefined,
        async (signal) =>
          (await repositoryOverview(signal, { detail: 'policy_changes' }))
            .repositories,
      )
    }
  }

  protected override async read(signal: AbortSignal) {
    const value = currentScope().class
    this.readClass = value
    const policyClass = value === undefined ? undefined : parseClass(value)
    const [{ repositories }, unfiltered] = await Promise.all([
      repositoryOverview(signal, {
        includeArchived: true,
        assignment: assignmentFilter(this.search ?? ''),
        policyClass,
      }),
      policyClass
        ? repositoryOverview(signal, { includeArchived: true })
        : undefined,
    ])
    const entries = unfiltered?.repositories ?? repositories
    const current = entries.filter((entry) => !entry.archived)
    applyDefaultScope(this, current)
    this.entries = entries
    return {
      rows: repositories.map((entry) => repositoryRow(entry)),
      mineByDefault: defaultMine(current),
      entries,
      policyClass: value,
    }
  }

  private table(
    scope: Scope,
    organizations: readonly string[],
    scopedCount: number,
    matching: RepositoryRow[],
  ) {
    const search = this.search ?? ''
    const view = listView(search)
    const { table, compare } = views[view]
    const detailed = offersDetails(this.entries ?? [])
    const columns = columnsOf(view, detailed)
    if (scopedCount === 0) {
      return scopeEmptyState(
        this,
        scope,
        organizations,
        'The repository overview is empty.',
      )
    }
    if (matching.length === 0) {
      // A filter by what is read apart finds nothing until that read is there.
      const waiting = [this.changes, this.verdicts].some(
        ({ state }) => state.kind === 'loading',
      )
      if (waiting) {
        return html`<p role="status">Loading…</p>`
      }
      return html`<pb-empty-state heading="No matching repositories"
        message="Try changing the filters."></pb-empty-state>`
    }
    const asked = askedReason(search)
    const rows = matching
      .map((row) => ({ ...row, cells: cellsOf(row, view, asked, detailed) }))
      .sort(compare)
    return html`<pb-data-table label="Repositories" hide-caption addressed-order
      name=${detailed && view === 'delivery' ? `${table}-commits` : table} .columns=${columns} .rows=${rows} .order=${addressedOrder(search, columns)}
      row-header-column="0"></pb-data-table>`
  }

  private scopeOf(mineByDefault: boolean) {
    const address = currentScope()
    return { ...address, mine: address.mine ?? mineByDefault }
  }

  protected override headingExtra(list?: RepositoryList) {
    return html`${
      list && list.entries.length > 0
        ? html`<pb-scope-switch .scope=${this.scopeOf(list.mineByDefault)}
            .organizations=${organizationsIn(list.entries)}
            .classes=${this.classes.choices}></pb-scope-switch>`
        : nothing
    }${this.refreshControl()}`
  }

  protected override content(list?: RepositoryList) {
    if (list === undefined) {
      return html`${nothing}`
    }
    const { rows, mineByDefault, entries } = list
    const search = this.search ?? ''
    if (entries.length === 0 && !assignmentFilter(search)) {
      return html`<pb-empty-state heading="No repositories"
        message="The repository overview is empty."></pb-empty-state>`
    }
    const scope = this.scopeOf(mineByDefault)
    const organizations = organizationsIn(entries)
    return html`
      ${list.policyClass === scope.class ? this.list(rows, scope, organizations) : nothing}
    `
  }

  /** What the preset Nothing required shows, said once above the table. */
  private nothingRequiredLine(
    search: string,
    scope: Scope,
    rows: readonly RepositoryRow[],
  ) {
    if (new URLSearchParams(search).get('required') !== 'none') {
      return nothing
    }
    const link =
      scope.org === undefined
        ? undefined
        : soleOwnerPoliciesLink(
            this.entries ?? [],
            rows.map(({ entry }) => entry),
          )
    return html`<p id="nothing-required">No policy requires anything of these repositories, now or on an announced date.${
      link
        ? html` <a data-route href=${scoped(link.href)}>${link.label}</a>`
        : nothing
    }</p>`
  }

  /** The rows with their change on the date of the filter, which need not be their next one. */
  private onDueDate(rows: readonly RepositoryRow[]) {
    const { state } = this.changes
    const due = dueDate(this.search ?? '')
    if (due === undefined || state.kind !== 'loaded') {
      return rows
    }
    const entries = withDetails(
      rows.map(({ entry }) => entry),
      state,
    )
    return rows.map((row, index) => ({
      ...row,
      ...changeFields(
        laterChanges(entries[index] ?? row.entry).find(
          ({ date }) => date === due,
        ),
      ),
    }))
  }

  /** The rows with the verdict of their latest commit, once it is read. */
  private withVerdicts(rows: readonly RepositoryRow[]) {
    const { state } = this.verdicts
    if (state.kind !== 'loaded') {
      return rows
    }
    const entries = withDetails(
      rows.map(({ entry }) => entry),
      state,
    )
    return rows.map((row, index) => {
      const entry = entries[index] ?? row.entry
      return { ...row, entry, commit: commitResult(entry) }
    })
  }

  private list(
    rows: readonly RepositoryRow[],
    scope: Scope,
    organizations: readonly string[],
  ) {
    const search = this.search ?? ''
    const scopedRows = this.withVerdicts(this.onDueDate(rows)).filter((row) =>
      rowInScope(row, scope),
    )
    const several =
      new Set(scopedRows.map(({ organization }) => organization)).size > 1
    const inScopeRows = several ? scopedRows.map(withOwner) : scopedRows
    const matching = filterRows(inScopeRows, search)
    const table = this.table(scope, organizations, inScopeRows.length, matching)
    return html`
      <div class="choices">
        <pb-presets label="Presets" .items=${presetItems(inScopeRows, search)}></pb-presets>
        <pb-option-group label="View" .options=${listViews}
          .value=${listView(search)}></pb-option-group>
      </div>
      <pb-filter-bar label="Search and filter repositories" .fields=${offersDetails(this.entries ?? []) ? filterFields : olderFields}
        .search=${search}></pb-filter-bar>
      ${
        onlyArchived(search)
          ? html`<p class="muted">Archived repositories are left out of every count.</p>`
          : nothing
      }
      ${
        this.verdicts.state.kind === 'idle'
          ? nothing
          : commitCounts(
              inScopeRows
                .filter(({ archived }) => !archived)
                .map(({ entry }) => entry),
              this.verdicts.state.kind,
              search,
            )
      }
      ${this.nothingRequiredLine(search, scope, inScopeRows)}
      ${table}
      <p><a data-route href=${scoped(localChecksPath())}>Local checks</a> of these repositories</p>
    `
  }
}

customElements.define('pb-repositories', RepositoriesView)
