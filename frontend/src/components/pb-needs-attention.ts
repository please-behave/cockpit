import { css, html, LitElement } from 'lit'
import { repeat } from 'lit/directives/repeat.js'
import { linkStyles } from '../styles/links'
import type { RepositoryOverviewEntry } from '../api/client'
import {
  compareBySeverity,
  healthStatuses,
  dashboardHealth,
  hasPolicyFinding,
  policyFinding,
  stateLabels,
  type DashboardHealth,
} from '../repository-health'
import { counted } from '../line-breaks'
import { textStyles } from '../styles/text'
import { repositoryListPath } from '../views/router'
import './pb-commit-link'
import './pb-relative-time'
import {
  repositoryReference,
  repositoryReferenceStyles,
} from './repository-reference'
import './pb-status-pill'
import './pb-widget'
import { scoped } from '../scope'

const attentionLimit = 10
const attentionHealth = ['failed', 'warning', 'not-run'] as const

function attentionReason(entry: RepositoryOverviewEntry) {
  const { state, latest_check: check } = entry
  if (state === 'unknown') {
    return 'Evidence status unknown'
  }
  if (state === 'never_integrated') {
    return stateLabels[state]
  }
  if (check?.overall === 'FAIL' || check?.overall === 'ERROR') {
    return html`<pb-commit-link .repository=${entry.repository} .commit=${check.commit}></pb-commit-link> · Reported <pb-relative-time
      .value=${check.received_at}></pb-relative-time>`
  }
  if (hasPolicyFinding(entry)) {
    return policyFinding(entry)
  }
  return html`${stateLabels.overdue} (step ${counted(entry.overdue_step, 'of')} ${entry.overdue_steps})`
}

export class NeedsAttention extends LitElement {
  static override properties = { repositories: { attribute: false } }

  static override styles = [
    linkStyles,
    repositoryReferenceStyles,
    textStyles,
    css`
    @layer components {
      ul {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-2);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      li + li {
        border-block-start: 1px solid var(--border-subtle);
        padding-block-start: var(--space-2);
      }

      .title {
        display: flex;
        align-items: baseline;
        gap: var(--space-2);
      }

      p { margin: 0; }

    }
  `,
  ]

  declare repositories: readonly RepositoryOverviewEntry[]

  constructor() {
    super()
    this.repositories = []
  }

  override render() {
    const attention = this.repositories
      .filter((entry) =>
        (attentionHealth as readonly DashboardHealth[]).includes(
          dashboardHealth(entry),
        ),
      )
      .sort(compareBySeverity)
    const count = this.repositories.length
    const remaining = attention.length - attentionLimit
    return html`
      <pb-widget heading="Needs attention">
        ${
          attention.length > 0
            ? html`
          <ul role="list">
            ${repeat(
              attention.slice(0, attentionLimit),
              (entry) => JSON.stringify([entry.repository, entry.platform]),
              (entry) => {
                const { repository } = entry
                const health = dashboardHealth(entry)
                const verdict = entry.latest_check?.overall
                const outcome =
                  entry.state !== 'unknown' &&
                  entry.state !== 'never_integrated' &&
                  (verdict === 'ERROR' || verdict === 'FAIL')
                    ? verdict
                    : healthStatuses[health].outcome
                return html`
                <li>
                  <div class="title">
                    <pb-status-pill .status=${outcome}></pb-status-pill> ·
                    ${repositoryReference(repository)}
                  </div>
                  <p class="reason meta">${attentionReason(entry)}</p>
                </li>
              `
              },
            )}
          </ul>
          ${remaining > 0 ? html`<p><a data-route href=${scoped(repositoryListPath({ s: ['to-fix', 'not-checked'] }))}>and ${counted(remaining, 'more')}</a></p>` : ''}
        `
            : html`
          <p>No repositories need attention. ${counted(count, count === 1 ? 'repository' : 'repositories')} checked.</p>
        `
        }
      </pb-widget>
    `
  }
}

customElements.define('pb-needs-attention', NeedsAttention)
