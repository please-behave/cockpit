import { css, html, LitElement, nothing } from 'lit'
import { repeat } from 'lit/directives/repeat.js'
import type { CompletedRuleSet, RepositoryOverviewEntry } from '../api/client'
import {
  compareText,
  countedHealths,
  healthStatuses,
  dashboardHealth,
  type DashboardHealth,
  type RepositoryHealth,
} from '../repository-health'
import { counted } from '../line-breaks'
import { linkStyles } from '../styles/links'
import { linkedPolicyPaths } from '../views/policy-link'
import {
  healthListFilter,
  policiesPath,
  repositoryListPath,
  repositoryOwner,
} from '../views/router'
import './pb-repo-chip'
import { outcomeLabel } from './pb-status-pill'
import type { SectionLink } from './pb-section'
import { ownerName, shortName } from './pb-short-name'
import './pb-widget'
import { scoped } from '../scope'

interface Organization {
  name: string
  counts: Record<DashboardHealth, number>
  worstRank: number
  matching: RepositoryOverviewEntry[]
  policies: Map<string, string>
}

const statuses = countedHealths
const organizationLimit = 10
const chipLimit = 24

function groupRepositories(
  repositories: readonly RepositoryOverviewEntry[],
  linked: ReadonlyMap<string, string>,
  filter?: RepositoryHealth,
) {
  const groups = new Map<string, Organization>()
  for (const entry of repositories) {
    const name = ownerName(entry.repository)
    const health = dashboardHealth(entry)
    const { rank } = healthStatuses[health]
    let group = groups.get(name)
    if (!group) {
      group = {
        name,
        counts: {
          failed: 0,
          warning: 0,
          'not-run': 0,
          exception: 0,
          passed: 0,
        },
        worstRank: rank,
        matching: [],
        policies: new Map(),
      }
      groups.set(name, group)
    }
    const owner = repositoryOwner(entry.repository, entry.platform)
    const path = owner ? policiesPath(owner) : undefined
    if (owner && path && linked.has(path)) {
      group.policies.set(path, owner.host)
    }
    group.counts[health] += 1
    group.worstRank = Math.min(group.worstRank, rank)
    if (!filter || health === filter) {
      group.matching.push(entry)
    }
  }
  return groups
}

function compareChips(
  left: RepositoryOverviewEntry,
  right: RepositoryOverviewEntry,
) {
  return (
    healthStatuses[dashboardHealth(left)].rank -
      healthStatuses[dashboardHealth(right)].rank ||
    compareText(shortName(left.repository), shortName(right.repository)) ||
    compareText(left.platform ?? '', right.platform ?? '')
  )
}

function organizationHeading(group: Organization, showCounts: boolean) {
  if (!(group.name || showCounts)) {
    return nothing
  }
  const policies = [...group.policies]
  const [first] = policies
  const link =
    policies.length === 1 && first
      ? { href: first[0], label: 'Policies' }
      : undefined
  return html`
    <pb-section .link=${link}>
      <h3 slot="heading">${group.name || 'No organization'}</h3>
      ${
        showCounts
          ? html`<p slot="count" class="counts">
        ${statuses.map((status) => html`<span>${group.counts[status]} ${outcomeLabel(healthStatuses[status].outcome)}</span>`)}
        ${group.counts.exception > 0 ? html`<span class="muted">${group.counts.exception} ${group.counts.exception === 1 ? 'Exception' : 'Exceptions'}</span>` : nothing}
      </p>`
          : nothing
      }
      ${
        link
          ? nothing
          : policies.map(
              ([href, host]) => html`
        <a slot="metadata" data-route href=${scoped(href)}
           aria-label=${`Policies for ${group.name} on ${host}`}>
          Policies on ${host}
        </a>`,
            )
      }
    </pb-section>
  `
}

export class RepositoryMap extends LitElement {
  static override properties = {
    repositories: { attribute: false },
    overview: { attribute: false },
    setsByRepository: { attribute: false },
    link: { attribute: false },
    filter: { attribute: false },
  }

  static override styles = [
    linkStyles,
    css`
    @layer components {
      .organizations, section {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
      }

      .organizations { gap: var(--space-4); }
      section { gap: var(--space-2); }

      .counts {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1) var(--space-2);
      }

      ul {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      li {
        min-inline-size: 0;
        max-inline-size: min(100%, 16rem);
      }

      p { margin: 0; }
      .muted { color: var(--text-muted); }
    }
  `,
  ]

  declare link?: SectionLink
  declare filter?: RepositoryHealth
  declare repositories: readonly RepositoryOverviewEntry[]
  /** Every overview entry, also those the map hides; decides where policies are linked. Defaults to the repositories. */
  declare overview?: readonly RepositoryOverviewEntry[]
  declare setsByRepository: ReadonlyMap<string, readonly CompletedRuleSet[]>

  constructor() {
    super()
    this.repositories = []
    this.setsByRepository = new Map()
  }

  override render() {
    const groups = groupRepositories(
      this.repositories,
      linkedPolicyPaths(this.overview ?? this.repositories),
      this.filter,
    )
    const showCounts = groups.size > 1
    const visible = [...groups.values()]
      .filter((group) => group.matching.length)
      .sort(
        (left, right) =>
          left.worstRank - right.worstRank ||
          compareText(left.name, right.name),
      )
    const health = this.filter ? [this.filter] : []
    const remainingOrganizations = visible.length - organizationLimit
    return html`
      <pb-widget heading="Repository map" .link=${this.link}>
        ${
          visible.length > 0
            ? html`
          <div class="organizations">
            ${repeat(
              visible.slice(0, organizationLimit),
              (group) => group.name,
              (group) => html`
              <section>
                ${organizationHeading(group, showCounts)}
                <ul role="list">
                  ${repeat(
                    group.matching.sort(compareChips).slice(0, chipLimit),
                    (entry) =>
                      JSON.stringify([entry.repository, entry.platform]),
                    (entry) => html`
                      <li><pb-repo-chip .entry=${entry}
                        .completedSets=${this.setsByRepository.get(entry.repository)}></pb-repo-chip></li>
                    `,
                  )}
                </ul>
                ${
                  group.matching.length > chipLimit
                    ? html`<p><a data-route href=${scoped(repositoryListPath(healthListFilter(health), group.name))}>and ${counted(group.matching.length - chipLimit, 'more')}</a></p>`
                    : nothing
                }
              </section>
            `,
            )}
          </div>
          ${
            remainingOrganizations > 0
              ? html`<p><a data-route href=${scoped(repositoryListPath(healthListFilter(health)))}>and ${counted(remainingOrganizations, 'more organizations')}</a></p>`
              : nothing
          }
        `
            : html`<p>${this.filter ? 'No repositories match this status.' : 'No repositories'}</p>`
        }
      </pb-widget>
    `
  }
}

customElements.define('pb-repository-map', RepositoryMap)
