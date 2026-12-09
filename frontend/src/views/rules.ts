import { type CSSResult, css, html, nothing, type PropertyValues } from 'lit'
import { keyed } from 'lit/directives/keyed.js'
import { repeat } from 'lit/directives/repeat.js'
import {
  ApiError,
  type RegisteredRule,
  type RegisteredRuleSet,
  type RegistryCursor,
  registeredRuleSets,
  registeredRules,
  rulePageSize,
  ruleSetCompliance,
} from '../api/client'
import {
  type FilterField,
  filterValues,
  matchesFilter,
  readFilters,
  searchTerms,
} from '../components/filter-state'
import '../components/pb-data-table'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-badge'
import '../components/pb-empty-state'
import '../components/pb-filter-bar'
import { versionedName } from '../components/pb-rule-set-chip'
import '../components/pb-status-pill'
import {
  archivedExplanations,
  explainValue,
} from '../components/value-explanations'
import { CockpitView } from './cockpit-view'
import { rulePath, ruleSetPath } from './router'

const ruleColumn: DataTableColumn = {
  label: 'Rule',
  part: 'rule-name',
  share: 30,
  overflow: 'wrap',
}
const ownerColumn: DataTableColumn = {
  label: 'Owner',
  part: 'rule-owner',
  share: 20,
  overflow: 'wrap',
}
const descriptionColumn: DataTableColumn = {
  label: 'Description',
  part: 'rule-description',
  share: 50,
  overflow: 'wrap',
}
const localColumns: readonly DataTableColumn[] = [
  ruleColumn,
  ownerColumn,
  descriptionColumn,
]
const setColumns: readonly DataTableColumn[] = [
  { ...ruleColumn, share: 40 },
  { ...descriptionColumn, share: 60 },
]

const visibleBatch = 20
const complianceConcurrency = 6
const ruleFilters: readonly FilterField[] = [
  { key: 'kind', fixed: ['check', 'review'] },
  { key: 'scope', fixed: ['set', 'local'] },
  { key: 'archived', fixed: ['true', 'false'], preset: ['false'], max: 1 },
]
const searchDelay = 300
const maxSearchTermLength = 256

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
type TermMatches = Map<string, Map<string, RegisteredRule>>
interface Registry {
  sets: SetGroup[]
  local: RuleGroup[]
  /** Per search term, the newest matching version of each rule across all registered versions. */
  matches: TermMatches
}
interface RuleHit {
  rule: RegisteredRule
  /** The version a search found; the rule itself unless only an older version matched. */
  shown: RegisteredRule
}
interface GroupHits {
  group: RuleGroup | SetGroup
  hits: RuleHit[]
}

function ruleKey({ source, path, id }: RegisteredRule) {
  return JSON.stringify([source, path, id])
}

function versionOrder(version: string) {
  return version.split('.').map(Number)
}

function newer(left: string, right: string) {
  const [leftMajor = 0, leftMinor = 0] = versionOrder(left)
  const [rightMajor = 0, rightMinor = 0] = versionOrder(right)
  return leftMajor - rightMajor || leftMinor - rightMinor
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

function matchRule(
  rule: RegisteredRule,
  terms: string[],
  matches: TermMatches,
): RuleHit | undefined {
  let older: RegisteredRule | undefined
  for (const term of terms) {
    const newestFields = [rule.name, rule.id, rule.source]
    if (newestFields.some((field) => field?.toLowerCase().includes(term))) {
      continue
    }
    const found = matches.get(term)?.get(ruleKey(rule))
    if (!found) {
      return undefined
    }
    if (
      found.version !== rule.version &&
      (!older || newer(found.version, older.version) > 0)
    ) {
      older = found
    }
  }
  return { rule, shown: older ?? rule }
}

interface GroupSearch {
  terms: string[]
  kinds: string[]
  archived: string[]
  matches: TermMatches
}

function matchingGroups(
  groups: (RuleGroup | SetGroup)[],
  { terms, kinds, archived, matches }: GroupSearch,
): GroupHits[] {
  return groups.flatMap((group) => {
    if (
      'set' in group &&
      !matchesFilter(archived, String(group.set.archived))
    ) {
      return []
    }
    const fields =
      'set' in group
        ? [group.label, group.set.id, group.set.source, ...group.repositories]
        : [group.label]
    const groupFields = fields.map((field) => field.toLowerCase())
    const unmatched = terms.filter(
      (term) => !groupFields.some((field) => field.includes(term)),
    )
    const hits = group.rules.flatMap((rule) =>
      matchesFilter(kinds, rule.kind) &&
      ('set' in group || matchesFilter(archived, String(rule.archived)))
        ? (matchRule(rule, unmatched, matches) ?? [])
        : [],
    )
    return hits.length > 0 ||
      (group.rules.length === 0 && kinds.length === 0 && unmatched.length === 0)
      ? [{ group, hits }]
      : []
  })
}

async function readTermMatches(
  terms: string[],
  signal: AbortSignal,
): Promise<TermMatches> {
  const entries = await Promise.all(
    terms.map(async (term) => {
      const found = await readPages(
        (before, pageSignal) => registeredRules(before, pageSignal, term),
        signal,
      )
      return [
        term,
        new Map(found.map((rule) => [ruleKey(rule), rule])),
      ] as const
    }),
  )
  return new Map(entries)
}

function searchedTerms(search: string | undefined) {
  const { query } = readFilters(search ?? '', ruleFilters)
  return [...new Set(searchTerms(query))].filter(
    (term) => term.length <= maxSearchTermLength,
  )
}

export class RulesView extends CockpitView<Registry> {
  static override properties = { search: { attribute: false } }

  declare search: string | undefined

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
    @layer components {
      :host { overflow-anchor: none; }

      button { max-inline-size: 100%; }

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

    }
  `,
  ]

  protected override readonly refreshable = true
  protected override get headingVisible() {
    return false
  }
  private setLimit = visibleBatch
  private localLimit = visibleBatch
  private readonly ruleLimits = new Map<string, number>()
  private registry: Registry | undefined
  private scheduledTerms = ''
  private searchTimer: number | undefined
  private searchRequest: AbortController | undefined
  private searchFailed = false

  override disconnectedCallback() {
    window.clearTimeout(this.searchTimer)
    this.searchRequest?.abort()
    super.disconnectedCallback()
  }

  protected override updated() {
    super.updated()
    this.readMissingTerms()
  }

  /** A new search term reads the registered versions it matches once typing pauses. */
  private readMissingTerms() {
    const { registry } = this
    const missing = registry
      ? searchedTerms(this.search).filter((term) => !registry.matches.has(term))
      : []
    const scheduled = missing.join('\n')
    if (!registry || scheduled === this.scheduledTerms) {
      return
    }
    this.scheduledTerms = scheduled
    this.searchFailed = false
    window.clearTimeout(this.searchTimer)
    this.searchRequest?.abort()
    if (missing.length === 0) {
      this.requestUpdate()
      return
    }
    const request = new AbortController()
    this.searchRequest = request
    this.searchTimer = window.setTimeout(async () => {
      let found: TermMatches
      try {
        found = await readTermMatches(missing, request.signal)
      } catch {
        if (request.signal.aborted) {
          return
        }
        this.searchFailed = true
        found = new Map(missing.map((term) => [term, new Map()]))
      }
      for (const [term, matches] of found) {
        registry.matches.set(term, matches)
      }
      this.scheduledTerms = ''
      this.requestUpdate()
    }, searchDelay)
    this.requestUpdate()
  }

  protected override heading() {
    return 'Registered rules'
  }

  protected override async read(signal: AbortSignal): Promise<Registry> {
    const controller = new AbortController()
    const request = AbortSignal.any([signal, controller.signal])
    try {
      const [sets, rules, matches] = await Promise.all([
        readPages(registeredRuleSets, request),
        readPages(registeredRules, request),
        readTermMatches(searchedTerms(this.search), request),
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
      this.registry = {
        sets: setGroups,
        local: [...local.values()].sort((a, b) =>
          a.label.localeCompare(b.label),
        ),
        matches,
      }
      return this.registry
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

  protected override willUpdate(changed: PropertyValues<this>) {
    if (changed.has('search')) {
      this.setLimit = visibleBatch
      this.localLimit = visibleBatch
      this.ruleLimits.clear()
    }
  }

  private renderGroup({ group, hits }: GroupHits, open: boolean) {
    const setGroup = 'set' in group ? group : undefined
    const ruleLimit = this.ruleLimits.get(group.key) ?? visibleBatch
    const rows = hits.slice(0, ruleLimit).map(({ rule, shown }) => {
      const href = rulePath(shown, shown === rule ? undefined : shown.version)
      return {
        key: href,
        cells: [
          html`<a data-route href=${href}>${versionedName(shown.name || shown.id, shown.version)}</a>${
            shown === rule
              ? nothing
              : html` <span class="muted">Not the newest version; the newest is ${rule.version}.</span>`
          }${
            rule.archived
              ? html` ${explainValue(html`<pb-badge>Archived</pb-badge>`, archivedExplanations, 'Rule')}`
              : nothing
          }`,
          ...(setGroup ? [] : [shown.owner ?? '—']),
          shown.description ?? '',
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
              ${setGroup.set.archived ? html`<pb-badge>Archived</pb-badge>` : nothing}
              ${setGroup.incomplete ? html`<pb-status-pill status="Repository not compliant"></pb-status-pill>` : nothing}
            </span>
          `
              : nothing
          }
        </summary>
        <div class="group-content">
          ${setGroup?.set.archived ? html`<p>${archivedExplanations['Rule Set']}</p>` : nothing}
          ${setGroup?.set.description ? html`<p>${setGroup.set.description}</p>` : nothing}
          ${
            rows.length > 0
              ? html`
            <pb-data-table .label=${`Rules in ${group.label}`} .name=${setGroup ? 'set-rules' : 'rules'}
              .columns=${setGroup ? setColumns : localColumns} .rows=${rows}
              row-header-column="0"></pb-data-table>
          `
              : html`<p>No matching latest rule registrations.</p>`
          }
          ${
            ruleLimit < hits.length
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
    const search = this.search ?? ''
    const { query, chips } = readFilters(search, ruleFilters)
    const terms = searchTerms(query)
    const kinds = filterValues(chips, 'kind')
    const scopes = filterValues(chips, 'scope')
    const groupSearch = {
      terms,
      kinds,
      archived: filterValues(chips, 'archived'),
      matches: data.matches,
    }
    const sets = matchesFilter(scopes, 'set')
      ? matchingGroups(data.sets, groupSearch)
      : []
    const local = matchesFilter(scopes, 'local')
      ? matchingGroups(data.local, groupSearch)
      : []
    return html`
      <pb-filter-bar label="Search and filter rules" .fields=${ruleFilters} .search=${search}></pb-filter-bar>
      <p class="assistive" role="status">${countLabel(sets.length + local.length, 'matching group', 'matching groups')}</p>
      ${this.scheduledTerms ? html`<p role="status">Searching older versions…</p>` : nothing}
      ${this.searchFailed ? html`<p role="status">Older versions could not be searched. Showing the newest versions only.</p>` : nothing}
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
            terms.join(' '),
            repeat(
              sets.slice(0, this.setLimit),
              (entry) => entry.group.key,
              (entry) => this.renderGroup(entry, terms.length > 0),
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
            terms.join(' '),
            repeat(
              local.slice(0, this.localLimit),
              (entry) => entry.group.key,
              (entry) => this.renderGroup(entry, terms.length > 0),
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
