import { html, nothing, type TemplateResult } from 'lit'
import {
  type PolicyAssignment,
  type PolicyCompliance,
  type PolicyOutcome,
  type PolicyOwner,
  type RepositoryOverviewEntry,
  repositoryOverview,
  type RuleIdentity,
  type RuleSetCompliance,
} from '../api/client'
import { formatValue } from '../charts'
import { dateMarkup, distanceOf } from '../components/pb-date'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-widget'
import '../components/pb-data-table'
import { repositoryReference } from '../components/repository-reference'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import { scoped } from '../scope'
import { compareVersions } from '../version-order'
import type { OwnerPolicies } from './overview-blocks'
import { appliesTo, needs, outcomeCount } from './policy-requirements'
import { policyLabel, policyRepository } from './policy-source'
import '../components/pb-tooltip'
import { percent } from './report-format'
import { policiesPath } from './router'
import { changesPath } from './rule-set-changes'

/** The registered versions of the Rule Set and those in use, the most used first. */
export interface Registered {
  versions: string[]
  inUse: string[]
}

/** One assignment of one policy of an organization that names the Rule Set. */
export interface SetRequirement {
  owner: PolicyOwner
  policy: PolicyCompliance
  assignment: PolicyAssignment
}

type InForce = SetRequirement & {
  stage: NonNullable<PolicyAssignment['stage']>
}

const sameSet = (a: RuleIdentity, b: RuleIdentity) =>
  a.source === b.source && a.path === b.path && a.id === b.id

/** Every assignment of the Rule Set in the policy summaries of the organizations. */
export function setRequirements(
  set: RuleIdentity,
  read: readonly OwnerPolicies[],
): SetRequirement[] {
  return read.flatMap(({ owner, policies }) =>
    policies.flatMap((policy) =>
      policy.assignments
        .filter((assignment) => sameSet(assignment.set, set))
        .map((assignment) => ({ owner, policy, assignment })),
    ),
  )
}

const inForceOf = (requirements: readonly SetRequirement[]): InForce[] =>
  requirements.flatMap((requirement) =>
    requirement.assignment.stage
      ? [{ ...requirement, stage: requirement.assignment.stage }]
      : [],
  )

/** The lowest version the requirements in force accept, so a version below it is too old for every one of them. */
function minimumOf(inForce: readonly InForce[]) {
  return inForce
    .map(({ stage }) => stage.minimum_version)
    .sort(compareVersions)
    .at(0)
}

function outcomeSum(
  requirements: readonly SetRequirement[],
  outcome: PolicyOutcome,
) {
  return requirements.reduce(
    (sum, { assignment }) => sum + (assignment.outcomes?.[outcome] ?? 0),
    0,
  )
}

const repositoriesOf = (count: number) =>
  counted(formatValue(count), count === 1 ? 'repository' : 'repositories')

/** The reason that holds back the most repositories that do not meet the requirement, in the display terms. */
const reasonSentences: [PolicyOutcome, (count: number) => string][] = [
  [
    'missing',
    (count) => `${counted(formatValue(count), 'have')} not adopted it.`,
  ],
  [
    'outdated',
    (count) =>
      `${counted(formatValue(count), 'use')} a version that is too old.`,
  ],
  [
    'failing',
    (count) => `${counted(formatValue(count), 'have')} not passed it in full.`,
  ],
  [
    'no_evidence',
    (count) => `${counted(formatValue(count), 'have')} no CI run.`,
  ],
  ['waived', (count) => `${counted(formatValue(count), 'are')} waived.`],
]

function largestReason(inForce: readonly InForce[]) {
  const [largest] = reasonSentences
    .map(([outcome, sentence]) => ({
      count: outcomeSum(inForce, outcome),
      sentence,
    }))
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count)
  return largest ? ` Of the rest, ${largest.sentence(largest.count)}` : ''
}

function requiredSentence(inForce: readonly InForce[]) {
  const repositories = inForce.reduce(
    (sum, { assignment }) => sum + assignment.repositories,
    0,
  )
  const since = inForce
    .map(({ stage }) => stage.date)
    .sort()
    .at(0)
  const met = outcomeSum(inForce, 'met')
  return html`Required of ${inForce.length > 1 ? 'at least ' : ''}${repositoriesOf(
    repositories,
  )} in version ${minimumOf(inForce)} or newer since ${dateMarkup(since ?? '')}.
    ${counted(formatValue(met), 'meet')} it.${largestReason(inForce)}`
}

function usedSentence(bindings: readonly RuleSetCompliance[]) {
  const used = new Set(bindings.map(({ repository }) => repository))
  if (used.size === 0) {
    return 'Not required yet. No repository uses it.'
  }
  const passed = new Set(
    bindings
      .filter(({ complete }) => complete)
      .map(({ repository }) => repository),
  )
  return `Not required yet. Used by ${repositoriesOf(used.size)}, ${counted(formatValue(passed.size), 'pass')} it in full.`
}

/** What the verdict names before the numbers: an archived Rule Set and an older version. */
export interface SetState {
  archived: boolean
  newest: { version: string; href: string } | undefined
  shown: string
}

function stateSentences({ archived, newest, shown }: SetState) {
  return html`${
    archived
      ? 'This Rule Set is archived and left out of every count and list. '
      : nothing
  }${
    newest
      ? html`This is version ${shown}; the newest is
        <a data-route href=${scoped(newest.href)}>${newest.version}</a>. `
      : nothing
  }`
}

/** The first sentence of the Rule Set page: whether it is required, in which version, since when and how many meet it. */
export function setVerdict(
  state: SetState,
  bindings: readonly RuleSetCompliance[],
  requirements: ReadState<SetRequirement[]>,
) {
  let numbers: TemplateResult | string = 'Loading…'
  if (requirements.kind === 'failed') {
    numbers = 'Whether it is required could not be read.'
  } else if (requirements.kind === 'loaded') {
    const inForce = inForceOf(requirements.value)
    numbers =
      inForce.length > 0
        ? requiredSentence(inForce)
        : html`${usedSentence(bindings)}`
  }
  return html`<p id="verdict" class="verdict">${stateSentences(state)}${numbers}</p>`
}

/** How a bound version stands against the requirements in force. */
export function versionStance(
  version: string,
  requirements: ReadState<SetRequirement[]>,
) {
  if (requirements.kind !== 'loaded') {
    return requirements.kind === 'failed' ? 'Unknown' : 'Loading…'
  }
  const minimum = minimumOf(inForceOf(requirements.value))
  if (minimum === undefined) {
    return 'Not required'
  }
  return compareVersions(version, minimum) >= 0
    ? `meets ${minimum} or newer`
    : 'too old'
}

/** The repositories of which the Rule Set is required that do not use it, while the requirements are read. */
export function notAdopted(requirements: ReadState<SetRequirement[]>) {
  return requirements.kind === 'loaded'
    ? outcomeSum(inForceOf(requirements.value), 'missing')
    : 0
}

/** The share of a count among all repositories of the adoption table. */
export const shareOf = (count: number, total: number) =>
  total > 0 ? percent(count / total) : 'No repository'

/** A repository that is behind: its version is too old or it has not adopted the Rule Set. */
export interface Lagging {
  repository: string
  outcome: 'outdated' | 'missing'
  /** The version its latest CI run uses, for a version that is too old. */
  uses: string | undefined
  needs: string
}

const lagLimit = 10

function lagOrder(a: Lagging, b: Lagging) {
  if (a.outcome !== b.outcome) {
    return a.outcome === 'outdated' ? -1 : 1
  }
  return (
    compareVersions(a.uses ?? '', b.uses ?? '') ||
    a.repository.localeCompare(b.repository)
  )
}

/** Reads the repositories of each requirement in force whose version is too old or that have not adopted it. */
export async function readLagging(
  requirements: readonly SetRequirement[],
  bindings: readonly RuleSetCompliance[],
  signal: AbortSignal,
): Promise<Lagging[]> {
  const uses = new Map<string, string>()
  for (const { repository, version } of bindings) {
    const known = uses.get(repository)
    if (known === undefined || compareVersions(version, known) > 0) {
      uses.set(repository, version)
    }
  }
  const reads = inForceOf(requirements).flatMap(
    ({ policy, assignment, stage }) =>
      (['outdated', 'missing'] as const).map(async (outcome) => {
        const { repositories } = await repositoryOverview(signal, {
          assignment: { policy, position: assignment.position, outcome },
        })
        return repositories.map(
          ({ repository }: RepositoryOverviewEntry): Lagging => ({
            repository,
            outcome,
            uses: outcome === 'outdated' ? uses.get(repository) : undefined,
            needs: stage.minimum_version,
          }),
        )
      }),
  )
  const lagging = new Map<string, Lagging>()
  for (const entry of (await Promise.all(reads)).flat()) {
    const known = lagging.get(entry.repository)
    if (!known || lagOrder(entry, known) < 0) {
      lagging.set(entry.repository, entry)
    }
  }
  return [...lagging.values()].sort(lagOrder)
}

function reasonOf({ outcome, uses, needs: version }: Lagging) {
  if (outcome === 'missing') {
    return 'Not adopted'
  }
  return uses
    ? `Uses ${uses}, needs ${version}\u00a0or newer`
    : `Uses a version that is too old, needs ${version}\u00a0or newer`
}

const lagColumns: DataTableColumn[] = [
  {
    key: 'repository',
    label: 'Repository',
    share: 50,
    overflow: 'wrap',
    holds: 'repository',
  },
  { key: 'reason', label: 'Reason', share: 50, overflow: 'wrap' },
]

const needsText = ({ stage }: InForce) =>
  `needs ${stage.minimum_version}\u00a0or newer`

function lagLinks(inForce: readonly InForce[]) {
  return inForce.map(
    (requirement) =>
      html`<li>${policyRepository(requirement.policy)}, ${needsText(requirement)}:
        ${outcomeCount(requirement, 'outdated', 'with a version too old')} ·
        ${outcomeCount(requirement, 'missing', 'not adopted')}</li>`,
  )
}

function lagReason(
  entry: Lagging,
  set: RuleIdentity | undefined,
  registered: Registered,
) {
  const changes = set
    ? changesPath(set, registered.versions, entry.uses, entry.needs)
    : undefined
  return changes
    ? html`<a data-route href=${scoped(changes)}>${reasonOf(entry)}</a>`
    : reasonOf(entry)
}

/** Who lags: the repositories behind a requirement in force, absent for a Rule Set that is not required. */
export function lagBlock(
  requirements: ReadState<SetRequirement[]>,
  lagging: ReadState<Lagging[]>,
  registered: Registered,
) {
  if (requirements.kind !== 'loaded') {
    return nothing
  }
  const inForce = inForceOf(requirements.value)
  if (inForce.length === 0) {
    return nothing
  }
  let body: TemplateResult
  if (lagging.kind === 'loaded') {
    const rows: DataTableRow[] = lagging.value
      .slice(0, lagLimit)
      .map((entry) => ({
        key: entry.repository,
        cells: [
          repositoryReference(entry.repository),
          lagReason(entry, inForce[0]?.assignment.set, registered),
        ],
      }))
    body =
      rows.length > 0
        ? html`<pb-data-table label="Who lags" hide-caption name="rule-set-lagging"
            .columns=${lagColumns} .rows=${rows} row-header-column="0"></pb-data-table>
          <p class="muted">The repositories whose version is too old come first, the
            oldest version first, then those that have not adopted it. Since when
            each one lags is not shown: no read serves that date for a Rule Set.</p>`
        : html`<p>No repository of which it is required is behind.</p>`
  } else {
    body = html`<p class="muted">${
      lagging.kind === 'failed'
        ? 'The repositories that are behind could not be read.'
        : 'Loading…'
    }</p>`
  }
  return html`<pb-widget id="lagging" heading="Who lags">
    ${body}
    <ul class="lists">${lagLinks(inForce)}</ul>
  </pb-widget>`
}

const requiredByColumns: DataTableColumn[] = [
  { key: 'requirement', label: 'Requirement', share: 20, overflow: 'wrap' },
  {
    key: 'date',
    label: 'Since or from',
    share: 22,
    overflow: 'wrap',
    holds: 'date',
  },
  { key: 'policy', label: 'Policy', share: 20, overflow: 'wrap' },
  { key: 'applies-to', label: 'Applies to', share: 20, overflow: 'wrap' },
  { key: 'readiness', label: 'Readiness', share: 18, overflow: 'wrap' },
]

/** The policy as its shortened repository, leading to the policies page of its organization, with the full path in a popup. */
function policyCell({ owner, policy }: SetRequirement) {
  const label = policyRepository(policy)
  return html`<pb-tooltip text-value external-trigger .description=${policyLabel(policy)}
    .visibleText=${label}><a data-route href=${scoped(policiesPath(owner, true))}>${label}</a></pb-tooltip>`
}

function requiredByRows(
  requirement: SetRequirement,
  { versions, inUse }: Registered,
): DataTableRow[] {
  const { assignment, policy } = requirement
  const changesTo = (needed: string) =>
    changesPath(
      assignment.set,
      versions,
      inUse.find((version) => compareVersions(version, needed) < 0),
      needed,
    )
  const key = JSON.stringify([
    policy.source,
    policy.path,
    policy.ref,
    assignment.position,
  ])
  const rows: DataTableRow[] = []
  if (assignment.stage) {
    rows.push({
      key: `${key} now`,
      cells: [
        needs(
          requirement,
          assignment.stage.minimum_version,
          changesTo(assignment.stage.minimum_version),
        ),
        html`required since ${dateMarkup(assignment.stage.date)}`,
        policyCell(requirement),
        appliesTo(requirement),
        'In force',
      ],
    })
  }
  if (assignment.next) {
    const { next } = assignment
    rows.push({
      key: `${key} next`,
      cells: [
        needs(
          requirement,
          next.minimum_version,
          changesTo(next.minimum_version),
        ),
        html`required from ${dateMarkup(next.date)},
          <span class="nowrap">${distanceOf(next.date)}</span>`,
        policyCell(requirement),
        appliesTo(requirement),
        html`${counted(next.ready, 'ready')} · ${counted(next.not_ready, 'not ready')}`,
      ],
    })
  }
  return rows
}

/** Required by: one row per requirement in force and per upcoming one, each leading to its policy. */
export function requiredByBlock(
  requirements: ReadState<SetRequirement[]>,
  registered: Registered,
) {
  let body: TemplateResult
  if (requirements.kind === 'loaded') {
    const rows = requirements.value.flatMap((requirement) =>
      requiredByRows(requirement, registered),
    )
    body =
      rows.length > 0
        ? html`<pb-data-table label="Required by" hide-caption name="rule-set-required-by"
            .columns=${requiredByColumns} .rows=${rows} row-header-column="0"></pb-data-table>`
        : html`<p>No policy of the organizations you can see requires it.</p>`
  } else {
    body = html`<p class="muted">${
      requirements.kind === 'failed'
        ? 'The policies that require it could not be read.'
        : 'Loading…'
    }</p>`
  }
  return html`<pb-widget id="required-by" heading="Required by">
    ${body}
  </pb-widget>`
}
