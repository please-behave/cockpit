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
  repositoryOverview,
} from '../api/client'
import '../components/pb-breadcrumb'
import '../components/pb-commit-link'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-fact-strip'
import { shortName } from '../components/pb-short-name'
import '../components/pb-status-pill'
import '../components/pb-time'
import { repositoryReferenceStyles } from '../components/repository-reference'
import { scoped } from '../scope'
import { ruleLabel } from './attestation-results'
import { CockpitView } from './cockpit-view'
import { runPath } from './evidence-address'
import { repositoryCrumbs, targetNames } from './evidence-page'
import {
  comparison,
  type Requirement,
  requiredOn,
  requirementTable,
  requirements,
  unrequired,
  unrequiredList,
} from './release-requirements'
import { addressedRepository } from './repository-address'
import { commitPath } from './router'
import { releasePath } from './evidence-address'
import { authMethodLabels } from './sender'
import { trustLine, trustLineStyles } from './trust-line'

/** A read the page stands without; absent when it failed. */
type Optional<T> = T | undefined

interface Release {
  kind: 'release'
  release: ReleaseDetail
  /** The calendar day of the release in UTC, the day whose requirements apply. */
  day: string
  report: Optional<PointInTimeReport>
  previous: ReleaseSummary | undefined
  previousReport: Optional<PointInTimeReport>
  running: Optional<Deployment[]>
  runs: Optional<CommitAttestation[]>
}

type ReleaseData = Release | { kind: 'ambiguous'; candidates: string[] }

/** Keeps a page standing when one of its reads fails, unless the session ended. */
async function optional<T>(read: Promise<T>): Promise<Optional<T>> {
  const value = await read.catch((error: unknown) => {
    if (!(error instanceof ApiError) || error.code === 'unauthorized') {
      throw error
    }
  })
  return value ?? undefined
}

const dayOf = (timestamp: string) => timestamp.slice(0, 10)

function shortCommit(release: ReleaseDetail) {
  return html`<a data-route href=${scoped(commitPath(release.repository, release.commit))}>${release.commit.slice(0, 7)}</a>`
}

function counted(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`
}

function metSentence(entries: Requirement[], data: Release): TemplateResult {
  const day = reportDateMarkup(data.day)
  const commit = shortCommit(data.release)
  const failing = entries.filter(
    ({ outcome }) => outcome !== 'met' && outcome !== 'waived',
  ).length
  if (failing > 0) {
    return html`Not evidenced in full: ${failing} of ${counted(entries.length, 'Rule Set', 'Rule Sets')}
      required on ${day} ${failing === 1 ? 'was' : 'were'} not met for commit ${commit}.`
  }
  const waived = entries.filter(({ outcome }) => outcome === 'waived').length
  const all =
    entries.length === 1
      ? html`the 1 Rule Set required on ${day} was met`
      : html`all ${entries.length} Rule Sets required on ${day} were met`
  return html`Evidenced in full: ${all} for commit ${commit}${
    waived > 0
      ? html`, ${counted(waived, 'of them', 'of them')} by a waiver`
      : nothing
  }.`
}

/** Whether the release was evidenced in full against what was required of its repository on its day. */
function verdict(data: Release): TemplateResult {
  const { release, report, day } = data
  const repository = shortName(release.repository)
  if (!report) {
    return html`Not knowable: what was required of ${repository} on ${reportDateMarkup(day)} could not be read.`
  }
  if (!report.history) {
    return html`Not knowable: the recorded history of ${repository} starts after ${reportDateMarkup(day)}.`
  }
  const required = requiredOn(report)
  if (required.length === 0) {
    return html`Nothing was required of ${repository} on ${reportDateMarkup(day)}.`
  }
  if (!release.evidence) {
    return html`Not knowable: no CI run is recorded for commit ${shortCommit(release)}.`
  }
  return metSentence(requirements(report, release.evidence), data)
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

const authentication = {
  github_oidc: `authenticated by ${authMethodLabels.github_oidc}`,
  api_key: `${authMethodLabels.api_key}, self-asserted and not bound to the repository`,
} as const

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
    css`
      @layer components {
        :host { overflow-wrap: anywhere; }
        .definition { margin-block: var(--space-2) 0; }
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
    let previousReport = report
    if (previous && dayOf(previous.received_at) !== day) {
      previousReport = await optional(
        pointInTimeReport(repository, dayOf(previous.received_at), signal),
      )
    }
    return {
      kind: 'release',
      release,
      day,
      report,
      previous,
      previousReport,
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
      <p class="definition muted">A requirement that started later on ${reportDateMarkup(data.day)}
        counts as required, and “verified” is judged against the rules as they are registered today.</p>
      ${trustLine({
        sender: release.sender,
        authentication: authentication[release.auth_method],
        ...this.verification(data),
      })}
      ${this.facts(data)}
      ${this.required(data)}
      ${this.against(data)}
      ${this.evidence(data)}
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

  private facts({ release, running, previous }: Release) {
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
          ? html`<a data-route href=${scoped(releasePath(release.repository, previous.version))}>${previous.version}</a>`
          : html`<span class="muted">None recorded</span>`,
      },
    ]}></pb-fact-strip>`
  }

  private required({ release, report, day }: Release) {
    let body: TemplateResult
    if (!report?.history) {
      body = html`<p>What was required on this day is not recorded.</p>`
    } else if (requiredOn(report).length === 0) {
      body = html`<p>No Rule Set was required on ${reportDateMarkup(day)}.</p>`
    } else if (release.evidence) {
      body = requirementTable(report, requirements(report, release.evidence))
    } else {
      body = html`<p>${requiredOn(report).length} Rule Sets were required; without a CI run none of
        them can be judged for this commit.</p>`
    }
    return html`<section aria-labelledby="required">
      <h2 id="required">Required on the day</h2>
      ${body}
      ${
        report && release.evidence
          ? html`<h3>Used without being required</h3>${unrequiredList(unrequired(report, release.evidence))}`
          : nothing
      }
    </section>`
  }

  private against({ release, report, previous, previousReport }: Release) {
    let body: TemplateResult
    if (!previous) {
      body = html`<p>No earlier release of ${shortName(release.repository)} is recorded.</p>`
    } else if (report?.history && previousReport?.history) {
      body = comparison(report, previousReport, {
        release: release.version,
        previous: previous.version,
      })
    } else {
      body = html`<p>What was required for ${previous.version} is not recorded.</p>`
    }
    return html`<section aria-labelledby="previous">
      <h2 id="previous">Against the previous release</h2>
      ${body}
    </section>`
  }

  private evidence(data: Release) {
    const { release, runs } = data
    const ci = this.evidenceRun(data)
    let body: TemplateResult
    if (runs === undefined) {
      body = html`<p>The runs of this commit could not be read.</p>`
    } else if (runs.length === 0) {
      body = release.evidence
        ? html``
        : html`<p>No run is recorded for this commit.</p>`
    } else {
      body = html`<ul class="runs">${runs.map(
        (
          run,
        ) => html`<li>${run.execution_points.join(', ') || 'no checkpoint'} ·
          <pb-time .href=${runPath(run.id)} .value=${run.received_at}></pb-time>
          <pb-status-pill .status=${run.overall}></pb-status-pill></li>`,
      )}</ul>`
    }
    return html`<section aria-labelledby="evidence">
      <h2 id="evidence">Evidence</h2>
      ${body}
      ${ci ? this.ciRun(ci) : unreadEvidence(release, runs)}
      <p><a data-route href=${scoped(commitPath(release.repository, release.commit))}>Every run and result of commit ${release.commit.slice(0, 7)}</a></p>
    </section>`
  }

  private ciRun(run: CommitAttestation) {
    const reviews = run.results.filter(({ kind }) => kind === 'review').length
    const checks = run.results.length - reviews
    const unverified = run.results.filter(
      ({ verification }) => verification.status === 'unverified',
    )
    return html`<p>The CI run that evidences the release holds ${counted(checks, 'deterministic check', 'deterministic checks')}
      and ${counted(reviews, 'review', 'reviews')} judged by a model.
      ${
        unverified.length > 0
          ? `Unverified: ${unverified.map(ruleLabel).join(', ')}.`
          : 'Every result of it is verified.'
      }</p>`
  }
}

customElements.define('pb-release', ReleaseView)
