import { css, html, nothing, type CSSResult } from 'lit'
import {
  ApiError,
  attestationPage,
  completedRuleSets,
  deployments,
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
import { anchorOf } from '../glossary'
import {
  monitoringExplanations,
  upcomingChangeHint,
} from '../repository-health'
import { KeyedRead } from '../keyed-read'
import { scoped } from '../scope'
import { chosenDay, dayForm, dayFormStyles, pastDays } from './day-form'
import { CockpitView } from './cockpit-view'
import { addressedRepository } from './repository-address'
import {
  compareEvidence,
  evidenceStatus,
  repositoryDeploymentTable,
  compareTargetNames,
} from './deployment-table'
import { evidencePath } from './evidence-address'
import { releaseHistoryTable } from './release-history-table'
import {
  outdatedSets,
  readSetVersions,
  requiredNowPart,
  setKey,
  requirementsBasis,
  upcomingPart,
  withoutPolicy,
  type SetVersions,
} from './repository-policy'
import {
  latestCommitLine,
  latestCommitVerdict,
} from './repository-latest-commit'
import {
  localChecksLine,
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
import { defaultPeriod, type PeriodDays } from '../period'
import { dispatchAddressChange } from '../components/filter-state'
import { todayUtc } from './calendar-period'
import { repositoryPath, routePatterns } from './router'
import { statementPath } from './statement-scope'
import {
  checkpoints,
  daySectionItems,
  latestRuns,
  part,
  sectionItems,
  allOf,
  visibleRows,
} from './repository-sections'
import type { SectionLink } from '../components/pb-section'
import { repositoryPoliciesLink } from './policy-link'
import { countLabel } from './report-format'
import { localRuleColumns, localRuleRow } from './rule-columns'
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
  policiesLink: SectionLink | undefined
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
type HistoryState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'loaded'; reads: HistoryReads }

/** What the address names: one repository, several on different hosts, or none. */
type RepositoryData =
  | ({ kind: 'repository' } & RepositoryRecords)
  | { kind: 'ambiguous'; candidates: string[] }
  | { kind: 'unknown' }

function releaseHistory(entries: ReleaseSummary[]) {
  return entries.length > 0
    ? releaseHistoryTable(entries.slice(0, visibleRows))
    : undefined
}

/** The link to the whole list, only where the page shows a part of it. */
function moreThanShown(
  entries: readonly unknown[],
  label: string,
  path: string,
  repository: string,
) {
  return entries.length > visibleRows
    ? allOf(label, path, repository)
    : undefined
}

function localRuleTable(rules: RegisteredRule[]) {
  return rules.length > 0
    ? html`<pb-data-table label="Local rules" name="local-rules" hide-caption
        .columns=${localRuleColumns} .rows=${rules.map(localRuleRow)}
        row-header-column="0"></pb-data-table>`
    : undefined
}

export class RepositoryView extends CockpitView<RepositoryData> {
  static override properties = {
    organization: { attribute: false },
    name: { attribute: false },
    host: { attribute: false },
    period: { attribute: false },
    on: { attribute: false },
    historyState: { state: true },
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
    css`
    @layer components {
      .canonical { margin: 0; overflow-wrap: anywhere; }
      .sections {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-4);
        margin-block-start: var(--space-4);
      }
      section.blocks, .block {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        align-items: start;
        gap: var(--space-4);
        min-inline-size: 0;
      }
      section.blocks > :is(p, h2) { margin: 0; }
      section.blocks:has(> h2:focus-visible) {
        outline: var(--focus-ring);
        outline-offset: var(--focus-offset);
      }
      pb-widget > :is(p, ul, h3) { margin: 0; }
      .history-body, .history-body > div {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        align-content: start;
        gap: var(--space-3);
        min-inline-size: 0;
      }
      .history-body > div > :is(p, ul, section) { margin: 0; }
      @media (min-width: 64rem) {
        section.blocks { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        section.blocks > :is(h2, p) { grid-column: 1 / -1; }
        #requirements { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
        /* Without an announced requirement, Required now takes the whole width. */
        #requirements:has(> #upcoming-heading > .muted) > pb-widget,
        #requirements > pb-widget:only-of-type {
          grid-column: 1 / -1;
        }
        #delivery { grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); }
        .history-body { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
        /* By checkpoint and the two rule blocks are stacked beside Latest runs. */
        #checks {
          grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
          grid-template-rows: repeat(3, auto) 1fr;
        }
        #checks > pb-widget { grid-column: 1; }
        #checks > #latest-runs { grid-column: 2; grid-row: 1 / span 4; }
      }
      #latest-commit { grid-column: 1 / -1; margin: 0; }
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
        gap: var(--space-2);
        min-inline-size: 0;
        max-inline-size: var(--measure-prose);
      }
      .verdict > p { margin: 0; }
      .verdict > #monitoring-status:empty { display: none; }
      pb-section-nav { margin-block-start: var(--space-3); }
      .as-of-form { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-2); }
      .see-all { margin: 0; }
      form { display: grid; gap: var(--space-3); max-inline-size: var(--measure-prose); }
      .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
      fieldset { display: grid; gap: var(--space-2); margin: 0; padding: 0; min-inline-size: 0; }
      .mode { display: flex; gap: var(--space-2); align-items: baseline; }
      .mode small { display: block; }
      .field { display: grid; gap: var(--space-1); }
      textarea { inline-size: 100%; min-block-size: calc(3 * var(--target-min-size)); }
    }
  `,
  ]

  declare organization: string
  declare name: string
  declare host: string | undefined
  declare period: PeriodDays
  /** The past day the page shows; absent for today. */
  declare on: string | undefined
  declare private historyState: HistoryState
  declare private dayProblem: string | undefined
  private historyRequest: AbortController | undefined
  /** The local checks' own read, so that a failure leaves the rest of the page. */
  private readonly localChecks = new KeyedRead<HookCoverageReport>(this)
  private readonly latestCommit = new KeyedRead<CommitVerdict>(this)
  /** The registered versions of the sets used in a version too old, for the links to their changes. */
  private readonly setVersions = new KeyedRead<SetVersions>(this)
  declare draft: MonitoringDraft | undefined
  declare saving: boolean
  declare problem: DialogProblem | undefined
  /** The status message after a saved change. */
  declare announcement: string | undefined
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
    this.historyState = { kind: 'loading' }
  }

  override disconnectedCallback() {
    this.pageRequest?.abort()
    this.historyRequest?.abort()
    super.disconnectedCallback()
  }

  protected override willUpdate(changed: Map<PropertyKey, unknown>) {
    if (
      changed.has('period') &&
      changed.get('period') !== undefined &&
      this.repository !== undefined
    ) {
      void this.loadHistory(this.repository)
    }
  }

  private async loadHistory(repository: string) {
    this.historyRequest?.abort()
    const request = new AbortController()
    this.historyRequest = request
    this.historyState = { kind: 'loading' }
    try {
      const reads = await readHistory(
        repository,
        this.period,
        todayUtc(),
        request.signal,
      )
      this.historyState = { kind: 'loaded', reads }
    } catch {
      if (!request.signal.aborted) {
        this.historyState = { kind: 'failed' }
      }
    }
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
    if (this.repository !== repository || this.historyState.kind === 'failed') {
      void this.loadHistory(repository)
    }
    this.repository = repository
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
            todayUtc(),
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

  private async records(
    repository: string,
    entries: RepositoryOverviewEntry[],
    signal: AbortSignal,
  ): Promise<RepositoryRecords> {
    // A past day shows nothing of today: the records of today are not read for it.
    const past = this.on
    const today = <T>(read: () => Promise<T>, none: T) =>
      past === undefined ? read() : Promise.resolve(none)
    const [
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
      today(() => repositoryReleases(repository, visibleRows + 1, signal), []),
      today(() => newestByExecutionPoint(repository, signal), []),
      today(
        () => attestationPage({ limit: visibleRows + 1, repository }, signal),
        [],
      ),
      today(() => deployments(signal, repository), []),
      today(() => completedRuleSets(signal), []),
      today(() => readRegistryPages(registeredRules, signal), []),
      today(() => repositoryPolicy(repository, signal), {
        sets: [],
        latest_check: null,
      }),
      today(() => pointInTimeReport(repository, todayUtc(), signal), {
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
      this.older = undefined
      this.pagingError = false
    }
    const own = entries.find((candidate) => candidate.repository === repository)
    current.sort(
      (a, b) => compareEvidence(a, b) || compareTargetNames(a.target, b.target),
    )
    return {
      repository,
      entry: own,
      policiesLink: repositoryPoliciesLink(
        entries,
        repository,
        own?.platform ?? null,
      ),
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
    return data.entry
      ? this.verdict(data.entry, data)
      : html`<section class="verdict" aria-label="State"><p id="verdict">The repository list
          does not hold this repository, so it has no state.</p></section>`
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
        <section class="blocks" id="requirements" aria-labelledby="requirements-heading">
          <h2 id="requirements-heading" class="assistive" tabindex="-1">Requirements</h2>
          ${this.requirementBlocks(data)}
        </section>
      ${this.historySection(data)}
      ${this.checksSection(data)}
      ${this.deliverySection(data)}
    </div>`
  }

  private requirementBlocks(data: RepositoryRecords) {
    if (withoutPolicy(data)) {
      return html`<pb-widget id="required-now-heading" heading="Required now" heading-level="3"
        .link=${data.policiesLink}><p class="muted">No policy applies to this repository.</p></pb-widget>`
    }
    const { state } = this.setVersions
    const linked = {
      ...data,
      versions: state.kind === 'loaded' ? state.value : undefined,
    }
    return html`<pb-widget id="required-now-heading" heading="Required now" heading-level="3"
        .link=${data.policiesLink}>${requirementsBasis(data)}${requiredNowPart(linked)}</pb-widget>
      <pb-widget id="upcoming-heading" heading="Upcoming requirements" heading-level="3">${upcomingPart(linked)}</pb-widget>`
  }

  /** Whether a section of a repository that was never set up holds nothing and says so once. */
  private nothingReported(
    data: RepositoryRecords,
    records: readonly unknown[],
  ) {
    return this.neverSetUp(data.entry) && records.every((record) => !record)
  }

  private emptySection(id: string, heading: string, extra: unknown = nothing) {
    return html`<section class="blocks" id=${id} aria-labelledby=${`${id}-heading`}>
      <h2 id=${`${id}-heading`} tabindex="-1">${heading}</h2>
      ${extra}
      <p class="muted">This repository reports nothing yet.</p>
    </section>`
  }

  private checksSection(data: RepositoryRecords) {
    const { repository } = data
    const local = this.localChecks.state
    const link = local.kind === 'idle' ? undefined : localChecksLink(repository)
    const points = checkpoints(data.points)
    const runs = latestRuns(data.recent)
    const used =
      data.completedSets.length > 0
        ? html`<p>Passed in full in the latest CI run</p>${completedRuleSetChips(data.completedSets, 'row')}`
        : undefined
    const own = localRuleTable(data.localRules)
    if (this.nothingReported(data, [points, runs, used, own])) {
      return this.emptySection(
        'checks',
        'Checks',
        localChecksLine(
          local,
          link &&
            html`<a data-route href=${scoped(link.href)}>${link.label}</a>`,
        ),
      )
    }
    return html`<section class="blocks" id="checks" aria-labelledby="checks-heading">
      <h2 id="checks-heading" class="assistive" tabindex="-1">Checks</h2>
      ${part(
        {
          id: 'by-checkpoint',
          heading: 'By checkpoint',
          empty: 'No checkpoint has reported a run yet.',
        },
        points,
        link,
        { lead: localChecksLine(local) },
      )}
      ${part(
        {
          id: 'latest-runs',
          heading: 'Latest runs',
          empty: 'No run reported yet.',
        },
        runs,
        moreThanShown(
          data.recent,
          'All runs',
          '/evidence?period=400',
          repository,
        ),
        {
          note: html`<p class="definition muted">A run is one reported execution of the rules for one
          commit at one checkpoint. Only CI runs count for a requirement.
          <a data-route href=${scoped(`${routePatterns.glossary}#${anchorOf('Run')}`)}>Glossary</a></p>`,
        },
      )}
      ${part(
        {
          id: 'rule-sets-used',
          heading: 'Rule Sets used',
          empty: 'No Rule Set passed in full in the latest CI run.',
        },
        used,
      )}
      ${part(
        {
          id: 'rules-of-its-own',
          heading: 'Rules of its own',
          empty: 'This repository has no rules of its own.',
        },
        own,
      )}
    </section>`
  }

  private deliverySection(data: RepositoryRecords) {
    const { repository } = data
    const releases = releaseHistory(data.releases)
    const current = this.currentDeployments(data.deployments)
    const head = data.entry?.head?.commit
    const latest = head
      ? latestCommitLine(
          repository,
          head,
          this.latestCommit.state,
          data.releases,
        )
      : nothing
    if (this.nothingReported(data, [releases, current])) {
      return this.emptySection('delivery', 'Delivery', latest)
    }
    return html`<section class="blocks" id="delivery" aria-labelledby="delivery-heading">
      <h2 id="delivery-heading" class="assistive" tabindex="-1">Delivery</h2>
      ${latest}
      ${part(
        {
          id: 'releases',
          heading: 'Releases',
          empty: 'No release reported yet.',
        },
        releases,
        moreThanShown(
          data.releases,
          'All releases',
          evidencePath('releases'),
          repository,
        ),
      )}
      ${part(
        {
          id: 'deployments',
          heading: 'Deployments',
          empty: 'Nothing deployed yet.',
        },
        current,
        moreThanShown(
          data.deployments,
          'All deployments of this repository',
          evidencePath('deployments'),
          repository,
        ),
      )}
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
        <section class="blocks" id="requirements" aria-labelledby="requirements-heading">
          <h2 id="requirements-heading" class="assistive" tabindex="-1">Requirements</h2>
          <pb-widget heading="Requirements on that day" heading-level="3">${dayRequirements(data.repository, day)}</pb-widget>
        </section>
      ${this.historySection(data)}
      <p id="today-only" class="muted">Checks and delivery are shown for today only.</p>
    </div>`
  }

  /** The history reads on its own, so an address naming it opens there once that read ended. */
  protected override fragmentReady(fragment: string) {
    return fragment !== 'history' || this.historyState.kind !== 'loading'
  }

  private historySection(data: RepositoryRecords) {
    const state = this.historyState
    const reads = state.kind === 'loaded' ? state.reads : undefined
    const drawn = reads
      ? historyTimeline(reads, this.on, data.policy.sets)
      : undefined
    return html`<section class="block" id="history" aria-label="History">
      <pb-widget heading="History" .link=${{
        href: statementPath({ repository: data.repository }),
        label: 'Export for a period',
      }}>
      <div class="history-body">
        <div>
          <pb-period-control .value=${this.period} @period-select=${this.choosePeriod}></pb-period-control>
          ${
            state.kind === 'loading'
              ? html`<p role="status">Loading the history…</p>`
              : nothing
          }${
            state.kind === 'failed'
              ? html`<pb-error-state heading="History unavailable"
                  message="Cockpit could not load the history of this repository." retryable
                  @retry=${this.retryHistory}></pb-error-state>`
              : nothing
          }${drawn?.timeline ?? nothing}
        </div>
        <div>
          ${drawn?.beside ?? nothing}
          ${dayForm(
            pastDays(reads?.compliance.recorded_since, todayUtc()),
            this.on,
            this.dayProblem,
            this.showDay,
          )}
        </div>
      </div>
      ${this.monitoringHistory(data.history)}
      </pb-widget>
    </section>`
  }

  private readonly retryHistory = () => {
    if (this.repository !== undefined) {
      void this.loadHistory(this.repository)
    }
  }

  private monitoringHistory(first: MonitoringEvent[]) {
    const events = [...first.slice(0, historyPageSize), ...(this.older ?? [])]
    const last = this.older ? this.older.at(-1) : first[historyPageSize - 1]
    const more = this.older ? this.hasMore : first.length > historyPageSize
    return html`<section class="part" id="monitoring-history" aria-labelledby="monitoring-history-heading">
      <h3 id="monitoring-history-heading">Monitoring changes</h3>
      ${
        events.length > 0
          ? html`<details><summary>Show ${
              more
                ? `${events.length} or more changes`
                : countLabel(events.length, 'change', 'changes')
            }, newest first</summary>${monitoringHistoryTable(events)}${
              more && last
                ? html`<p class="see-all"><button type="button" ?disabled=${this.paging}
                  @click=${() => this.loadOlder(last.id)}>Load older changes</button></p>`
                : nothing
            }${
              this.pagingError
                ? html`<p role="alert">Older changes could not be loaded. Try again.</p>`
                : nothing
            }</details>`
          : html`<p class="muted">No monitoring changes have been recorded for this repository.</p>`
      }
    </section>`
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
        <p class="definition muted">A requirement is a version of a Rule Set that a policy
          requires of this repository. The state, In order, To fix, Not checked or Exempt, follows
          from the requirements and the latest CI run.
          <a data-route href=${scoped(`${routePatterns.glossary}#${anchorOf('Requirements')}`)}>Glossary</a></p>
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
        : ' Only administrators of this repository can change it.'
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

  private currentDeployments(entries: Deployment[]) {
    return entries.length > 0
      ? repositoryDeploymentTable(
          entries.slice(0, visibleRows),
          (entry) => evidenceStatus(entry) === 'PASS',
        )
      : undefined
  }
}

customElements.define('pb-repository', RepositoryView)
