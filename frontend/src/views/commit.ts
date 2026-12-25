import { type CSSResult, css, html, nothing } from 'lit'
import {
  type CommitAttestation,
  type CommitPush,
  type Deployment,
  deployments,
  getCommitDetail,
  getCommitPushes,
  type ReleaseSummary,
  releases,
  repositoryOverview,
} from '../api/client'
import { type CommitVerdict, getCommitVerdict } from '../api/commit-verdict'
import { commitUrl } from '../commit-link'
import '../components/pb-breadcrumb'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-fact-strip'
import '../components/pb-icon'
import '../components/pb-option-group'
import { outcomeLabel } from '../components/pb-status-pill'
import '../components/pb-status-pill'
import '../components/pb-time'
import '../components/pb-widget'
import type { FilterChange } from '../components/filter-state'
import {
  repositoryReference,
  repositoryReferenceStyles,
} from '../components/repository-reference'
import { counted } from '../line-breaks'
import { reportedCheckpoints, reportedSender } from '../reported-attestation'
import { scoped } from '../scope'
import { CockpitView } from './cockpit-view'
import { matrixColumns, matrixRows } from './commit-matrix'
import { optional } from './optional-read'
import { commitPushes } from './commit-pushes'
import { releasedToday } from './commit-verdict'
import { runPath } from './evidence-address'
import { ciCheckpoint, repositoryCrumbs, targetNames } from './evidence-page'
import { releasePath } from './evidence-address'
import { remainingColumns } from './rule-numbers'
import { runResultColumns, runResultRow } from './run-results'
import { trustLine, trustLineStyles } from './trust-line'
import { unverifiedAdvice } from './unverified-advice'
import { type VisibleRepositories, visibleRepositories } from './policy-source'

/** The most runs the commit read returns, newest first. */
const runLimit = 100

interface Delivery {
  releases: ReleaseSummary[]
  deployments: Deployment[]
}

interface CommitEvidence {
  runs: CommitAttestation[]
  pushes: CommitPush[]
  /** Absent when the releases or deployments of the repository could not be read. */
  delivery: Delivery | undefined
  /** Absent when the verdict of the commit could not be read. */
  today: CommitVerdict | undefined
  visible: VisibleRepositories
}

const resultViews = [
  { value: 'run', label: 'By run' },
  { value: 'matrix', label: 'By rule and checkpoint' },
]

type RunRow = DataTableRow & { run: CommitAttestation }

/** A rule that did not run is no flaw of the run. */
const notPassed = (run: CommitAttestation) =>
  run.results.filter(({ status }) => status === 'FAIL' || status === 'ERROR')
    .length

const runColumns: DataTableColumn<RunRow>[] = [
  {
    label: 'Run',
    share: 22,
    overflow: 'wrap',
    compare: (a, b) => a.run.received_at.localeCompare(b.run.received_at),
  },
  {
    label: 'Variant',
    share: 18,
    overflow: 'wrap',
    compare: (a, b) => (a.run.context ?? '').localeCompare(b.run.context ?? ''),
  },
  {
    label: 'Result',
    share: 16,
    holds: 'status',
    compare: (a, b) => a.run.overall.localeCompare(b.run.overall),
  },
  {
    label: 'Rules not passed',
    share: 18,
    holds: 'number',
    compare: (a, b) => notPassed(a.run) - notPassed(b.run),
  },
  {
    label: 'Reported by',
    share: 26,
    overflow: 'wrap',
    compare: (a, b) =>
      reportedSender(a.run).localeCompare(reportedSender(b.run)),
  },
]

/** The columns for runs of which none names a variant. */
const withoutVariant = remainingColumns(
  runColumns.map((column) => ({ ...column, key: column.label })),
  new Set(['Variant']),
)

function runLink({ id, received_at }: CommitAttestation) {
  return html`<pb-time .href=${runPath(id)} .value=${received_at}></pb-time>`
}

function runRow(run: CommitAttestation, varied: boolean): RunRow {
  const count = notPassed(run)
  return {
    run,
    key: run.id,
    cells: [
      runLink(run),
      ...(varied ? [run.context ?? ''] : []),
      html`<pb-status-pill .status=${run.overall}></pb-status-pill>`,
      count === 0 ? html`<span class="zero">0</span>` : String(count),
      reportedSender(run),
    ],
  }
}

function byCheckpoint(runs: CommitAttestation[]) {
  const groups = new Map<string, CommitAttestation[]>()
  for (const run of runs) {
    const label = reportedCheckpoints(run)
    groups.set(label, [...(groups.get(label) ?? []), run])
  }
  return groups
}

/** The newest run at the CI checkpoint; the read returns the runs newest first. */
function ciRun(runs: CommitAttestation[]) {
  return runs.find(({ execution_points }) =>
    execution_points.includes(ciCheckpoint),
  )
}

function verdict(runs: CommitAttestation[]) {
  if (runs.length === 0) {
    return html`Nothing is reported for this commit.`
  }
  const checkpoints = new Set(
    runs.flatMap(({ execution_points }) => execution_points),
  )
  const failing = runs.filter(({ overall }) => overall !== 'PASS').length
  const allPassed = runs.length === 1 ? 'it passed' : 'all passed'
  const passing = failing === 0 ? allPassed : `${failing} did not pass`
  const limit =
    runs.length >= runLimit
      ? html` The ledger returns the newest ${runLimit} runs of a commit; older runs are not counted.`
      : nothing
  const ci = ciRun(runs)
  const ciRuns = runs.filter(({ execution_points }) =>
    execution_points.includes(ciCheckpoint),
  ).length
  const ciSentence = ci
    ? html`${ciRuns > 1 ? 'Its latest CI run' : 'Its CI run'}: <a href=${scoped(runPath(ci.id))}>${outcomeLabel(ci.overall)}</a>.`
    : html`No run is recorded at the CI check, the checkpoint that decides; the runs below are from other checkpoints.`
  return html`${counted(runs.length, runs.length === 1 ? 'run' : 'runs')} at
    ${counted(checkpoints.size, checkpoints.size === 1 ? 'checkpoint' : 'checkpoints')},
    ${passing}. ${ciSentence}${limit}`
}

/** The commit read carries no Rule Set bindings, so every unverified result of its runs is counted. */
function unverifiedNotice(runs: CommitAttestation[]) {
  const results = runs
    .flatMap((run) => run.results)
    .filter(({ verification }) => verification.status === 'unverified')
  if (results.length === 0) {
    return nothing
  }
  return html`<p class="unverified">${
    results.length === 1
      ? '1 result is unverified and does'
      : `${results.length} results are unverified and do`
  } not count for a requirement.</p>
    ${unverifiedAdvice(results)}`
}

export class CommitView extends CockpitView<CommitEvidence> {
  static override properties = {
    repository: { attribute: false },
    commit: { attribute: false },
    matrix: { attribute: false },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    repositoryReferenceStyles,
    trustLineStyles,
    css`
      @layer components {
        :host { overflow-wrap: anywhere; }
        pb-option-group { margin-block-end: var(--space-3); }
        #released-today { display: block; margin-block-start: var(--space-4); }
        .released:has(+ .next) { margin-block-end: var(--space-1); }
        .released + .next { margin-block-start: 0; }
        .push h3 { margin-block-end: 0; }
        .push :is(ol, ul) { margin-block-start: var(--space-1); }
      }
    `,
  ]

  declare repository: string
  declare commit: string
  /** Shows the results as a rule by checkpoint matrix instead of per run. */
  declare matrix: boolean

  constructor() {
    super()
    this.matrix = false
    this.addEventListener('option-select', (event) =>
      this.chooseResults((event as CustomEvent<string>).detail),
    )
  }

  private chooseResults(view: string) {
    const search = new URLSearchParams(window.location.search)
    if (view === 'matrix') {
      search.set('results', view)
    } else {
      search.delete('results')
    }
    this.dispatchEvent(
      new CustomEvent<FilterChange>('filter-change', {
        detail: { search: `?${search}`, history: 'push' },
        bubbles: true,
        composed: true,
      }),
    )
  }

  protected override async read(signal: AbortSignal) {
    const [runs, pushes, delivery, today, overview] = await Promise.all([
      getCommitDetail(this.repository, this.commit, signal),
      getCommitPushes(this.repository, this.commit, signal),
      // The runs stand without their delivery; the page then says it could not be read.
      optional(
        Promise.all([
          releases(this.repository, signal),
          deployments(signal, this.repository),
        ]).then(([built, running]) => ({
          releases: built,
          deployments: running,
        })),
      ),
      optional(getCommitVerdict(this.repository, this.commit, signal)),
      optional(repositoryOverview(signal, { includeArchived: true })),
    ])
    return {
      runs,
      pushes,
      delivery,
      today,
      visible: visibleRepositories(overview?.repositories ?? []),
    }
  }

  protected override heading() {
    return `Commit ${this.commit.slice(0, 7)}`
  }

  protected override breadcrumb() {
    return html`<pb-breadcrumb .crumbs=${[
      ...repositoryCrumbs(this.repository),
      { label: this.commit.slice(0, 7) },
    ]}></pb-breadcrumb>`
  }

  protected override content(evidence?: CommitEvidence) {
    if (!evidence) {
      return html``
    }
    const { runs, pushes, delivery, today, visible } = evidence
    const ci = ciRun(runs)
    return html`
      <p id="verdict" class="verdict">${verdict(runs)}</p>
      ${
        ci
          ? trustLine({
              sender: ci.sender,
              authMethod: ci.auth_method,
              agent: ci.agent,
              verified: ci.results.filter(
                ({ verification }) => verification.status === 'verified',
              ).length,
              results: ci.results.length,
            })
          : nothing
      }
      ${releasedToday(this.repository, this.commit, today, delivery?.releases, visible)}
      ${runs.length > 0 ? this.runs(runs) : nothing}
      ${unverifiedNotice(runs)}
      ${runs.length > 0 ? this.results(runs) : nothing}
      ${commitPushes(this.repository, this.commit, pushes)}
      ${this.delivery(delivery)}
      ${this.record(runs)}
    `
  }

  private runs(runs: CommitAttestation[]) {
    const varied = runs.some(({ context }) => context)
    const groups = [...byCheckpoint(runs)].map(([label, entries]) => ({
      key: label,
      heading: label,
      rows: entries.map((run) => runRow(run, varied)),
    }))
    return html`
      <section aria-labelledby="runs">
        <h2 id="runs">Runs by checkpoint</h2>
        <pb-data-table label="Runs by checkpoint" name=${varied ? 'commit-runs-variant' : 'commit-runs'} hide-caption
          .columns=${varied ? runColumns : withoutVariant} row-header-column="0" .groups=${groups}></pb-data-table>
      </section>
    `
  }

  private results(runs: CommitAttestation[]) {
    const reported = runs.some(({ results }) => results.length > 0)
    return html`
      <section aria-labelledby="results">
        <h2 id="results">Results</h2>
        ${
          reported
            ? html`<pb-option-group label="Show" .options=${resultViews}
                .value=${this.matrix ? 'matrix' : 'run'}></pb-option-group>
              ${this.matrix ? this.byRule(runs) : this.byRun(runs)}`
            : html`<p>The runs of this commit report no rule results.</p>`
        }
      </section>
    `
  }

  private byRun(runs: CommitAttestation[]) {
    const groups = runs
      .filter(({ results }) => results.length > 0)
      .map((run) => ({
        key: run.id,
        heading: html`${reportedCheckpoints(run)} · ${runLink(run)}${
          run.context ? html` · ${run.context}` : nothing
        }`,
        rows: run.results.map(runResultRow),
      }))
    return html`<pb-data-table label="Results" name="commit-results" hide-caption
      .columns=${runResultColumns} row-header-column="0" .groups=${groups}></pb-data-table>`
  }

  private byRule(runs: CommitAttestation[]) {
    return html`
      <pb-data-table label="Results by rule and checkpoint" name="commit-matrix" hide-caption
        .columns=${matrixColumns(runs)} row-header-column="0" .rows=${matrixRows(runs)}></pb-data-table>
      <p class="muted">Not reported does not mean skipped.</p>
    `
  }

  private delivery(delivery: Delivery | undefined) {
    return html`
      <section aria-labelledby="delivery">
        <h2 id="delivery">Delivery</h2>
        ${delivery ? this.delivered(delivery) : html`<p>The releases and deployments of ${this.repository} could not be read.</p>`}
      </section>
    `
  }

  private delivered({ releases: built, deployments: running }: Delivery) {
    const own = built.filter(({ commit }) => commit === this.commit)
    const here = running.filter(({ commit }) => commit === this.commit)
    const unreleased = here.filter(({ version }) => version === null)
    if (own.length === 0 && here.length === 0) {
      return html`<p>No release was built from this commit, and no deployment runs it.</p>`
    }
    return html`
      ${
        own.length > 0
          ? html`<ul class="releases">${own.map((release) => {
              const targets = here.filter(
                ({ version }) => version === release.version,
              )
              return html`<li>Release <a data-route href=${scoped(releasePath(this.repository, release.version))}>${release.version}</a>
                · released <pb-time .value=${release.received_at}></pb-time> ·
                ${targets.length > 0 ? html`runs on ${targetNames(targets)}` : html`<span class="muted">not deployed</span>`}</li>`
            })}</ul>`
          : html`<p>No release was built from this commit.</p>`
      }
      ${
        unreleased.length > 0
          ? html`<p>Deployed without a release: ${targetNames(unreleased)}.</p>`
          : nothing
      }
    `
  }

  private record(runs: CommitAttestation[]) {
    const verified =
      commitUrl(this.repository, this.commit) &&
      runs.some(
        (run) =>
          run.repository === this.repository &&
          (run.commit === this.commit || run.linked_commit === this.commit),
      )
    const facts = [
      {
        term: html`<pb-icon name="commit"></pb-icon> Commit`,
        description: verified
          ? html`<pb-commit-link full github-only .repository=${this.repository} .commit=${this.commit}></pb-commit-link>`
          : html`<code>${this.commit}</code>`,
      },
      {
        term: 'Repository',
        description: verified
          ? repositoryReference(this.repository)
          : this.repository,
      },
    ]
    return html`
      <section aria-labelledby="record">
        <h2 id="record">Record</h2>
        <pb-fact-strip .items=${facts}></pb-fact-strip>
      </section>
    `
  }
}

customElements.define('pb-commit', CommitView)
