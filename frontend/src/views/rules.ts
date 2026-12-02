import { css, html, nothing, type CSSResult } from 'lit'
import { keyed } from 'lit/directives/keyed.js'
import { repeat } from 'lit/directives/repeat.js'
import {
  ApiError,
  registeredRules,
  registeredRuleSets,
  rulePageSize,
  ruleSetCompliance,
  type RegisteredRule,
  type RegisteredRuleSet,
  type RegistryCursor,
} from '../api/client'
import '../components/pb-data-table'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-empty-state'
import { versionedName } from '../components/pb-rule-set-chip'
import '../components/pb-status-pill'
import { CockpitView } from './cockpit-view'
import { rulePath, ruleSetPath } from './router'

const columns: readonly DataTableColumn[] = [
  { label: 'Rule', part: 'rule-name' },
  { label: 'Owner', part: 'rule-owner' },
  { label: 'Description', part: 'rule-description' },
]

const visibleBatch = 20
const complianceConcurrency = 6
const termSeparator = /\s+/u

interface RuleGroup {
  key: string
  label: string
  rules: RegisteredRule[]
}
type SetGroup = RuleGroup & {
  set: RegisteredRuleSet
  repositories: string[]
  incomplete: boolean
}
interface Registry {
  sets: SetGroup[]
  local: RuleGroup[]
}

function cursorFor({ source, path, id, version, scan }: RegistryCursor) {
  return JSON.stringify({ source, path, id, version, scan })
}

function setKey({
  source,
  path,
  id,
  version,
}: {
  source: string
  path: string
  id: string
  version: string
}) {
  return JSON.stringify([source, path, id, version])
}

async function readPages<T extends RegistryCursor>(
  page: (before: string | null, signal: AbortSignal) => Promise<T[]>,
  signal: AbortSignal,
) {
  const entries: T[] = []
  const cursors = new Set<string>()
  let before: string | null = null
  while (true) {
    const items: T[] = await page(before, signal)
    entries.push(...items)
    if (items.length < rulePageSize) {
      return entries
    }
    const last = items.at(-1)
    if (!last) {
      throw new ApiError('ledger_unavailable')
    }
    before = cursorFor(last)
    if (cursors.has(before)) {
      throw new ApiError('ledger_unavailable')
    }
    cursors.add(before)
  }
}

export class RulesView extends CockpitView<Registry> {
  static override styles = [
    CockpitView.styles as CSSResult,
    css`
    @layer components {
      :host { overflow-anchor: none; }

      .filters {
        display: grid;
        grid-template-columns: minmax(0, 2fr) repeat(2, minmax(0, 1fr));
        gap: var(--space-3);
      }

      label {
        display: grid;
        align-content: start;
        gap: var(--space-1);
      }

      input, select, button {
        min-inline-size: 0;
        max-inline-size: 100%;
      }

      section { margin-block: var(--space-6); }
      h2 { margin-block: 0 var(--space-3); }

      details { margin-block: var(--space-2); }
      summary { overflow-wrap: anywhere; }

      .facts {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1) var(--space-4);
        margin-block-start: var(--space-1);
      }

      .group-content {
        padding: var(--space-2) var(--space-4) var(--space-4);
        overflow-wrap: anywhere;
      }

      .more { margin-block: var(--space-3) 0; }

      pb-data-table::part(rule-name) { min-inline-size: 12ch; }

      pb-data-table::part(rule-owner) {
        min-inline-size: 12ch;
        max-inline-size: 28ch;
      }

      pb-data-table::part(rule-description) {
        inline-size: 100%;
        min-inline-size: 24ch;
      }

      @media (max-width: 40rem) {
        .filters { grid-template-columns: minmax(0, 1fr); }
      }
    }
  `,
  ]

  protected override readonly refreshable = true
  protected override get headingVisible() {
    return false
  }
  private query: string = ''
  private kind: string = ''
  private scope: string = ''
  private setLimit = visibleBatch
  private localLimit = visibleBatch
  private readonly ruleLimits = new Map<string, number>()

  protected override heading() {
    return 'Registered rules'
  }

  protected override async read(signal: AbortSignal): Promise<Registry> {
    const controller = new AbortController()
    const request = AbortSignal.any([signal, controller.signal])
    try {
      const [sets, rules] = await Promise.all([
        readPages(registeredRuleSets, request),
        readPages(registeredRules, request),
      ])
      const groups = new Map<string, SetGroup>()
      for (const set of sets) {
        const key = setKey(set)
        groups.set(key, {
          key,
          label: set.name,
          set,
          rules: [],
          repositories: [],
          incomplete: false,
        })
      }
      const local = new Map<string, RuleGroup>()
      for (const rule of rules) {
        if (sets.length > 0 && rule.rule_sets === undefined) {
          throw new ApiError('ledger_unavailable')
        }
        if (rule.rule_sets?.length) {
          for (const membership of rule.rule_sets) {
            const group = groups.get(setKey(membership))
            // A registration can change between the two scans. Retry from fresh cursors.
            if (!group) {
              throw new ApiError('ledger_unavailable')
            }
            group.rules.push(rule)
          }
        } else {
          const key = rule.source
          const group = local.get(key) ?? { key, label: key, rules: [] }
          group.rules.push(rule)
          local.set(key, group)
        }
      }
      const setGroups = [...groups.values()]
      for (
        let start = 0;
        start < setGroups.length;
        start += complianceConcurrency
      ) {
        await Promise.all(
          setGroups
            .slice(start, start + complianceConcurrency)
            .map(async (group) => {
              const bindings = await ruleSetCompliance(group.set, request)
              group.repositories = [
                ...new Set(bindings.map((binding) => binding.repository)),
              ]
              group.incomplete = bindings.some((binding) => !binding.complete)
            }),
        )
      }
      return {
        sets: setGroups,
        local: [...local.values()].sort((a, b) =>
          a.label.localeCompare(b.label),
        ),
      }
    } catch (error) {
      // The ledger can reject a cursor when an earlier registration becomes visible mid-scan.
      if (error instanceof ApiError && error.code === 'invalid_query') {
        throw new ApiError('ledger_unavailable', { cause: error })
      }
      throw error
    } finally {
      controller.abort()
    }
  }

  private filterChanged(event: Event, field: 'query' | 'kind' | 'scope') {
    this[field] = (
      event.currentTarget as HTMLInputElement | HTMLSelectElement
    ).value
    this.setLimit = visibleBatch
    this.localLimit = visibleBatch
    this.ruleLimits.clear()
    this.requestUpdate()
  }

  private matching(groups: (RuleGroup | SetGroup)[], terms: string[]) {
    return groups.flatMap((group) => {
      const fields =
        'set' in group
          ? [group.label, group.set.id, group.set.source, ...group.repositories]
          : [group.label]
      const groupFields = fields.map((field) => field.toLowerCase())
      const unmatched = terms.filter(
        (term) => !groupFields.some((field) => field.includes(term)),
      )
      const rules = group.rules.filter((rule) => {
        if (this.kind && this.kind !== rule.kind) {
          return false
        }
        const ruleFields = [rule.name, rule.id, rule.source]
        return unmatched.every((term) =>
          ruleFields.some((field) => field?.toLowerCase().includes(term)),
        )
      })
      return rules.length > 0 || (!this.kind && unmatched.length === 0)
        ? [{ ...group, rules }]
        : []
    })
  }

  private renderGroup(group: RuleGroup | SetGroup, open: boolean) {
    const setGroup = 'set' in group ? group : undefined
    const ruleLimit = this.ruleLimits.get(group.key) ?? visibleBatch
    const rows = group.rules.slice(0, ruleLimit).map((rule) => {
      const href = rulePath(rule)
      return {
        key: href,
        cells: [
          html`<a data-route href=${href}>${versionedName(rule.name || rule.id, rule.version)}</a>`,
          rule.owner ?? '—',
          rule.description ?? '',
        ],
      }
    })
    return html`
      <details class=${setGroup ? 'disclosure set' : 'disclosure local'} ?open=${open}>
        <summary>
          <span class="strong">${
            setGroup
              ? html`<a data-route href=${ruleSetPath(setGroup.set)}>${versionedName(group.label, setGroup.set.version)}</a>`
              : group.label
          }</span>
          ${
            setGroup
              ? html`
            <span class="facts">
              <span>${countLabel(setGroup.set.member_count, 'rule', 'rules')}</span>
              <span>${countLabel(setGroup.repositories.length, 'repository', 'repositories')}</span>
              ${setGroup.incomplete ? html`<pb-status-pill status="Repository not compliant"></pb-status-pill>` : nothing}
            </span>
          `
              : nothing
          }
        </summary>
        <div class="group-content">
          ${setGroup?.set.description ? html`<p>${setGroup.set.description}</p>` : nothing}
          ${
            rows.length > 0
              ? html`
            <pb-data-table .label=${`Rules in ${group.label}`} .columns=${columns} .rows=${rows}
              row-header-column="0"></pb-data-table>
          `
              : html`<p>No matching latest rule registrations.</p>`
          }
          ${
            ruleLimit < group.rules.length
              ? html`
            <button class="more" type="button" aria-label=${`Show more rules in ${group.label}`}
              @click=${() => {
                this.ruleLimits.set(group.key, ruleLimit + visibleBatch)
                this.requestUpdate()
              }}>Show more rules</button>
          `
              : nothing
          }
        </div>
      </details>
    `
  }

  protected override content(data?: Registry) {
    if (!data) {
      return html``
    }
    const query = this.query.trim().toLowerCase()
    const terms = query ? query.split(termSeparator) : []
    const sets = this.scope === 'local' ? [] : this.matching(data.sets, terms)
    const local = this.scope === 'set' ? [] : this.matching(data.local, terms)
    return html`
      <div class="filters panel" role="group" aria-label="Filter registered rules">
        <label>Search rules
          <input type="search" @input=${(event: Event) => this.filterChanged(event, 'query')}>
        </label>
        <label>Kind
          <select @change=${(event: Event) => this.filterChanged(event, 'kind')}>
            <option value="">All kinds</option>
            <option value="check">Check</option>
            <option value="review">Review</option>
          </select>
        </label>
        <label>Scope
          <select @change=${(event: Event) => this.filterChanged(event, 'scope')}>
            <option value="">All scopes</option>
            <option value="set">Rule Sets</option>
            <option value="local">Local rules</option>
          </select>
        </label>
      </div>
      <p class="assistive" role="status">${countLabel(sets.length + local.length, 'matching group', 'matching groups')}</p>
      ${
        sets.length > 0 || local.length > 0
          ? nothing
          : html`
        <pb-empty-state
          heading=${data.sets.length > 0 || data.local.length > 0 ? 'No matching rules' : 'No rules'}
          message=${data.sets.length > 0 || data.local.length > 0 ? 'Try changing the search or filters.' : 'No rules or Rule Sets have been registered yet.'}>
        </pb-empty-state>
      `
      }
      ${
        sets.length > 0
          ? html`
        <section aria-labelledby="set-heading">
          <h2 id="set-heading">Rule Sets</h2>
          ${keyed(
            query,
            repeat(
              sets.slice(0, this.setLimit),
              (group) => group.key,
              (group) => this.renderGroup(group, Boolean(query)),
            ),
          )}
          ${
            this.setLimit < sets.length
              ? html`<button class="more" type="button" @click=${() => {
                  this.setLimit += visibleBatch
                  this.requestUpdate()
                }}>Show more Rule Sets</button>`
              : nothing
          }
        </section>
      `
          : nothing
      }
      ${
        local.length > 0
          ? html`
        <section aria-labelledby="local-heading">
          <h2 id="local-heading">Local rules</h2>
          ${keyed(
            query,
            repeat(
              local.slice(0, this.localLimit),
              (group) => group.key,
              (group) => this.renderGroup(group, Boolean(query)),
            ),
          )}
          ${
            this.localLimit < local.length
              ? html`<button class="more" type="button" @click=${() => {
                  this.localLimit += visibleBatch
                  this.requestUpdate()
                }}>Show more repositories</button>`
              : nothing
          }
        </section>
      `
          : nothing
      }
    `
  }
}

function countLabel(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`
}

customElements.define('pb-rules', RulesView)
