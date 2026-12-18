import { css, html, nothing, type CSSResult, type TemplateResult } from 'lit'
import {
  registeredVersions,
  type FileManifest,
  type RegisteredVersion,
  type RuleResult,
} from '../api/client'
import { ruleSourceLinks } from '../commit-link'
import '../components/pb-badge'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-external-link'
import '../components/pb-fact-strip'
import type { Fact } from '../components/pb-fact-strip'
import { versionedName } from '../components/pb-rule-set-chip'
import '../components/pb-relative-time'
import '../components/pb-time'
import '../components/pb-tooltip'
import '../components/pb-widget'
import type { Widget } from '../components/pb-widget'
import { repositoryReference } from '../components/repository-reference'
import {
  blockingExplanations,
  explainValue,
} from '../components/value-explanations'
import { executionPointLabel } from '../reported-attestation'
import { newestVersion } from '../version-order'
import { CockpitView } from './cockpit-view'
import { knowledgeDocument, knowledgeStyles } from './knowledge'
import {
  followHistoryBack,
  ruleSetPath,
  type AttestationOrigin,
} from './router'
import {
  selectedVersion,
  versionSelector,
  versionSelectorStyles,
} from './registry-version'
import { scoped } from '../scope'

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

const resultColumns: DataTableColumn[] = [
  { label: executionPointLabel, share: 34, overflow: 'wrap' },
  { label: 'Runs', share: 14 },
  { label: 'Failures', share: 16 },
  { label: 'Last failure', share: 36, overflow: 'wrap' },
]

function resultRow({
  execution_point,
  runs,
  failures,
  last_failure_at,
  never_failed,
}: RuleResult) {
  return {
    key: execution_point,
    cells: [
      execution_point,
      String(runs),
      String(failures),
      never_failed || !last_failure_at
        ? 'Never failed'
        : html`<pb-relative-time .value=${last_failure_at}></pb-relative-time>`,
    ] as const,
  }
}

/** What the ledger counted for the version: runs and failures for each execution point. */
function ruleResults(results: RuleResult[]) {
  return html`
    <h3>Results</h3>
    ${
      results.length > 0
        ? html`<pb-data-table label="Results" name="rule-results" hide-caption
          .columns=${resultColumns} .rows=${results.map(resultRow)}
          row-header-column="0"></pb-data-table>`
        : html`<p class="muted">No results have been reported for this version.</p>`
    }
  `
}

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
  if (!knowledge) {
    return nothing
  }
  return knowledgeDocument(
    Object.entries(knowledgeFields).map(([key, label]) => ({
      label,
      paragraph: text(knowledge[key]),
      items: knowledgeEntries(key, knowledge[key]),
    })),
  )
}

function manifestEntries(manifest: FileManifest | undefined) {
  return Object.entries(manifest ?? {}).map(
    ([path, hash]) => `${path}  ${hash}`,
  )
}

function registeredFiles(version: RegisteredVersion) {
  const { definition, files, shared_files } = version
  if (!(definition || files || shared_files)) {
    return html`<p>This version's registration predates file coverage.</p>`
  }
  return knowledgeDocument(
    [
      {
        label: 'Definition',
        paragraph: definition ? JSON.stringify(definition, null, 2) : undefined,
      },
      { label: 'Files', items: manifestEntries(files) },
      { label: 'Shared files', items: manifestEntries(shared_files) },
    ],
    'Registered files',
  )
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

export class RuleView extends CockpitView<RegisteredVersion[]> {
  static override properties = {
    search: { attribute: false },
    requestedVersion: { attribute: false },
    origin: { attribute: false },
  }
  static override styles = [
    CockpitView.styles as CSSResult,
    versionSelectorStyles,
    knowledgeStyles,
    css`
      @layer components {
        pb-widget {
          margin-block: var(--space-4);
        }
        h3 {
          margin-block: 0;
        }
        pb-data-table {
          margin-block: var(--space-2) var(--space-4);
        }
        article > dl:first-child {
          margin-block-start: 0;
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
          align-items: center;
          gap: var(--space-2);
        }

        .memberships dd {
          display: flex;
          flex-wrap: wrap;
          gap: var(--space-2);
          min-inline-size: 0;
        }
      }
    `,
  ]

  declare search: string
  declare requestedVersion: string | null
  declare origin?: AttestationOrigin
  private positioned = false

  protected override read(signal: AbortSignal) {
    return registeredVersions(new URLSearchParams(this.search), signal)
  }

  protected override heading(versions?: RegisteredVersion[]) {
    const selected = selectedVersion(versions, this.requestedVersion)
    return selected
      ? versionedName(selected.name || selected.id, selected.version)
      : 'Registered rule'
  }

  protected override updated() {
    super.updated()
    if (this.positioned) {
      return
    }
    const target = this.renderRoot.querySelector<Widget>('pb-widget')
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

  protected override content(versions?: RegisteredVersion[]) {
    const selected = selectedVersion(versions, this.requestedVersion)
    const latest = newestVersion(versions)
    const requested = this.requestedVersion
    return html`
      ${selected ? this.summary(selected) : nothing}
      <p>
        ${
          this.origin
            ? html`<a
              href=${scoped(this.origin.attestationPath)}
              @click=${followHistoryBack}
              >Back to attestation</a
            >`
            : html`<a data-route href=${scoped('/rules')}>Back to registered rules</a>`
        }
      </p>
      ${
        selected && versions
          ? html`
            ${
              requested !== null && selected.version !== requested
                ? html`<p>Version <code>${requested}</code> is unavailable.</p>`
                : nothing
            }
            ${versionSelector(this, versions, selected)}
            ${this.version(selected, requested, selected === latest)}
          `
          : nothing
      }
    `
  }

  private summary(version: RegisteredVersion) {
    const facts: Fact[] = [
      {
        term: 'Kind',
        description: html`<pb-badge tone=${version.kind}
          >${version.kind}</pb-badge
        >`,
      },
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
      ${this.memberships(version)}
    `
  }

  private memberships(version: RegisteredVersion) {
    const sets = version.rule_sets ?? []
    if (sets.length === 0) {
      return nothing
    }
    return html`
      <dl class="memberships definitions">
        <dt>Part of</dt>
        <dd>
          ${sets.map(
            (set) => html`
              <pb-rule-set-chip
                .label=${versionedName(set.name || set.id, set.version)}
                .href=${ruleSetPath(set, set.version)}
              ></pb-rule-set-chip>
            `,
          )}
        </dd>
      </dl>
    `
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
        .heading=${`Version ${version.version}`}
        ?accent=${latest}
        ?data-requested-version=${version.version === requested}
      >
        ${latest ? html`<pb-badge slot="metadata">Latest</pb-badge>` : nothing}
        <article>
          <dl class="definitions">
            ${
              version.name
                ? html`<div>
                  <dt>Name</dt>
                  <dd class="plain-text">
                    ${versionedName(version.name, version.version)}
                  </dd>
                </div>`
                : nothing
            }
            <div>
              <dt>Kind</dt>
              <dd><pb-badge tone=${version.kind}>${version.kind}</pb-badge></dd>
            </div>
            <div>
              <dt>Registered</dt>
              <dd><pb-time .value=${version.registered_at}></pb-time></dd>
            </div>
            ${
              version.owner === undefined
                ? nothing
                : html`<div>
                  <dt>Owner</dt>
                  <dd class="plain-text">${version.owner}</dd>
                </div>`
            }
            ${
              version.description
                ? html`<div>
                  <dt>Description</dt>
                  <dd class="plain-text">${version.description}</dd>
                </div>`
                : nothing
            }
            ${
              version.kind === 'review'
                ? html`
                  <div>
                    <dt>Blocking</dt>
                    <dd>${this.blockingBadge(version.blocking)}</dd>
                  </div>
                  <div>
                    <dt>Prompt</dt>
                    <dd class="prompt panel plain-text">${version.prompt}</dd>
                  </div>
                `
                : nothing
            }
          </dl>
          ${ruleResults(version.results)}
          ${ruleKnowledge(version.knowledge)}
          ${registeredFiles(version)}
        </article>
      </pb-widget>
    `
  }
}

customElements.define('pb-rule', RuleView)
