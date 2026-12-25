import {
  css,
  html,
  nothing,
  type CSSResult,
  type PropertyValues,
  type TemplateResult,
} from 'lit'
import { repeat } from 'lit/directives/repeat.js'
import {
  ApiError,
  readRegistryPages,
  registeredRuleSets,
  registeredRuleSetVersions,
  repositoryOverview,
  registeredVersions,
  ruleSetCompliance,
  type RegisteredRuleSetVersion,
  type RegisteredVersion,
  report,
  type RepositoryOverviewEntry,
  type RuleEffectivenessReport,
  type RuleSetVersionsReport,
  type RuleIdentity,
  type RuleSetCompliance,
} from '../api/client'
import {
  dispatchAddedFilter,
  dispatchAddressChange,
} from '../components/filter-state'
import '../components/pb-badge'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-breadcrumb'
import type {
  DataTableColumn,
  DataTableOrder,
  DataTableRow,
} from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-fact-strip'
import '../components/pb-filter-bar'
import { versionedName } from '../components/pb-rule-set-chip'
import '../components/pb-section'
import '../components/pb-section-nav'
import type { SectionItem } from '../components/pb-section-nav'
import '../components/pb-period-control'
import '../components/pb-time'
import '../components/pb-widget'
import { formatValue } from '../charts'
import { countingNotes, glossaryLink } from '../components/counting-notes'
import { KeyedRead, type ReadState } from '../keyed-read'
import { OpenLists } from '../open-lists'
import { defaultPeriod, type PeriodDays, periodOf } from '../period'
import { compareVersions, newestVersion } from '../version-order'
import { orderedAddress } from './list-order'
import { CockpitView } from './cockpit-view'
import { knowledgeDocument, knowledgeStyles } from './knowledge'
import { changesBlock } from './rule-set-changes'
import { ownersInScope, readClasses } from './overview-blocks'
import {
  isRequired,
  type LagOutcome,
  type Lagging,
  notAdopted,
  readLagging,
  type Registered,
  requiredByBlock,
  type SetRequirement,
  setRequirements,
  setVerdict,
  shareOf,
  versionStance,
} from './rule-set-requirement'
import {
  type Checks,
  chooseRepositories,
  closedRepositories,
  failedCell,
  holdingBackNow,
  lagPresets,
  type MemberRow,
  metDetail,
  metOverTimeBlock,
  narrowsRepositories,
  repositoriesAddress,
  type RepositoryRow,
  repositoryFilters,
  repositoryOrder,
  repositoryTable,
  repositoryRows,
  rulesBlock,
  shownRepositories,
} from './rule-set-history'
import { fold } from './fold'
import { notMetBlock, notMetRows } from './rule-set-not-met'
import { versionsInUseBlock } from './rule-set-versions'
import {
  notReadyBlock,
  notReadyFragment,
  readStages,
  type Stage,
} from './rule-set-readiness'
import { repositoryReferenceStyles } from '../components/repository-reference'
import { disclosureStyles } from '../styles/controls'
import { kindLabel, whatRan } from './rule-numbers'
import {
  periodQuery,
  readTrend,
  requirementMark,
  type TrendRead,
} from './overview-trend'
import {
  selectedVersion,
  versionSelector,
  versionSelectorStyles,
  titleOf,
} from './registry-version'
import { contentFacts, sourceFacts } from './registry-source'
import { notMetFragment, rulePath, ruleSetPath } from './router'
import { counted, wrappingVersionedMarkup } from '../line-breaks'
import { scoped } from '../scope'
import { dayOf } from '../time-zone'
import { closedRows } from '../tile-layout'

interface RuleSetDetail {
  versions: RegisteredRuleSetVersion[]
  archived: boolean
  bindings: RuleSetCompliance[]
  /** The registered versions of every member rule, by rule identity. */
  rules: Map<string, RegisteredVersion[]>
}

interface Holding {
  rule: RuleIdentity & { version: string }
  repositories: number
}

interface AdoptionRow extends DataTableRow {
  version: string
  using: number
  meeting: number
  holding?: Holding | undefined
}

const text = (value: unknown) =>
  typeof value === 'string' && value ? value : undefined
const entries = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : []

function object(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return undefined
}

function texts(value: unknown) {
  return entries(value)
    .map(text)
    .filter((entry) => entry !== undefined)
}

function ruleSetKnowledge(knowledge: Record<string, unknown> = {}) {
  return knowledgeDocument([
    { label: 'Purpose', paragraph: text(knowledge.purpose) },
    { label: 'Audience', paragraph: text(knowledge.audience) },
    { label: 'Commonality', paragraph: text(knowledge.commonality) },
    { label: 'Admission criteria', items: texts(knowledge.admission) },
    {
      label: 'Execution points',
      paragraph: text(knowledge.execution_points),
    },
    {
      label: 'Excluded',
      items: entries(knowledge.excluded).flatMap((value) => {
        const entry = object(value)
        const description = text(entry?.description)
        const rationale = text(entry?.rationale)
        const ruleSet = text(entry?.ruleset)
        return description && rationale
          ? [
              html`${description} · ${rationale}${ruleSet ? html` · ${ruleSet}` : nothing}`,
            ]
          : []
      }),
    },
    {
      label: 'Complements',
      items: entries(knowledge.complements).flatMap((value) => {
        const entry = object(value)
        const ruleSet = text(entry?.ruleset)
        const rationale = text(entry?.rationale)
        return ruleSet && rationale ? [html`${ruleSet} · ${rationale}`] : []
      }),
    },
    { label: 'References', items: texts(knowledge.references) },
  ])
}

const ruleKey = ({ source, path, id }: RuleIdentity) =>
  JSON.stringify([source, path, id])

/** The members of a version with how often each failed in the period and how many repositories each holds back now. */
function memberRows(
  version: RegisteredRuleSetVersion,
  data: RuleSetDetail,
  effect: ReadState<RuleEffectivenessReport>,
): MemberRow[] {
  const roles = new Map<string, string>()
  for (const entry of entries(version.knowledge?.rules)) {
    const record = object(entry)
    const id = text(record?.rule)
    const role = text(record?.role)
    if (id && role) {
      roles.set(id, role)
    }
  }
  return version.members
    .flatMap((member) => {
      const shown = data.rules
        .get(ruleKey(member))
        ?.find((rule) => rule.version === member.version)
      if (!shown) {
        return []
      }
      const name = versionedName(shown.name || shown.id, shown.version)
      const role = roles.get(member.id) ?? 'Not stated'
      const owner = shown.owner ?? 'Not stated'
      const failed = failedCell(effect, member)
      const holding = holdingBackNow(data.bindings, member)
      return [
        {
          key: JSON.stringify([...JSON.parse(ruleKey(member)), member.version]),
          name,
          role,
          failed: failed.value,
          holding,
          owner,
          cells: [
            html`<a data-route href=${scoped(rulePath(member, member.version))}>${wrappingVersionedMarkup(shown.name || shown.id, member.version)}</a>${
              member.enabled
                ? nothing
                : html` <span class="meta">Disabled</span>`
            }<div>${kindLabel(shown.kind)}</div>`,
            role,
            failed.text,
            formatValue(holding),
            owner,
          ],
        },
      ]
    })
    .sort((a, b) => b.holding - a.holding)
}

/** What the links to the changes between a version in use and one needed rest on. */
function registeredOf({ versions, bindings }: RuleSetDetail): Registered {
  const uses = new Map<string, number>()
  for (const { version } of bindings) {
    uses.set(version, (uses.get(version) ?? 0) + 1)
  }
  return {
    versions: versions.map(({ version }) => version),
    inUse: [...uses]
      .sort((a, b) => b[1] - a[1] || compareVersions(b[0], a[0]))
      .map(([version]) => version),
  }
}

function holdingBack(bindings: RuleSetCompliance[]): Holding | undefined {
  const held = new Map<string, Holding>()
  for (const binding of bindings) {
    for (const rule of binding.non_passing_members) {
      const key = JSON.stringify([ruleKey(rule), rule.version])
      const entry = held.get(key) ?? { rule, repositories: 0 }
      entry.repositories += 1
      held.set(key, entry)
    }
  }
  return [...held.values()].sort(
    (a, b) =>
      b.repositories - a.repositories ||
      versionedName(a.rule.id, a.rule.version).localeCompare(
        versionedName(b.rule.id, b.rule.version),
      ),
  )[0]
}

function holdingCell(holding: Holding | undefined) {
  return holding
    ? html`<a data-route href=${scoped(rulePath(holding.rule, holding.rule.version))}>${wrappingVersionedMarkup(holding.rule.id, holding.rule.version)}</a>
      <span class="nowrap">· ${holding.repositories}</span>`
    : 'None'
}

/** How the numbers and words of another block lead to the repositories behind them. */
interface RepositoryList {
  link: (
    filters: Record<string, string>,
    text: string | number,
  ) => TemplateResult
  /** How many repositories of the list lag in this way with the version. */
  lagging: (version: string, outcome: LagOutcome) => number
}

function adoptionRows(
  detail: RuleSetDetail,
  selected: RegisteredRuleSetVersion,
  requirements: ReadState<SetRequirement[]>,
  list: RepositoryList,
): AdoptionRow[] {
  const registered = new Map(
    detail.versions.map((version) => [version.version, version]),
  )
  const newest = newestVersion(detail.versions)
  const bound = [...new Set(detail.bindings.map(({ version }) => version))]
  const none = notAdopted(requirements)
  const total = detail.bindings.length + none
  const rows: AdoptionRow[] = bound
    .sort((a, b) => compareVersions(b, a))
    .map((version) => {
      const bindings = detail.bindings.filter(
        (binding) => binding.version === version,
      )
      const meeting = bindings.filter((binding) => binding.complete).length
      const holding = holdingBack(bindings)
      const stance = versionStance(version, requirements)
      const known = registered.get(version)
      const label = wrappingVersionedMarkup(
        known?.name || known?.id || newest?.name || newest?.id || '',
        version,
      )
      return {
        key: version,
        version,
        using: bindings.length,
        meeting,
        holding,
        cells: [
          html`${
            known
              ? html`<a data-route href=${scoped(ruleSetPath(known, version))}>${label}</a>`
              : label
          }${known ? nothing : html` <pb-badge>Unregistered</pb-badge>`}${
            version === selected.version
              ? html` <pb-badge>Selected</pb-badge>`
              : nothing
          }`,
          html`${list.link({ bound: version }, bindings.length)} · ${shareOf(bindings.length, total)}`,
          String(meeting),
          list.lagging(version, 'outdated') > 0
            ? list.link({ bound: version, lags: 'outdated' }, stance)
            : stance,
          holdingCell(holding),
        ],
      }
    })
  if (none > 0) {
    rows.push({
      key: 'none',
      version: '',
      using: none,
      meeting: 0,
      cells: [
        'None',
        html`${
          list.lagging('', 'missing') === none
            ? list.link({ lags: 'missing' }, none)
            : none
        } · ${shareOf(none, total)}`,
        'Not used',
        'Not adopted',
        'Not used',
      ],
    })
  }
  return rows
}

const adoptionColumns: DataTableColumn<AdoptionRow>[] = [
  {
    label: 'Version',
    share: 21,
    overflow: 'wrap',
    sorted: 'descending',
    compare: (a, b) => compareVersions(a.version, b.version),
  },
  {
    label: 'Repositories',
    share: 21,
    overflow: 'wrap',
    compare: (a, b) => a.using - b.using,
  },
  {
    label: 'Passed in full',
    share: 18,
    overflow: 'wrap',
    compare: (a, b) => a.meeting - b.meeting,
  },
  {
    label: 'Standing',
    share: 18,
    overflow: 'wrap',
    compare: (a, b) => compareVersions(a.version, b.version),
  },
  {
    label: 'Blocked most by',
    share: 22,
    overflow: 'wrap',
    compare: (a, b) =>
      (a.holding?.repositories ?? 0) - (b.holding?.repositories ?? 0),
  },
]

/** Whether the registry lists the Rule Set as archived. */
async function archivedOf(identity: RuleIdentity, signal: AbortSignal) {
  const sets = await readRegistryPages(registeredRuleSets, signal)
  return sets.some(
    (set) =>
      set.source === identity.source &&
      set.path === identity.path &&
      set.id === identity.id &&
      set.archived,
  )
}

async function readMemberRules(
  versions: RegisteredRuleSetVersion[],
  signal: AbortSignal,
) {
  const identities = new Map(
    versions
      .flatMap(({ members }) => members)
      .map(({ source, path, id }) => [
        ruleKey({ source, path, id }),
        { source, path, id },
      ]),
  )
  const found = await Promise.all(
    [...identities].map(
      async ([key, identity]) =>
        [
          key,
          await registeredVersions(new URLSearchParams(identity), signal),
        ] as const,
    ),
  )
  const rules = new Map<string, RegisteredVersion[]>(found)
  return rules
}

function adoptionSection(
  data: RuleSetDetail,
  selected: RegisteredRuleSetVersion,
  requirements: ReadState<SetRequirement[]>,
  list: RepositoryList,
) {
  const rows = adoptionRows(data, selected, requirements, list)
  return html`
    <pb-widget id="adoption" heading="Adoption by version">
      ${
        rows.length > 0
          ? html`<pb-data-table label="Adoption by version" hide-caption name="rule-set-adoption"
            .columns=${adoptionColumns} .rows=${rows} row-header-column="0"></pb-data-table>`
          : html`<p>No repository uses this Rule Set in its latest CI run.</p>`
      }
    </pb-widget>`
}

/** The versions in use and how many repositories use the newest registered one. */
function adoptionDetail({ versions, bindings }: RuleSetDetail, using: number) {
  if (using === 0) {
    return 'no version in use'
  }
  const inUse = new Set(bindings.map(({ version }) => version)).size
  const newest = newestVersion(versions)?.version
  const adopted = new Set(
    bindings
      .filter(({ version }) => version === newest)
      .map(({ repository }) => repository),
  ).size
  return `${counted(inUse, inUse === 1 ? 'version' : 'versions')}, newest used by ${adopted} of ${using}`
}

const ruleSetNotes = (period: PeriodDays) => [
  html`Adoption by version: the share is of the repositories that use the Rule Set or of which it is required.
    ${glossaryLink('Blocked most by')} compares the repositories of one version.`,
  html`Coming up: a repository held by several rules is listed under each of them.`,
  html`Rules in a version: Failed in the period counts ${glossaryLink('Failed')} and ${glossaryLink('Could not run')} together,
    for every version of the rule in the repositories that use this Rule Set, in the last ${counted(period, 'days')}.
    ${glossaryLink('Holds back now')} counts repositories by their latest CI run.`,
  html`Versions in use: a repository counts for a version on every day from the first to the last CI run that
    bound it, so one that stopped and later resumed a version counts throughout, and one that moved counts for
    both versions on that day.`,
]

/** The order of the blocks: what does not meet the requirement first. */
const blockOrder = [
  'not-met',
  'coming-up',
  'required-by',
  'repositories',
  'adoption',
  'rules',
  'changes',
  'history',
  'published',
] as const

const unnamedOrder: readonly (typeof blockOrder)[number][] = [
  'repositories',
  'adoption',
  'required-by',
  'rules',
  'changes',
  'history',
  'published',
]

export class RuleSetView extends CockpitView<RuleSetDetail> {
  static override properties = {
    search: { attribute: false },
    query: { attribute: false },
    requestedVersion: { attribute: false },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    versionSelectorStyles,
    knowledgeStyles,
    repositoryReferenceStyles,
    disclosureStyles,
    css`
    @layer components {
      .plain-text { white-space: pre-wrap; }
      :host { overflow-wrap: anywhere; }
      section, pb-widget, pb-section-nav, #counting, .fold { margin-block-start: var(--space-4); }
      .verdict { margin-block: var(--space-3); }
      h2 { margin-block: 0 var(--space-2); }
      h3 { margin-block: 0; }
      article h3 { margin-block-start: var(--space-3); }
      pb-data-table, pb-filter-bar { margin-block-start: var(--space-3); }
      .stage + .stage { margin-block-start: var(--space-4); }
      .stage > p { margin-block: var(--space-1) 0; }
      .holds { display: grid; gap: var(--space-3); margin-block-start: var(--space-3); }
      h4 { margin-block: 0 var(--space-1); }
      #changes-since p { margin-block: var(--space-3) 0; }
      .registrations { margin-block: var(--space-3) 0; padding: 0; list-style: none; }
      .hold, .hold li { min-inline-size: 0; max-inline-size: 100%; }
      .hold ul {
        display: flex;
        flex-wrap: wrap;
        gap: 0 var(--space-4);
        margin: 0;
        padding: 0;
        list-style: none;
      }
    }
  `,
  ]

  declare search: string
  /** The whole query: the identity, the version and the filters of the repositories. */
  declare query: string
  declare requestedVersion: string | null
  private detail: RuleSetDetail | undefined
  private readonly overview = new KeyedRead<RepositoryOverviewEntry[]>(this)
  private readonly requirements = new KeyedRead<SetRequirement[]>(this)
  private readonly lists = new OpenLists(this)
  /** Whether the address asked for a comparison, which then stays open. */
  private compared = false
  private readonly lagging = new KeyedRead<Lagging[]>(this)
  private readonly stages = new KeyedRead<Stage[]>(this)
  private readonly effect = new KeyedRead<RuleEffectivenessReport>(this)
  private readonly history = new KeyedRead<TrendRead>(this)
  private readonly versionsInUse = new KeyedRead<RuleSetVersionsReport>(this)

  constructor() {
    super()
    this.addEventListener('filter-add', (event) =>
      dispatchAddedFilter(this, this.query, repositoryFilters, event),
    )
    this.addEventListener('order-change', (event) => {
      const order = (event as CustomEvent<DataTableOrder>).detail
      dispatchAddressChange(this, orderedAddress(this.query, order))
    })
    this.addEventListener('compare-change', (event) => {
      const params = new URLSearchParams(this.query ?? '')
      const version = (event as CustomEvent<string | null>).detail
      params.delete('compare')
      if (version !== null) {
        params.set('compare', version)
      }
      dispatchAddressChange(this, `?${params}`)
    })
  }

  /** The requirements, failed also when the repositories they are read for could not be read. */
  private get requirementState(): ReadState<SetRequirement[]> {
    const overview = this.overview.state
    return overview.kind === 'failed' ? overview : this.requirements.state
  }

  private get period(): PeriodDays {
    return periodOf(new URLSearchParams(this.query ?? '').get('period'))
  }

  private readonly choosePeriod = (event: Event) => {
    const params = new URLSearchParams(this.query ?? '')
    const period = (event as CustomEvent<PeriodDays>).detail
    params.delete('period')
    if (period !== defaultPeriod) {
      params.set('period', String(period))
    }
    dispatchAddressChange(this, `?${params}`)
  }

  protected override async read(signal: AbortSignal): Promise<RuleSetDetail> {
    const versions = await registeredRuleSetVersions(
      new URLSearchParams(this.search),
      signal,
    )
    const [first] = versions
    if (!first) {
      throw new ApiError('request_failed')
    }
    const [bindings, rules, archived] = await Promise.all([
      ruleSetCompliance(first, signal),
      readMemberRules(versions, signal),
      archivedOf(first, signal),
    ])
    for (const { members } of versions) {
      for (const member of members) {
        if (
          !rules
            .get(ruleKey(member))
            ?.some((rule) => rule.version === member.version)
        ) {
          throw new ApiError('ledger_unavailable')
        }
      }
    }
    this.detail = { versions, archived, bindings, rules }
    return this.detail
  }

  /** Reads the requirements of the Rule Set, then the repositories behind them, once the Rule Set is read. */
  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    const { detail, period } = this
    this.compared ||= new URLSearchParams(this.query ?? '').has('compare')
    const [first] = detail?.versions ?? []
    this.overview.follow(
      first ? this.search : undefined,
      async (signal) => (await repositoryOverview(signal)).repositories,
    )
    const overview = this.overview.state
    const owners =
      overview.kind === 'loaded'
        ? ownersInScope(overview.value, { mine: false })
        : undefined
    this.requirements.follow(
      first && owners ? JSON.stringify([this.search, owners]) : undefined,
      async (signal) => {
        const read = await readClasses(owners ?? [], signal)
        return first ? setRequirements(first, read) : []
      },
    )
    const scope = first
      ? new URLSearchParams({
          rule_set_source: first.source,
          rule_set_path: first.path,
          rule_set_id: first.id,
        }).toString()
      : ''
    const { params, to } = periodQuery(scope, period)
    this.effect.follow(
      first ? `${scope} ${period} ${to}` : undefined,
      async (signal) =>
        whatRan(await report('rule-effectiveness', params, signal)),
    )
    this.history.follow(
      first ? `${scope} ${period} ${to}` : undefined,
      (signal) => readTrend(scope, period, signal),
    )
    this.versionsInUse.follow(
      first ? `${scope} ${period} ${to}` : undefined,
      (signal) => report('rule-set-versions', params, signal),
    )
    const { state } = this.requirements
    this.stages.follow(
      detail && state.kind === 'loaded'
        ? JSON.stringify([this.search, state.value])
        : undefined,
      (signal) =>
        readStages(state.kind === 'loaded' ? state.value : [], signal),
    )
    this.lagging.follow(
      detail && state.kind === 'loaded'
        ? JSON.stringify([this.search, state.value])
        : undefined,
      (signal) =>
        readLagging(
          state.kind === 'loaded' ? state.value : [],
          detail?.bindings ?? [],
          signal,
        ),
    )
  }

  /** The order of the blocks follows the requirements; the block on who is not ready also needs its repositories. */
  protected override fragmentReady(fragment: string) {
    return (
      ['loaded', 'failed'].includes(this.requirementState.kind) &&
      (fragment !== notReadyFragment || this.stages.state.kind === 'loaded')
    )
  }

  protected override breadcrumb(data?: RuleSetDetail) {
    return html`<pb-breadcrumb .crumbs=${[
      { label: 'Rules', href: '/rules' },
      { label: this.heading(data) },
    ]}></pb-breadcrumb>`
  }

  protected override heading(data?: RuleSetDetail) {
    const selected = selectedVersion(data?.versions, this.requestedVersion)
    return selected
      ? titleOf(selected, this.requestedVersion)
      : 'Registered Rule Set'
  }

  private verdict(data: RuleSetDetail, selected: RegisteredRuleSetVersion) {
    const newest = newestVersion(data.versions)
    return setVerdict(
      {
        archived: data.archived,
        newest:
          newest && newest !== selected
            ? {
                version: newest.version,
                href: ruleSetPath(newest, newest.version),
              }
            : undefined,
        shown: selected.version,
      },
      data.bindings,
      this.requirementState,
    )
  }

  /** Links to the list of repositories below, which opens in place with the filter in its bar. */
  private repositoryList(rows: readonly RepositoryRow[]): RepositoryList {
    const choose = (event: MouseEvent) => {
      const target = this.renderRoot.querySelector('#repositories')
      if (chooseRepositories(event) && target) {
        this.showBlock(target)
      }
    }
    return {
      link: (filters, label) =>
        html`<a href=${scoped(repositoriesAddress(this.query, filters))} @click=${choose}>${label}</a>`,
      lagging: (version, outcome) =>
        rows.filter((row) => row.version === version && row.lags === outcome)
          .length,
    }
  }

  /** The latest CI run of every repository the viewer sees. */
  private get checks(): Checks {
    const overview = this.overview.state
    return overview.kind === 'loaded'
      ? {
          kind: 'loaded',
          value: new Map(
            overview.value.map((entry) => [
              entry.repository,
              entry.latest_check,
            ]),
          ),
        }
      : overview
  }

  private notMet(data: RuleSetDetail, selected: RegisteredRuleSetVersion) {
    const overview = this.overview.state
    const requirements = this.requirements.state
    return overview.kind === 'loaded'
      ? notMetRows(selected, {
          entries: overview.value,
          bindings: data.bindings,
          requirements:
            requirements.kind === 'loaded' ? requirements.value : [],
          registered: registeredOf(data),
          checks: this.checks,
        })
      : []
  }

  private allRepositories(
    data: RuleSetDetail,
    selected: RegisteredRuleSetVersion,
  ) {
    const lagging = this.lagging.state
    return repositoryRows(
      selected,
      data.bindings,
      lagging.kind === 'loaded' ? lagging.value : [],
      registeredOf(data),
      this.checks,
    )
  }

  private repositories(data: RuleSetDetail, all: RepositoryRow[]) {
    const bound = [
      ...new Set(data.bindings.map(({ version }) => version)),
    ].sort((a, b) => compareVersions(b, a))
    const lagging = this.lagging.state
    const matching = shownRepositories(all, this.query)
    const required = isRequired(this.requirementState)
    // What does not meet a requirement stands under Not met, else this list is where to find it.
    const first = required
      ? matching.slice(0, closedRows(matching.length))
      : closedRepositories(matching)
    const closed = narrowsRepositories(this.query) ? matching : first
    const rows = this.lists.isOpen('repositories') ? matching : closed
    const table = repositoryTable(all, rows)
    const [bindingFilter, passedFilter, lagsFilter] = repositoryFilters
    return html`
      <pb-widget id="repositories" heading="Repositories">
        ${
          all.length === 0
            ? html`<p>No repository uses this Rule Set in its latest CI run.</p>`
            : html`<pb-filter-bar label="Search and filter repositories"
                .fields=${[{ ...bindingFilter, values: bound }, passedFilter, ...(required ? [lagsFilter] : [])]}
                .search=${this.query}></pb-filter-bar>
              ${required && lagging.kind === 'loaded' ? lagPresets(all, this.query) : nothing}
              ${required && lagging.kind === 'failed' ? html`<p>Which repositories lag behind could not be read.</p>` : nothing}
              ${
                rows.length > 0
                  ? html`<pb-data-table label="Repositories" hide-caption name=${table.name}
                    addressed-order .order=${repositoryOrder(all, this.query)}
                    .columns=${table.columns} .rows=${table.rows} row-header-column="0"></pb-data-table>`
                  : html`<pb-empty-state heading="No matching repositories"
                    message="Try changing the filters."></pb-empty-state>`
              }${this.lists.button('repositories', matching.length, 'repositories', matching.length, closed.length)}`
        }
      </pb-widget>`
  }

  /** The stage dates of the requirements that started, as markers of the history. */
  private markers() {
    const { state } = this.requirements
    return state.kind === 'loaded'
      ? state.value.flatMap(({ assignment }) =>
          assignment.stage
            ? [
                requirementMark(
                  assignment.stage.date,
                  assignment.set.id,
                  assignment.stage.minimum_version,
                ),
              ]
            : [],
        )
      : []
  }

  private version(data: RuleSetDetail, selected: RegisteredRuleSetVersion) {
    const latest = selected === newestVersion(data.versions)
    return html`
      ${versionSelector(this, data.versions, selected)}
      <pb-widget .heading=${`Version ${selected.version}`} ?accent=${latest}>
        ${latest ? html`<pb-badge slot="metadata">Latest</pb-badge>` : nothing}
        <span slot="metadata" class="meta">Registered <pb-time .value=${selected.registered_at}></pb-time></span>
        <article>
          <pb-fact-strip .items=${[...sourceFacts(selected), ...contentFacts(selected)]}></pb-fact-strip>
          ${ruleSetKnowledge(selected.knowledge)}
        </article>
      </pb-widget>`
  }

  /** The jump line of the page; a part without entries is left out. */
  private sections(notMet: number, repositories: number): SectionItem[] {
    return [
      ...(notMet > 0
        ? [
            {
              label: 'Not met',
              section: notMetFragment,
              detail: String(notMet),
            },
          ]
        : []),
      {
        label: 'Repositories',
        section: 'repositories',
        detail: String(repositories),
      },
      { label: 'Rules', section: 'rules-in-version' },
      { label: 'Versions', section: 'adoption' },
      { label: 'History', section: 'met-over-time' },
    ]
  }

  private rules(data: RuleSetDetail, selected: RegisteredRuleSetVersion) {
    const rows = memberRows(selected, data, this.effect.state)
    const holding = rows.filter((row) => row.holding > 0).length
    const heading = `Rules in version ${selected.version}`
    return fold(
      'rules',
      heading,
      `${rows.length}, ${holding === 0 ? 'none holds' : counted(holding, holding === 1 ? 'holds' : 'hold')} back now`,
      rulesBlock(
        heading,
        rows,
        this.effect.state,
        this.period,
        this.choosePeriod,
      ),
    )
  }

  private histories(using: number) {
    return fold(
      'history',
      'Met over time and versions in use',
      metDetail(this.history.state),
      html`<pb-period-control .value=${this.period} @period-select=${this.choosePeriod}></pb-period-control>
        ${metOverTimeBlock(this.history.state, this.markers(), this.history.retry)}
        ${versionsInUseBlock(this.versionsInUse.state, using, this.versionsInUse.retry)}`,
    )
  }

  private published(data: RuleSetDetail, selected: RegisteredRuleSetVersion) {
    const newest = newestVersion(data.versions)
    return fold(
      'why',
      'Why it exists and published versions',
      html`${counted(data.versions.length, data.versions.length === 1 ? 'version' : 'versions')}${
        newest
          ? html`, newest ${newest.version} registered on ${reportDateMarkup(dayOf(newest.registered_at))}`
          : nothing
      }`,
      html`<section aria-labelledby="published">
        <h2 id="published">Why it exists and published versions</h2>
        ${this.version(data, selected)}
      </section>`,
    )
  }

  /** What does not meet the requirement first; without a requirement the repositories and their versions. */
  private blocks(data: RuleSetDetail, selected: RegisteredRuleSetVersion) {
    const all = this.allRepositories(data, selected)
    const using = new Set(data.bindings.map(({ repository }) => repository))
    const notMet = this.notMet(data, selected)
    const { requirementState: requirements, compared } = this
    const listed = new Set(all.map(({ repository }) => repository))
    const unrequired =
      requirements.kind === 'loaded' && !isRequired(requirements)
    const unnamed = unrequired && requirements.value.length === 0
    const blocks: Record<(typeof blockOrder)[number], unknown> = {
      'not-met': notMetBlock(notMet, this.lists),
      'coming-up': notReadyBlock(
        requirements,
        this.stages.state,
        data.bindings,
        this.lists,
      ),
      'required-by': requiredByBlock(requirements, registeredOf(data)),
      repositories: this.repositories(data, all),
      adoption: fold(
        'adopted',
        'Adoption by version',
        adoptionDetail(data, using.size),
        adoptionSection(data, selected, requirements, this.repositoryList(all)),
        unrequired,
      ),
      rules: this.rules(data, selected),
      changes: changesBlock(
        this,
        data.versions,
        selected,
        {
          requested: new URLSearchParams(this.query ?? '').get('compare'),
          open: compared,
        },
        data.rules,
      ),
      history: this.histories(using.size),
      published: this.published(data, selected),
    }
    // Without a policy that names it the verdict says so, and the block only repeats it.
    const order = unnamed ? unnamedOrder : blockOrder
    return html`<pb-section-nav .items=${this.sections(notMet.length, listed.size)}></pb-section-nav>
      ${repeat(
        order,
        (key) => key,
        (key) => blocks[key],
      )}`
  }

  protected override content(data?: RuleSetDetail) {
    const selected = selectedVersion(data?.versions, this.requestedVersion)
    return html`
      ${selected?.description ? html`<p class="plain-text">${selected.description}</p>` : nothing}
      ${
        data && selected
          ? html`
        ${
          this.requestedVersion !== null &&
          selected.version !== this.requestedVersion
            ? html`<p>Version <code>${this.requestedVersion}</code> is unavailable.</p>`
            : nothing
        }
        ${this.verdict(data, selected)}
        ${this.blocks(data, selected)}
        ${countingNotes(ruleSetNotes(this.period))}
      `
          : nothing
      }
    `
  }
}

customElements.define('pb-rule-set', RuleSetView)
