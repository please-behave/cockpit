import { type CSSResult, css, html, nothing } from 'lit'
import {
  type CommitAttestation,
  type CommitPush,
  getCommitDetail,
  getCommitPushes,
} from '../api/client'
import { commitUrl } from '../commit-link'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-fact-strip'
import '../components/pb-icon'
import '../components/pb-time'
import {
  repositoryReference,
  repositoryReferenceStyles,
} from '../components/repository-reference'
import { reportedExecutionPoint } from '../reported-attestation'
import { resultColumns, resultRow } from './attestation-results'
import { commitPushes } from './commit-pushes'
import { CockpitView } from './cockpit-view'
import { type CommitOrigin, followHistoryBack, routeFor } from './router'
import { scoped } from '../scope'

const columns = resultColumns(50, 14, 17, 19)

function link({ id, received_at }: CommitAttestation) {
  return html`<pb-time .href=${`/attestations/${encodeURIComponent(id)}`} .value=${received_at}></pb-time>`
}

function withContext(attestation: CommitAttestation) {
  return html`${link(attestation)}${
    attestation.context ? html` · ${attestation.context}` : nothing
  }`
}

function attestationsByPoint(attestations: CommitAttestation[]) {
  const groups = new Map<
    string,
    { label: string; entries: CommitAttestation[] }
  >()
  for (const attestation of attestations) {
    const points = [...new Set(attestation.execution_points)].sort((a, b) =>
      a < b ? -1 : Number(a > b),
    )
    const key = JSON.stringify(points)
    const group = groups.get(key)
    if (group) {
      group.entries.push(attestation)
    } else {
      groups.set(key, {
        label: reportedExecutionPoint(attestation),
        entries: [attestation],
      })
    }
  }
  return groups.values()
}

interface CommitEvidence {
  attestations: CommitAttestation[]
  pushes: CommitPush[]
}

export class CommitView extends CockpitView<CommitEvidence> {
  static override properties = {
    repository: { attribute: false },
    commit: { attribute: false },
    origin: { attribute: false },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    repositoryReferenceStyles,
    css`
      @layer components {
        :host { overflow-wrap: anywhere; }
        .execution-points h3 { margin-block-end: 0; }
        .execution-points ul { margin-block-start: var(--space-1); }
        .push h3 { margin-block-end: 0; }
        .push :is(ol, ul) { margin-block-start: var(--space-1); }
      }
    `,
  ]

  declare repository: string
  declare commit: string
  declare origin?: CommitOrigin

  protected override async read(signal: AbortSignal) {
    const [attestations, pushes] = await Promise.all([
      getCommitDetail(this.repository, this.commit, signal),
      getCommitPushes(this.repository, this.commit, signal),
    ])
    return { attestations, pushes }
  }

  protected override heading() {
    return 'Commit'
  }

  protected override content(evidence?: CommitEvidence) {
    return html`
      ${this.backLink()}
      ${evidence ? this.evidence(evidence) : nothing}
    `
  }

  private backLink() {
    const from = this.origin?.commitFrom
    if (!from) {
      return html`<p><a data-route href=${scoped('/attestations')}>Back to attestations</a></p>`
    }
    const { view } = routeFor(from)
    const labels = {
      repository: 'repository',
      detail: 'attestation',
      history: 'attestations',
    }
    const label =
      view === 'repository' || view === 'detail' ? labels[view] : labels.history
    return html`<p><a href=${scoped(from)} @click=${followHistoryBack}>Back to ${label}</a></p>`
  }

  private evidence({ attestations, pushes }: CommitEvidence) {
    const verified =
      commitUrl(this.repository, this.commit) &&
      attestations.some(
        (attestation) =>
          attestation.repository === this.repository &&
          (attestation.commit === this.commit ||
            attestation.linked_commit === this.commit),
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
      <pb-fact-strip .items=${facts}></pb-fact-strip>
      ${commitPushes(this.repository, this.commit, pushes)}
      ${
        attestations.length > 0
          ? this.attestations(attestations)
          : html`<pb-empty-state heading=${pushes.length > 0 ? 'No attestations' : 'Commit not found'}
            message="No attestations match this repository and commit."></pb-empty-state>`
      }
    `
  }

  private attestations(attestations: CommitAttestation[]) {
    const groups = attestations
      .filter(({ results }) => results.length > 0)
      .map((attestation) => ({
        key: attestation.id,
        heading: html`${reportedExecutionPoint(attestation)} · ${withContext(attestation)}`,
        rows: attestation.results.map(resultRow),
      }))
    return html`
      <section class="execution-points" aria-labelledby="attestations">
        <h2 id="attestations">Attestations</h2>
        ${Array.from(
          attestationsByPoint(attestations),
          ({ label, entries }) => html`
          <h3>${label}</h3>
          <ul>${entries.map((attestation) => html`<li>${withContext(attestation)}</li>`)}</ul>
        `,
        )}
      </section>
      ${
        groups.length > 0
          ? html`<h2>Results</h2><pb-data-table label="Results" name="commit-results" hide-caption .columns=${columns} row-header-column="0" .groups=${groups}></pb-data-table>`
          : html`<pb-empty-state heading="No results" message="These attestations contain no rule results."></pb-empty-state>`
      }
    `
  }
}

customElements.define('pb-commit', CommitView)
