import { html, nothing, type TemplateResult } from 'lit'
import { runPath } from './evidence-address'
import type {
  PointInTimeReport,
  PolicyState,
  RepositoryOverviewEntry,
  RepositoryPolicy,
  RequiredSet,
} from '../api/client'
import { registeredRuleSetVersions } from '../api/client'
import type { DataTableColumn } from '../components/pb-data-table'
import type { SectionLink } from '../components/pb-section'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-relative-time'
import { dateMarkup } from '../components/pb-date'
import { memberVerificationText } from '../components/value-explanations'
import { counted, keepTogether, wrappingVersionedMarkup } from '../line-breaks'
import {
  policyRepository,
  policyRepositoryLink,
  policyState,
} from './policy-source'
import { describeTime } from '../components/pb-time'
import { routePatterns, ruleSetPath } from './router'
import { changesPath } from './rule-set-changes'
import { sinceDayMarkup } from './since'
import { organizationOf, scoped, classValue } from '../scope'
import { compareVersions } from '../version-order'

type LatestCheck = NonNullable<RepositoryPolicy['latest_check']>

const sourceColumn: DataTableColumn = { label: 'Source', share: 28 }

const requiredColumns: DataTableColumn[] = [
  { label: 'Rule Set', share: 22, overflow: 'wrap' },
  { label: 'Reason', share: 44, overflow: 'wrap' },
  { label: 'Open since', share: 17, holds: 'date' },
  { label: 'Required since', share: 17, holds: 'date' },
]

const metColumns: DataTableColumn[] = [
  { label: 'Rule Set', share: 22, overflow: 'wrap' },
  { label: 'Reason', share: 44, overflow: 'wrap' },
  { label: 'Met since', share: 17, holds: 'date' },
  { label: 'Required since', share: 17, holds: 'date' },
]

const upcomingColumns: DataTableColumn[] = [
  { label: 'Rule Set', share: 40, overflow: 'wrap' },
  { label: 'Required from', share: 20, holds: 'date' },
  { label: 'Ready', share: 40, overflow: 'wrap' },
]

export const setKey = ({ source, path, id }: RequiredSet['set']) =>
  JSON.stringify([source, path, id])

function setLink(set: RequiredSet['set'], version?: string) {
  return html`<a data-route href=${scoped(ruleSetPath(set))}>${wrappingVersionedMarkup(set.id, version)}</a>`
}

function upcomingLink(
  entry: RequiredSet,
  needed: string,
  versions?: SetVersions,
) {
  const changes = changesTo(entry, needed, versions)
  return changes
    ? html`<a data-route href=${scoped(changes)}>${wrappingVersionedMarkup(entry.set.id, needed)}</a>`
    : setLink(entry.set, needed)
}

/** The Rule Sets with a minimum in force: the requirements that the verdict counts. */
export function requiredNow(sets: readonly RequiredSet[]): RequiredSet[] {
  return sets.filter((entry) => entry.minimum !== null)
}

function isWaived(entry: RequiredSet) {
  return entry.waiver !== null
}

function isMet(entry: RequiredSet) {
  return !isWaived(entry) && entry.outcome === 'met'
}

/** The requirements in force that are neither met nor waived. */
export function unmet(sets: readonly RequiredSet[]): RequiredSet[] {
  return requiredNow(sets).filter((entry) => !(isWaived(entry) || isMet(entry)))
}

function needs(entry: RequiredSet) {
  return `needs ${entry.minimum?.version ?? ''} or newer`
}

/** Why a requirement in force has its outcome, as one sentence with the versions. */
/** The registered versions per Rule Set, by its key. */
export type SetVersions = ReadonlyMap<string, readonly string[]>

/** The changes between the version in use and the one needed, where both are registered. */
function changesTo(
  entry: RequiredSet,
  needed: string | undefined,
  versions: SetVersions | undefined,
) {
  return needed === undefined
    ? undefined
    : changesPath(
        entry.set,
        versions?.get(setKey(entry.set)),
        entry.bound_version,
        needed,
      )
}

/** The sets whose version in use is older than one they need or will need. */
export function outdatedSets(sets: readonly RequiredSet[]) {
  return sets.filter(
    ({ bound_version: used, minimum, announced }) =>
      used !== null &&
      [
        minimum?.version,
        ...announced.map((stage) => stage.minimum_version),
      ].some((needed) => needed && compareVersions(used, needed) < 0),
  )
}

export async function readSetVersions(
  sets: readonly RequiredSet[],
  signal: AbortSignal,
): Promise<SetVersions> {
  return new Map(
    await Promise.all(
      sets.map(async ({ set }) => {
        const versions = await registeredRuleSetVersions(
          new URLSearchParams({
            source: set.source,
            path: set.path,
            id: set.id,
          }),
          signal,
        )
        return [setKey(set), versions.map(({ version }) => version)] as const
      }),
    ),
  )
}

function reasonSentence(
  entry: RequiredSet,
  versions?: SetVersions,
): TemplateResult {
  const { waiver } = entry
  if (waiver !== null) {
    const reason = /[.!?]$/u.test(waiver.reason)
      ? waiver.reason
      : `${waiver.reason}.`
    return html`${keepTogether('Waived until')} <span class="nowrap">${dateMarkup(waiver.expires)}:</span>${keepTogether(` ${reason} ${waiver.ready ? 'Ready' : 'Not ready'} for that day.`)}`
  }
  switch (entry.outcome) {
    case 'outdated': {
      const stated = keepTogether(
        `Version too old: uses ${entry.bound_version ?? ''}, ${needs(entry)}`,
      )
      const changes = changesTo(entry, entry.minimum?.version, versions)
      return changes
        ? html`<a data-route href=${scoped(changes)}>${stated}</a>`
        : stated
    }
    case 'failing':
      return keepTogether(
        `Not passed in full: ${entry.non_passing_members
          .map(
            (member) =>
              `${member.id} ${member.version} ${member.status}${memberVerificationText(member)}`,
          )
          .join(', ')}`,
      )
    case 'missing':
      return keepTogether(
        `Not adopted: the latest CI run does not use it; ${needs(entry)}`,
      )
    case 'met':
      return keepTogether(`Met: uses ${entry.bound_version ?? ''}`)
    default:
      return html`No CI run`
  }
}

/** The columns with the source next to them, the others giving way in proportion. */
function withSource(columns: readonly DataTableColumn[]): DataTableColumn[] {
  const kept = 1 - sourceColumn.share / 100
  return [
    ...columns.map((column) => ({ ...column, share: column.share * kept })),
    sourceColumn,
  ]
}

/** The policy and its commit on one line, the time of the registration in the popup of the commit. */
function sourceCell(policy: PolicyState) {
  return html`<span class="nowrap">${policyRepositoryLink(policy)} · <pb-commit-link github-only
    .repository=${policy.source} .commit=${policy.commit}
    .note=${`registered ${describeTime(new Date(policy.registered_at))}`}></pb-commit-link></span>`
}

const stateKey = ({ source, path, ref, commit }: PolicyState) =>
  JSON.stringify([source, path, ref, commit])

/** Whether every requirement comes from one policy state, which a classification line names. */
function oneSource(
  sets: readonly RequiredSet[],
  policies: PointInTimeReport['policies'],
): boolean {
  const keys = new Set(
    requiredNow(sets).flatMap(({ minimum }) =>
      minimum ? [stateKey(minimum.policy)] : [],
    ),
  )
  return (
    keys.size === 1 && policies.some((policy) => keys.has(stateKey(policy)))
  )
}

function requiredRow(
  entry: RequiredSet,
  sourced: boolean,
  versions?: SetVersions,
) {
  const { minimum } = entry
  return {
    key: setKey(entry.set),
    cells: [
      setLink(entry.set),
      reasonSentence(entry, versions),
      sinceDayMarkup(entry.since),
      minimum ? dateMarkup(minimum.date) : '',
      ...(sourced ? [minimum ? sourceCell(minimum.policy) : ''] : []),
    ],
  }
}

function readiness(entry: RequiredSet, ready: boolean) {
  if (ready) {
    return 'Ready'
  }
  return entry.minimum !== null && entry.bound_version !== null
    ? keepTogether(`Not ready: uses ${entry.bound_version}`)
    : 'Not ready: not adopted yet'
}

function upcomingRows(sets: readonly RequiredSet[], versions?: SetVersions) {
  return sets.flatMap((entry) =>
    entry.announced.map((stage) => ({
      key: JSON.stringify([setKey(entry.set), stage.date]),
      cells: [
        upcomingLink(entry, stage.minimum_version, versions),
        dateMarkup(stage.date),
        readiness(entry, stage.ready),
      ] as const,
    })),
  )
}

type BoundPolicy = PointInTimeReport['policies'][number]

/** The members of a class in an organization; every repository counts, not only the viewer's. */
function classListPath(organization: string, policy: BoundPolicy, id: string) {
  return `${routePatterns.repositories}?${new URLSearchParams({
    org: organization,
    mine: '0',
    class: classValue(policy, id),
  })}`
}

function classSeparator(index: number, count: number) {
  if (index === 0) {
    return ''
  }
  return index === count - 1 ? ' and ' : ', '
}

function classNames(policy: BoundPolicy, organization: string | undefined) {
  const { classes } = policy
  return html`${classes.length === 1 ? 'the class ' : 'the classes '}${classes.map(
    (id, index) =>
      html`${classSeparator(index, classes.length)}${
        organization === undefined
          ? id
          : html`<a data-route href=${scoped(classListPath(organization, policy, id))}>${id}</a>`
      }`,
  )}`
}

/**
 * Through which class each bound policy applies, one sentence per policy. With an organization each
 * class links its members there today.
 */
export function classification(
  policies: PointInTimeReport['policies'],
  organization?: string,
) {
  return policies.map((policy) => {
    const name = policyRepository(policy)
    return html`<p class="classification">${
      policy.classes.length > 0
        ? html`Applies as member of ${classNames(policy, organization)}${keepTogether(` of ${name}`)} at ${policyState(policy)}.`
        : keepTogether(`No class of ${name} selects this repository.`)
    }</p>`
  })
}

/** The CI run that every outcome rests on, with links to the run and its commit. */
function decidingRun(repository: string, check: LatestCheck | null) {
  if (check === null) {
    return html`<p class="deciding-run">No CI run was reported.</p>`
  }
  return html`<p class="deciding-run">Judged on the
    <a data-route href=${scoped(runPath(check.id))}>CI run</a> of commit
    <pb-commit-link .repository=${repository} .commit=${check.commit}></pb-commit-link>, reported <pb-relative-time .value=${check.received_at}></pb-relative-time>.</p>`
}

/** Whether the rows name their source, and the versions their links rest on. */
interface Shown {
  sourced: boolean
  versions: SetVersions | undefined
}

function requiredTable(
  label: string,
  name: string,
  rows: readonly RequiredSet[],
  columns: DataTableColumn[],
  { sourced, versions }: Shown,
) {
  return html`<pb-data-table label=${label} name=${name} hide-caption
    .columns=${sourced ? withSource(columns) : columns}
    .rows=${rows.map((entry) => requiredRow(entry, sourced, versions))}
    row-header-column="0"></pb-data-table>`
}

/** The requirements in force: the unmet and the waived ones, and the met ones folded away. */
export function requiredNowPart({
  policy,
  policies,
  versions,
}: RequirementsData) {
  const inForce = requiredNow(policy.sets)
  const open = unmet(policy.sets)
  const waived = inForce.filter(isWaived)
  const met = inForce.filter(isMet)
  const listed = [...open, ...waived]
  const sourced = !oneSource(policy.sets, policies)
  return html`${
    inForce.length === 0
      ? html`<p class="muted">No requirement is in force yet.</p>`
      : nothing
  }
    ${
      listed.length > 0
        ? requiredTable(
            'Required now',
            'required-now',
            listed,
            requiredColumns,
            { sourced, versions },
          )
        : nothing
    }
    ${
      met.length > 0
        ? html`<details class="met">
            <summary>${counted(met.length, met.length === 1 ? 'requirement met' : 'requirements met')}</summary>
            ${requiredTable('Met requirements', 'met-requirements', met, metColumns, { sourced, versions })}
          </details>`
        : nothing
    }`
}

export function upcomingPart({ policy, versions }: RequirementsData) {
  const rows = upcomingRows(policy.sets, versions)
  return rows.length > 0
    ? html`<pb-data-table label="Upcoming requirements" name="upcoming-requirements"
        hide-caption .columns=${upcomingColumns} .rows=${rows}
        row-header-column="0"></pb-data-table>`
    : html`<p class="muted">No requirement is announced for this repository.</p>`
}

/** Who changes the classes and where, said once for all policies. */
function classificationSource(organization: string) {
  return html`<p class="classification-source muted">Classes follow from the policy and from the
    repository's properties on the code host; an administrator of ${organization} changes them there.
    Monitoring is set on this page.</p>`
}

export interface RequirementsData {
  repository: string
  entry: RepositoryOverviewEntry | undefined
  policy: RepositoryPolicy
  policies: PointInTimeReport['policies']
  policiesLink: SectionLink | undefined
  /** Absent until read, and when they could not be read. */
  versions?: SetVersions | undefined
}

/** Whether no policy applies to the repository: none is bound and none requires a Rule Set. */
export function withoutPolicy({ policy, policies }: RequirementsData) {
  return policy.sets.length === 0 && policies.length === 0
}

/** Why the policies apply to the repository and the run the requirements rest on. */
export function requirementsBasis(data: RequirementsData) {
  const organization = organizationOf(data)
  // The ledger lists no archived repository as a member of a class.
  const linked = data.entry?.archived ? undefined : organization
  return html`${classification(data.policies, linked)}
    ${data.policies.length > 0 ? classificationSource(organization) : nothing}
    ${decidingRun(data.repository, data.policy.latest_check ?? null)}`
}
