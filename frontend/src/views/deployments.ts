import { type CSSResult, css, html, nothing } from 'lit'
import {
  type Deployment,
  deployments,
  type DeploymentsReport,
  type ReleaseVerdict,
  report,
  type RepositoryOverviewEntry,
  repositoryOverview,
} from '../api/client'
import {
  dispatchAddedFilter,
  type FilterChange,
  type FilterField,
  filterValues,
  matchesFilter,
  readFilters,
  searchTerms,
} from '../components/filter-state'
import type { DataTableOrder } from '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-empty-state'
import '../components/pb-error-state'
import '../components/pb-evidence-tabs'
import '../components/pb-filter-bar'
import '../components/pb-period-control'
import '../components/pb-presets'
import '../components/pb-scope-switch'
import type { Preset } from '../components/pb-presets'
import { organizationsIn, scopeEmptyState } from '../components/pb-scope-switch'
import { outcomeLabel } from '../components/pb-status-pill'
import { countingNotes, glossaryLink } from '../components/counting-notes'
import { KeyedRead } from '../keyed-read'
import { counted } from '../line-breaks'
import { defaultPeriod, type PeriodDays, periodRange, periods } from '../period'
import {
  applyDefaultScope,
  effectiveScope,
  repositoryInScope,
  scoped,
  watchScope,
} from '../scope'
import { disclosureStyles } from '../styles/controls'
import { currentDay } from '../time-zone'
import { type Period, periodProblem } from './calendar-period'
import { CockpitView } from './cockpit-view'
import { statementLink } from './evidence-page'
import {
  compareEvidence,
  evidenceStatus,
  compareTargetNames,
  targetKey,
  targetLabel,
  verdictOrder,
} from './deployment-table'
import {
  type Check,
  checkOf,
  deploymentsTable,
  type Grouping,
  type ListedDeployment,
  periodDeployments,
  type Shown,
  shownColumns,
} from './deployments-table'
import { evidencePath } from './evidence-address'
import { hostList, trendSelection } from './overview-trend'
import {
  selectedVerdicts,
  verdictCounts,
  verdictLabels,
} from './release-verdict'
import { authMethodLabels } from './sender'

interface DeploymentResults {
  entries: Deployment[]
  overview: RepositoryOverviewEntry[]
}

const checks: readonly Check[] = ['FAIL', 'ERROR', 'PASS', 'none']
/** The checks that did not pass or are not recorded. */
const unchecked: readonly Check[] = ['FAIL', 'ERROR', 'none']

function selectedChecks(search: string): Check[] {
  return new URLSearchParams(search)
    .getAll('check')
    .filter((value): value is Check => checks.includes(value as Check))
}

const deploymentNotes = [
  html`The list holds what runs on each target now.`,
  html`Check is the CI run of the deployed commit, the run the ledger selects at the CI checkpoint for that commit.`,
  html`${glossaryLink('Evidenced in full', 'Evidenced')} is the ledger's judgment of the Rule Sets required on the day of the
    deployment for exactly the commit it runs, also for an older release and for a commit without one.`,
]

const groupings: Record<Grouping, string> = {
  target: 'Target',
  repository: 'Repository',
  none: 'Nothing',
}

/** The grouping of the address; target when absent or unknown. */
function groupingOf(search: string): Grouping {
  const value = new URLSearchParams(search).get('group')
  return value === 'repository' || value === 'none' ? value : 'target'
}

const directions = { asc: 'ascending', desc: 'descending' } as const

function addressedOrder(
  search: string,
  shown: Shown,
): DataTableOrder | undefined {
  const params = new URLSearchParams(search)
  const key = params.get('sort')
  const dir = params.get('dir') ?? 'asc'
  return key !== null &&
    shownColumns(shown).some((candidate) => candidate.key === key) &&
    Object.hasOwn(directions, dir)
    ? { key, direction: directions[dir as keyof typeof directions] }
    : undefined
}

/** The address of the tab with its parameters changed; all else is kept. */
function tabPath(search: string, change: (params: URLSearchParams) => void) {
  const params = new URLSearchParams(search)
  change(params)
  return evidencePath('deployments', params)
}

/** The address with the values of one preset parameter, or none; the other one is dropped. */
function presetPath(
  search: string,
  key: 'check' | 'verdict',
  values: readonly string[],
) {
  return tabPath(search, (params) => {
    params.delete('check')
    params.delete('verdict')
    for (const value of values) {
      params.append(key, value)
    }
  })
}

/** A period of the address: the days up to today of the period control, or the two dates of another page. */
interface ListedPeriod extends Period {
  days?: PeriodDays
}

/** The period the address names, or undefined for what runs now; an invalid one counts as absent. */
function addressedPeriod(search: string): ListedPeriod | undefined {
  const params = new URLSearchParams(search)
  const today = currentDay()
  const days = periods.find((value) => String(value) === params.get('period'))
  if (days !== undefined) {
    return { days, ...periodRange(days, today) }
  }
  const dates = { from: params.get('from') ?? '', to: params.get('to') ?? '' }
  return periodProblem(dates, today) ? undefined : dates
}

/** The list of a period, or without one what runs now. A check has no meaning in a period, the verdict is kept. */
const listPath = (search: string, days?: PeriodDays) =>
  tabPath(search, (params) => {
    for (const key of ['period', 'from', 'to']) {
      params.delete(key)
    }
    if (days !== undefined) {
      params.delete('check')
      params.set('period', String(days))
    }
  })

function filterFields(entries: readonly ListedDeployment[]): FilterField[] {
  const values = (pick: (entry: ListedDeployment) => string) =>
    [...new Set(entries.map(pick))].sort((a, b) => a.localeCompare(b))
  return [
    {
      key: 'target',
      values: values(({ target }) => targetKey(target)),
      label: targetFilterLabel,
    },
    { key: 'repository', values: values(({ repository }) => repository) },
    { key: 'reported-by', values: values(({ sender }) => sender) },
    {
      key: 'authentication',
      fixed: Object.keys(authMethodLabels),
      label: (value) =>
        authMethodLabels[value as keyof typeof authMethodLabels] ?? value,
    },
  ]
}

function targetFilterLabel(value: string) {
  try {
    const identity: unknown = JSON.parse(value)
    if (
      Array.isArray(identity) &&
      identity.length === 2 &&
      typeof identity[0] === 'string' &&
      typeof identity[1] === 'string'
    ) {
      return targetLabel({ owner: identity[0], name: identity[1] })
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error
    }
  }
  return value
}

function matchesDeployment(
  terms: string[],
  entry: ListedDeployment,
  checked: boolean,
) {
  const fields = [
    targetLabel(entry.target),
    entry.repository,
    entry.version,
    entry.commit,
    entry.reported_commit,
    entry.sender,
    checked ? outcomeLabel(evidenceStatus(entry)) : undefined,
  ].map((field) => field?.toLowerCase())
  return terms.every((term) => fields.some((field) => field?.includes(term)))
}

/** By verdict once it is read, those not evidenced in full first, then by check, repository and target. */
function attentionFirst(a: ListedDeployment, b: ListedDeployment) {
  return (
    verdictOrder(a.verdict) - verdictOrder(b.verdict) ||
    compareEvidence(a, b) ||
    a.repository.localeCompare(b.repository) ||
    compareTargetNames(a.target, b.target)
  )
}

export class DeploymentsView extends CockpitView<DeploymentResults> {
  static override properties = { search: { attribute: false } }

  declare search: string | undefined

  static override styles = [
    CockpitView.styles as CSSResult,
    disclosureStyles,
    css`
    @layer components {
      :host { overflow-wrap: anywhere; overflow-anchor: none; }

      .verdict { margin-block: var(--space-2); }

      .choices { margin-block-end: var(--space-2); }
      .choices p { margin-block: 0; }

      label {
        display: flex;
        align-items: center;
        gap: var(--space-2);
      }

      select { min-inline-size: 0; }

      pb-data-table { margin-block-start: var(--space-2); }
    }
  `,
  ]

  protected override readonly refreshable = true
  private unwatchScope?: () => void
  private fields: FilterField[] = []
  private overview: RepositoryOverviewEntry[] | undefined
  /** The verdicts of the current deployments by event, read apart so the deployments show at once. */
  private readonly verdicts = new KeyedRead<Map<string, ReleaseVerdict>>(this)
  /** The deployments of the period the address names. */
  private readonly past = new KeyedRead<DeploymentsReport>(this)

  protected override willUpdate() {
    const period = addressedPeriod(this.search ?? '')
    this.verdicts.follow(period ? undefined : 'now', async (signal) => {
      const judged = await deployments(signal, undefined, { verdict: true })
      return new Map(
        judged.flatMap(({ id, verdict }) =>
          verdict ? [[id, verdict] as const] : [],
        ),
      )
    })
    const selection = period && this.periodSelection()
    const params =
      selection && 'query' in selection
        ? new URLSearchParams([
            ...new URLSearchParams(selection.query),
            ['from', period?.from ?? ''],
            ['to', period?.to ?? ''],
          ])
        : undefined
    this.past.follow(params?.toString(), (signal) =>
      report('deployments', params ?? new URLSearchParams(), signal),
    )
  }

  /** What the read of a period selects: one repository the filter names, else the scope of the address. */
  private periodSelection() {
    const { chips } = readFilters(this.search ?? '', [{ key: 'repository' }])
    const [repository, ...others] = filterValues(chips, 'repository')
    if (repository !== undefined && others.length === 0) {
      return { query: `${new URLSearchParams({ repository })}` }
    }
    return (
      this.overview &&
      trendSelection(this.overview, effectiveScope(this.overview))
    )
  }

  constructor() {
    super()
    this.addEventListener('filter-add', (event) =>
      dispatchAddedFilter(this, this.search ?? '', this.fields, event),
    )
    this.addEventListener('order-change', (event) => {
      const { key, direction } = (event as CustomEvent<DataTableOrder>).detail
      this.changeAddress((params) => {
        params.set('sort', key)
        params.set('dir', direction === 'descending' ? 'desc' : 'asc')
      })
    })
  }

  override connectedCallback() {
    super.connectedCallback()
    this.unwatchScope = watchScope(() => this.requestUpdate())
  }

  override disconnectedCallback() {
    this.unwatchScope?.()
    super.disconnectedCallback()
  }

  protected override get headingVisible() {
    return false
  }

  protected override heading() {
    return 'Deployments'
  }

  protected override async read(
    signal: AbortSignal,
  ): Promise<DeploymentResults> {
    const [entries, overview] = await Promise.all([
      deployments(signal),
      repositoryOverview(signal),
    ])
    applyDefaultScope(this, overview.repositories)
    this.overview = overview.repositories
    return { entries, overview: overview.repositories }
  }

  private changeAddress(
    change: (params: URLSearchParams) => void,
    history: FilterChange['history'] = 'replace',
  ) {
    const params = new URLSearchParams(this.search ?? '')
    change(params)
    this.dispatchEvent(
      new CustomEvent<FilterChange>('filter-change', {
        detail: { search: `?${params}`, history },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private changeGrouping(event: Event) {
    const { value } = event.currentTarget as HTMLSelectElement
    this.changeAddress((params) => {
      if (value === 'target') {
        params.delete('group')
      } else {
        params.set('group', value)
      }
    })
  }

  private readonly choosePeriod = (event: Event) => {
    const { detail } = event as CustomEvent<PeriodDays>
    this.changeAddress((params) => {
      params.delete('from')
      params.delete('to')
      params.set('period', String(detail))
    }, 'push')
  }

  /** What the list holds, or undefined while the deployments of a period are not read. */
  private listed({
    entries,
  }: DeploymentResults):
    | { entries: ListedDeployment[]; shown: Shown }
    | undefined {
    if (addressedPeriod(this.search ?? '')) {
      const { state } = this.past
      return state.kind === 'loaded'
        ? { entries: periodDeployments(state.value.entries), shown: 'period' }
        : undefined
    }
    const { state } = this.verdicts
    if (state.kind !== 'loaded') {
      return { entries, shown: 'now' }
    }
    return {
      entries: entries.map((entry) => ({
        ...entry,
        verdict: state.value.get(entry.id),
      })),
      shown: 'now-with-verdict',
    }
  }

  /** The deployments of the scope that match the filter bar, before the presets; a period keeps its order, newest first. */
  private matching(
    entries: readonly ListedDeployment[],
    overview: RepositoryOverviewEntry[],
    shown: Shown,
  ) {
    const { chips, query } = readFilters(this.search ?? '', this.fields)
    const included = repositoryInScope(overview)
    const values = (key: string) => filterValues(chips, key)
    const terms = searchTerms(query)
    const matching = entries.filter(
      (entry) =>
        included(entry.repository) &&
        matchesFilter(values('target'), targetKey(entry.target)) &&
        matchesFilter(values('repository'), entry.repository) &&
        matchesFilter(values('reported-by'), entry.sender) &&
        matchesFilter(values('authentication'), entry.auth_method) &&
        (terms.length === 0 ||
          matchesDeployment(terms, entry, shown !== 'period')),
    )
    return shown === 'period' ? matching : matching.sort(attentionFirst)
  }

  private verdict(rows: readonly ListedDeployment[]) {
    const search = this.search ?? ''
    const count = rows.filter((entry) =>
      unchecked.includes(checkOf(entry)),
    ).length
    if (count === 0) {
      return html`<p id="verdict" class="verdict">Every deployment runs something whose CI run passed.</p>`
    }
    return html`<p id="verdict" class="verdict"><a data-route
        href=${scoped(presetPath(search, 'check', unchecked))}>${counted(count, count === 1 ? 'deployment' : 'deployments')}</a>
      ${count === 1 ? 'runs' : 'run'} something whose CI run did not pass or is not recorded.</p>`
  }

  /** The checks and verdicts the address selects among those the list shows. */
  private selection(shown: Shown) {
    const search = this.search ?? ''
    return {
      checks: shown === 'period' ? [] : selectedChecks(search),
      verdicts: shown === 'now' ? [] : selectedVerdicts(search),
    }
  }

  private presets(rows: readonly ListedDeployment[], shown: Shown): Preset[] {
    const search = this.search ?? ''
    const { checks: check, verdicts: verdict } = this.selection(shown)
    const selected = [...check, ...verdict]
    const preset = (
      label: string,
      key: 'check' | 'verdict',
      value: string,
      count: number,
    ) => ({
      label,
      href: presetPath(search, key, [value]),
      count,
      current: selected.length === 1 && selected[0] === value,
    })
    const counts = verdictCounts(
      rows.flatMap((entry) => (entry.verdict ? [entry.verdict] : [])),
    )
    const checked = (value: Check) =>
      rows.filter((entry) => checkOf(entry) === value).length
    return [
      {
        label: 'All',
        href: presetPath(search, 'check', []),
        count: rows.length,
        current: selected.length === 0,
      },
      ...(shown === 'now'
        ? []
        : (['full', 'not_full', 'not_knowable'] as const).map((state) =>
            preset(verdictLabels[state], 'verdict', state, counts[state]),
          )),
      ...(shown === 'period'
        ? []
        : [
            preset('CI run failed', 'check', 'FAIL', checked('FAIL')),
            preset('No CI run recorded', 'check', 'none', checked('none')),
          ]),
    ]
  }

  /** What the list holds, with the way to the other one. */
  private sourceNote() {
    const search = this.search ?? ''
    const period = addressedPeriod(search)
    if (period === undefined) {
      return html`<p><a data-route href=${scoped(listPath(search, defaultPeriod))}>Every deployment of the last ${defaultPeriod}\u00a0days</a></p>`
    }
    const range = period.days
      ? 'in the period'
      : html`from ${reportDateMarkup(period.from)} to ${reportDateMarkup(period.to)}`
    return html`<p>Every deployment ${range}, newest first.
      <a data-route href=${scoped(listPath(search))}>What runs now</a></p>`
  }

  /** A note where the ledger returns only a part of the deployments of the period. */
  private cutNote() {
    const { state } = this.past
    return state.kind === 'loaded' &&
      state.value.total > state.value.entries.length
      ? html`<p role="note">The ledger returns the newest ${state.value.entries.length} of ${state.value.total} deployments in the period; older ones are not listed.</p>`
      : nothing
  }

  private groupingControl(search: string) {
    const grouping = groupingOf(search)
    return html`<label>Group by
      <select @change=${this.changeGrouping}>
        ${Object.entries(groupings).map(
          ([value, label]) =>
            html`<option value=${value} ?selected=${value === grouping}>${label}</option>`,
        )}
      </select>
    </label>`
  }

  protected override headingExtra(results?: DeploymentResults) {
    const period = results && addressedPeriod(this.search ?? '')
    return html`<pb-evidence-tabs current="deployments" .readAt=${this.retrievedAt}></pb-evidence-tabs>
      ${
        results
          ? html`<pb-scope-switch .scope=${effectiveScope(results.overview)}
              .organizations=${organizationsIn(results.overview)}></pb-scope-switch>`
          : nothing
      }
      ${
        period
          ? html`<pb-period-control .value=${period.days} @period-select=${this.choosePeriod}></pb-period-control>`
          : nothing
      }
      ${this.refreshControl()}`
  }

  private empty(results: DeploymentResults, filtered: boolean) {
    if (filtered) {
      return html`<pb-empty-state heading="No matching deployments" message="Try changing the filters."></pb-empty-state>`
    }
    if (addressedPeriod(this.search ?? '')) {
      return html`<pb-empty-state heading="No deployments" message="No deployment was received in this period."></pb-empty-state>`
    }
    return scopeEmptyState(
      this,
      effectiveScope(results.overview),
      organizationsIn(results.overview),
      'No deployment has been recorded yet.',
    )
  }

  /** What stands in place of the list of a period that is not read. */
  private unread() {
    const selection = this.periodSelection()
    if (selection && 'hosts' in selection) {
      return html`<p>A history is kept per host, and this organization has owners on ${hostList.format(selection.hosts)}.</p>`
    }
    if (selection === undefined) {
      return html`<p>Nothing is recorded for this scope.</p>`
    }
    return this.past.state.kind === 'failed'
      ? html`<pb-error-state heading="Deployments unavailable"
          message="Cockpit could not read the deployments of this period." retryable ?outage=${this.past.outage}
          @retry=${this.past.retry}></pb-error-state>`
      : html`<p role="status">Loading…</p>`
  }

  protected override content(results?: DeploymentResults) {
    if (!results) {
      return html``
    }
    const listed = this.listed(results)
    if (!listed) {
      return html`<div class="choices">${this.sourceNote()}</div>${this.unread()}`
    }
    return this.list(results, listed)
  }

  private list(
    results: DeploymentResults,
    { entries, shown }: { entries: ListedDeployment[]; shown: Shown },
  ) {
    const search = this.search ?? ''
    this.fields = filterFields(entries)
    const { chips, query } = readFilters(search, this.fields)
    const rows = this.matching(entries, results.overview, shown)
    const { checks: check, verdicts: verdict } = this.selection(shown)
    const selected = rows.filter(
      (entry) =>
        (check.length === 0 || check.includes(checkOf(entry))) &&
        (verdict.length === 0 ||
          (entry.verdict !== undefined &&
            verdict.includes(entry.verdict.state))),
    )
    const filtered =
      chips.length > 0 ||
      searchTerms(query).length > 0 ||
      check.length + verdict.length > 0
    const past = shown === 'period'
    return html`
      ${rows.length > 0 && !past ? this.verdict(rows) : nothing}
      <div class="choices">
        <pb-presets label=${shown === 'now' ? 'Deployments by the CI run of their commit' : 'Deployments by whether they were evidenced in full'}
          .items=${this.presets(rows, shown)}></pb-presets>
        ${past ? nothing : this.groupingControl(search)}
        ${this.sourceNote()}
        ${statementLink()}
      </div>
      ${past ? this.cutNote() : nothing}
      ${
        this.verdicts.state.kind === 'failed'
          ? html`<p role="note">Whether the deployments were evidenced in full could not be read.</p>`
          : nothing
      }
      <pb-filter-bar label="Search and filter deployments" .fields=${this.fields} .search=${search}></pb-filter-bar>
      <p class="assistive" role="status">${selected.length} matching ${selected.length === 1 ? 'deployment' : 'deployments'}</p>
      ${
        selected.length > 0
          ? deploymentsTable(
              selected,
              shown,
              past ? 'none' : groupingOf(search),
              addressedOrder(search, shown),
            )
          : this.empty(results, filtered)
      }
      ${countingNotes(past ? deploymentNotes.slice(2) : deploymentNotes)}
    `
  }
}

customElements.define('pb-deployments', DeploymentsView)
