import { html } from 'lit'
import type {
  CompletedRuleSet,
  Deployment,
  DeploymentEvent,
  DeploymentTarget,
  ReleaseVerdict,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-relative-time'
import { shortName } from '../components/pb-short-name'
import '../components/pb-rule-set-summary'
import '../components/pb-tooltip'
import { releasePath } from './evidence-address'
import { verdictCell, verdictStates } from './release-verdict'
import type { ReadState } from '../keyed-read'
import { compareAuthMethods, senderCell } from './sender'
import { counted } from '../line-breaks'
import { scoped } from '../scope'

const statuses = [
  'ERROR',
  'FAIL',
  'release not recorded',
  'No evidence',
  'PASS',
] as const
type EvidenceStatus = (typeof statuses)[number]

/** What a deployment runs: its commit is unknown while the release of its version is not recorded. */
type Deployed = Pick<
  DeploymentEvent,
  'repository' | 'version' | 'reported_commit' | 'commit'
>

type Checked = Pick<Deployment, 'commit' | 'evidence'>

export function evidenceStatus({ commit, evidence }: Checked): EvidenceStatus {
  return commit === null
    ? 'release not recorded'
    : (evidence?.overall ?? 'No evidence')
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

export function compareEvidence(a: Checked, b: Checked) {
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

/** The verdicts of the current deployments by event, read apart from the deployments. */
export type DeploymentVerdicts = ReadState<ReadonlyMap<string, ReleaseVerdict>>

/** The verdict of a deployment, or that it is not read. */
function readVerdict({ id }: Deployment, read: DeploymentVerdicts) {
  return read.kind === 'loaded'
    ? deploymentVerdictCell(read.value.get(id))
    : html`<span class="muted">${read.kind === 'failed' ? 'Could not be read' : 'Loading…'}</span>`
}

const verdictOf = ({ id }: Deployment, read: DeploymentVerdicts) =>
  read.kind === 'loaded' ? read.value.get(id) : undefined

const compareVerdicts =
  (read: DeploymentVerdicts) => (a: Deployment, b: Deployment) =>
    verdictOrder(verdictOf(a, read)) - verdictOrder(verdictOf(b, read))

const facts = (
  verdicts: DeploymentVerdicts,
): DataTableColumn<DeploymentRow>[] => [
  {
    label: 'CI run',
    share: 14,
    holds: 'status',
    compare: (a, b) => compareEvidence(a.entry, b.entry),
  },
  {
    label: 'Requirements',
    share: 17,
    overflow: 'wrap',
    holds: 'verdict',
    compare: (a, b) => compareVerdicts(verdicts)(a.entry, b.entry),
  },
  {
    label: 'Reported by',
    share: 16,
    compare: (a, b) =>
      compareAuthMethods(a.entry.auth_method, b.entry.auth_method) ||
      a.entry.sender.localeCompare(b.entry.sender),
  },
  {
    label: 'Version or commit',
    share: 14,
    holds: 'commit',
    compare: (a, b) => compareDeploymentReference(a.entry, b.entry),
  },
  {
    label: 'Reported',
    share: 11,
    compare: (a, b) =>
      Date.parse(a.entry.received_at) - Date.parse(b.entry.received_at),
  },
  {
    label: 'Rule Sets',
    share: 11,
    compare: (a, b) =>
      compareRuleSets(
        a.entry.evidence?.completed_rule_sets ?? [],
        b.entry.evidence?.completed_rule_sets ?? [],
      ),
  },
]

const repositoryColumns = (
  verdicts: DeploymentVerdicts,
): DataTableColumn<DeploymentRow>[] => [
  {
    label: 'Target',
    share: 17,
    compare: (a, b) => compareTargets(a.entry, b.entry),
  },
  ...facts(verdicts),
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
export function deploymentReference(entry: Deployed) {
  if (entry.version === null) {
    return html`<pb-commit-link .repository=${entry.repository} .commit=${entry.reported_commit}></pb-commit-link>`
  }
  return entry.commit === null
    ? textWithPreview(entry.version)
    : html`<pb-tooltip text-value external-trigger .description=${entry.version}>
      <a data-route href=${scoped(releasePath(entry.repository, entry.version))}>${entry.version}</a>
    </pb-tooltip>`
}

/** The place of a verdict in the order of attention, one not read last. */
export const verdictOrder = (verdict: ReleaseVerdict | undefined) =>
  verdict ? verdictStates.indexOf(verdict.state) : verdictStates.length

/**
 * The verdict of what a deployment runs, in the words of a release, with how many of the required
 * Rule Sets were not met; `unrecorded` adds that the release is missing, where nothing beside it does.
 */
export function deploymentVerdictCell(
  verdict: ReleaseVerdict | undefined,
  { unrecorded = false } = {},
) {
  if (!verdict) {
    return html`<span class="muted">Unknown</span>`
  }
  if (verdict.state === 'not_full') {
    const { required, met, waived } = verdict
    return html`${verdictCell(verdict)}<span class="muted">, ${counted(required - met - waived, `of ${required} not met`)}</span>`
  }
  return verdict.state === 'not_knowable' && unrecorded
    ? html`${verdictCell(verdict)}<span class="muted">, release not recorded</span>`
    : verdictCell(verdict)
}

function deploymentRow(
  entry: Deployment,
  verdicts: DeploymentVerdicts,
): DeploymentRow {
  return {
    key: entry.id,
    entry,
    cells: [
      targetCell(entry.target),
      html`<pb-status-pill .status=${evidenceStatus(entry)}></pb-status-pill>`,
      readVerdict(entry, verdicts),
      senderCell(entry.sender, entry.auth_method),
      deploymentReference(entry),
      html`<pb-relative-time .value=${entry.received_at}></pb-relative-time>`,
      html`<pb-rule-set-summary .sets=${entry.evidence?.completed_rule_sets ?? []}></pb-rule-set-summary>`,
    ],
  }
}

/** The first `count` deployments of a repository, those needing attention first and the healthy ones muted. */
export function repositoryDeploymentTable(
  entries: readonly Deployment[],
  count: number,
  verdicts: DeploymentVerdicts,
) {
  const shown = entries
    .toSorted(
      (a, b) =>
        compareEvidence(a, b) ||
        compareVerdicts(verdicts)(a, b) ||
        compareTargets(a, b),
    )
    .slice(0, count)
  const healthy = (entry: Deployment) =>
    evidenceStatus(entry) === 'PASS' &&
    (verdicts.kind !== 'loaded' || verdictOf(entry, verdicts)?.state === 'full')
  return html`<pb-data-table label="Current deployments" name="deployments-target" hide-caption .columns=${repositoryColumns(verdicts)}
    .rows=${shown.map((entry) => ({ ...deploymentRow(entry, verdicts), muted: healthy(entry) }))} row-header-column="0"></pb-data-table>`
}
