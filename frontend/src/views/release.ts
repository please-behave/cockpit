import { type CSSResult, css, html, nothing, type TemplateResult } from 'lit'
import {
  ApiError,
  type CommitAttestation,
  type Deployment,
  deployments,
  getCommitDetail,
  getRelease,
  type PointInTimeReport,
  pointInTimeReport,
  type ReleaseDetail,
  type ReleaseSummary,
  releases,
  type RepositoryOverviewEntry,
  repositoryOverview,
} from '../api/client'
import '../components/pb-breadcrumb'
import '../components/pb-commit-link'
import { compareUrl } from '../commit-link'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-external-link'
import '../components/pb-fact-strip'
import { countingNotes, glossaryLink } from '../components/counting-notes'
import { shortName } from '../components/pb-short-name'
import '../components/pb-status-pill'
import '../components/pb-time'
import { repositoryReferenceStyles } from '../components/repository-reference'
import { reportedCheckpoints } from '../reported-attestation'
import { scoped } from '../scope'
import { disclosureStyles } from '../styles/controls'
import { counted as unbroken } from '../line-breaks'
import { ruleLabel } from './attestation-results'
import { CockpitView } from './cockpit-view'
import { runPath } from './evidence-address'
import { repositoryCrumbs, targetNames } from './evidence-page'
import { optional } from './optional-read'
import {
  comparison,
  evidenceOnly,
  requirementTable,
  unjudged,
  unrequired,
  unrequiredList,
  upcoming,
} from './release-requirements'
import { addressedRepository } from './repository-address'
import { type VisibleRepositories, visibleRepositories } from './policy-source'
import { commitPath } from './router'
import { releasePath } from './evidence-address'
import { trustLine, trustLineStyles } from './trust-line'
import { unverifiedAdvice } from './unverified-advice'
import { withoutCiRun } from './without-ci-run'
import { dayOf } from '../time-zone'

/** A read the page stands without; absent when it failed. */
type Optional<T> = T | undefined

interface Release {
  kind: 'release'
  release: ReleaseDetail
  visible: VisibleRepositories
  /** The overview entry of the repository; absent when the overview does not hold it. */
  entry: RepositoryOverviewEntry | undefined
  /** The calendar day of the release, the day whose requirements apply. */
  day: string
  report: Optional<PointInTimeReport>
  previous: ReleaseSummary | undefined
  previousReport: Optional<PointInTimeReport>
  /** The previous release with its own verdict; absent without one or when it could not be read. */
  before: Optional<ReleaseDetail>
  running: Optional<Deployment[]>
  runs: Optional<CommitAttestation[]>
}

type ReleaseData = Release | { kind: 'ambiguous'; candidates: string[] }

function shortCommit(release: ReleaseDetail) {
  return html`<a data-route href=${scoped(commitPath(release.repository, release.commit))}>${release.commit.slice(0, 7)}</a>`
}

function counted(count: number, one: string, many: string) {
  return unbroken(count, count === 1 ? one : many)
}

/** Whether the release was evidenced in full, in the words and numbers of the ledger's verdict. */
function verdict({ release, day }: Release): TemplateResult {
  const { verdict: stated } = release
  const commit = shortCommit(release)
  const date = reportDateMarkup(day)
  if (stated.state === 'not_knowable') {
    return release.evidence
      ? html`Not knowable: no state of ${shortName(release.repository)} is recorded by the end of ${date}.`
      : html`Not knowable: no CI run is recorded for commit ${commit}.`
  }
  const { required, met, waived } = stated
  if (required === 0) {
    return html`Nothing was required of ${shortName(release.repository)} on ${date}.`
  }
  if (stated.state === 'not_full') {
    const failing = required - met - waived
    return html`Not evidenced in full: ${failing} of ${counted(required, 'Rule Set', 'Rule Sets')}
      required on ${date} ${failing === 1 ? 'was' : 'were'} not met for commit ${commit}.`
  }
  const all =
    required === 1
      ? html`the 1 Rule Set required on ${date} was met`
      : html`all ${required} Rule Sets required on ${date} were met`
  return html`Evidenced in full: ${all} for commit ${commit}${
    waived > 0 ? html`, ${waived} of them by a waiver` : nothing
  }.`
}

/**
 * The release evidence names a CI run that the commit read did not return: the page says that the run
 * is recorded and why its results are missing, instead of claiming that no run exists.
 */
function unreadEvidence(
  release: ReleaseDetail,
  runs: readonly CommitAttestation[] | undefined,
) {
  if (!release.evidence) {
    return nothing
  }
  const recorded = html`The ledger records a CI run as the evidence of this release, with the result
    <pb-status-pill .status=${release.evidence.overall}></pb-status-pill>.`
  if (runs === undefined) {
    return html`<p>${recorded} Its results could not be read.</p>`
  }
  return html`<p>${recorded} It is not among the ${counted(runs.length, 'run', 'runs')} of this commit
    that the ledger returns, newest first, so its results are not shown.</p>`
}

export class ReleaseView extends CockpitView<ReleaseData> {
  static override properties = {
    organization: { attribute: false },
    name: { attribute: false },
    host: { attribute: false },
    version: { attribute: false },
  }

  static override styles = [
    repositoryReferenceStyles,
    CockpitView.styles as CSSResult,
    trustLineStyles,
    disclosureStyles,
    css`
      @layer components {
        :host { overflow-wrap: anywhere; }
        .records { margin-block: var(--space-2) 0; }
        pb-fact-strip { margin-block-start: var(--space-3); }
        pb-next-steps { margin-block: var(--space-3); }
      }
    `,
  ]

  declare organization: string
  declare name: string
  declare host: string | undefined
  declare version: string

  protected override async read(signal: AbortSignal): Promise<ReleaseData> {
    const overview = await repositoryOverview(signal, { includeArchived: true })
    let addressed = addressedRepository(
      overview.repositories,
      this.organization,
      this.name,
      this.host,
    )
    // A repository the overview does not hold can still have releases; the latest releases name it.
    if (addressed.kind === 'unknown') {
      addressed = addressedRepository(
        await releases(null, signal),
        this.organization,
        this.name,
        this.host,
      )
    }
    if (addressed.kind === 'ambiguous') {
      return addressed
    }
    if (addressed.kind === 'unknown') {
      throw new ApiError('release_not_found')
    }
    const { repository } = addressed
    const release = await getRelease(repository, this.version, signal)
    const day = dayOf(release.received_at)
    const [report, history, running, runs] = await Promise.all([
      optional(pointInTimeReport(repository, day, signal)),
      optional(releases(repository, signal)),
      optional(deployments(signal, repository)),
      optional(getCommitDetail(repository, release.commit, signal)),
    ])
    const previous = history?.find(
      (entry) =>
        entry.version !== release.version &&
        entry.received_at < release.received_at,
    )
    const [previousReport, before] = previous
      ? await Promise.all([
          dayOf(previous.received_at) === day
            ? report
            : optional(
                pointInTimeReport(
                  repository,
                  dayOf(previous.received_at),
                  signal,
                ),
              ),
          optional(getRelease(repository, previous.version, signal)),
        ])
      : [report, undefined]
    return {
      kind: 'release',
      release,
      visible: visibleRepositories(overview.repositories),
      entry: overview.repositories.find(
        (candidate) => candidate.repository === repository,
      ),
      day,
      report,
      previous,
      previousReport,
      before,
      running,
      runs,
    }
  }

  protected override heading(data?: ReleaseData) {
    return `Release ${data?.kind === 'release' ? data.release.version : this.version}`
  }

  protected override breadcrumb(data?: ReleaseData) {
    if (data?.kind !== 'release') {
      return nothing
    }
    return html`<pb-breadcrumb .crumbs=${[
      ...repositoryCrumbs(data.release.repository),
      { label: data.release.version },
    ]}></pb-breadcrumb>`
  }

  protected override content(data?: ReleaseData) {
    if (!data) {
      return html``
    }
    if (data.kind === 'ambiguous') {
      return html`<section aria-labelledby="candidates">
        <h2 id="candidates">Repositories named ${this.organization}/${this.name}</h2>
        <p>More than one code host holds a repository of this name. Choose one.</p>
        <ul>${data.candidates.map(
          (candidate) =>
            html`<li><a data-route href=${scoped(releasePath(candidate, this.version, true))}>${candidate}</a></li>`,
        )}</ul>
      </section>`
    }
    const { release } = data
    return html`
      <p id="verdict" class="verdict">${verdict(data)}</p>
      ${evidenceOnly()}
      ${trustLine({
        sender: release.sender,
        authMethod: release.auth_method,
        ...this.verification(data),
      })}
      ${this.facts(data)}
      ${this.required(data)}
      ${this.against(data)}
      ${this.evidence(data)}
      ${countingNotes([
        html`A requirement that started later on the day of the release counts as required, and
          ${glossaryLink('Verified', '“verified”')} is judged against the rules as they are registered today.`,
        html`The next requirement or waiver end is judged on the latest CI run of the repository, not on this release.`,
      ])}
    `
  }

  /** The results of the CI run that is the evidence of the release. */
  private evidenceRun({ release, runs }: Release) {
    const id = release.evidence?.id
    return id === undefined ? undefined : runs?.find((run) => run.id === id)
  }

  /** The release evidence says whether a CI run is recorded; the commit read only adds its results. */
  private verification(data: Release) {
    const run = this.evidenceRun(data)
    if (data.release.evidence && !run) {
      return { verified: 0, results: undefined }
    }
    const results = run?.results ?? []
    return {
      verified: results.filter(
        ({ verification }) => verification.status === 'verified',
      ).length,
      results: results.length,
    }
  }

  /** The comparison of the code of two releases, built from their commits: a version need not be a tag. */
  private compareLink(release: ReleaseDetail, previous: ReleaseSummary) {
    const href =
      previous.commit === release.commit
        ? undefined
        : compareUrl(release.repository, previous.commit, release.commit)
    if (!href) {
      return nothing
    }
    const label = `Compare ${previous.version}…${release.version}`
    return html`<br><pb-external-link .href=${href} .text=${label} .description=${label}></pb-external-link>`
  }

  private facts(data: Release) {
    const { release, running, previous } = data
    const targets = running?.filter(
      ({ commit, version }) =>
        commit === release.commit && version === release.version,
    )
    let where: string | TemplateResult = 'Not deployed'
    if (targets === undefined) {
      where = html`<span class="muted">Could not be read</span>`
    } else if (targets.length > 0) {
      where = targetNames(targets)
    }
    return html`<pb-fact-strip .items=${[
      {
        term: 'Released',
        description: html`<pb-time .value=${release.received_at}></pb-time>`,
      },
      {
        term: 'Commit',
        description: html`<pb-commit-link full .repository=${release.repository} .commit=${release.commit}></pb-commit-link>`,
      },
      { term: 'Where it runs', description: where },
      {
        term: 'Previous release',
        description: previous
          ? html`<a data-route href=${scoped(releasePath(release.repository, previous.version))}>${previous.version}</a>${this.sameRequirements(data)}${this.compareLink(release, previous)}`
          : html`<span class="muted">None recorded</span>`,
      },
    ]}></pb-fact-strip>`
  }

  private required({ release, day, report, entry, before, visible }: Release) {
    const { sets } = release.verdict
    let body: TemplateResult
    if (sets === null) {
      body = unjudged(release, day, report, visible)
    } else if (sets.length === 0) {
      body = html`<p>No Rule Set was required on ${reportDateMarkup(day)}.</p>`
    } else {
      body = requirementTable(sets, visible, before)
    }
    return html`<section aria-labelledby="required">
      <h2 id="required">Required on the day</h2>
      ${body}
      ${
        sets && release.evidence
          ? unrequiredList(unrequired(sets, release.evidence))
          : nothing
      }
      ${upcoming(entry)}
    </section>`
  }

  /** What was required for this release and not for the previous one, or the other way round. */
  private requirementChanges({
    release,
    report,
    previous,
    previousReport,
  }: Release) {
    return previous && report?.history && previousReport?.history
      ? comparison(report, previousReport, {
          release: release.version,
          previous: previous.version,
        })
      : undefined
  }

  private sameRequirements(data: Release) {
    if (!(data.report?.history && data.previousReport?.history)) {
      return ', its requirements are not recorded'
    }
    return this.requirementChanges(data) ? nothing : ', same requirements'
  }

  private against(data: Release) {
    const changes = this.requirementChanges(data)
    return changes === undefined
      ? nothing
      : html`<section aria-labelledby="previous">
          <h2 id="previous">Against the previous release</h2>
          ${changes}
        </section>`
  }

  private evidence(data: Release) {
    const { release, runs } = data
    const ci = this.evidenceRun(data)
    let body: TemplateResult | typeof nothing = nothing
    if (runs === undefined) {
      body = html`<p>The runs of this commit could not be read.</p>`
    } else if (runs.length > 0) {
      body = html`<ul class="runs">${runs.map(
        (run) => html`<li>${reportedCheckpoints(run)} ·
          <pb-time .href=${runPath(run.id)} .value=${run.received_at}></pb-time>
          <pb-status-pill .status=${run.overall}></pb-status-pill>${run === ci ? ` · ${this.kinds(run)}` : nothing}</li>`,
      )}</ul>`
    }
    return html`<section aria-labelledby="evidence">
      <h2 id="evidence">Evidence</h2>
      ${release.evidence ? nothing : withoutCiRun()}
      ${body}
      ${ci ? this.unverified(ci) : unreadEvidence(release, runs)}
      <p><a data-route href=${scoped(commitPath(release.repository, release.commit))}>Every run and result of commit ${release.commit.slice(0, 7)}</a></p>
    </section>`
  }

  /** How many results of the CI run come from checks and how many from AI reviews. */
  private kinds(run: CommitAttestation) {
    const reviews = run.results.filter(({ kind }) => kind === 'review').length
    const checks = run.results.length - reviews
    return [
      counted(checks, 'check', 'checks'),
      counted(reviews, 'AI review', 'AI reviews'),
    ].join(', ')
  }

  private unverified(run: CommitAttestation) {
    const results = run.results.filter(
      ({ verification }) => verification.status === 'unverified',
    )
    return results.length > 0
      ? html`<p>Unverified: ${results.map(ruleLabel).join(', ')}.</p>${unverifiedAdvice(results)}`
      : nothing
  }
}

customElements.define('pb-release', ReleaseView)
