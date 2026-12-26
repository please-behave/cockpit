import { css, html, nothing, type CSSResult, type PropertyValues } from 'lit'
import {
  ApiError,
  attestationCount,
  attestationPage,
  completedRuleSets,
  deployments,
  getAttestation,
  newestByExecutionPoint,
  pointInTimeReport,
  readRegistryPages,
  repositoryPolicy,
  registeredRules,
  type PointSummary,
  monitoringHistory,
  repositoryOverview,
  repositoryReleases,
  writeMonitoring,
  type CompletedRuleSet,
  type MonitoringEvent,
  type PointInTimeReport,
  type RegisteredRule,
  type RepositoryPolicy,
  type Deployment,
  type HookCoverageReport,
  type ReleaseSummary,
  type ReleaseVerdict,
  type RepositoryOverviewEntry,
  type RequiredSet,
  type Summary,
} from '../api/client'
import type { CommitVerdict } from '../api/commit-verdict'
import { githubRepositoryUrl, ownershipFileUrl } from '../commit-link'
import '../components/pb-badge'
import '../components/pb-breadcrumb'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-fact-strip'
import type { Fact } from '../components/pb-fact-strip'
import '../components/pb-icon'
import '../components/pb-next-steps'
import '../components/pb-section-nav'
import '../components/pb-widget'
import {
  completedRuleSetChips,
  ruleSetListStyles,
} from '../components/pb-rule-set-summary'
import { disclosureStyles } from '../styles/controls'
import { dialogStyles } from '../styles/dialog'
import { type DialogProblem, fieldProblem, formDialog } from '../form-dialog'
import { repositoryState, repositoryStateLabels } from '../repository-state'
import '../components/pb-relative-time'
import '../components/pb-time'
import {
  monitoringExplanations,
  upcomingChangeHint,
} from '../repository-health'
import { KeyedRead } from '../keyed-read'
import { keptOlder } from '../older-events'
import { scoped } from '../scope'
import {
  emptyParts,
  shownRows,
  TileArrangement,
  tileRow,
  tileStyles,
} from '../tile-layout'
import { OpenLists } from '../open-lists'
import { chosenDay, dayForm, dayFormStyles, pastDays } from './day-form'
import { CockpitView } from './cockpit-view'
import { addressedRepository } from './repository-address'
import { asideEntry, asideMark } from './repositories-aside'
import { repositoryDeploymentTable } from './deployment-table'
import { evidencePath } from './evidence-address'
import { releaseHistoryTable } from './release-history-table'
import {
  anyFailing,
  appliesThrough,
  judgedOn,
  nothingRequired,
  outdatedSets,
  readSetVersions,
  requirementsTable,
  setKey,
  upcomingCount,
  withoutPolicy,
  type SetVersions,
} from './repository-policy'
import {
  latestCommitFact,
  latestCommitVerdict,
} from './repository-latest-commit'
import {
  localChecksFact,
  localChecksLink,
  localCoverageKey,
  readLocalCoverage,
} from './repository-local-checks'
import { repositoryVerdict } from './repository-verdict'
import { dayRequirements, dayVerdictSection } from './repository-day'
import {
  historyTimeline,
  readHistory,
  type HistoryReads,
} from './repository-history'
import '../components/pb-as-of'
import '../components/pb-error-state'
import '../components/pb-period-control'
import { defaultPeriod, type PeriodDays, periodRange } from '../period'
import { dispatchAddressChange } from '../components/filter-state'
import { currentDay } from '../time-zone'
import { type VisibleRepositories, visibleRepositories } from './policy-source'
import { repositoryPath, routePatterns } from './router'
import { statementPath } from './statement-scope'
import {
  checkpoints,
  checkTiles,
  daySectionItems,
  latestRuns,
  localRuleTable,
  part,
  sectionItems,
  allOf,
} from './repository-sections'
import type { SectionLink } from '../components/pb-section'
import { repositoryPoliciesLink } from './policy-link'
import { countLabel } from './report-format'
import {
  historyPageSize,
  monitoringHistoryTable,
} from './repository-monitoring-history'

type Monitoring = RepositoryOverviewEntry['monitoring']

/** The monitoring of a repository in the words of the cockpit. */
const monitoringWords = {
  full: 'Full',
  lenient: 'Lenient',
  ignored: 'Ignored',
} satisfies Record<Monitoring, string>

const monitoringModes = [
  ['full', monitoringWords.full, monitoringExplanations.full],
  ['lenient', monitoringWords.lenient, monitoringExplanations.lenient],
  ['ignored', monitoringWords.ignored, monitoringExplanations.ignored],
] as const satisfies readonly (readonly [Monitoring, string, string])[]

const reasonField = 'monitoring-reason'
const reasonMissing = 'Enter a reason that says why this mode applies.'
const failures: Partial<Record<ApiError['code'], string>> = {
  invalid_monitoring:
    'The ledger rejected this setting. Check the reason and try again.',
  repository_not_found: 'The ledger knows no such repository.',
  forbidden:
    'The change was refused. Only administrators of this repository can change its monitoring.',
}

interface MonitoringDraft {
  mode: Monitoring
  note: string
}

interface RepositoryRecords {
  /** The canonical name the address resolves to. */
  repository: string
  entry: RepositoryOverviewEntry | undefined
  /** The deleted or unverified repository, which the overview holds only on request (REQ-0094). */
  aside: RepositoryOverviewEntry | undefined
  policiesLink: SectionLink | undefined
  visible: VisibleRepositories
  releases: ReleaseSummary[]
  deployments: Deployment[]
  completedSets: CompletedRuleSet[]
  policy: RepositoryPolicy
  /** The policies bound today with the classes that select the repository. */
  policies: PointInTimeReport['policies']
  localRules: RegisteredRule[]
  points: PointSummary[]
  recent: Summary[]
  /** One more than a page, so that an older page is known to exist. */
  history: MonitoringEvent[]
  /** What was recorded for the past day of the address; absent for today. */
  day: PointInTimeReport | undefined
}

/** The history section's own read, so that a failure leaves the rest of the page. */
/** What the address names: one repository, several on different hosts, or none. */
type RepositoryData =
  | ({ kind: 'repository' } & RepositoryRecords)
  | { kind: 'ambiguous'; candidates: string[] }
  | { kind: 'unknown' }

/** How the address of the run list covers every run it can show. */
const runListPeriod: PeriodDays = 400

export class RepositoryView extends CockpitView<RepositoryData> {
  static override properties = {
    organization: { attribute: false },
    name: { attribute: false },
    host: { attribute: false },
    period: { attribute: false },
    on: { attribute: false },
    dayProblem: { state: true },
    draft: { state: true },
    saving: { state: true },
    problem: { state: true },
    announcement: { state: true },
    older: { state: true },
    paging: { state: true },
    pagingError: { state: true },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    ruleSetListStyles,
    disclosureStyles,
    dialogStyles,
    dayFormStyles,
    tileStyles,
    css`
    @layer components {
      .canonical { margin: 0; overflow-wrap: anywhere; }
      .sections {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-4);
        margin-block-start: var(--space-4);
      }
      .sections > section {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-4);
        min-inline-size: 0;
      }
      .sections > section > :is(p, h2) { margin: 0; }
      .sections > section:has(> h2:focus-visible) {
        outline: var(--focus-ring);
        outline-offset: var(--focus-offset);
      }
      pb-widget > :is(p, ul) { margin: 0; }
      .passed-sets { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
      .passed-sets > p { margin: 0; }
      .headline {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: var(--space-2) var(--space-3);
      }
      .headline > #facts { margin: 0; margin-inline-start: auto; }
      .verdict {
        display: grid;
        margin-block-start: var(--space-3);
        gap: var(--space-3);
        min-inline-size: 0;
      }
      .verdict > p { margin: 0; }
      .verdict > #monitoring-status:empty { display: none; }
      pb-section-nav { margin-block-start: var(--space-3); }
      .see-all { margin: 0; }
      form:not(.as-of-form) { display: grid; gap: var(--space-3); max-inline-size: var(--measure-prose); }
      .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
      fieldset { display: grid; gap: var(--space-2); margin: 0; padding: 0; min-inline-size: 0; }
      .mode { display: flex; gap: var(--space-2); align-items: baseline; }
      .mode small { display: block; }
      .field { display: grid; gap: var(--space-1); }
      textarea { inline-size: 100%; min-block-size: calc(3 * var(--target-min-size)); }
    }
  `,
  ]

  protected override readonly refreshable = true

  /** An open dialog or a page of older changes keeps the automatic refresh waiting. */
  protected override get reading() {
    return this.paging || this.saving || this.dialog?.open === true
  }

  declare organization: string
  declare name: string
  declare host: string | undefined
  declare period: PeriodDays
  /** The past day the page shows; absent for today. */
  declare on: string | undefined
  declare private dayProblem: string | undefined
  private readonly historyReads = new KeyedRead<HistoryReads>(this)
  /** The local checks' own read, so that a failure leaves the rest of the page. */
  private readonly localChecks = new KeyedRead<HookCoverageReport>(this)
  private readonly latestCommit = new KeyedRead<CommitVerdict>(this)
  private readonly deploymentVerdicts = new KeyedRead<
    ReadonlyMap<string, ReleaseVerdict>
  >(this)
  private readonly releaseVerdicts = new KeyedRead<
    ReadonlyMap<string, ReleaseVerdict>
  >(this)
  /** The number of runs the run list holds, read only where the page shows a part of them. */
  private readonly runCount = new KeyedRead<number>(this)
  /** The log address of the latest CI run, read only where a rule in it did not pass. */
  private readonly ciLog = new KeyedRead<string | null>(this)
  private readonly arrangement = new TileArrangement()
  private readonly lists = new OpenLists(this)
  /** The registered versions of the sets used in a version too old, for the links to their changes. */
  private readonly setVersions = new KeyedRead<SetVersions>(this)
  declare draft: MonitoringDraft | undefined
  declare saving: boolean
  declare problem: DialogProblem | undefined
  /** The status message after a saved change. */
  declare announcement: string | undefined
  /** The first monitoring events of the last read, which the older ones follow. */
  private newest: readonly MonitoringEvent[] = []
  declare private older: MonitoringEvent[] | undefined
  declare private paging: boolean
  declare private pagingError: boolean
  private pageRequest: AbortController | undefined

  constructor() {
    super()
    this.saving = false
    this.paging = false
    this.pagingError = false
    this.period = defaultPeriod
  }

  override disconnectedCallback() {
    this.pageRequest?.abort()
    super.disconnectedCallback()
  }

  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    if (this.repository !== undefined) {
      this.followHistory(this.repository)
    }
  }

  private followHistory(repository: string) {
    const { period } = this
    const today = currentDay()
    this.historyReads.follow(
      JSON.stringify([repository, period, today]),
      (signal) => readHistory(repository, period, today, signal),
    )
  }

  /**
   * The query of this page with a changed period or day; the router adds the scope.
   * A period of `undefined` leaves it to the default, which for a past day reaches back to it.
   */
  private address(change: {
    period?: PeriodDays | undefined
    on?: string | undefined
  }) {
    const period = 'period' in change ? change.period : this.period
    const on = 'on' in change ? change.on : this.on
    const query = new URLSearchParams()
    if (this.host !== undefined) {
      query.set('host', this.host)
    }
    // With a past day the default period depends on the day, so a chosen period is always written.
    if (period !== undefined && (period !== defaultPeriod || on)) {
      query.set('period', String(period))
    }
    if (on) {
      query.set('on', on)
    }
    return query.size > 0 ? `?${query}` : ''
  }

  private changeAddress(search: string) {
    dispatchAddressChange(this, search)
  }

  private readonly choosePeriod = (event: Event) => {
    this.changeAddress(
      this.address({ period: (event as CustomEvent<PeriodDays>).detail }),
    )
  }

  private readonly showDay = (event: SubmitEvent) => {
    const chosen = chosenDay(event)
    this.dayProblem = chosen.problem
    if (chosen.problem) {
      void this.updateComplete.then(() => chosen.field.focus())
      return
    }
    this.changeAddress(this.address({ on: chosen.day, period: undefined }))
  }

  /** The canonical name of the page's repository, once the address resolved to one. */
  private repository: string | undefined

  protected override heading() {
    return this.name
  }

  protected override breadcrumb() {
    const organization = `${routePatterns.repositories}?${new URLSearchParams({ org: this.organization })}`
    const today = `${window.location.pathname}${this.address({ on: undefined, period: undefined })}`
    return html`${
      this.on
        ? html`<pb-as-of .day=${this.on} .today=${today}></pb-as-of>`
        : nothing
    }<pb-breadcrumb .crumbs=${[
      { label: 'Repositories', href: routePatterns.repositories },
      { label: this.organization, href: organization },
      { label: this.name },
    ]}></pb-breadcrumb>`
  }

  protected override async read(signal: AbortSignal): Promise<RepositoryData> {
    const overview = await repositoryOverview(signal, {
      includeArchived: true,
    })
    const addressed = addressedRepository(
      overview.repositories,
      this.organization,
      this.name,
      this.host,
    )
    if (addressed.kind !== 'repository') {
      return addressed
    }
    const { repository } = addressed
    this.repository = repository
    this.followHistory(repository)
    this.followApart(
      repository,
      overview.repositories.find((entry) => entry.repository === repository),
    )
    const records = await this.records(
      repository,
      overview.repositories,
      signal,
    )
    this.followSetVersions(records.policy.sets)
    this.followRecords(records)
    return { kind: 'repository', ...records }
  }

  /** Reads what stands apart from the page where it shows it: today, and not for an archived repository. */
  private followApart(
    repository: string,
    entry: RepositoryOverviewEntry | undefined,
  ) {
    const shown = this.on === undefined && !entry?.archived
    this.localChecks.follow(
      shown ? localCoverageKey(repository) : undefined,
      (signal) => readLocalCoverage(repository, signal),
    )
    const head = shown ? entry?.head?.commit : undefined
    this.latestCommit.follow(
      // A newer run of the repository reads the verdict again.
      head
        ? JSON.stringify([
            repository,
            head,
            entry?.last_evidence_at,
            currentDay(),
          ])
        : undefined,
      (signal) => latestCommitVerdict(repository, head ?? '', signal),
    )
  }

  private followSetVersions(sets: readonly RequiredSet[]) {
    const outdated = outdatedSets(sets)
    this.setVersions.follow(
      outdated.length > 0
        ? JSON.stringify(outdated.map(({ set }) => setKey(set)))
        : undefined,
      (signal) => readSetVersions(outdated, signal),
    )
  }

  /** Reads what explains or counts the records of the page, apart from the page itself. */
  private followRecords({
    repository,
    entry,
    policy,
    recent,
    releases,
    deployments: current,
  }: RepositoryRecords) {
    const versions = releases.slice(0, shownRows).map(({ version }) => version)
    this.releaseVerdicts.follow(
      versions.length > 0
        ? JSON.stringify([repository, versions, entry?.last_evidence_at])
        : undefined,
      async (signal) => {
        const judged = await repositoryReleases(repository, shownRows, signal, {
          verdict: true,
        })
        return new Map(
          judged.flatMap(({ version, verdict }) =>
            verdict ? [[version, verdict] as const] : [],
          ),
        )
      },
    )
    this.deploymentVerdicts.follow(
      current.length > 0
        ? JSON.stringify([repository, current.map(({ id }) => id)])
        : undefined,
      async (signal) => {
        const judged = await deployments(signal, repository, { verdict: true })
        return new Map(
          judged.flatMap(({ id, verdict }) =>
            verdict ? [[id, verdict] as const] : [],
          ),
        )
      },
    )
    this.runCount.follow(
      recent.length > shownRows
        ? JSON.stringify([repository, recent[0]?.id, currentDay()])
        : undefined,
      async (signal) => {
        const range = periodRange(runListPeriod, currentDay())
        const { total } = await attestationCount(
          { repository, ...range },
          signal,
        )
        return total
      },
    )
    const check = anyFailing(policy) ? policy.latest_check?.id : undefined
    this.ciLog.follow(check, async (signal) => {
      const { ci_run_url } = await getAttestation(check ?? '', signal)
      return ci_run_url ?? null
    })
  }

  private async records(
    repository: string,
    entries: RepositoryOverviewEntry[],
    signal: AbortSignal,
  ): Promise<RepositoryRecords> {
    // A past day shows nothing of today: the records of today are not read for it.
    const past = this.on
    const today = <T>(read: () => Promise<T>, none: T) =>
      past === undefined ? read() : Promise.resolve(none)
    const own = entries.find((candidate) => candidate.repository === repository)
    const [
      aside,
      recorded,
      points,
      recent,
      current,
      completed,
      registered,
      policy,
      bound,
      history,
      day,
    ] = await Promise.all([
      own === undefined
        ? today(() => asideEntry(repository, signal), undefined)
        : undefined,
      today(() => repositoryReleases(repository, shownRows + 1, signal), []),
      today(() => newestByExecutionPoint(repository, signal), []),
      today(
        () => attestationPage({ limit: shownRows + 1, repository }, signal),
        [],
      ),
      today(() => deployments(signal, repository), []),
      today(() => completedRuleSets(signal), []),
      today(() => readRegistryPages(registeredRules, signal), []),
      today(() => repositoryPolicy(repository, signal), {
        sets: [],
        latest_check: null,
      }),
      today(() => pointInTimeReport(repository, currentDay(), signal), {
        repositories: 0,
        history: false,
        status: null,
        monitoring: null,
        policies: [],
        sets: [],
      }),
      monitoringHistory(repository, historyPageSize + 1, signal),
      past === undefined
        ? undefined
        : pointInTimeReport(repository, past, signal),
    ])
    if (!signal.aborted) {
      const events = history.slice(0, historyPageSize)
      this.older = keptOlder(events, this.newest, this.older)
      this.newest = events
      this.pagingError = false
    }
    return {
      repository,
      entry: own,
      aside,
      policiesLink: repositoryPoliciesLink(
        entries,
        repository,
        own?.platform ?? null,
      ),
      visible: visibleRepositories(entries),
      releases: recorded,
      deployments: current,
      recent,
      points,
      localRules: registered.filter(
        (rule) =>
          rule.source === repository &&
          !rule.archived &&
          (rule.rule_sets ?? []).length === 0,
      ),
      completedSets:
        completed.find((entry) => entry.repository === repository)?.sets ?? [],
      policy,
      policies: bound.policies,
      history,
      day,
    }
  }

  protected override headingExtra(found?: RepositoryData) {
    if (found?.kind !== 'repository') {
      return nothing
    }
    const data = found
    const { repository } = data
    const url = githubRepositoryUrl(repository)
    const ownershipUrl = ownershipFileUrl(
      repository,
      data.entry?.head?.branch,
      data.entry?.ownership_file,
    )
    const past = data.day !== undefined
    return html`${
      !past && data.entry?.archived
        ? html`<pb-badge tone="neutral">Archived</pb-badge>`
        : nothing
    }
      <p class="canonical muted">${
        url
          ? html`<a href=${url} target="_blank" rel="noopener noreferrer">${repository}
              <pb-icon name="external-link"></pb-icon><span class="assistive">(opens in a new tab)</span></a>`
          : repository
      }${
        ownershipUrl
          ? html` <a class="ownership" href=${ownershipUrl} target="_blank" rel="noopener noreferrer"
              aria-label="CODEOWNERS file on GitHub (opens in a new tab)">CODEOWNERS
              <pb-icon name="external-link"></pb-icon></a>`
          : nothing
      }</p>
      ${!past && data.entry && !data.entry.archived ? this.facts(data.entry) : nothing}`
  }

  private verdictPart(data: RepositoryRecords) {
    if (data.entry) {
      return this.verdict(data.entry, data)
    }
    const mark = data.aside && asideMark(data.aside)
    return html`<section class="verdict" aria-label="State"><p id="verdict">${
      mark
        ? html`${mark.badge} ${mark.note}`
        : 'The repository list does not hold this repository, so it has no state.'
    }</p></section>`
  }

  private unresolved(found: Exclude<RepositoryData, { kind: 'repository' }>) {
    if (found.kind === 'unknown') {
      return html`<p class="unresolved">The ledger knows no repository ${this.organization}/${this.name}, or you cannot see it.</p>`
    }
    return html`<section class="unresolved" aria-labelledby="candidates-heading">
      <h2 id="candidates-heading">Repositories named ${this.organization}/${this.name}</h2>
      <p>More than one code host holds a repository of this name. Choose one.</p>
      <ul>${found.candidates.map(
        (candidate) =>
          html`<li><a data-route href=${scoped(repositoryPath(candidate, true))}>${candidate}</a></li>`,
      )}</ul>
    </section>`
  }

  protected override content(found?: RepositoryData) {
    if (!found) {
      return html``
    }
    if (found.kind !== 'repository') {
      return this.unresolved(found)
    }
    const data = found
    if (data.day) {
      return this.pastDay(data, data.day)
    }
    return html`${this.verdictPart(data)}<pb-section-nav .items=${sectionItems(data)}></pb-section-nav><div class="sections">
        <section id="requirements" aria-labelledby="requirements-heading">
          <h2 id="requirements-heading" class="assistive" tabindex="-1">Requirements</h2>
          ${this.requirements(data)}
        </section>
      ${this.historySection(data)}
      ${this.checksSection(data)}
      ${this.deliverySection(data)}
    </div>`
  }

  private strip(data: RepositoryRecords) {
    const { repository, entry, policy, releases } = data
    const head = entry?.head?.commit
    const local = localChecksFact(this.localChecks.state)
    const latest =
      head &&
      latestCommitFact(repository, head, this.latestCommit.state, releases)
    const items: Fact[] = [
      { term: 'Applies through', description: appliesThrough(data) },
      {
        term: 'Judged on',
        description: judgedOn(repository, policy.latest_check ?? null),
      },
      ...(local
        ? [{ term: 'Local runs before the push', description: local }]
        : []),
      ...(latest
        ? [{ term: 'Latest commit, if released', description: latest }]
        : []),
    ]
    return html`<pb-fact-strip id="basis" .items=${items}></pb-fact-strip>`
  }

  private requirements(data: RepositoryRecords) {
    const { policiesLink: link } = data
    if (nothingRequired(data.policy)) {
      const reason = withoutPolicy(data)
        ? 'No policy applies to this repository.'
        : 'No requirement is in force or announced.'
      return html`<p class="muted">${reason}${
        link
          ? html` <a data-route href=${scoped(link.href)}>${link.label}</a>`
          : nothing
      }</p>`
    }
    const versions = this.setVersions.state
    const log = this.ciLog.state
    return html`<pb-widget heading="Requirements" heading-level="3" .link=${link}>${requirementsTable(
      {
        ...data,
        versions: versions.kind === 'loaded' ? versions.value : undefined,
        ciLog: log.kind === 'loaded' ? log.value : undefined,
      },
      this.lists.rowsOf('upcoming', upcomingCount(data.policy)),
      this.lists.button(
        'upcoming',
        upcomingCount(data.policy),
        'upcoming requirements',
      ),
    )}</pb-widget>`
  }

  private checkpointPart(data: RepositoryRecords, widths?: readonly number[]) {
    const { repository, points, completedSets } = data
    return part(
      'by-checkpoint',
      'Latest run per checkpoint',
      html`${checkpoints(points, this.lists.rowsOf('checkpoints', points.length), widths)}${this.lists.button(
        'checkpoints',
        points.length,
        'checkpoints and variants',
      )}${
        completedSets.length > 0
          ? html`<div class="passed-sets"><p>Rule Sets passed in full in the latest CI run:</p>
              ${completedRuleSetChips(completedSets, 'row')}</div>`
          : html`<p class="muted">No Rule Set passed in full in the latest CI run.</p>`
      }`,
      this.localChecksLink(repository),
    )
  }

  private localChecksLink(repository: string) {
    return this.localChecks.state.kind === 'idle'
      ? undefined
      : localChecksLink(repository)
  }

  private ownRulesPart(
    rules: readonly RegisteredRule[],
    widths?: readonly number[],
  ) {
    return part(
      'rules-of-its-own',
      'Rules of its own',
      html`${localRuleTable(rules.slice(0, this.lists.rowsOf('own-rules', rules.length)), widths)}${this.lists.button(
        'own-rules',
        rules.length,
        'rules',
      )}`,
    )
  }

  private runsPart(data: RepositoryRecords) {
    const { repository, recent } = data
    const count = this.runCount.state
    return part(
      'latest-runs',
      'Latest runs',
      html`${latestRuns(recent)}<p class="muted">Only CI runs count for requirements.</p>`,
      recent.length > shownRows
        ? allOf(
            count.kind === 'loaded'
              ? `All ${countLabel(count.value, 'run', 'runs')}`
              : 'All runs',
            `/evidence?period=${runListPeriod}`,
            repository,
          )
        : undefined,
    )
  }

  private checksSection(data: RepositoryRecords) {
    const { repository, points, recent, localRules } = data
    const tiles = checkTiles(points, localRules)
    const shared = this.arrangement.shareRow(
      `checks ${repository}`,
      tiles.checkpoints,
      tiles.ownRules,
    )
    const empty = [
      ...(points.length === 0 && recent.length > 0 ? ['checkpoint runs'] : []),
      ...(recent.length === 0 ? ['runs'] : []),
      ...(localRules.length === 0 ? ['rules of its own'] : []),
    ]
    const link = points.length === 0 && this.localChecksLink(repository)
    return html`<section id="checks" aria-labelledby="checks-heading">
      <h2 id="checks-heading" class="assistive" tabindex="-1">Checks</h2>
      ${
        shared
          ? tileRow(
              this.checkpointPart(data, tiles.checkpointWidths),
              this.ownRulesPart(localRules, tiles.ruleWidths),
            )
          : nothing
      }
      ${!shared && points.length > 0 ? this.checkpointPart(data) : nothing}
      ${recent.length > 0 ? this.runsPart(data) : nothing}
      ${!shared && localRules.length > 0 ? this.ownRulesPart(localRules) : nothing}
      ${
        empty.length > 0
          ? html`<p class="muted empty-parts">${emptyParts(empty)}${
              link
                ? html` <a data-route href=${scoped(link.href)}>${link.label}</a>`
                : nothing
            }</p>`
          : nothing
      }
    </section>`
  }

  /** Releases and Deployments need more than half the width for their columns, so neither shares a row. */
  private deliverySection(data: RepositoryRecords) {
    const { repository, releases, deployments: current } = data
    const empty = [
      ...(releases.length === 0 ? ['releases'] : []),
      ...(current.length === 0 ? ['deployments'] : []),
    ]
    return html`<section id="delivery" aria-labelledby="delivery-heading">
      <h2 id="delivery-heading" class="assistive" tabindex="-1">Delivery</h2>
      ${
        releases.length > 0
          ? part(
              'releases',
              'Releases',
              releaseHistoryTable(
                releases.slice(0, shownRows),
                this.releaseVerdicts.state,
              ),
              releases.length > shownRows
                ? allOf('All releases', evidencePath('releases'), repository)
                : undefined,
            )
          : nothing
      }
      ${
        current.length > 0
          ? part(
              'deployments',
              'Deployments',
              repositoryDeploymentTable(
                current,
                shownRows,
                this.deploymentVerdicts.state,
              ),
              current.length > shownRows
                ? allOf(
                    `All ${countLabel(current.length, 'deployment', 'deployments')}`,
                    evidencePath('deployments'),
                    repository,
                  )
                : undefined,
            )
          : nothing
      }
      ${empty.length > 0 ? html`<p class="muted empty-parts">${emptyParts(empty)}</p>` : nothing}
    </section>`
  }

  private pastDay(data: RepositoryRecords, day: PointInTimeReport) {
    if (day.repositories === 0) {
      return html`<p class="unresolved">The ledger knows no repository ${this.organization}/${this.name}, or you cannot see it.</p>`
    }
    const navigation = html`<pb-section-nav .items=${daySectionItems(day)}></pb-section-nav>`
    if (!day.history) {
      return html`${dayVerdictSection(day)}${navigation}<div class="sections">${this.historySection(data)}</div>`
    }
    return html`${dayVerdictSection(day)}${navigation}<div class="sections">
        <section id="requirements" aria-labelledby="requirements-heading">
          <h2 id="requirements-heading" class="assistive" tabindex="-1">Requirements</h2>
          <pb-widget heading="Requirements on that day" heading-level="3">${dayRequirements(data.repository, day, data.visible)}</pb-widget>
        </section>
      ${this.historySection(data)}
    </div>`
  }

  /** The history reads on its own, so an address naming it opens there once that read ended. */
  protected override fragmentReady(fragment: string) {
    return (
      fragment !== 'history' ||
      ['loaded', 'failed'].includes(this.historyReads.state.kind)
    )
  }

  private historySection(data: RepositoryRecords) {
    const { state } = this.historyReads
    const reads = state.kind === 'loaded' ? state.value : undefined
    return html`<section id="history" aria-label="History">
      <pb-widget heading="History" .link=${{
        href: statementPath({ repository: data.repository }),
        label: 'Statement for a period',
      }}>
        <div class="history-controls">
          <pb-period-control .value=${this.period} @period-select=${this.choosePeriod}></pb-period-control>
          ${dayForm(
            pastDays(reads?.compliance.recorded_since, currentDay()),
            this.on,
            this.dayProblem,
            this.showDay,
          )}
        </div>
        ${
          state.kind === 'loading'
            ? html`<p role="status">Loading the history…</p>`
            : nothing
        }${
          state.kind === 'failed'
            ? html`<pb-error-state heading="History unavailable"
                message="Cockpit could not load the history of this repository." retryable ?outage=${state.outage}
                @retry=${this.historyReads.retry}></pb-error-state>`
            : nothing
        }${reads ? historyTimeline(reads, this.on, data.policy.sets, data.repository) : nothing}
        ${this.monitoringHistory(data.history)}
      </pb-widget>
    </section>`
  }

  private monitoringHistory(first: MonitoringEvent[]) {
    const events = [...first.slice(0, historyPageSize), ...(this.older ?? [])]
    const last = this.older ? this.older.at(-1) : first[historyPageSize - 1]
    const more = this.older ? this.hasMore : first.length > historyPageSize
    if (events.length === 0) {
      return nothing
    }
    return html`<details id="monitoring-history"><summary>${
      more
        ? `${events.length} or more monitoring changes`
        : countLabel(events.length, 'monitoring change', 'monitoring changes')
    }</summary>${monitoringHistoryTable(events)}${
      more && last
        ? html`<p class="see-all"><button type="button" ?disabled=${this.paging}
          @click=${() => this.loadOlder(last.id)}>Load older changes</button></p>`
        : nothing
    }${
      this.pagingError
        ? html`<p role="alert">Older changes could not be loaded. Try again.</p>`
        : nothing
    }</details>`
  }

  private hasMore = false

  private async loadOlder(before: string) {
    const { repository } = this
    if (this.pageRequest || repository === undefined) {
      return
    }
    const request = new AbortController()
    this.pageRequest = request
    this.paging = true
    this.pagingError = false
    try {
      const page = await monitoringHistory(
        repository,
        historyPageSize + 1,
        request.signal,
        before,
      )
      this.hasMore = page.length > historyPageSize
      this.older = [...(this.older ?? []), ...page.slice(0, historyPageSize)]
    } catch {
      if (!request.signal.aborted) {
        this.pagingError = true
      }
    } finally {
      this.paging = false
      this.pageRequest = undefined
    }
  }

  private neverSetUp(entry: RepositoryOverviewEntry | undefined) {
    return entry !== undefined && repositoryState(entry)?.reason === 'never'
  }

  private verdict(entry: RepositoryOverviewEntry, data: RepositoryRecords) {
    return html`
      <section class="verdict" aria-labelledby="verdict-heading">
        <h2 id="verdict-heading" class="assistive">State</h2>
        <p id="verdict">${repositoryVerdict(entry, data.policy.sets, !withoutPolicy(data))}</p>
        ${this.strip(data)}
        ${
          this.neverSetUp(entry)
            ? html`<pb-next-steps .policies=${data.policiesLink?.href}></pb-next-steps>`
            : nothing
        }
        <p id="monitoring-status" role="status">${this.announcement ?? nothing}</p>
        ${entry.viewer_administers && !entry.archived ? this.monitoringDialog(entry) : nothing}
      </section>
    `
  }

  private facts(entry: RepositoryOverviewEntry) {
    const now = new Date()
    const setBy = entry.monitoring_set_by_name ?? entry.monitoring_set_by
    const detail =
      entry.monitoring === 'full'
        ? nothing
        : html`: ${entry.monitoring_note ?? ''}${
            setBy
              ? html`. Set by ${setBy}${
                  entry.monitoring_set_at
                    ? html` <pb-time .value=${entry.monitoring_set_at}></pb-time>`
                    : nothing
                }`
              : nothing
          }`
    const hint = upcomingChangeHint(entry, now)
    return html`<p id="facts">Monitoring: ${monitoringWords[entry.monitoring]}${detail}.${
      hint ? html` At risk: ${hint}` : nothing
    }${
      entry.viewer_administers
        ? html` <button type="button" id="change-monitoring" aria-haspopup="dialog"
            @click=${this.openDialog}>Change monitoring</button>`
        : ' Only administrators can change it.'
    }</p>`
  }

  private values(entry: RepositoryOverviewEntry): MonitoringDraft {
    return (
      this.draft ?? {
        mode: entry.monitoring,
        note: entry.monitoring_note ?? '',
      }
    )
  }

  private get dialog() {
    return this.renderRoot.querySelector<HTMLDialogElement>(
      '#monitoring-dialog',
    )
  }

  private focusChangeButton() {
    this.renderRoot.querySelector<HTMLElement>('#change-monitoring')?.focus()
  }

  private readonly openDialog = () => {
    this.draft = undefined
    this.problem = undefined
    this.announcement = undefined
    this.dialog?.showModal()
  }

  private readonly dialogClosed = () => {
    this.draft = undefined
    this.problem = undefined
    this.focusChangeButton()
  }

  /** The state the repository will have once the chosen mode is saved. */
  private resultingState(
    entry: RepositoryOverviewEntry,
    draft: MonitoringDraft,
  ) {
    const result = repositoryState({
      ...entry,
      monitoring: draft.mode,
      monitoring_note: draft.mode === 'full' ? null : draft.note.trim() || null,
    })
    if (!result) {
      return nothing
    }
    const label = repositoryStateLabels[result.state]
    return html`<p id="monitoring-result">After saving, the state is ${label}${
      result.sentence ? `: ${result.sentence}` : ''
    }.</p>`
  }

  private monitoringDialog(entry: RepositoryOverviewEntry) {
    const draft = this.values(entry)
    const { mode, note } = draft
    const reason = fieldProblem(this.problem, reasonField)
    const content = html`<fieldset>
        <legend>Monitoring</legend>
        ${monitoringModes.map(
          ([value, label, consequence]) => html`
          <div class="mode">
            <input type="radio" name="mode" id=${`mode-${value}`} .value=${value}
              .checked=${mode === value} ?autofocus=${entry.monitoring === value}
              aria-describedby=${`mode-${value}-consequence`}
              @change=${() => {
                this.draft = { ...this.values(entry), mode: value }
              }}>
            <label for=${`mode-${value}`}>${label}<small id=${`mode-${value}-consequence`}
              class="muted">${consequence}</small></label>
          </div>`,
        )}
      </fieldset>
      ${
        mode === 'full'
          ? nothing
          : html`<div class="field">
        <label for=${reasonField}>Reason (required)</label>
        <textarea id=${reasonField} name="reason" maxlength="1000"
          .value=${note} required
          aria-invalid=${reason.invalid}
          aria-describedby=${reason.describedBy ?? nothing}
          @input=${(event: InputEvent) => {
            this.draft = {
              ...this.values(entry),
              note: (event.target as HTMLTextAreaElement).value,
            }
            if (this.problem?.field === reasonField) {
              this.problem = undefined
            }
          }}></textarea>
        ${reason.message}
      </div>`
      }
      ${this.resultingState(entry, draft)}`
    return formDialog({
      id: 'monitoring-dialog',
      title: 'Change monitoring',
      submitLabel: 'Save monitoring',
      saving: this.saving,
      problem: this.problem,
      content,
      submit: (event) => void this.submit(event, entry),
      closed: this.dialogClosed,
    })
  }

  private async submit(event: SubmitEvent, entry: RepositoryOverviewEntry) {
    event.preventDefault()
    const { mode, note } = this.values(entry)
    if (mode !== 'full' && note.trim() === '') {
      this.problem = { message: reasonMissing, field: reasonField }
      await this.updateComplete
      this.renderRoot.querySelector<HTMLElement>(`#${reasonField}`)?.focus()
      return
    }
    this.saving = true
    this.problem = undefined
    try {
      const { repository } = entry
      await writeMonitoring(
        mode === 'full' ? { repository } : { repository, mode, note },
        new AbortController().signal,
      )
      this.dialog?.close()
      // A refresh that began before the change was saved would bring the old state back.
      this.dispose()
      await this.load(true, true)
      this.announcement = `Monitoring is now ${monitoringWords[mode]}.`
      await this.updateComplete
      this.focusChangeButton()
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined
      this.problem = {
        message:
          (code && failures[code]) ??
          'The change could not be saved. Try again.',
      }
    } finally {
      this.saving = false
    }
  }
}

customElements.define('pb-repository', RepositoryView)
