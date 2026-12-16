import { css, html, nothing, type CSSResult } from 'lit'
import {
  ApiError,
  attestationPage,
  completedRuleSets,
  deployments,
  newestByExecutionPoint,
  readRegistryPages,
  repositoryPolicy,
  registeredRules,
  type PointSummary,
  repositoryOverview,
  repositoryReleases,
  writeMonitoring,
  type CompletedRuleSet,
  type RegisteredRule,
  type RequiredSet,
  type Deployment,
  type ReleaseSummary,
  type RepositoryOverviewEntry,
  type Summary,
} from '../api/client'
import { githubRepositoryUrl } from '../commit-link'
import '../components/pb-badge'
import '../components/pb-commit-link'
import type {
  DataTableColumn,
  DataTableGroup,
} from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-icon'
import {
  completedRuleSetChips,
  ruleSetListStyles,
} from '../components/pb-rule-set-summary'
import { shortName } from '../components/pb-short-name'
import { iconControlStyles } from '../styles/controls'
import { dialogStyles } from '../styles/dialog'
import '../components/pb-status-pill'
import { keepTogether } from '../line-breaks'
import '../components/pb-relative-time'
import '../components/pb-time'
import '../components/pb-fact-chip'
import {
  healthExplanation,
  policyChipDetail,
  policyChipIcons,
  policyChipLabels,
  policyChipValue,
  healthStatuses,
  monitoringExplanations,
  monitoringIcons,
  monitoringLabels,
  repositoryHealth,
  isException,
  suppressedFinding,
  stateExplanations,
  stateIcons,
  stateLabels,
} from '../repository-health'
import { CockpitView } from './cockpit-view'
import {
  compareEvidence,
  evidenceStatus,
  repositoryDeploymentTable,
  targetLabel,
} from './deployment-table'
import { releaseTable } from './releases'
import { policySection } from './repository-policy'
import type { SectionLink } from '../components/pb-section'
import { repositoryPoliciesLink } from './policy-link'
import { localRuleColumns, localRuleRow } from './rule-columns'
import {
  attestationCommit,
  contextLabel,
  executionPointLabel,
  reportedExecutionPoint,
  reportedSender,
  senderLabel,
} from '../reported-attestation'

const visibleRows = 10
const attestationColumns = [
  { label: 'Reported', share: 14 },
  { label: 'Commit', share: 12 },
  { label: 'Overall', share: 10 },
  { label: executionPointLabel, share: 22, overflow: 'wrap' },
  { label: senderLabel, share: 22 },
  { label: contextLabel, share: 20 },
] as const satisfies readonly DataTableColumn[]

type AttestationRow = ReturnType<typeof attestationRow>
const recentColumns: DataTableColumn<AttestationRow>[] = [
  {
    ...attestationColumns[0],
    compare: (a, b) =>
      Date.parse(a.summary.received_at) - Date.parse(b.summary.received_at),
  },
  {
    ...attestationColumns[1],
    compare: (a, b) =>
      (a.summary.commit ?? '').localeCompare(b.summary.commit ?? ''),
  },
  {
    ...attestationColumns[2],
    compare: (a, b) => a.summary.overall.localeCompare(b.summary.overall),
  },
  {
    ...attestationColumns[3],
    compare: (a, b) => a.cells[3].localeCompare(b.cells[3]),
  },
  {
    ...attestationColumns[4],
    compare: (a, b) => a.cells[4].localeCompare(b.cells[4]),
  },
  {
    ...attestationColumns[5],
    compare: (a, b) => a.cells[5].localeCompare(b.cells[5]),
  },
]

const lifecycle = ['pre-commit', 'pre-push', 'check']
const noContext = 'No context'

type PointRow = ReturnType<typeof pointRow>
const byText = (index: 0 | 4) => (a: PointRow, b: PointRow) =>
  a.cells[index].localeCompare(b.cells[index])
const pointColumns: DataTableColumn<PointRow>[] = [
  { label: contextLabel, share: 24, compare: byText(0) },
  {
    label: 'Reported',
    share: 16,
    compare: (a, b) =>
      Date.parse(a.summary.received_at) - Date.parse(b.summary.received_at),
  },
  {
    label: 'Commit',
    share: 14,
    compare: (a, b) =>
      (attestationCommit(a.summary) ?? '').localeCompare(
        attestationCommit(b.summary) ?? '',
      ),
  },
  {
    label: 'Overall',
    share: 14,
    compare: (a, b) => a.summary.overall.localeCompare(b.summary.overall),
  },
  { label: senderLabel, share: 32, compare: byText(4) },
]

type Monitoring = RepositoryOverviewEntry['monitoring']

const monitoringModes = [
  ['full', monitoringLabels.full, monitoringExplanations.full],
  ['lenient', monitoringLabels.lenient, monitoringExplanations.lenient],
  ['ignored', monitoringLabels.ignored, monitoringExplanations.ignored],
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

interface RepositoryData {
  entry: RepositoryOverviewEntry | undefined
  policiesLink: SectionLink | undefined
  releases: ReleaseSummary[]
  deployments: Deployment[]
  completedSets: CompletedRuleSet[]
  policy: RequiredSet[]
  localRules: RegisteredRule[]
  points: PointSummary[]
  recent: Summary[]
}

function attestationRow(summary: Summary) {
  return {
    key: summary.id,
    summary,
    cells: [
      reportedTime(summary),
      commitCell(summary),
      html`<pb-status-pill .status=${summary.overall}></pb-status-pill>`,
      reportedExecutionPoint(summary),
      reportedSender(summary),
      summary.context ?? '',
    ] as const,
  }
}

function reportedTime(summary: Summary) {
  return html`<pb-relative-time .href=${`/attestations/${encodeURIComponent(summary.id)}`}
    .value=${summary.received_at}></pb-relative-time>`
}

function commitCell(summary: Summary) {
  const commit = attestationCommit(summary)
  return commit
    ? html`<pb-commit-link .repository=${summary.repository} .commit=${commit}></pb-commit-link>`
    : ''
}

function pointRow(summary: PointSummary) {
  return {
    key: JSON.stringify([
      summary.execution_point ?? null,
      summary.context ?? null,
    ]),
    summary,
    cells: [
      summary.context ?? noContext,
      reportedTime(summary),
      commitCell(summary),
      html`<pb-status-pill .status=${summary.overall}></pb-status-pill>`,
      reportedSender(summary),
    ] as const,
  }
}

function lifecycleRank(point: string | undefined) {
  if (point === undefined) {
    return lifecycle.length + 1
  }
  const rank = lifecycle.indexOf(point)
  return rank < 0 ? lifecycle.length : rank
}

function pointGroups(entries: PointSummary[]): DataTableGroup<PointRow>[] {
  const byPoint = new Map<string | undefined, PointSummary[]>()
  for (const entry of entries) {
    const runs = byPoint.get(entry.execution_point) ?? []
    byPoint.set(entry.execution_point, [...runs, entry])
  }
  return [...byPoint]
    .sort(
      ([a], [b]) =>
        lifecycleRank(a) - lifecycleRank(b) || (a ?? '').localeCompare(b ?? ''),
    )
    .map(([point, runs]) => {
      const newest = runs.reduce((left, right) =>
        Date.parse(right.received_at) > Date.parse(left.received_at)
          ? right
          : left,
      )
      return {
        key: point === undefined ? 'none' : `point:${point}`,
        heading: html`${point ?? 'No execution point'} · Last run
          <pb-relative-time .value=${newest.received_at}></pb-relative-time>`,
        rows: runs.map(pointRow),
      }
    })
}

function seeAll(label: string, path: string, repository: string) {
  const query = new URLSearchParams({ repository })
  return html`<p class="see-all"><a data-route href=${`${path}?${query}`}>${label}</a></p>`
}

function releaseHistory(entries: ReleaseSummary[], repository: string) {
  return entries.length > 0
    ? html`${releaseTable(entries.slice(0, visibleRows), 'Release history')}
      ${
        entries.length > visibleRows
          ? seeAll('See all releases', '/releases', repository)
          : nothing
      }`
    : html`<p class="muted">No releases have been recorded for this repository.</p>`
}

function localRuleTable(rules: RegisteredRule[]) {
  return rules.length > 0
    ? html`<pb-data-table label="Local rules" name="local-rules"
        .columns=${localRuleColumns} .rows=${rules.map(localRuleRow)}
        row-header-column="0"></pb-data-table>`
    : html`<p class="muted">This repository has no local rules.</p>`
}

function suppressedNote(entry: RepositoryOverviewEntry) {
  return html`<p id="suppressed-finding" class="note muted">${suppressedFinding(entry)} Note: ${entry.monitoring_note}</p>`
}

function monitoringNote(entry: RepositoryOverviewEntry) {
  const setBy = entry.monitoring_set_by_name ?? entry.monitoring_set_by
  return html`<p slot="detail" class="note muted">Note: ${entry.monitoring_note ?? ''}${
    setBy
      ? html` · Set by ${setBy}${
          entry.monitoring_set_at
            ? html` · <pb-time .value=${entry.monitoring_set_at}></pb-time>`
            : nothing
        }`
      : nothing
  }</p>`
}

export class RepositoryView extends CockpitView<RepositoryData> {
  static override properties = {
    repository: { attribute: false },
    draft: { state: true },
    saving: { state: true },
    outcome: { state: true },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    ruleSetListStyles,
    iconControlStyles,
    dialogStyles,
    css`
    @layer components {
      .canonical { margin: 0; overflow-wrap: anywhere; }
      section { margin-block-start: var(--space-6); }
      h2 { margin-block: 0 var(--space-2); }
      pb-data-table + pb-data-table { margin-block-start: var(--space-4); }
      .headline {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto auto;
        grid-template-areas: 'name badge edit' 'link link link' 'facts facts facts';
        align-items: center;
        align-content: start;
        gap: var(--space-2) var(--space-3);
      }
      .headline > h1 { grid-area: name; }
      .headline > pb-badge { grid-area: badge; justify-self: start; }
      .canonical { grid-area: link; }
      .edit { grid-area: edit; }
      .monitoring {
        grid-area: facts;
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
        min-inline-size: 0;
        margin-block-start: 0;
      }
      .monitoring [role='status'], .monitoring #suppressed-finding { flex-basis: 100%; margin: 0; }
      @media (min-width: 64rem) {
        .headline {
          grid-template-columns: fit-content(50%) auto minmax(0, 1fr) auto;
          grid-template-areas: 'name badge link edit' 'facts facts facts facts';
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

  declare repository: string
  declare draft: MonitoringDraft | undefined
  declare saving: boolean
  declare outcome:
    | { kind: 'saved' | 'invalid' | 'failed'; message: string }
    | undefined

  constructor() {
    super()
    this.saving = false
  }

  protected override heading() {
    return shortName(this.repository)
  }

  protected override async read(signal: AbortSignal): Promise<RepositoryData> {
    const { repository } = this
    const [
      recorded,
      points,
      recent,
      current,
      completed,
      overview,
      registered,
      policy,
    ] = await Promise.all([
      repositoryReleases(repository, visibleRows + 1, signal),
      newestByExecutionPoint(repository, signal),
      attestationPage({ limit: visibleRows + 1, repository }, signal),
      deployments(signal, repository),
      completedRuleSets(signal),
      repositoryOverview(signal, { includeArchived: true }),
      readRegistryPages(registeredRules, signal),
      repositoryPolicy(repository, signal),
    ])
    const own = overview.repositories.find(
      (candidate) => candidate.repository === repository,
    )
    current.sort(
      (a, b) =>
        compareEvidence(a, b) ||
        targetLabel(a.target).localeCompare(targetLabel(b.target)),
    )
    return {
      entry: own,
      policiesLink: repositoryPoliciesLink(
        overview.repositories,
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
      policy: policy.sets,
    }
  }

  protected override headingExtra(data?: RepositoryData) {
    const url = githubRepositoryUrl(this.repository)
    return html`${
      data?.entry?.archived
        ? html`<pb-badge tone="neutral">Archived</pb-badge>`
        : nothing
    }
      <p class="canonical muted">${
        url
          ? html`<a href=${url} target="_blank" rel="noopener noreferrer">${this.repository}
              <pb-icon name="external-link"></pb-icon><span class="assistive">(opens in a new tab)</span></a>`
          : this.repository
      }</p>
      ${
        data?.entry?.viewer_administers
          ? html`<button type="button" class="icon-control edit" aria-label="Edit monitoring"
          aria-haspopup="dialog" @click=${this.openDialog}><pb-icon name="edit"></pb-icon></button>`
          : nothing
      }
      ${data?.entry ? this.monitoring(data.entry) : nothing}`
  }

  protected override content(data?: RepositoryData) {
    return html`
      <section aria-labelledby="completed-rule-sets">
        <h2 id="completed-rule-sets">Completed Rule Sets</h2>
        ${data ? this.ruleSets(data.completedSets) : nothing}
      </section>
      <section aria-labelledby="policy">
        <h2 id="policy">Policy</h2>
        ${data ? policySection(data.policy, data.policiesLink) : nothing}
      </section>
      <section aria-labelledby="local-rules">
        <h2 id="local-rules">Local rules</h2>
        ${data ? localRuleTable(data.localRules) : nothing}
      </section>
      <section aria-labelledby="releases">
        <h2 id="releases">Releases</h2>
        ${data ? releaseHistory(data.releases, this.repository) : nothing}
      </section>
      <section aria-labelledby="deployments">
        <h2 id="deployments">Deployments</h2>
        ${data ? this.currentDeployments(data.deployments) : nothing}
      </section>
      <section aria-labelledby="attestations">
        <h2 id="attestations">Attestations</h2>
        ${data ? this.attestations(data) : nothing}
      </section>
    `
  }

  private monitoring(entry: RepositoryOverviewEntry) {
    const status = healthStatuses[repositoryHealth(entry)]
    const stateIcon = stateIcons[entry.state]
    const monitoringIcon = monitoringIcons[entry.monitoring]
    const now = new Date()
    const policy = policyChipValue(entry, now)
    const policyIcon = policyChipIcons[policy]
    const saved = this.outcome?.kind === 'saved'
    return html`
      <section class="monitoring" aria-labelledby="monitoring">
        <h2 id="monitoring" class="assistive">Monitoring</h2>
        <pb-fact-chip label="Health">
          <pb-status-pill .status=${status.outcome}></pb-status-pill>
          <p slot="detail">${healthExplanation(entry)}</p>
        </pb-fact-chip>
        <pb-fact-chip label="Evidence">
          ${stateIcon ? html`<pb-icon name=${stateIcon}></pb-icon>` : nothing}${stateLabels[entry.state]}
          <p slot="detail">${stateExplanations[entry.state]}</p>
        </pb-fact-chip>
        <pb-fact-chip label="Policy">
          ${policyIcon ? html`<pb-icon name=${policyIcon}></pb-icon>` : nothing}${policyChipLabels[policy]}
          <p slot="detail" id="policy-detail">${keepTogether(policyChipDetail(entry, now))}</p>
        </pb-fact-chip>
        <pb-fact-chip label="Monitoring">
          ${monitoringIcon ? html`<pb-icon name=${monitoringIcon}></pb-icon>` : nothing}${monitoringLabels[entry.monitoring]}
          <p slot="detail">${monitoringExplanations[entry.monitoring]}</p>
          ${entry.monitoring === 'full' ? nothing : monitoringNote(entry)}
        </pb-fact-chip>
        ${isException(entry) ? suppressedNote(entry) : nothing}
        ${saved ? html`<p id="monitoring-outcome" role="status">${this.outcome?.message}</p>` : nothing}
        ${entry.viewer_administers ? this.monitoringDialog(entry) : nothing}
      </section>
    `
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

  private ruleSets(sets: CompletedRuleSet[]) {
    return sets.length > 0
      ? completedRuleSetChips(sets, 'row')
      : html`<p class="muted">No completed Rule Sets.</p>`
  }

  private currentDeployments(entries: Deployment[]) {
    if (entries.length === 0) {
      return html`<p class="muted">No deployments have been recorded for this repository.</p>`
    }
    return html`${repositoryDeploymentTable(
      entries.slice(0, visibleRows),
      (entry) => evidenceStatus(entry) === 'PASS',
    )}
      ${
        entries.length > visibleRows
          ? seeAll('See all deployments', '/deployments', this.repository)
          : nothing
      }`
  }

  private attestations({ points, recent }: RepositoryData) {
    if (points.length === 0 && recent.length === 0) {
      return html`<p class="muted">No attestations have been reported for this repository.</p>`
    }
    return html`
      ${
        points.length > 0
          ? html`<pb-data-table label="Execution points"
        name="repository-execution-points"
        .columns=${pointColumns} .groups=${pointGroups(points)}
        row-header-column="0"></pb-data-table>`
          : nothing
      }
      ${
        recent.length > 0
          ? html`<pb-data-table label="Recent attestations"
        name="repository-attestations"
        .columns=${recentColumns}
        .rows=${recent.slice(0, visibleRows).map(attestationRow)}></pb-data-table>
        ${
          recent.length > visibleRows
            ? seeAll('See all attestations', '/attestations', this.repository)
            : nothing
        }`
          : nothing
      }
    `
  }
}

customElements.define('pb-repository', RepositoryView)
