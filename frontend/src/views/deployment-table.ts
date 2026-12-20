import { html } from 'lit'
import type {
  CompletedRuleSet,
  Deployment,
  DeploymentTarget,
} from '../api/client'
import type {
  DataTableColumn,
  DataTableGroup,
  DataTableRow,
} from '../components/pb-data-table'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-relative-time'
import { counted } from '../line-breaks'
import { shortName } from '../components/pb-short-name'
import { repositoryReference } from '../components/repository-reference'
import '../components/pb-rule-set-summary'
import { outcomeLabel } from '../components/pb-status-pill'
import '../components/pb-tooltip'
import { releasePath } from './router'
import { authMethodLabels, compareAuthMethods, senderCell } from './sender'
import { scoped } from '../scope'

export const statuses = [
  'ERROR',
  'FAIL',
  'release not recorded',
  'No evidence',
  'PASS',
] as const
type EvidenceStatus = (typeof statuses)[number]

export function evidenceStatus(entry: Deployment): EvidenceStatus {
  if (entry.state === 'release_not_recorded') {
    return 'release not recorded'
  }
  return entry.evidence?.overall ?? 'No evidence'
}

export function targetKey({ owner, name }: DeploymentTarget) {
  return JSON.stringify([owner, name])
}

export function targetLabel({ owner, name }: DeploymentTarget) {
  return `${owner} · ${name}`
}

export function compareEvidence(a: Deployment, b: Deployment) {
  return compareStatus(evidenceStatus(a), evidenceStatus(b))
}

export function compareStatus(a: EvidenceStatus, b: EvidenceStatus) {
  return statuses.indexOf(a) - statuses.indexOf(b)
}

export function compareRuleSets(
  a: readonly CompletedRuleSet[],
  b: readonly CompletedRuleSet[],
) {
  const names = (sets: readonly CompletedRuleSet[]) =>
    sets.map(({ name, version }) => `${name}@${version}`).join(' ')
  return a.length - b.length || names(a).localeCompare(names(b))
}

function compareTargets(a: Deployment, b: Deployment) {
  return targetLabel(a.target).localeCompare(targetLabel(b.target))
}

function compareDeploymentReference(a: Deployment, b: Deployment) {
  return (a.version ?? a.reported_commit ?? '').localeCompare(
    b.version ?? b.reported_commit ?? '',
  )
}

type Identity = 'repository' | 'target'

type DeploymentRow = DataTableRow & { entry: Deployment }

const facts: DataTableColumn<DeploymentRow>[] = [
  {
    label: 'Evidence',
    share: 12,
    filterKey: 'evidence',
    compare: (a, b) => compareEvidence(a.entry, b.entry),
  },
  {
    label: 'Sender',
    share: 14,
    filterKey: 'authentication',
    compare: (a, b) =>
      compareAuthMethods(a.entry.auth_method, b.entry.auth_method) ||
      a.entry.sender.localeCompare(b.entry.sender),
  },
  {
    label: 'Version or commit',
    share: 18,
    compare: (a, b) => compareDeploymentReference(a.entry, b.entry),
  },
  {
    label: 'Reported',
    share: 12,
    compare: (a, b) =>
      Date.parse(a.entry.received_at) - Date.parse(b.entry.received_at),
  },
  {
    label: 'Completed Rule Sets',
    share: 12,
    compare: (a, b) =>
      compareRuleSets(
        a.entry.evidence?.completed_rule_sets ?? [],
        b.entry.evidence?.completed_rule_sets ?? [],
      ),
  },
]

const columns: Record<Identity, DataTableColumn<DeploymentRow>[]> = {
  repository: [
    {
      label: 'Repository',
      share: 32,
      filterKey: 'repository',
      compare: (a, b) => a.entry.repository.localeCompare(b.entry.repository),
    },
    ...facts,
  ],
  target: [
    {
      label: 'Target',
      share: 32,
      filterKey: 'target',
      compare: (a, b) => compareTargets(a.entry, b.entry),
    },
    ...facts,
  ],
}

function textWithPreview(value: string) {
  return html`<pb-tooltip text-value .description=${value}>
    <span>${value}</span>
  </pb-tooltip>`
}

/** A target in the shortened form of REQ-0017 with its full name in a popup. */
export function targetCell(target: DeploymentTarget) {
  const full = targetLabel(target)
  const shortened = `${shortName(target.owner)} · ${target.name}`
  return html`<pb-tooltip text-value .description=${full} .visibleText=${shortened}>
    <span>${shortened}</span>
  </pb-tooltip>`
}

function deploymentReference(entry: Deployment) {
  if (entry.state === 'release_not_recorded') {
    return textWithPreview(entry.version)
  }
  if (entry.version !== null) {
    return html`<pb-tooltip text-value external-trigger .description=${entry.version}>
      <a data-route href=${scoped(releasePath(entry.repository, entry.version))}>${entry.version}</a>
    </pb-tooltip>`
  }
  return html`<pb-commit-link .repository=${entry.repository} .commit=${entry.reported_commit}></pb-commit-link>`
}

function deploymentRow(
  entry: Deployment,
  identity: Identity,
  key: string = entry.id,
  filterable = false,
): DeploymentRow {
  const status = evidenceStatus(entry)
  return {
    key,
    entry,
    ...(filterable
      ? {
          filters: {
            target: {
              value: targetKey(entry.target),
              label: targetLabel(entry.target),
            },
            repository: { value: entry.repository },
            evidence: { value: status, label: outcomeLabel(status) },
            authentication: {
              value: entry.auth_method,
              label: authMethodLabels[entry.auth_method],
            },
          },
        }
      : {}),
    cells: [
      identity === 'target'
        ? targetCell(entry.target)
        : repositoryReference(entry.repository),
      html`<pb-status-pill .status=${evidenceStatus(entry)}></pb-status-pill>`,
      senderCell(entry.sender, entry.auth_method),
      deploymentReference(entry),
      html`<pb-relative-time .value=${entry.received_at}></pb-relative-time>`,
      html`<pb-rule-set-summary .sets=${entry.evidence?.completed_rule_sets ?? []}></pb-rule-set-summary>`,
    ],
  }
}

export interface DeploymentGroup {
  key: string
  label: string
  rows: [Deployment, ...Deployment[]]
}

export function groupedDeploymentTable(
  groups: DeploymentGroup[],
  groupBy: Identity,
) {
  const identity = groupBy === 'target' ? 'repository' : 'target'
  const tableGroups: DataTableGroup[] = groups.map(({ key, label, rows }) => {
    const status = evidenceStatus(rows[0])
    const count = rows.filter((row) => evidenceStatus(row) === status).length
    const name =
      groupBy === 'repository'
        ? repositoryReference(label)
        : textWithPreview(label)
    return {
      key,
      heading: html`<span class="group-summary">
        <pb-status-pill .status=${status}></pb-status-pill> ·
        <span class="group-count">${counted(count, 'of')} ${rows.length} <span
          class="group-unit">${rows.length === 1 ? 'deployment' : 'deployments'}</span></span> ·
        ${name}
      </span>`,
      rows: rows.map((entry) =>
        deploymentRow(
          entry,
          identity,
          identity === 'target' ? targetKey(entry.target) : entry.repository,
          true,
        ),
      ),
    }
  })
  return html`<pb-data-table label="Deployments" .name=${`deployments-${identity}`} hide-caption .columns=${columns[identity]} .groups=${tableGroups}
    row-header-column="0"></pb-data-table>`
}

/** The repository page names the sender in the words of its rebuilt sections; the deployment list keeps its own until it is rebuilt. */
const repositoryColumns = columns.target.map((column) =>
  column.label === 'Sender' ? { ...column, label: 'Reported by' } : column,
)

export function repositoryDeploymentTable(
  entries: readonly Deployment[],
  muted: (entry: Deployment) => boolean = () => false,
) {
  return html`<pb-data-table label="Current deployments" name="deployments-target" hide-caption .columns=${repositoryColumns}
    .rows=${entries.map((entry) => ({ ...deploymentRow(entry, 'target'), muted: muted(entry) }))} row-header-column="0"></pb-data-table>`
}
