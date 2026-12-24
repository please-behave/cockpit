import {
  css,
  html,
  nothing,
  type CSSResult,
  type PropertyValues,
  type TemplateResult,
} from 'lit'
import {
  ApiError,
  type FileManifest,
  type RegisteredVersion,
  readRegistryPages,
  registeredRules,
  registeredVersions,
  type RuleFailures,
  ruleFailures,
} from '../api/client'
import { getRuleUsage, type RuleUsage } from '../api/rule-usage'
import { ruleSourceLinks } from '../commit-link'
import { dispatchAddressChange } from '../components/filter-state'
import { countingNotes, glossaryLink } from '../components/counting-notes'
import '../components/pb-badge'
import '../components/pb-breadcrumb'
import '../components/pb-commit-link'
import type { DataTableOrder } from '../components/pb-data-table'
import '../components/pb-external-link'
import '../components/pb-fact-strip'
import type { Fact } from '../components/pb-fact-strip'
import '../components/pb-period-control'
import { versionedName } from '../components/pb-rule-set-chip'
import '../components/pb-time'
import '../components/pb-tooltip'
import '../components/pb-widget'
import type { Widget } from '../components/pb-widget'
import { repositoryReference } from '../components/repository-reference'
import {
  blockingExplanations,
  explainValue,
} from '../components/value-explanations'
import { KeyedRead } from '../keyed-read'
import { OpenLists } from '../open-lists'
import { defaultPeriod, type PeriodDays, periodOf } from '../period'
import { disclosureStyles } from '../styles/controls'
import { newestVersion } from '../version-order'
import { orderedAddress } from './list-order'
import { CockpitView } from './cockpit-view'
import { knowledgeDocument, knowledgeStyles } from './knowledge'
import { periodQuery } from './overview-trend'
import {
  effectivenessBlock,
  type RuleEffect,
  readRuleEffect,
  ruleVerdict,
  unregisteredVerdict,
  whereItFailsBlock,
} from './rule-effect'
import { whoRunsItBlock } from './rule-usage'
import { kindLabel, type RuleReads, readRuleReports } from './rule-numbers'
import { rulePath, ruleSetPath } from './router'
import {
  selectedVersion,
  versionSelector,
  versionSelectorStyles,
} from './registry-version'
import { dayOf } from '../time-zone'

const knowledgeFields = {
  purpose: 'Purpose',
  problem: 'Problem',
  value: 'Value',
  conditions: 'Conditions',
  success_criteria: 'Success criteria',
  out_of_scope: 'Out of scope',
  limitations: 'Limitations',
  placement: 'Placement',
  references: 'References',
} as const

const digestPrefix = 7

/** Keeps the scheme and the start of the hash; the tooltip holds the full value. */
function shortDigest(digest: string) {
  const cut = digest.lastIndexOf(':') + 1
  return digest.slice(0, cut + digestPrefix)
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function statementEntry(
  key: string,
  item: unknown,
): (string | TemplateResult)[] {
  if (!item || typeof item !== 'object') {
    return []
  }
  const record = item as Record<string, unknown>
  const isCondition = key === 'conditions'
  const statement = text(isCondition ? record.statement : record.description)
  if (!statement) {
    return []
  }
  const reason = text(isCondition ? record.rationale : record.owner)
  return [
    html`${statement}${
      reason ? html`<div>${isCondition ? '' : 'Rule '}${reason}</div>` : nothing
    }`,
  ]
}

function knowledgeEntries(
  key: string,
  value: unknown,
): (string | TemplateResult)[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.flatMap((item): (string | TemplateResult)[] => {
    if (key === 'conditions' || key === 'out_of_scope') {
      return statementEntry(key, item)
    }
    const entry = text(item)
    return entry ? [entry] : []
  })
}

function ruleKnowledge(knowledge: Record<string, unknown> | undefined) {
  const document = knowledgeDocument(
    Object.entries(knowledgeFields).map(([key, label]) => ({
      label,
      paragraph: text(knowledge?.[key]),
      items: knowledgeEntries(key, knowledge?.[key]),
    })),
    '',
  )
  return html`<h2 id="why">Why this rule exists</h2>${
    document === nothing
      ? html`<p>The registration of this version states no reason for the rule.</p>`
      : document
  }`
}

function manifestEntries(manifest: FileManifest | undefined) {
  return Object.entries(manifest ?? {}).map(
    ([path, hash]) => `${path}  ${hash}`,
  )
}

function registeredFiles(version: RegisteredVersion) {
  const { definition, files, shared_files } = version
  if (!(definition || files || shared_files)) {
    return nothing
  }
  return html`${knowledgeDocument(
    [
      {
        label: 'Definition',
        paragraph: definition ? JSON.stringify(definition, null, 2) : undefined,
      },
      { label: 'Files', items: manifestEntries(files) },
      { label: 'Shared files', items: manifestEntries(shared_files) },
    ],
    'Registered files',
  )}`
}

function provenance(version: RegisteredVersion): Fact[] {
  const { source, path, id, commit, digest } = version
  const links = ruleSourceLinks(source, path, commit)
  const shortCommit = Array.from(commit).slice(0, 7).join('')
  return [
    {
      term: 'Repository',
      description: html`${repositoryReference(source)}${
        links.repository
          ? html` <pb-external-link
            .href=${links.repository}
            text="GitHub"
            .description=${`Repository ${source}`}
          ></pb-external-link>`
          : nothing
      }`,
    },
    {
      term: 'Path',
      description: links.directory
        ? html`<pb-external-link
            .href=${links.directory}
            .text=${path}
            .description=${`Directory ${path} at commit ${shortCommit}`}
          ></pb-external-link>`
        : path,
    },
    {
      term: 'Definition',
      description: links.definition
        ? html`<pb-external-link
            .href=${links.definition}
            text="rule.toml"
            .description=${`rule.toml at commit ${shortCommit}`}
          ></pb-external-link>`
        : 'rule.toml',
    },
    { term: 'Rule ID', description: id },
    {
      term: 'Commit',
      description: html`<pb-commit-link
        github-only
        .repository=${source}
        .commit=${commit}
      ></pb-commit-link>`,
    },
    {
      term: 'Digest',
      description: html`<pb-tooltip
        text-value
        .description=${digest}
        .visibleText=${shortDigest(digest)}
        >${shortDigest(digest)}</pb-tooltip
      >`,
    },
  ]
}

/** The registered versions of a rule, empty for an identifier nobody registered, and whether it is archived. */
interface RuleDetail {
  versions: RegisteredVersion[]
  archived: boolean
}

/** Whether the registry lists the rule as archived, found through the registry search by its ID. */
async function archivedOf(identity: URLSearchParams, signal: AbortSignal) {
  const id = identity.get('id')
  if (!id) {
    return false
  }
  const found = await readRegistryPages(
    (before, pageSignal) => registeredRules(before, pageSignal, id),
    signal,
  )
  return found.some(
    (rule) =>
      rule.source === identity.get('source') &&
      rule.path === identity.get('path') &&
      rule.id === id &&
      rule.archived,
  )
}

async function readVersions(identity: URLSearchParams, signal: AbortSignal) {
  try {
    return await registeredVersions(identity, signal)
  } catch (error) {
    if (error instanceof ApiError && error.code === 'rule_not_found') {
      return []
    }
    throw error
  }
}

const recentDays = 7
const dayLength = 86_400_000

/** The day of the first registration when it lies fewer than seven days back. */
function registeredRecently(versions: readonly RegisteredVersion[]) {
  const first = versions
    .map((version) => version.registered_at)
    .sort()
    .at(0)
  return first !== undefined &&
    Date.now() - Date.parse(first) < recentDays * dayLength
    ? dayOf(first)
    : undefined
}

export class RuleView extends CockpitView<RuleDetail> {
  static override properties = {
    search: { attribute: false },
    query: { attribute: false },
    requestedVersion: { attribute: false },
  }
  static override styles = [
    CockpitView.styles as CSSResult,
    disclosureStyles,
    versionSelectorStyles,
    knowledgeStyles,
    css`
      @layer components {
        .head {
          margin-block-start: var(--space-4);
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: var(--space-3);
          justify-items: start;
        }
        .verdict {
          margin-block: var(--space-3);
        }
        section {
          margin-block: var(--space-5);
        }
        h2 {
          margin-block: 0 var(--space-2);
        }
        pb-widget {
          margin-block: var(--space-4);
        }
        h3 {
          margin-block: 0;
        }
        pb-data-table,
        pb-time-series {
          margin-block: var(--space-2) var(--space-4);
        }
        article > dl:first-child {
          margin-block-start: 0;
        }
        .shares {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr));
          gap: var(--space-3);
          margin-block: var(--space-3);
          padding: 0;
          list-style: none;
        }
        .shares li > span {
          display: block;
        }
        dl {
          margin-block: var(--space-4);
        }
        dl:last-child {
          margin-block-end: 0;
        }
        dl > div + div {
          margin-block-start: var(--space-3);
        }
        dd {
          margin-inline-start: 0;
        }
        ul {
          margin-block: 0;
          padding-inline-start: var(--space-4);
        }
        .plain-text {
          white-space: pre-wrap;
          overflow-wrap: anywhere;
        }
        .prompt {
          margin-block-start: var(--space-1);
          padding: var(--space-3);
        }
        .introduction {
          overflow-wrap: anywhere;
        }
        pb-fact-strip {
          margin-block-start: var(--space-4);
        }
        .memberships {
          display: flex;
          flex-wrap: wrap;
          gap: var(--space-2);
          min-inline-size: 0;
        }
      }
    `,
  ]

  declare search: string
  /** The whole query of the address, with the version and the period. */
  declare query: string
  declare requestedVersion: string | null
  private positioned = false
  private detail: RuleDetail | undefined
  private readonly effect = new KeyedRead<RuleEffect>(this)
  private readonly places = new KeyedRead<RuleFailures>(this)
  private readonly usage = new KeyedRead<RuleUsage>(this)
  private readonly unregistered = new KeyedRead<RuleReads>(this)
  private readonly lists = new OpenLists(this)

  constructor() {
    super()
    this.addEventListener('order-change', (event) => {
      const order = (event as CustomEvent<DataTableOrder>).detail
      dispatchAddressChange(this, orderedAddress(this.query ?? '', order))
    })
  }

  protected override async read(signal: AbortSignal) {
    const identity = new URLSearchParams(this.search)
    const [versions, archived] = await Promise.all([
      readVersions(identity, signal),
      archivedOf(identity, signal),
    ])
    this.detail = { versions, archived }
    return this.detail
  }

  private get period(): PeriodDays {
    return periodOf(new URLSearchParams(this.query ?? '').get('period'))
  }

  /** Starts the reads of the period when the shown version or the period changed. */
  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    const { detail, period } = this
    if (!detail) {
      return
    }
    const { params, from, to } = periodQuery('all=true', period)
    const selected = selectedVersion(detail.versions, this.requestedVersion)
    this.usage.follow(selected && this.search, (signal) =>
      getRuleUsage(selected ?? { source: '', path: '', id: '' }, signal),
    )
    this.followVersion(selected, period, { params, from, to })
    this.unregistered.follow(
      selected ? undefined : `${this.search} ${period} ${to}`,
      (signal) => readRuleReports(params, signal),
    )
  }

  private followVersion(
    selected: RegisteredVersion | undefined,
    period: PeriodDays,
    { params, from, to }: ReturnType<typeof periodQuery>,
  ) {
    if (!selected) {
      this.effect.follow(undefined, () => Promise.reject())
      this.places.follow(undefined, () => Promise.reject())
      return
    }
    const key = JSON.stringify([
      rulePath(selected, selected.version),
      period,
      to,
    ])
    this.effect.follow(key, (signal) =>
      readRuleEffect(selected, params, signal),
    )
    this.places.follow(key, (signal) =>
      ruleFailures(
        new URLSearchParams({
          rule_source: selected.source,
          rule_path: selected.path,
          rule_id: selected.id,
          rule_version: selected.version,
          from,
          to,
        }),
        signal,
      ),
    )
  }

  private readonly choosePeriod = (event: Event) => {
    const params = new URLSearchParams(this.query ?? '')
    const period = (event as CustomEvent<PeriodDays>).detail
    params.delete('period')
    if (period !== defaultPeriod) {
      params.set('period', String(period))
    }
    dispatchAddressChange(this, `?${params}`)
  }

  protected override heading(detail?: RuleDetail) {
    const selected = selectedVersion(detail?.versions, this.requestedVersion)
    if (selected) {
      return versionedName(selected.name || selected.id, selected.version)
    }
    return detail
      ? (new URLSearchParams(this.search).get('id') ?? 'Rule')
      : 'Rule'
  }

  protected override breadcrumb(detail?: RuleDetail) {
    return html`<pb-breadcrumb .crumbs=${[
      { label: 'Rules', href: '/rules' },
      { label: this.heading(detail) },
    ]}></pb-breadcrumb>`
  }

  protected override updated() {
    super.updated()
    if (this.positioned) {
      return
    }
    const target = this.renderRoot.querySelector<Widget>('pb-widget.version')
    if (!target) {
      return
    }
    this.positioned = true
    if (!target.hasAttribute('data-requested-version')) {
      return
    }
    // The view's initial heading focus runs when the update completes.
    void this.updateComplete.then(() => target.focusHeading())
  }

  protected override content(detail?: RuleDetail) {
    if (!detail) {
      return html``
    }
    const { versions, archived } = detail
    const selected = selectedVersion(versions, this.requestedVersion)
    const head = html`<div class="head">
      <pb-period-control .value=${this.period} @period-select=${this.choosePeriod}></pb-period-control>
    </div>`
    if (!selected) {
      return html`${head}${unregisteredVerdict(
        new URLSearchParams(this.search),
        this.period,
        this.unregistered.state,
      )}`
    }
    const latest = newestVersion(versions)
    const requested = this.requestedVersion
    const { from, to } = periodQuery('', this.period)
    return html`
      ${this.summary(selected)}
      ${head}
      ${ruleVerdict(
        {
          archived,
          registeredRecently: registeredRecently(versions),
          newest:
            latest && latest !== selected
              ? {
                  version: latest.version,
                  href: rulePath(latest, latest.version),
                }
              : undefined,
          shown: selected.version,
        },
        this.period,
        this.effect.state,
        this.places.state,
      )}
      <section aria-labelledby="effectiveness">
        <h2 id="effectiveness">Effectiveness of version ${selected.version}</h2>
        ${effectivenessBlock(this.effect.state, { from, to })}
      </section>
      ${whoRunsItBlock(this.usage.state, selected.version, this.query, this.lists, this.usage.retry)}
      <section aria-labelledby="where">
        <h2 id="where">Where it fails</h2>
        ${whereItFailsBlock(this.places.state, this.period, selected)}
      </section>
      <section aria-labelledby="why">${ruleKnowledge(selected.knowledge)}</section>
      <section aria-labelledby="definition">
        <h2 id="definition">Definition</h2>
        ${
          requested !== null && selected.version !== requested
            ? html`<p>Version <code>${requested}</code> is unavailable.</p>`
            : nothing
        }
        ${versionSelector(this, versions, selected)}
        ${this.version(selected, requested, selected === latest)}
      </section>
      ${countingNotes([
        html`${glossaryLink('Failed')} and ${glossaryLink('Could not run')} are counted apart, ${glossaryLink('Rate')} is
          Failed per run, and ${glossaryLink('Last problem')} is the newest day with either.`,
        html`${glossaryLink('Local reruns')} count further local runs of a commit after one that did not pass.`,
        html`A result is ${glossaryLink('Verified', 'verified')} when the files that ran match the registered files of its
          version.`,
      ])}
    `
  }

  private summary(version: RegisteredVersion) {
    const facts: Fact[] = [
      { term: 'Kind', description: kindLabel(version.kind) },
    ]
    if (version.kind === 'review') {
      facts.push({
        term: 'Blocking',
        description: this.blockingBadge(version.blocking),
      })
    }
    facts.push(
      {
        term: 'Registered',
        description: html`<pb-time .value=${version.registered_at}></pb-time>`,
      },
      ...provenance(version),
    )

    return html`
      ${
        version.description
          ? html`<p class="introduction plain-text">${version.description}</p>`
          : nothing
      }
      <pb-fact-strip .items=${facts}></pb-fact-strip>
    `
  }

  private memberships(version: RegisteredVersion) {
    const sets = version.rule_sets ?? []
    return html`<div>
      <dt>Used in</dt>
      <dd class="memberships">
        ${
          sets.length === 0
            ? 'No registered Rule Set'
            : sets.map(
                (set) => html`
                  <pb-rule-set-chip
                    .label=${versionedName(set.name || set.id, set.version)}
                    .href=${ruleSetPath(set, set.version)}
                  ></pb-rule-set-chip>
                `,
              )
        }
      </dd>
    </div>`
  }

  private blockingBadge(blocking: boolean | undefined) {
    const label = blocking ? 'Blocking' : 'Non-blocking'
    return explainValue(
      html`<pb-badge tone=${blocking ? 'blocking' : 'neutral'}
        >${label}</pb-badge
      >`,
      blockingExplanations,
      label,
    )
  }

  private version(
    version: RegisteredVersion,
    requested: string | null,
    latest: boolean,
  ) {
    return html`
      <pb-widget
        class="version"
        .heading=${`Version ${version.version}`}
        ?accent=${latest}
        ?data-requested-version=${version.version === requested}
      >
        ${latest ? html`<pb-badge slot="metadata">Latest</pb-badge>` : nothing}
        <article>
          <dl class="definitions">
            ${this.memberships(version)}
            ${
              version.owner === undefined
                ? nothing
                : html`<div>
                  <dt>Owner</dt>
                  <dd class="plain-text">${version.owner}</dd>
                </div>`
            }
            ${
              version.kind === 'review'
                ? html`<div>
                  <dt>Prompt</dt>
                  <dd class="prompt panel plain-text">${version.prompt}</dd>
                </div>`
                : nothing
            }
          </dl>
          ${registeredFiles(version)}
        </article>
      </pb-widget>
    `
  }
}

customElements.define('pb-rule', RuleView)
