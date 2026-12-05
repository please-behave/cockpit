import { type CSSResult, css, html, nothing } from 'lit'
import { ifDefined } from 'lit/directives/if-defined.js'
import {
  ApiError,
  type Attestation,
  type BoundRuleSet,
  getAttestation,
  type RegisteredRuleSetVersion,
  type RuleIdentity,
  registeredRuleSetVersions,
} from '../api/client'
import '../components/pb-commit-link'
import type {
  DataTableColumn,
  DataTableGroup,
} from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-fact-strip'
import { shortName } from '../components/pb-short-name'
import '../components/pb-status-pill'
import '../components/pb-relative-time'
import {
  repositoryReference,
  repositoryReferenceStyles,
} from '../components/repository-reference'
import '../components/pb-tooltip'
import {
  explainValue,
  overallExplanations,
  verificationExplanations,
} from '../components/value-explanations'
import {
  contextLabel,
  executionPointLabel,
  reportedExecutionPoint,
  reportedSender,
  senderLabel,
} from '../reported-attestation'
import {
  type Result,
  type ResultRow,
  resultColumns,
  resultRow,
  teaser,
} from './attestation-results'
import { CockpitView } from './cockpit-view'
import { followHistoryBack, ruleSetPath } from './router'

const columns: DataTableColumn<ResultRow>[] = [
  ...resultColumns,
  {
    label: 'Verification',
    mode: 'content',
    compare: (a, b) =>
      a.result.verification.status.localeCompare(b.result.verification.status),
  },
]

function verificationCell(verification: Result['verification']) {
  const verified = verification.status === 'verified'
  const label = verified ? 'Verified' : 'Unverified'
  return explainValue(
    html`<pb-status-pill .status=${label}></pb-status-pill>`,
    verificationExplanations,
    verified ? 'verified' : verification.reason,
  )
}

type ResultGroup = DataTableGroup<ResultRow> & { rows: ResultRow[] }

interface Detail {
  attestation: Attestation
  sets: {
    binding: BoundRuleSet
    registration: RegisteredRuleSetVersion | undefined
  }[]
}

function versionKey({
  source,
  path,
  id,
  version,
}: RuleIdentity & { version?: string }) {
  return JSON.stringify([source, path, id, version])
}

function resultGroups({ attestation, sets }: Detail): ResultGroup[] {
  const byMember = new Map<string, Set<ResultGroup>>()
  const groups = sets.map(({ binding, registration }) => {
    const description = teaser(binding.description)
    const link = html`<a data-route href=${ruleSetPath(binding, binding.version)}
      aria-description=${ifDefined(description)}>${registration?.name || binding.id} <span class="muted">· ${binding.version}</span></a>`
    const group: ResultGroup = {
      key: versionKey(binding),
      heading: description
        ? html`<pb-tooltip external-trigger .description=${description}>${link}</pb-tooltip>`
        : link,
      rows: [],
    }
    for (const member of registration?.members ?? []) {
      const key = versionKey(member)
      const memberships = byMember.get(key) ?? new Set<ResultGroup>()
      memberships.add(group)
      byMember.set(key, memberships)
    }
    return group
  })
  const local: ResultGroup = { key: 'local', heading: 'Local rules', rows: [] }
  const unassigned: ResultGroup = {
    key: 'unassigned',
    heading: 'Unassigned',
    rows: [],
  }

  attestation.results.forEach((result, index) => {
    const memberships = result.rule && byMember.get(versionKey(result.rule))
    const fallback =
      sets.length > 0 && result.rule?.source === attestation.repository
        ? local
        : unassigned
    const row = resultRow(result, index)
    row.cells = [...row.cells, verificationCell(result.verification)]
    for (const group of memberships ?? [fallback]) {
      group.rows.push(row)
    }
  })

  return [
    ...groups,
    ...[local, unassigned].filter((group) => group.rows.length > 0),
  ]
}

export class DetailView extends CockpitView<Detail> {
  static override properties = {
    attestationId: { attribute: false },
    origin: { attribute: false },
  }
  static override styles = [
    repositoryReferenceStyles,
    CockpitView.styles as CSSResult,
    css`
    @layer components {
      pb-fact-strip + p {
        margin-block: var(--space-2) var(--space-6);
      }

      pb-data-table {
        container-type: inline-size;
      }

      pb-data-table::part(group-heading) {
        /* Let the result cells size the columns independently of the heading link. */
        contain: inline-size;
        max-inline-size: calc(100cqi - 2 * var(--control-padding-inline));
      }

      pb-data-table::part(rule-name) {
        min-inline-size: min(16rem, 100cqi);
      }

    }
  `,
  ]

  declare attestationId: string
  declare origin: 'dashboard' | 'history' | undefined

  protected override async read(signal: AbortSignal): Promise<Detail> {
    const attestation = await getAttestation(this.attestationId, signal)
    const bindings = new Map(
      (attestation.rule_sets ?? []).map((binding) => [
        versionKey(binding),
        binding,
      ]),
    )
    const histories = new Map<string, Promise<RegisteredRuleSetVersion[]>>()
    const sets = await Promise.all(
      [...bindings.values()].map(async (binding) => {
        const { source, path, id } = binding
        const identity = new URLSearchParams({ source, path, id })
        const key = identity.toString()
        let history = histories.get(key)
        if (!history) {
          history = registeredRuleSetVersions(identity, signal).catch(
            (error) => {
              if (
                error instanceof ApiError &&
                error.code === 'rule_set_not_found'
              ) {
                return []
              }
              throw error
            },
          )
          histories.set(key, history)
        }
        const registration = (await history).find(
          (set) => set.version === binding.version,
        )
        return { binding, registration }
      }),
    )
    return { attestation, sets }
  }

  protected override heading(detail?: Detail) {
    return detail ? shortName(detail.attestation.repository) : 'Attestation'
  }

  protected override content(detail?: Detail) {
    return html`
      ${this.backLink()}
      ${detail ? this.results(detail) : nothing}
    `
  }

  private backLink() {
    if (!this.origin) {
      return html`<p><a data-route href="/">Back to dashboard</a></p>`
    }
    const history = this.origin === 'history'
    return html`<p><a href=${history ? '/attestations' : '/'} @click=${followHistoryBack}>
      ${history ? 'Back to attestations' : 'Back to dashboard'}
    </a></p>`
  }

  private results(detail: Detail) {
    const { attestation } = detail
    const items = [
      {
        term: 'Overall',
        description: explainValue(
          html`<pb-status-pill .status=${attestation.overall}></pb-status-pill>`,
          overallExplanations,
          attestation.overall,
        ),
      },
      {
        term: executionPointLabel,
        description: reportedExecutionPoint(attestation),
      },
      {
        term: senderLabel,
        description: reportedSender(attestation),
      },
      ...(attestation.context
        ? [{ term: contextLabel, description: attestation.context }]
        : []),
      ...(attestation.commit
        ? [
            {
              term: 'Commit',
              description: html`<pb-commit-link full .repository=${attestation.repository}
        .commit=${attestation.commit}></pb-commit-link>`,
            },
          ]
        : []),
      ...(attestation.linked_commit
        ? [
            {
              term: "Commit linked by the sender's local hook",
              description: html`<pb-commit-link full .repository=${attestation.repository}
        .commit=${attestation.linked_commit}></pb-commit-link>`,
            },
          ]
        : []),
      {
        term: 'Reported',
        description: html`<pb-relative-time .value=${attestation.received_at}></pb-relative-time>`,
      },
      {
        term: 'Attestation ID',
        description: html`<code>${attestation.id}</code>`,
      },
      {
        term: 'Repository',
        description: repositoryReference(attestation.repository),
      },
    ]
    return html`
      <pb-fact-strip .items=${items}></pb-fact-strip>
      <p class="meta">The sender and agent are self-reported.</p>
      <pb-data-table label="Rules" .columns=${columns} row-header-column="0" .groups=${resultGroups(detail)}></pb-data-table>
    `
  }
}

customElements.define('pb-attestation', DetailView)
