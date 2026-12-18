import { css, html, nothing } from 'lit'
import type { RepositoryOverviewEntry } from '../api/client'
import { counted } from '../line-breaks'
import { stateLabels } from '../repository-health'
import { releasePath } from '../views/router'
import './pb-commit-link'
import './pb-relative-time'
import './pb-status-pill'
import { scoped } from '../scope'

export const repositorySummaryStyles = css`
  @layer components {
    .meta.status-allowed { color: var(--status-allowed); }
    .meta.status-warning { color: var(--status-warning); }

    .meta {
      color: var(--text-muted);
      font-size: var(--type-meta);
      line-height: var(--line-meta);
    }
  }
`

export function repositoryVerdict(entry: RepositoryOverviewEntry) {
  return html`<pb-status-pill .status=${entry.latest_check?.overall ?? 'No evidence'}></pb-status-pill>`
}

function checkEvidence(entry: RepositoryOverviewEntry) {
  const { repository, latest_check: check } = entry
  return check
    ? html`<span class="meta"><pb-commit-link .repository=${repository}
      .commit=${check.commit}></pb-commit-link> · Reported <pb-relative-time .value=${check.received_at}></pb-relative-time></span>`
    : nothing
}

function stateEvidence(entry: RepositoryOverviewEntry) {
  const {
    repository,
    state,
    status_token,
    head,
    pending_since: pendingSince,
  } = entry
  const managedLabel = entry.managed ? nothing : ' · Not managed'
  return head &&
    !head.direct_evidence &&
    pendingSince &&
    (state === 'pending' || state === 'overdue')
    ? html`
      <span class="meta ${status_token}">${stateLabels[state]}${
        state === 'overdue'
          ? html` (step ${counted(entry.overdue_step, 'of')} ${entry.overdue_steps})`
          : nothing
      }
        · head <pb-commit-link .repository=${repository} .commit=${head.commit}></pb-commit-link>
        · awaiting evidence for <pb-relative-time duration .value=${pendingSince}></pb-relative-time>
        · ${counted(entry.observed_heads_since_evidence, `observed ${entry.observed_heads_since_evidence === 1 ? 'head' : 'heads'} since evidence`)}${managedLabel}</span>`
    : html`<span class="meta">${stateLabels[state]}${managedLabel}</span>`
}

function releaseAndDeployment(entry: RepositoryOverviewEntry) {
  const {
    repository,
    latest_release: release,
    latest_deployment: deployment,
  } = entry
  return release || deployment
    ? html`<div class="meta facts">
      ${
        release
          ? html`Release <a class="release-link" data-route
        href=${scoped(releasePath(repository, release.version))}>${release.version}</a>`
          : nothing
      }
      ${release && deployment ? ' · ' : nothing}
      ${
        deployment
          ? html`${release ? nothing : 'Deployed to '}${deployment.name},
        <pb-relative-time .value=${deployment.received_at}></pb-relative-time>`
          : nothing
      }
    </div>`
    : nothing
}

export function repositoryEvidence(entry: RepositoryOverviewEntry) {
  return html`
    ${checkEvidence(entry)}
    ${stateEvidence(entry)}
    ${releaseAndDeployment(entry)}
  `
}
