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
  type ReleaseSummary,
  type RepositoryOverviewEntry,
  type Summary,
} from '../api/client'
import { githubRepositoryUrl, ownershipFileUrl } from '../commit-link'
import '../components/pb-badge'
import '../components/pb-breadcrumb'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-icon'
import {
  completedRuleSetChips,
  ruleSetListStyles,
} from '../components/pb-rule-set-summary'
import { disclosureStyles, iconControlStyles } from '../styles/controls'
import { dialogStyles } from '../styles/dialog'
import '../components/pb-relative-time'
import '../components/pb-time'
import { anchorOf } from '../glossary'
import {
  compareText,
  monitoringExplanations,
  upcomingChangeHint,
} from '../repository-health'
import { scoped } from '../scope'
import { CockpitView } from './cockpit-view'
import {
  compareEvidence,
  evidenceStatus,
  repositoryDeploymentTable,
  targetLabel,
} from './deployment-table'
import { releaseTable } from './releases'
import { requirementsSection, withoutPolicy } from './repository-policy'
import { repositoryVerdict } from './repository-verdict'
import { todayUtc } from './report-request'
import { repositoryPath, routePatterns } from './router'
import {
  checkpoints,
  latestRuns,
  part,
  seeAll,
  visibleRows,
} from './repository-sections'
import type { SectionLink } from '../components/pb-section'
import { repositoryPoliciesLink } from './policy-link'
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

const noteMissing = 'Enter a note that says why this mode applies.'
const failures: Partial<Record<ApiError['code'], string>> = {
  invalid_monitoring:
    'The ledger rejected this setting. Check the note and try again.',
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
}

/** What the address names: one repository, several on different hosts, or none. */
type RepositoryData =
  | ({ kind: 'repository' } & RepositoryRecords)
  | { kind: 'ambiguous'; candidates: string[] }
  | { kind: 'unknown' }

function releaseHistory(entries: ReleaseSummary[], repository: string) {
  return entries.length > 0
    ? html`${releaseTable(entries.slice(0, visibleRows), 'Release history')}
      ${
        entries.length > visibleRows
          ? seeAll('All releases of this repository', '/releases', repository)
          : nothing
      }`
    : undefined
}

function localRuleTable(rules: RegisteredRule[]) {
  return rules.length > 0
    ? html`<pb-data-table label="Local rules" name="local-rules" hide-caption
        .columns=${localRuleColumns} .rows=${rules.map(localRuleRow)}
        row-header-column="0"></pb-data-table>`
    : undefined
}

/** The repositories of the overview that the organization and name of the address name, on any host. */
function candidatesOf(
  entries: readonly RepositoryOverviewEntry[],
  organization: string,
  name: string,
) {
  const wanted = `/${organization}/${name}`.toLowerCase()
  return entries
    .map(({ repository }) => repository)
    .filter(
      (repository) =>
        repository.toLowerCase().endsWith(wanted) &&
        repository.split('/').length === 3,
    )
    .sort(compareText)
}

export class RepositoryView extends CockpitView<RepositoryData> {
  static override properties = {
    organization: { attribute: false },
    name: { attribute: false },
    host: { attribute: false },
    draft: { state: true },
    saving: { state: true },
    outcome: { state: true },
    older: { state: true },
    paging: { state: true },
    pagingError: { state: true },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    ruleSetListStyles,
    iconControlStyles,
    disclosureStyles,
    dialogStyles,
    css`
    @layer components {
      .canonical { margin: 0; overflow-wrap: anywhere; }
      .sections {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-6);
        margin-block-start: var(--space-6);
      }
      .sections > section, .part { display: grid; gap: var(--space-3); min-inline-size: 0; }
      .sections > section > :is(p, h2), .part > :is(p, h3) { margin: 0; }
      .sections > section > .part { margin-block-start: var(--space-3); }
      .headline {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto auto;
        grid-template-areas: 'name badge edit' 'link link link';
        align-items: center;
        align-content: start;
        gap: var(--space-2) var(--space-3);
      }
      .headline > h1 { grid-area: name; }
      .headline > pb-badge { grid-area: badge; justify-self: start; }
      .canonical { grid-area: link; }
      .edit { grid-area: edit; }
      .verdict {
        display: grid;
        margin-block-start: var(--space-3);
        gap: var(--space-2);
        min-inline-size: 0;
        max-inline-size: var(--measure-prose);
      }
      .verdict > p { margin: 0; }
      #requirements > h3 { margin-block-start: var(--space-3); }
      @media (min-width: 64rem) {
        .headline {
          grid-template-columns: fit-content(50%) auto minmax(0, 1fr) auto;
          grid-template-areas: 'name badge link edit';
          align-items: baseline;
        }
        .edit { align-self: center; }
      }
      .see-all { margin-block-start: var(--space-2); }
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
  declare draft: MonitoringDraft | undefined
  declare saving: boolean
  declare outcome:
    | { kind: 'saved' | 'invalid' | 'failed'; message: string }
    | undefined
  declare private older: MonitoringEvent[] | undefined
  declare private paging: boolean
  declare private pagingError: boolean
  private pageRequest: AbortController | undefined

  constructor() {
    super()
    this.saving = false
    this.paging = false
    this.pagingError = false
  }

  override disconnectedCallback() {
    this.pageRequest?.abort()
    super.disconnectedCallback()
  }

  /** The canonical name of the page's repository, once the address resolved to one. */
  private repository: string | undefined

  protected override heading() {
    return this.name
  }

  protected override breadcrumb() {
    const organization = `${routePatterns.repositories}?${new URLSearchParams({ org: this.organization })}`
    return html`<pb-breadcrumb .crumbs=${[
      { label: 'Repositories', href: routePatterns.repositories },
      { label: this.organization, href: organization },
      { label: this.name },
    ]}></pb-breadcrumb>`
  }

  protected override async read(signal: AbortSignal): Promise<RepositoryData> {
    const overview = await repositoryOverview(signal, {
      includeArchived: true,
    })
    const candidates = candidatesOf(
      overview.repositories,
      this.organization,
      this.name,
    )
    const { host } = this
    const named =
      host === undefined
        ? candidates
        : candidates.filter(
            (candidate) =>
              candidate.split('/')[0]?.toLowerCase() === host.toLowerCase(),
          )
    if (named.length > 1) {
      return { kind: 'ambiguous', candidates: named }
    }
    // An address with its host names the repository in full, also one the repository list does not hold.
    const repository =
      named[0] ??
      (host === undefined
        ? undefined
        : `${host}/${this.organization}/${this.name}`)
    if (repository === undefined) {
      return { kind: 'unknown' }
    }
    this.repository = repository
    return {
      kind: 'repository',
      ...(await this.records(repository, overview.repositories, signal)),
    }
  }

  private async records(
    repository: string,
    entries: RepositoryOverviewEntry[],
    signal: AbortSignal,
  ): Promise<RepositoryRecords> {
    const [
      recorded,
      points,
      recent,
      current,
      completed,
      registered,
      policy,
      today,
      history,
    ] = await Promise.all([
      repositoryReleases(repository, visibleRows + 1, signal),
      newestByExecutionPoint(repository, signal),
      attestationPage({ limit: visibleRows + 1, repository }, signal),
      deployments(signal, repository),
      completedRuleSets(signal),
      readRegistryPages(registeredRules, signal),
      repositoryPolicy(repository, signal),
      pointInTimeReport(repository, todayUtc(), signal),
      monitoringHistory(repository, historyPageSize + 1, signal),
    ])
    if (!signal.aborted) {
      this.older = undefined
      this.pagingError = false
    }
    const own = entries.find((candidate) => candidate.repository === repository)
    current.sort(
      (a, b) =>
        compareEvidence(a, b) ||
        targetLabel(a.target).localeCompare(targetLabel(b.target)),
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
      policies: today.policies,
      history,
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
    return html`${
      data?.entry?.archived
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
      ${
        data?.entry?.viewer_administers
          ? html`<button type="button" class="icon-control edit" aria-label="Edit monitoring"
          aria-haspopup="dialog" @click=${this.openDialog}><pb-icon name="edit"></pb-icon></button>`
          : nothing
      }
`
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
    const { repository } = data
    return html`${this.verdictPart(data)}<div class="sections">
      <section id="requirements" aria-labelledby="requirements-heading">
        <h2 id="requirements-heading">Requirements</h2>
        ${requirementsSection(data)}
      </section>
      <section id="checks" aria-labelledby="checks-heading">
        <h2 id="checks-heading">Checks</h2>
        ${part(
          {
            id: 'by-checkpoint',
            heading: 'By checkpoint',
            empty: 'No checkpoint has reported a run yet.',
          },
          checkpoints(data.points),
        )}
        ${part(
          {
            id: 'latest-runs',
            heading: 'Latest runs',
            empty: 'No run reported yet.',
          },
          latestRuns(data.recent, repository),
        )}
        <p class="definition muted">A run is one reported execution of the rules for one
          commit at one checkpoint. Only CI runs count for a requirement.
          <a data-route href=${scoped(`${routePatterns.glossary}#${anchorOf('Run')}`)}>Glossary</a></p>
        ${part(
          {
            id: 'rule-sets-used',
            heading: 'Rule Sets used',
            empty: 'No Rule Set passed in full in the latest CI run.',
          },
          data.completedSets.length > 0
            ? html`<p>Passed in full in the latest CI run</p>${completedRuleSetChips(data.completedSets, 'row')}`
            : undefined,
        )}
        ${part(
          {
            id: 'rules-of-its-own',
            heading: 'Rules of its own',
            empty: 'This repository has no rules of its own.',
          },
          localRuleTable(data.localRules),
        )}
      </section>
      <section id="delivery" aria-labelledby="delivery-heading">
        <h2 id="delivery-heading">Delivery</h2>
        ${part(
          {
            id: 'releases',
            heading: 'Releases',
            empty: 'No release reported yet.',
          },
          releaseHistory(data.releases, repository),
        )}
        ${part(
          {
            id: 'deployments',
            heading: 'Deployments',
            empty: 'Nothing deployed yet.',
          },
          this.currentDeployments(data.deployments, repository),
        )}
      </section>
      ${this.monitoringHistory(data.history)}
    </div>`
  }

  private monitoringHistory(first: MonitoringEvent[]) {
    const events = [...first.slice(0, historyPageSize), ...(this.older ?? [])]
    const last = this.older ? this.older.at(-1) : first[historyPageSize - 1]
    const more = this.older ? this.hasMore : first.length > historyPageSize
    return html`<section id="monitoring-history" aria-labelledby="monitoring-history-heading">
      <h2 id="monitoring-history-heading">Monitoring history</h2>
      ${
        events.length > 0
          ? html`${monitoringHistoryTable(events)}${
              more && last
                ? html`<p class="see-all"><button type="button" ?disabled=${this.paging}
                  @click=${() => this.loadOlder(last.id)}>Load older changes</button></p>`
                : nothing
            }${
              this.pagingError
                ? html`<p role="alert">Older changes could not be loaded. Try again.</p>`
                : nothing
            }`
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

  private verdict(entry: RepositoryOverviewEntry, data: RepositoryRecords) {
    const saved = this.outcome?.kind === 'saved'
    return html`
      <section class="verdict" aria-labelledby="verdict-heading">
        <h2 id="verdict-heading" class="assistive">State</h2>
        <p id="verdict">${repositoryVerdict(entry, data.policy.sets, !withoutPolicy(data))}</p>
        ${entry.archived ? nothing : this.facts(entry)}
        <p class="definition muted">A requirement is a version of a Rule Set that a policy
          requires of this repository. The state, In order, To fix, Not checked or Exempt, follows
          from the requirements and the latest CI run.
          <a data-route href=${scoped(`${routePatterns.glossary}#${anchorOf('Requirements')}`)}>Glossary</a></p>
        ${saved ? html`<p id="monitoring-outcome" role="status">${this.outcome?.message}</p>` : nothing}
        ${entry.viewer_administers ? this.monitoringDialog(entry) : nothing}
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
    return this.renderRoot.querySelector('dialog')
  }

  private readonly openDialog = () => {
    this.draft = undefined
    this.outcome = undefined
    this.dialog?.showModal()
  }

  private readonly dialogClosed = () => {
    this.draft = undefined
    if (this.outcome?.kind !== 'saved') {
      this.outcome = undefined
    }
  }

  private monitoringDialog(entry: RepositoryOverviewEntry) {
    const { mode, note } = this.values(entry)
    const invalid = this.outcome?.kind === 'invalid'
    const failed = this.outcome && this.outcome.kind !== 'saved'
    return html`
      <dialog aria-labelledby="monitoring-title" @close=${this.dialogClosed}>
        <form novalidate @submit=${(event: SubmitEvent) => this.submit(event, entry)}>
          <h2 id="monitoring-title">Edit monitoring</h2>
          <fieldset>
            <legend>Monitoring</legend>
            ${monitoringModes.map(
              ([value, label, hint]) => html`
              <div class="mode">
                <input type="radio" name="mode" id=${`mode-${value}`} .value=${value}
                  .checked=${mode === value} ?autofocus=${entry.monitoring === value}
                  @change=${() => {
                    this.draft = { ...this.values(entry), mode: value }
                  }}>
                <label for=${`mode-${value}`}>${label}<small class="muted">${hint}</small></label>
              </div>`,
            )}
          </fieldset>
          ${
            mode === 'full'
              ? nothing
              : html`<div class="field">
            <label for="monitoring-note">Note (required)</label>
            <textarea id="monitoring-note" name="note" maxlength="1000"
              .value=${note} required
              aria-invalid=${invalid ? 'true' : 'false'}
              aria-describedby=${invalid ? 'monitoring-outcome' : nothing}
              @input=${(event: InputEvent) => {
                this.draft = {
                  ...this.values(entry),
                  note: (event.target as HTMLTextAreaElement).value,
                }
              }}></textarea>
          </div>`
          }
          ${
            failed
              ? html`<p id="monitoring-outcome" role="alert">${this.outcome?.message}</p>`
              : nothing
          }
          <div class="actions">
            <button type="submit" ?disabled=${this.saving}>Save monitoring</button>
            <button type="button" @click=${() => this.dialog?.close()}>Cancel</button>
          </div>
        </form>
      </dialog>
    `
  }

  private async submit(event: SubmitEvent, entry: RepositoryOverviewEntry) {
    event.preventDefault()
    const { mode, note } = this.values(entry)
    if (mode !== 'full' && note.trim() === '') {
      this.outcome = { kind: 'invalid', message: noteMissing }
      await this.updateComplete
      this.renderRoot.querySelector<HTMLElement>('#monitoring-note')?.focus()
      return
    }
    this.saving = true
    this.outcome = undefined
    try {
      const { repository } = entry
      await writeMonitoring(
        mode === 'full' ? { repository } : { repository, mode, note },
        new AbortController().signal,
      )
      this.outcome = { kind: 'saved', message: 'Monitoring saved.' }
      this.dialog?.close()
      await this.load(true)
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined
      this.outcome = {
        kind: code === 'invalid_monitoring' ? 'invalid' : 'failed',
        message:
          (code && failures[code]) ??
          'The change could not be saved. Try again.',
      }
    } finally {
      this.saving = false
    }
  }

  private currentDeployments(entries: Deployment[], repository: string) {
    if (entries.length === 0) {
      return
    }
    return html`${repositoryDeploymentTable(
      entries.slice(0, visibleRows),
      (entry) => evidenceStatus(entry) === 'PASS',
    )}
      ${
        entries.length > visibleRows
          ? seeAll(
              'All deployments of this repository',
              '/deployments',
              repository,
            )
          : nothing
      }`
  }
}

customElements.define('pb-repository', RepositoryView)
