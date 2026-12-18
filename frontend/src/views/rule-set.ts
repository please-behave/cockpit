import { css, html, nothing, type CSSResult } from 'lit'
import {
  ApiError,
  registeredRuleSetVersions,
  registeredVersions,
  ruleSetCompliance,
  type RegisteredRuleSetVersion,
  type RegisteredVersion,
  type RuleIdentity,
  type RuleSetCompliance,
} from '../api/client'
import {
  dispatchAddedFilter,
  filterValues,
  matchesFilter,
  readFilters,
  searchTerms,
  type FilterField,
} from '../components/filter-state'
import '../components/pb-badge'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-filter-bar'
import { versionedName } from '../components/pb-rule-set-chip'
import '../components/pb-section'
import '../components/pb-status-pill'
import '../components/pb-time'
import { memberVerification } from '../components/value-explanations'
import '../components/pb-widget'
import { repositoryReference } from '../components/repository-reference'
import { compareVersions, newestVersion } from '../version-order'
import { CockpitView } from './cockpit-view'
import { knowledgeDocument, knowledgeStyles } from './knowledge'
import { memberRuleColumns, type MemberRuleRow } from './rule-columns'
import {
  selectedVersion,
  versionSelector,
  versionSelectorStyles,
} from './registry-version'
import { rulePath, ruleSetPath } from './router'
import { scoped } from '../scope'

interface RuleSetDetail {
  versions: RegisteredRuleSetVersion[]
  bindings: RuleSetCompliance[]
  /** The registered versions of every member rule, by rule identity. */
  rules: Map<string, RegisteredVersion[]>
}

interface Holding {
  rule: RuleIdentity & { version: string }
  repositories: number
}

interface AdoptionRow extends DataTableRow {
  version: string
  using: number
  meeting: number
  holding?: Holding | undefined
}

interface BindingRow extends DataTableRow {
  repository: string
  version: string
  complete: boolean
  holding: number
}

const boundFilter: FilterField = { key: 'bound' }

const text = (value: unknown) =>
  typeof value === 'string' && value ? value : undefined
const entries = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : []

function object(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return undefined
}

function texts(value: unknown) {
  return entries(value)
    .map(text)
    .filter((entry) => entry !== undefined)
}

function ruleSetKnowledge(knowledge: Record<string, unknown> = {}) {
  return knowledgeDocument([
    { label: 'Purpose', paragraph: text(knowledge.purpose) },
    { label: 'Audience', paragraph: text(knowledge.audience) },
    { label: 'Commonality', paragraph: text(knowledge.commonality) },
    { label: 'Admission criteria', items: texts(knowledge.admission) },
    {
      label: 'Execution points',
      paragraph: text(knowledge.execution_points),
    },
    {
      label: 'Excluded',
      items: entries(knowledge.excluded).flatMap((value) => {
        const entry = object(value)
        const description = text(entry?.description)
        const rationale = text(entry?.rationale)
        const ruleSet = text(entry?.ruleset)
        return description && rationale
          ? [
              html`${description} · ${rationale}${ruleSet ? html` · ${ruleSet}` : nothing}`,
            ]
          : []
      }),
    },
    {
      label: 'Complements',
      items: entries(knowledge.complements).flatMap((value) => {
        const entry = object(value)
        const ruleSet = text(entry?.ruleset)
        const rationale = text(entry?.rationale)
        return ruleSet && rationale ? [html`${ruleSet} · ${rationale}`] : []
      }),
    },
    { label: 'References', items: texts(knowledge.references) },
  ])
}

const ruleKey = ({ source, path, id }: RuleIdentity) =>
  JSON.stringify([source, path, id])

function memberRows(
  version: RegisteredRuleSetVersion,
  rules: Map<string, RegisteredVersion[]>,
): MemberRuleRow[] {
  const roles = new Map<string, string>()
  for (const entry of entries(version.knowledge?.rules)) {
    const record = object(entry)
    const id = text(record?.rule)
    const role = text(record?.role)
    if (id && role) {
      roles.set(id, role)
    }
  }
  return version.members.flatMap((member) => {
    const shown = rules
      .get(ruleKey(member))
      ?.find((rule) => rule.version === member.version)
    if (!shown) {
      return []
    }
    const role = roles.get(member.id) ?? ''
    return [
      {
        key: JSON.stringify([...JSON.parse(ruleKey(member)), member.version]),
        shown,
        role,
        cells: [
          html`<a data-route href=${scoped(rulePath(member, member.version))}>${versionedName(shown.name || shown.id, shown.version)}</a>${
            member.enabled ? nothing : html` <span class="meta">Disabled</span>`
          }`,
          html`<pb-badge tone=${shown.kind}>${shown.kind}</pb-badge>`,
          shown.owner ?? '—',
          shown.description ?? '',
          role,
        ],
      },
    ]
  })
}

function holdingBack(bindings: RuleSetCompliance[]): Holding | undefined {
  const held = new Map<string, Holding>()
  for (const binding of bindings) {
    for (const rule of binding.non_passing_members) {
      const key = JSON.stringify([ruleKey(rule), rule.version])
      const entry = held.get(key) ?? { rule, repositories: 0 }
      entry.repositories += 1
      held.set(key, entry)
    }
  }
  return [...held.values()].sort(
    (a, b) =>
      b.repositories - a.repositories ||
      versionedName(a.rule.id, a.rule.version).localeCompare(
        versionedName(b.rule.id, b.rule.version),
      ),
  )[0]
}

function adoptionRows(
  detail: RuleSetDetail,
  selected: RegisteredRuleSetVersion,
): AdoptionRow[] {
  const registered = new Map(
    detail.versions.map((version) => [version.version, version]),
  )
  const newest = newestVersion(detail.versions)
  const bound = [...new Set(detail.bindings.map(({ version }) => version))]
  return bound
    .sort((a, b) => compareVersions(b, a))
    .map((version) => {
      const bindings = detail.bindings.filter(
        (binding) => binding.version === version,
      )
      const meeting = bindings.filter((binding) => binding.complete).length
      const holding = holdingBack(bindings)
      const known = registered.get(version)
      const label = versionedName(
        known?.name || known?.id || newest?.name || newest?.id || '',
        version,
      )
      return {
        key: version,
        version,
        using: bindings.length,
        meeting,
        holding,
        cells: [
          html`${
            known
              ? html`<a data-route href=${scoped(ruleSetPath(known, version))}>${label}</a>`
              : label
          }${known ? nothing : html` <pb-badge>Unregistered</pb-badge>`}${
            version === selected.version
              ? html` <pb-badge>Selected</pb-badge>`
              : nothing
          }`,
          String(bindings.length),
          String(meeting),
          holding
            ? html`<a data-route href=${scoped(rulePath(holding.rule, holding.rule.version))}>${versionedName(holding.rule.id, holding.rule.version)}</a>`
            : '—',
          holding ? String(holding.repositories) : '—',
        ],
      }
    })
}

const adoptionColumns: DataTableColumn<AdoptionRow>[] = [
  {
    label: 'Version',
    share: 30,
    overflow: 'wrap',
    sorted: 'descending',
    compare: (a, b) => compareVersions(a.version, b.version),
  },
  {
    label: 'Repositories using',
    share: 15,
    compare: (a, b) => a.using - b.using,
  },
  {
    label: 'Repositories meeting',
    share: 15,
    compare: (a, b) => a.meeting - b.meeting,
  },
  {
    label: 'Holding back most',
    share: 28,
    overflow: 'wrap',
    compare: (a, b) =>
      (a.holding
        ? versionedName(a.holding.rule.id, a.holding.rule.version)
        : ''
      ).localeCompare(
        b.holding
          ? versionedName(b.holding.rule.id, b.holding.rule.version)
          : '',
      ),
  },
  {
    label: 'Held back',
    share: 12,
    compare: (a, b) =>
      (a.holding?.repositories ?? 0) - (b.holding?.repositories ?? 0),
  },
]

function bindingRow(binding: RuleSetCompliance): BindingRow {
  const { repository, version, complete, registered } = binding
  const rules = binding.non_passing_members
  return {
    key: JSON.stringify([repository, version]),
    repository,
    version,
    complete,
    holding: rules.length,
    filters: { bound: { value: version } },
    cells: [
      repositoryReference(repository),
      html`${version}${registered ? nothing : html` <span class="muted">Unregistered</span>`}`,
      html`<pb-status-pill .status=${complete ? 'Complete' : 'Incomplete'}></pb-status-pill>`,
      rules.length === 0
        ? '—'
        : html`${rules.map(
            (rule) => html`<div>
              <a data-route href=${scoped(rulePath(rule, rule.version))}>${versionedName(rule.id, rule.version)}</a>
              <pb-status-pill .status=${rule.status}></pb-status-pill>
              ${memberVerification(rule)}
            </div>`,
          )}`,
    ],
  }
}

const bindingColumns: DataTableColumn<BindingRow>[] = [
  {
    label: 'Repository',
    share: 30,
    compare: (a, b) => a.repository.localeCompare(b.repository),
  },
  {
    label: 'Version',
    share: 16,
    filterKey: 'bound',
    compare: (a, b) => compareVersions(a.version, b.version),
  },
  {
    label: 'Outcome',
    share: 14,
    sorted: 'ascending',
    compare: (a, b) => Number(a.complete) - Number(b.complete),
  },
  {
    label: 'Non-passing rules',
    share: 40,
    overflow: 'wrap',
    compare: (a, b) => a.holding - b.holding,
  },
]

function matchingBindings(rows: BindingRow[], search: string) {
  const { query, chips } = readFilters(search, [boundFilter])
  const bound = filterValues(chips, 'bound')
  const terms = searchTerms(query)
  return rows.filter(
    (row) =>
      matchesFilter(bound, row.version) &&
      terms.every((term) => row.repository.toLowerCase().includes(term)),
  )
}

async function readMemberRules(
  versions: RegisteredRuleSetVersion[],
  signal: AbortSignal,
) {
  const identities = new Map(
    versions
      .flatMap(({ members }) => members)
      .map(({ source, path, id }) => [
        ruleKey({ source, path, id }),
        { source, path, id },
      ]),
  )
  const found = await Promise.all(
    [...identities].map(
      async ([key, identity]) =>
        [
          key,
          await registeredVersions(new URLSearchParams(identity), signal),
        ] as const,
    ),
  )
  const rules = new Map<string, RegisteredVersion[]>(found)
  return rules
}

function adoptionSection(
  data: RuleSetDetail,
  selected: RegisteredRuleSetVersion,
) {
  return html`
    <section aria-labelledby="adoption">
      <pb-section><h2 slot="heading" id="adoption">Adoption by version</h2></pb-section>
      ${
        data.bindings.length > 0
          ? html`<pb-data-table label="Adoption by version" hide-caption name="rule-set-adoption"
            .columns=${adoptionColumns} .rows=${adoptionRows(data, selected)} row-header-column="0"></pb-data-table>`
          : html`<p>No repositories currently apply this Rule Set at check.</p>`
      }
    </section>`
}

export class RuleSetView extends CockpitView<RuleSetDetail> {
  static override properties = {
    search: { attribute: false },
    query: { attribute: false },
    requestedVersion: { attribute: false },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    versionSelectorStyles,
    knowledgeStyles,
    css`
    @layer components {
      .plain-text { white-space: pre-wrap; }
      :host { overflow-wrap: anywhere; }
      section, pb-widget { margin-block-start: var(--space-4); }
      h3 { margin-block: 0; }
      pb-data-table, pb-filter-bar { margin-block-start: var(--space-3); }
    }
  `,
  ]

  declare search: string
  /** The whole query: the identity, the version and the filters of the repositories. */
  declare query: string
  declare requestedVersion: string | null

  constructor() {
    super()
    this.addEventListener('filter-add', (event) =>
      dispatchAddedFilter(this, this.query, [boundFilter], event),
    )
  }

  protected override async read(signal: AbortSignal): Promise<RuleSetDetail> {
    const versions = await registeredRuleSetVersions(
      new URLSearchParams(this.search),
      signal,
    )
    const [first] = versions
    if (!first) {
      throw new ApiError('request_failed')
    }
    const [bindings, rules] = await Promise.all([
      ruleSetCompliance(first, signal),
      readMemberRules(versions, signal),
    ])
    for (const { members } of versions) {
      for (const member of members) {
        if (
          !rules
            .get(ruleKey(member))
            ?.some((rule) => rule.version === member.version)
        ) {
          throw new ApiError('ledger_unavailable')
        }
      }
    }
    return { versions, bindings, rules }
  }

  protected override heading(data?: RuleSetDetail) {
    const selected = selectedVersion(data?.versions, this.requestedVersion)
    return selected
      ? versionedName(selected.name || selected.id, selected.version)
      : 'Registered Rule Set'
  }

  private repositories(data: RuleSetDetail) {
    if (data.bindings.length === 0) {
      return nothing
    }
    const bound = [
      ...new Set(data.bindings.map(({ version }) => version)),
    ].sort((a, b) => compareVersions(b, a))
    const rows = data.bindings
      .map(bindingRow)
      .sort(
        (a, b) =>
          Number(a.complete) - Number(b.complete) ||
          a.repository.localeCompare(b.repository) ||
          compareVersions(b.version, a.version),
      )
    const matching = matchingBindings(rows, this.query)
    return html`
      <section aria-labelledby="repositories">
        <pb-section><h2 slot="heading" id="repositories">Repositories at check</h2></pb-section>
        <pb-filter-bar label="Search and filter repositories" .fields=${[{ ...boundFilter, values: bound }]}
          .search=${this.query}></pb-filter-bar>
        ${
          matching.length > 0
            ? html`<pb-data-table label="Repositories at check" hide-caption name="rule-set-repositories"
              .columns=${bindingColumns} .rows=${matching} row-header-column="0"></pb-data-table>`
            : html`<pb-empty-state heading="No matching repositories"
              message="Try changing the filters."></pb-empty-state>`
        }
      </section>`
  }

  private version(data: RuleSetDetail, selected: RegisteredRuleSetVersion) {
    const latest = selected === newestVersion(data.versions)
    const members = memberRows(selected, data.rules)
    return html`
      ${versionSelector(this, data.versions, selected)}
      <pb-widget .heading=${`Version ${selected.version}`} ?accent=${latest}>
        ${latest ? html`<pb-badge slot="metadata">Latest</pb-badge>` : nothing}
        <span slot="metadata" class="meta">Registered <pb-time .value=${selected.registered_at}></pb-time></span>
        <article>
          <h3>Members</h3>
          ${
            members.length > 0
              ? html`<pb-data-table label="Member rules" hide-caption name="rule-set-members"
                .columns=${memberRuleColumns} row-header-column="0" .rows=${members}></pb-data-table>`
              : html`<p>No member rules are registered for this version.</p>`
          }
          ${ruleSetKnowledge(selected.knowledge)}
        </article>
      </pb-widget>`
  }

  protected override content(data?: RuleSetDetail) {
    const selected = selectedVersion(data?.versions, this.requestedVersion)
    return html`
      ${selected?.description ? html`<p class="plain-text">${selected.description}</p>` : nothing}
      <p><a data-route href=${scoped('/rules')}>Back to registered rules</a></p>
      ${
        data && selected
          ? html`
        ${
          this.requestedVersion !== null &&
          selected.version !== this.requestedVersion
            ? html`<p>Version <code>${this.requestedVersion}</code> is unavailable.</p>`
            : nothing
        }
        ${adoptionSection(data, selected)}
        ${this.repositories(data)}
        ${this.version(data, selected)}
      `
          : nothing
      }
    `
  }
}

customElements.define('pb-rule-set', RuleSetView)
