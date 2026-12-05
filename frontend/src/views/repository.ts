import { css, html, nothing, type CSSResult } from 'lit'
import {
  ApiError,
  attestationPage,
  completedRuleSets,
  deployments,
  latestAttestations,
  type LatestSummary,
  releases,
  repositoryOverview,
  writeMonitoring,
  type CompletedRuleSet,
  type Deployment,
  type ReleaseSummary,
  type RepositoryOverviewEntry,
  type Summary,
} from '../api/client'
import { githubRepositoryUrl } from '../commit-link'
import '../components/pb-badge'
import '../components/pb-commit-link'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-icon'
import '../components/pb-key-value'
import type { KeyValueItem } from '../components/pb-key-value'
import {
  completedRuleSetChips,
  ruleSetListStyles,
} from '../components/pb-rule-set-summary'
import { shortName } from '../components/pb-short-name'
import '../components/pb-status-pill'
import '../components/pb-relative-time'
import '../components/pb-time'
import {
  healthStatuses,
  repositoryHealth,
  stateLabels,
} from '../repository-health'
import { CockpitView } from './cockpit-view'
import {
  compareEvidence,
  deploymentTableStyles,
  repositoryDeploymentTable,
  targetLabel,
} from './deployment-table'
import { releaseTable } from './releases'
import {
  attestationCommit,
  executionPointsLabel,
  reportedSender,
  senderLabel,
} from '../reported-attestation'

const historyLimit = 100
const attestationColumns = [
  { label: 'Execution points', part: 'execution-points' },
  { label: senderLabel, mode: 'content' },
  { label: 'Reported', mode: 'content' },
  { label: 'Commit', mode: 'content' },
  { label: 'Overall', mode: 'content' },
] as const satisfies readonly DataTableColumn[]

type AttestationRow = ReturnType<typeof attestationRow>
const latestColumns: DataTableColumn<AttestationRow>[] = [
  {
    ...attestationColumns[0],
    compare: (a, b) => a.cells[0].localeCompare(b.cells[0]),
  },
  {
    ...attestationColumns[1],
    compare: (a, b) => a.cells[1].localeCompare(b.cells[1]),
  },
  {
    ...attestationColumns[2],
    compare: (a, b) =>
      Date.parse(a.summary.received_at) - Date.parse(b.summary.received_at),
  },
  {
    ...attestationColumns[3],
    compare: (a, b) =>
      (a.summary.commit ?? '').localeCompare(b.summary.commit ?? ''),
  },
  {
    ...attestationColumns[4],
    compare: (a, b) => a.summary.overall.localeCompare(b.summary.overall),
  },
]

type Monitoring = RepositoryOverviewEntry['monitoring']

const monitoringModes = [
  ['full', 'Full', 'Every check and evidence rule applies.'],
  ['lenient', 'Lenient', 'A head without direct evidence is no finding.'],
  ['ignored', 'Ignored', 'The repository appears in no dashboard finding.'],
] as const satisfies readonly (readonly [Monitoring, string, string])[]

const monitoringLabels = Object.fromEntries(
  monitoringModes.map(([mode, label]) => [mode, label]),
) as Record<Monitoring, string>

const noteMissing = 'Enter a note that says why this mode applies.'
const failures: Partial<Record<ApiError['code'], string>> = {
  invalid_monitoring:
    'The ledger rejected this setting. Check the note and try again.',
  repository_not_found: 'The ledger knows no such repository.',
  forbidden: 'Cockpit refused the change. Reload the page and try again.',
}

interface MonitoringDraft {
  mode: Monitoring
  note: string
}

interface RepositoryData {
  entry: RepositoryOverviewEntry | undefined
  releases: ReleaseSummary[]
  deployments: Deployment[]
  completedSets: CompletedRuleSet[]
  heads: LatestSummary[]
  recent: Summary[]
}

function attestationRow(summary: Summary) {
  const commit = attestationCommit(summary)
  return {
    key: summary.id,
    summary,
    cells: [
      executionPointsLabel(summary),
      reportedSender(summary),
      html`<pb-relative-time .href=${`/attestations/${encodeURIComponent(summary.id)}`}
        .value=${summary.received_at}></pb-relative-time>`,
      commit
        ? html`<pb-commit-link .repository=${summary.repository} .commit=${commit}></pb-commit-link>`
        : '',
      html`<pb-status-pill .status=${summary.overall}></pb-status-pill>`,
    ] as const,
  }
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
    deploymentTableStyles,
    ruleSetListStyles,
    css`
    @layer components {
      .canonical {
        margin-block: var(--space-2) 0;
        overflow-wrap: anywhere;
      }
      section { margin-block-start: var(--space-6); }
      h2 { margin-block: 0 var(--space-2); }
      pb-data-table::part(execution-points) { min-inline-size: 10ch; }
      pb-data-table + pb-data-table { margin-block-start: var(--space-4); }
      form { display: grid; gap: var(--space-3); max-inline-size: var(--measure-prose); margin-block-start: var(--space-4); }
      fieldset { display: grid; gap: var(--space-2); margin: 0; padding: 0; min-inline-size: 0; }
      .mode { display: flex; gap: var(--space-2); align-items: baseline; }
      .mode small { display: block; }
      .field { display: grid; gap: var(--space-1); }
      textarea { inline-size: 100%; min-block-size: calc(3 * var(--target-min-size)); }
      button[type='submit'] { justify-self: start; }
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
    const [recorded, latest, recent, current, completed, overview] =
      await Promise.all([
        releases(repository, signal),
        latestAttestations(signal),
        attestationPage({ limit: historyLimit, repository }, signal),
        deployments(signal, repository),
        completedRuleSets(signal),
        repositoryOverview(signal, { includeArchived: true }),
      ])
    current.sort(
      (a, b) =>
        compareEvidence(a, b) ||
        targetLabel(a.target).localeCompare(targetLabel(b.target)),
    )
    return {
      entry: overview.repositories.find(
        (entry) => entry.repository === repository,
      ),
      releases: recorded,
      deployments: current,
      recent,
      heads: latest.filter((summary) => summary.repository === repository),
      completedSets:
        completed.find((entry) => entry.repository === repository)?.sets ?? [],
    }
  }

  protected override headingExtra(data?: RepositoryData) {
    return data?.entry?.archived
      ? html`<pb-badge tone="neutral">Archived</pb-badge>`
      : nothing
  }

  protected override content(data?: RepositoryData) {
    const url = githubRepositoryUrl(this.repository)
    return html`
      <p class="canonical muted">${
        url
          ? html`<a href=${url} target="_blank" rel="noopener noreferrer">${this.repository}
              <pb-icon name="external-link"></pb-icon><span class="assistive">(opens in a new tab)</span></a>`
          : this.repository
      }</p>
      ${data?.entry ? this.monitoring(data.entry) : nothing}
      <section aria-labelledby="completed-rule-sets">
        <h2 id="completed-rule-sets">Completed Rule Sets</h2>
        ${data ? this.ruleSets(data.completedSets) : nothing}
      </section>
      <section aria-labelledby="releases">
        <h2 id="releases">Releases</h2>
        <p><a data-route href="/releases">All releases</a></p>
        ${data ? releaseTable(data.releases, 'Release history') : nothing}
      </section>
      <section aria-labelledby="deployments">
        <h2 id="deployments">Deployments</h2>
        <p><a data-route href="/deployments">All deployments</a></p>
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
    const monitored = entry.monitoring !== 'full'
    const setBy = entry.monitoring_set_by_name ?? entry.monitoring_set_by
    const items: KeyValueItem[] = [
      {
        term: 'Status',
        description: html`<pb-status-pill .status=${status.outcome}></pb-status-pill> ${stateLabels[entry.state]}`,
      },
      { term: 'Mode', description: monitoringLabels[entry.monitoring] },
    ]
    if (monitored) {
      items.push({ term: 'Note', description: entry.monitoring_note ?? '' })
      if (setBy) {
        items.push({
          term: 'Set by',
          description: html`${setBy}${
            entry.monitoring_set_at
              ? html` · <pb-time .value=${entry.monitoring_set_at}></pb-time>`
              : nothing
          }`,
        })
      }
    }
    return html`
      <section aria-labelledby="monitoring">
        <h2 id="monitoring">Monitoring</h2>
        <pb-key-value .items=${items}></pb-key-value>
        ${this.monitoringForm(entry)}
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

  private monitoringForm(entry: RepositoryOverviewEntry) {
    const { mode, note } = this.values(entry)
    const invalid = this.outcome?.kind === 'invalid'
    return html`
      <form novalidate @submit=${(event: SubmitEvent) => this.submit(event, entry)}>
        <fieldset>
          <legend>Monitoring mode</legend>
          ${monitoringModes.map(
            ([value, label, hint]) => html`
            <div class="mode">
              <input type="radio" name="mode" id=${`mode-${value}`} .value=${value}
                .checked=${mode === value}
                @change=${() => {
                  this.draft = { ...this.values(entry), mode: value }
                }}>
              <label for=${`mode-${value}`}>${label}<small class="muted">${hint}</small></label>
            </div>`,
          )}
        </fieldset>
        <div class="field">
          <label for="monitoring-note">Note${
            mode === 'full' ? ' (cleared when Full is saved)' : ' (required)'
          }</label>
          <textarea id="monitoring-note" name="note" maxlength="1000"
            .value=${note} ?required=${mode !== 'full'} ?disabled=${mode === 'full'}
            aria-invalid=${invalid ? 'true' : 'false'}
            aria-describedby=${invalid ? 'monitoring-outcome' : nothing}
            @input=${(event: InputEvent) => {
              this.draft = {
                ...this.values(entry),
                note: (event.target as HTMLTextAreaElement).value,
              }
            }}></textarea>
        </div>
        <button type="submit" ?disabled=${this.saving}>Save monitoring</button>
        ${
          this.outcome
            ? html`<p id="monitoring-outcome" role=${this.outcome.kind === 'saved' ? 'status' : 'alert'}>${this.outcome.message}</p>`
            : nothing
        }
      </form>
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
      this.draft = undefined
      this.outcome = { kind: 'saved', message: 'Monitoring saved.' }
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
      : html`<p>No completed Rule Sets.</p>`
  }

  private currentDeployments(entries: Deployment[]) {
    return entries.length > 0
      ? repositoryDeploymentTable(entries)
      : html`
      <pb-empty-state heading="No deployments"
        message="No deployments have been recorded for this repository."></pb-empty-state>`
  }

  private attestations({ heads, recent }: RepositoryData) {
    if (heads.length === 0 && recent.length === 0) {
      return html`<pb-empty-state heading="No attestations"
        message="No attestations have been reported for this repository."></pb-empty-state>`
    }
    const latestRows = heads.map(attestationRow)
    const recentRows = recent.map(attestationRow)
    return html`
      ${
        latestRows.length > 0
          ? html`<pb-data-table label="Latest by execution-point combination"
        .columns=${latestColumns} .rows=${latestRows} row-header-column="0"></pb-data-table>`
          : nothing
      }
      ${
        recentRows.length > 0
          ? html`<pb-data-table label="Recent attestations"
        .columns=${attestationColumns} .rows=${recentRows}></pb-data-table>`
          : nothing
      }
    `
  }
}

customElements.define('pb-repository', RepositoryView)
