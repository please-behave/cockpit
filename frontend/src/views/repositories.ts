import {
  css,
  html,
  nothing,
  type CSSResult,
  type PropertyValues,
  type TemplateResult,
} from 'lit'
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
  type FilterField,
} from '../components/filter-state'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-filter-bar'
import type { Preset } from '../components/pb-presets'
import '../components/pb-presets'
import '../components/pb-relative-time'
import { organizationsIn, scopeEmptyState } from '../components/pb-scope-switch'
import { counted } from '../line-breaks'
import { shortName } from '../components/pb-short-name'
import '../components/pb-status-pill'
import { repositoryReference } from '../components/repository-reference'
import { compareText } from '../repository-health'
import {
  reasonLabels,
  reasonStates,
  repositoryState,
  repositoryStateLabels,
  repositoryStates,
  stateCounts,
  stateRank,
  type RepositoryState,
  type StateReason,
} from '../repository-state'
import {
  applyDefaultScope,
  currentScope,
  defaultMine,
  isMine,
  organizationOf,
  type Scope,
  scoped,
  watchScope,
} from '../scope'
import { CockpitView } from './cockpit-view'
import { outcomeLabels, policyLabel } from './policy-source'
import { parseAssignment, releasePath, routePatterns } from './router'

interface RepositoryRow extends DataTableRow {
  entry: RepositoryOverviewEntry
  name: string
  state: RepositoryState | undefined
  reason: StateReason | undefined
  sentence: string
  monitoring: RepositoryOverviewEntry['monitoring']
  organization: string
  archived: boolean
  mine: boolean
  stateRank: number
  evidenceAt: number
  releasedAt: number
  deployedAt: number
}

function compareNames(left: RepositoryRow, right: RepositoryRow) {
  return compareText(left.name, right.name) || compareText(left.key, right.key)
}

/** The rank of the state, then the name: the default order of the list. */
function compareStates(left: RepositoryRow, right: RepositoryRow) {
  return left.stateRank - right.stateRank || compareNames(left, right)
}

const columns: DataTableColumn<RepositoryRow>[] = [
  {
    label: 'Repository',
    share: 20,
    compare: compareNames,
  },
  {
    label: 'State',
    share: 15,
    compare: compareStates,
    filterKey: 's',
    sorted: 'ascending',
  },
  {
    label: 'Reason',
    share: 21,
    overflow: 'wrap',
    compare: (a, b) =>
      compareText(a.sentence, b.sentence) || compareStates(a, b),
    filterKey: 'reason',
  },
  {
    label: 'Last evidence reported',
    share: 13,
    compare: (a, b) => a.evidenceAt - b.evidenceAt,
  },
  {
    label: 'Latest release',
    share: 17,
    compare: (a, b) => a.releasedAt - b.releasedAt,
  },
  {
    label: 'Latest deployment',
    share: 14,
    compare: (a, b) => a.deployedAt - b.deployedAt,
  },
]

const monitoringLabels = {
  full: 'Full',
  lenient: 'Lenient',
  ignored: 'Ignored',
} satisfies Record<RepositoryOverviewEntry['monitoring'], string>

function labelOf<Labels extends Record<string, string>>(labels: Labels) {
  return (value: string) =>
    Object.hasOwn(labels, value) ? labels[value as keyof Labels] : value
}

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

function filterRows(rows: RepositoryRow[], search: string) {
  const { chips, query } = readFilters(search, filterFields)
  const states = filterValues(chips, 's')
  const reasons = filterValues(chips, 'reason')
  const monitoring = filterValues(chips, 'mon')
  const archived = filterValues(chips, 'archived')
  const terms = searchTerms(query)
  return rows.filter(
    (row) =>
      matchesFilter(states, row.state ?? '') &&
      matchesFilter(reasons, row.reason ?? '') &&
      matchesFilter(monitoring, row.monitoring) &&
      matchesFilter(archived, String(row.archived)) &&
      terms.every((term) => row.key.toLowerCase().includes(term)),
  )
}

/** The questions the list answers most often, each a choice of state and reason. */
const presets: readonly {
  label: string
  s?: RepositoryState
  reason?: StateReason
}[] = [
  { label: 'All' },
  { label: 'To fix', s: 'to-fix' },
  { label: 'Not checked', s: 'not-checked' },
  { label: 'Never set up', s: 'not-checked', reason: 'never' },
  { label: 'Exempt', s: 'exempt' },
  { label: 'In order', s: 'in-order' },
]

type PresetChoice = (typeof presets)[number]

function presetSearch(search: string, preset: PresetChoice) {
  const params = new URLSearchParams(search)
  params.delete('s')
  params.delete('reason')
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
  return (
    values('s') === (preset.s ?? '') &&
    values('reason') === (preset.reason ?? '')
  )
}

function presetItems(rows: readonly RepositoryRow[], search: string): Preset[] {
  const counts = stateCounts(rows.map(({ entry }) => entry))
  const count = ({ s, reason }: PresetChoice) => {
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

function reasonCell(state: ReturnType<typeof repositoryState>) {
  if (!state?.sentence) {
    return ''
  }
  return state.since
    ? html`${state.sentence}<span class="muted"> · since <pb-relative-time .value=${state.since}></pb-relative-time></span>`
    : state.sentence
}

function receiptTime(fact: { received_at: string } | null) {
  return fact ? Date.parse(fact.received_at) : Number.MIN_SAFE_INTEGER
}

function stamp(value: TemplateResult, receivedAt: string) {
  return html`<span class="stamp"><span class="stamp-value">${value}</span><span class="muted">· <pb-relative-time .value=${receivedAt}></pb-relative-time></span></span>`
}

function deploymentCell(
  deployment: RepositoryOverviewEntry['latest_deployment'],
) {
  if (!deployment) {
    return '—'
  }
  const target = `${deployment.owner}/${deployment.name}`
  return stamp(
    html`<pb-tooltip text-value .description=${target}><span>${deployment.name}</span></pb-tooltip>`,
    deployment.received_at,
  )
}

function repositoryRow(entry: RepositoryOverviewEntry): RepositoryRow {
  const {
    repository,
    latest_release: release,
    latest_deployment: deployment,
  } = entry
  const state = repositoryState(entry)
  return {
    key: repository,
    entry,
    name: shortName(repository),
    state: state?.state,
    reason: state?.reason,
    sentence: state?.sentence ?? '',
    monitoring: entry.monitoring,
    organization: organizationOf(entry),
    archived: entry.archived,
    mine: isMine(entry),
    filters: {
      ...(state
        ? {
            s: {
              value: state.state,
              label: repositoryStateLabels[state.state],
            },
          }
        : {}),
      ...(state?.reason
        ? { reason: { value: state.reason, label: reasonLabels[state.reason] } }
        : {}),
    },
    stateRank: state ? stateRank(state.state) : repositoryStates.length,
    evidenceAt: receiptTime(
      entry.last_evidence_at ? { received_at: entry.last_evidence_at } : null,
    ),
    releasedAt: receiptTime(release),
    deployedAt: receiptTime(deployment),
    cells: [
      repositoryReference(repository, { showOwner: false }),
      state
        ? html`<pb-status-pill .status=${repositoryStateLabels[state.state]}></pb-status-pill>`
        : '',
      reasonCell(state),
      entry.last_evidence_at
        ? html`<pb-relative-time .value=${entry.last_evidence_at}></pb-relative-time>`
        : '—',
      release
        ? stamp(
            html`<pb-tooltip text-value external-trigger .description=${release.version}>
              <a data-route href=${scoped(releasePath(repository, release.version))}>${release.version}</a>
            </pb-tooltip>`,
            release.received_at,
          )
        : '—',
      deploymentCell(deployment),
    ],
  }
}

interface RepositoryList {
  rows: RepositoryRow[]
  /** The `mine` of the scope while the address names none. */
  mineByDefault: boolean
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
        pb-scope-switch { margin-block-end: var(--space-3); }
        pb-presets { display: block; margin-block-end: var(--space-3); }
        pb-filter-bar { margin-block-end: var(--space-4); }
      }
    `,
  ]

  protected override readonly refreshable = true
  private unwatchScope?: () => void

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
      JSON.stringify(assignmentFilter(changed.get('search') ?? '')) !==
        JSON.stringify(assignmentFilter(this.search ?? ''))
    ) {
      void this.load()
    }
  }

  protected override async read(signal: AbortSignal) {
    const { repositories } = await repositoryOverview(signal, {
      includeArchived: true,
      assignment: assignmentFilter(this.search ?? ''),
    })
    const current = repositories.filter((entry) => !entry.archived)
    applyDefaultScope(this, current)
    return {
      rows: repositories.map(repositoryRow).sort(compareStates),
      mineByDefault: defaultMine(current),
    }
  }

  private table(
    scope: Scope,
    organizations: readonly string[],
    scopedCount: number,
    matching: RepositoryRow[],
  ) {
    if (scopedCount === 0) {
      return scopeEmptyState(
        this,
        scope,
        organizations,
        'The repository overview is empty.',
      )
    }
    if (matching.length === 0) {
      return html`<pb-empty-state heading="No matching repositories"
        message="Try changing the filters."></pb-empty-state>`
    }
    return html`<pb-data-table label="Repositories" hide-caption
      name="repositories" .columns=${columns} .rows=${matching} row-header-column="0"></pb-data-table>`
  }

  protected override content(list?: RepositoryList) {
    if (list === undefined) {
      return html`${nothing}`
    }
    const { rows, mineByDefault } = list
    const search = this.search ?? ''
    if (rows.length === 0 && !assignmentFilter(search)) {
      return html`<pb-empty-state heading="No repositories"
        message="The repository overview is empty."></pb-empty-state>`
    }
    const address = currentScope()
    const scope = { ...address, mine: address.mine ?? mineByDefault }
    const inScopeRows = rows.filter((row) => rowInScope(row, scope))
    const matching = filterRows(inScopeRows, search)
    const organizations = organizationsIn(
      rows.map(({ key }) => ({ repository: key })),
    )
    const table = this.table(scope, organizations, inScopeRows.length, matching)
    return html`
      <pb-scope-switch .scope=${scope} .organizations=${organizations}></pb-scope-switch>
      <pb-presets label="Presets" .items=${presetItems(
        inScopeRows.filter((row) => !row.archived),
        search,
      )}></pb-presets>
      <pb-filter-bar label="Search and filter repositories" .fields=${filterFields}
        .search=${search}></pb-filter-bar>
      ${table}
    `
  }
}

customElements.define('pb-repositories', RepositoriesView)
