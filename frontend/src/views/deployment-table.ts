import { html } from 'lit'
import type {
  CompletedRuleSet,
  Deployment,
  DeploymentTarget,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-relative-time'
import { shortName } from '../components/pb-short-name'
import '../components/pb-rule-set-summary'
import '../components/pb-tooltip'
import { releasePath } from './evidence-address'
import { compareAuthMethods, senderCell } from './sender'
import { scoped } from '../scope'

const statuses = [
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

/** A target in full, the environment before the owner as wherever one is shortened (REQ-0017). */
export function targetLabel({ owner, name }: DeploymentTarget) {
  return `${name} · ${owner}`
}

/** The order of targets: by owner, then by name. */
export function compareTargetNames(a: DeploymentTarget, b: DeploymentTarget) {
  return `${a.owner} · ${a.name}`.localeCompare(`${b.owner} · ${b.name}`)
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
  return compareTargetNames(a.target, b.target)
}

function compareDeploymentReference(a: Deployment, b: Deployment) {
  return (a.version ?? a.reported_commit ?? '').localeCompare(
    b.version ?? b.reported_commit ?? '',
  )
}

type DeploymentRow = DataTableRow & { entry: Deployment }

const facts: DataTableColumn<DeploymentRow>[] = [
  {
    label: 'Evidence',
    share: 12,
    holds: 'status',
    compare: (a, b) => compareEvidence(a.entry, b.entry),
  },
  {
    label: 'Reported by',
    share: 14,
    compare: (a, b) =>
      compareAuthMethods(a.entry.auth_method, b.entry.auth_method) ||
      a.entry.sender.localeCompare(b.entry.sender),
  },
  {
    label: 'Version or commit',
    share: 18,
    holds: 'identifier',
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

const repositoryColumns: DataTableColumn<DeploymentRow>[] = [
  {
    label: 'Target',
    share: 32,
    compare: (a, b) => compareTargets(a.entry, b.entry),
  },
  ...facts,
]

export function textWithPreview(value: string) {
  return html`<pb-tooltip text-value .description=${value}>
    <span>${value}</span>
  </pb-tooltip>`
}

/**
 * A target in the shortened form of REQ-0017 with its full name in a popup: the environment in full
 * first, so that a narrow column cuts the owner.
 */
export function targetCell(target: DeploymentTarget) {
  const full = targetLabel(target)
  const owner = shortName(target.owner)
  return html`<pb-tooltip text-value .description=${full} .visibleText=${`${target.name} · ${owner}`}>
    <span>${target.name} <span class="muted">· ${owner}</span></span>
  </pb-tooltip>`
}

/** The release of a deployment: its version, an unrecorded version as text, or the reported commit. */
export function deploymentReference(entry: Deployment) {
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

function deploymentRow(entry: Deployment): DeploymentRow {
  return {
    key: entry.id,
    entry,
    cells: [
      targetCell(entry.target),
      html`<pb-status-pill .status=${evidenceStatus(entry)}></pb-status-pill>`,
      senderCell(entry.sender, entry.auth_method),
      deploymentReference(entry),
      html`<pb-relative-time .value=${entry.received_at}></pb-relative-time>`,
      html`<pb-rule-set-summary .sets=${entry.evidence?.completed_rule_sets ?? []}></pb-rule-set-summary>`,
    ],
  }
}

export function repositoryDeploymentTable(
  entries: readonly Deployment[],
  muted: (entry: Deployment) => boolean = () => false,
) {
  return html`<pb-data-table label="Current deployments" name="deployments-target" hide-caption .columns=${repositoryColumns}
    .rows=${entries.map((entry) => ({ ...deploymentRow(entry), muted: muted(entry) }))} row-header-column="0"></pb-data-table>`
}
