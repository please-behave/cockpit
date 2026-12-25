import { html, nothing, type TemplateResult } from 'lit'
import { runPath } from './evidence-address'
import type {
  PointInTimeReport,
  PolicyOutcome,
  PolicyState,
  RepositoryOverviewEntry,
  RepositoryPolicy,
  RequiredSet,
} from '../api/client'
import { registeredRuleSetVersions } from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import type { SectionLink } from '../components/pb-section'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-icon'
import '../components/pb-relative-time'
import { dateMarkup } from '../components/pb-date'
import { counted, keepTogether, wrappingVersionedMarkup } from '../line-breaks'
import {
  policyRepository,
  policyCommit,
  policyRepositoryLink,
  type VisibleRepositories,
  policyState,
} from './policy-source'
import { describeTime } from '../components/pb-time'
import { routePatterns, rulePath, ruleSetPath } from './router'
import { changesPath } from './rule-set-changes'
import { sinceDayMarkup } from './since'
import { unverifiedMark } from './unverified-advice'
import { dayOf } from '../time-zone'
import { organizationOf, scoped, classValue } from '../scope'
import { asSentence, compareText } from '../repository-health'
import { compareVersions } from '../version-order'

type LatestCheck = NonNullable<RepositoryPolicy['latest_check']>

const sourceColumn: DataTableColumn = { label: 'Source', share: 28 }

const listedColumns: DataTableColumn[] = [
  { label: 'Rule Set', share: 22, overflow: 'wrap' },
  { label: 'State', share: 48, overflow: 'wrap' },
  { label: 'Open since', share: 15, holds: 'date' },
  { label: 'Required from', share: 15, holds: 'date' },
]

const metColumns: DataTableColumn[] = [
  { label: 'Rule Set', share: 22, overflow: 'wrap' },
  { label: 'State', share: 44, overflow: 'wrap' },
  { label: 'Met since', share: 17, holds: 'date' },
  { label: 'Required from', share: 17, holds: 'date' },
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

/** The rules of the version in use that did not pass, each on its page. */
function failingRules({ non_passing_members: members }: RequiredSet) {
  return html`${members.map(
    (member, index) =>
      html`${index > 0 ? ', ' : ''}<a data-route href=${scoped(rulePath(member, member.version))}>${member.id} ${member.version}</a> ${member.status}${unverifiedMark(member)}`,
  )}`
}

/** What did not pass and the CI run that shows it with its log. */
function failingState(
  entry: RequiredSet,
  {
    check,
    ciLog,
  }: Pick<RequirementsData, 'ciLog'> & { check: LatestCheck | null },
) {
  const run = check
    ? html` · <a data-route href=${scoped(runPath(check.id))}>CI run</a>`
    : nothing
  const log = ciLog
    ? html` · <a href=${ciLog} target="_blank" rel="noopener noreferrer">CI log
        <pb-icon name="external-link"></pb-icon><span class="assistive">(opens in a new tab)</span></a>`
    : nothing
  return html`Not passed in full: ${failingRules(entry)}${run}${log}`
}

/**
 * The outcome that leaves a Rule Set not ready for a minimum that applies from a later day: what the ledger
 * states for the next change, else what the version in use shows. Undefined for a Rule Set that is not
 * required yet, whose version in use the ledger names for no later change.
 */
function laterOutcome(
  entry: RequiredSet,
  { date, minimum }: { date: string; minimum: string },
  { entry: overview, policy }: RequirementsData,
): Exclude<PolicyOutcome, 'met' | 'waived'> | undefined {
  const next = overview?.policy_next
  const stated =
    next?.date === date
      ? next.reasons.find(({ set }) => setKey(set) === setKey(entry.set))
          ?.outcome
      : undefined
  if (stated !== undefined && stated !== 'waived') {
    return stated
  }
  if (entry.minimum === null) {
    return undefined
  }
  if (entry.bound_version === null) {
    return policy.latest_check === null ? 'no_evidence' : 'missing'
  }
  return compareVersions(entry.bound_version, minimum) < 0
    ? 'outdated'
    : 'failing'
}

/** What is missing for a minimum that applies from a later day, after "Not ready"; `needed` names a version the row does not show. */
function missingFor(
  entry: RequiredSet,
  later: { date: string; minimum: string },
  data: RequirementsData,
  needed = '',
) {
  switch (laterOutcome(entry, later, data)) {
    case 'outdated': {
      const used = entry.bound_version ? `, uses ${entry.bound_version}` : ''
      return keepTogether(`: version too old${used}${needed}`)
    }
    case 'failing':
      return entry.non_passing_members.length > 0
        ? html`: not passed in full, ${failingRules(entry)}`
        : ': not passed in full'
    case 'missing':
      return ': not adopted'
    case 'no_evidence':
      return ': no CI run'
    default:
      return ''
  }
}

/** The minimum that applies when a waiver ends: the last stage that starts by then. */
const minimumAt = ({ minimum, announced }: RequiredSet, date: string) =>
  announced.filter((stage) => stage.date <= date).at(-1)?.minimum_version ??
  minimum?.version ??
  ''

function waivedState(
  entry: RequiredSet,
  waiver: NonNullable<RequiredSet['waiver']>,
  data: RequirementsData,
) {
  const minimum = minimumAt(entry, waiver.expires)
  const missing = waiver.ready
    ? ''
    : missingFor(
        entry,
        { date: waiver.expires, minimum },
        data,
        `, needs ${minimum} or newer`,
      )
  return html`${keepTogether('Waived until')} <span class="nowrap">${dateMarkup(waiver.expires)}:</span>${keepTogether(` ${asSentence(waiver.reason)} ${waiver.ready ? 'Ready' : 'Not ready'} for that day`)}${missing}.`
}

/** Why a requirement in force has its outcome, with the versions. */
function stateOf(entry: RequiredSet, data: RequirementsData): TemplateResult {
  const { waiver } = entry
  if (waiver !== null) {
    return waivedState(entry, waiver, data)
  }
  switch (entry.outcome) {
    case 'outdated': {
      const stated = keepTogether(
        `Version too old: uses ${entry.bound_version ?? ''}, ${needs(entry)}`,
      )
      const changes = changesTo(entry, entry.minimum?.version, data.versions)
      return changes
        ? html`<a data-route href=${scoped(changes)}>${stated}</a>`
        : stated
    }
    case 'failing':
      return failingState(entry, {
        check: data.policy.latest_check ?? null,
        ciLog: data.ciLog,
      })
    case 'missing':
      return keepTogether(`Not adopted, ${needs(entry)}`)
    case 'met':
      return keepTogether(`Uses ${entry.bound_version ?? ''}`)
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

const notedCommit = (policy: PolicyState, visible: VisibleRepositories) =>
  policyCommit(
    policy,
    visible,
    `registered ${describeTime(new Date(policy.registered_at))}`,
  )

/** The policy and its commit on one line, the time of the registration in the popup of the commit. */
function sourceCell(policy: PolicyState, visible: VisibleRepositories) {
  return html`<span class="nowrap">${policyRepositoryLink(policy, visible)} · ${notedCommit(policy, visible)}</span>`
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

/** Since when a requirement is open, and that it started on that day where nothing broke. */
function openSince(entry: RequiredSet) {
  const { since, minimum } = entry
  const started =
    !(isWaived(entry) || isMet(entry)) &&
    since != null &&
    dayOf(since) === minimum?.date
  return started
    ? html`${sinceDayMarkup(since)}<div class="muted">requirement started</div>`
    : sinceDayMarkup(since)
}

function requiredRow(
  entry: RequiredSet,
  sourced: boolean,
  data: RequirementsData,
): DataTableRow {
  const { minimum } = entry
  return {
    key: setKey(entry.set),
    cells: [
      setLink(entry.set),
      stateOf(entry, data),
      openSince(entry),
      minimum ? dateMarkup(minimum.date) : '',
      ...(sourced
        ? [minimum ? sourceCell(minimum.policy, data.visible) : '']
        : []),
    ],
  }
}

function readiness(
  entry: RequiredSet,
  { date, minimum_version: minimum, ready }: RequiredSet['announced'][number],
  data: RequirementsData,
) {
  return ready
    ? 'Ready'
    : html`Not ready${missingFor(entry, { date, minimum }, data)}`
}

/** The announced stages, the next one first; nothing is open about them yet. */
function upcomingRows(
  data: RequirementsData,
  sourced: boolean,
): DataTableRow[] {
  const { policy, versions } = data
  return policy.sets
    .flatMap((entry) => entry.announced.map((stage) => ({ entry, stage })))
    .sort((a, b) => compareText(a.stage.date, b.stage.date))
    .map(({ entry, stage }) => ({
      key: JSON.stringify([setKey(entry.set), stage.date]),
      cells: [
        upcomingLink(entry, stage.minimum_version, versions),
        readiness(entry, stage, data),
        '',
        dateMarkup(stage.date),
        ...(sourced ? [''] : []),
      ],
    }))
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

function classLinks(policy: BoundPolicy, organization: string | undefined) {
  const { classes } = policy
  return html`${classes.map(
    (id, index) =>
      html`${classSeparator(index, classes.length)}${
        organization === undefined
          ? id
          : html`<a data-route href=${scoped(classListPath(organization, policy, id))}>${id}</a>`
      }`,
  )}`
}

/** Through which class each policy bound on a past day applied, one sentence per policy. */
export function classification(
  policies: PointInTimeReport['policies'],
  visible: VisibleRepositories,
) {
  return policies.map((policy) => {
    const name = policyRepository(policy)
    return html`<p class="classification">${
      policy.classes.length > 0
        ? html`Applies as member of ${policy.classes.length === 1 ? 'the class' : 'the classes'} ${classLinks(policy, undefined)}${keepTogether(` of ${name}`)} at ${policyState(policy, visible)}.`
        : keepTogether(`No class of ${name} selects this repository.`)
    }</p>`
  })
}

/** The policies of the repository with the classes that select it, one line each. */
export function appliesThrough({
  repository,
  entry,
  policies,
  visible,
}: RequirementsData): TemplateResult {
  if (policies.length === 0) {
    return html`No policy`
  }
  // The ledger lists no archived repository as a member of a class.
  const organization = entry?.archived
    ? undefined
    : organizationOf({ repository })
  return html`${policies.map((policy) => {
    const source = html`${policyRepositoryLink(policy, visible)} at ${notedCommit(policy, visible)}`
    return policy.classes.length > 0
      ? html`<div>${classLinks(policy, organization)} of ${source}</div>`
      : html`<div>No class of ${source}</div>`
  })}`
}

/** The CI run that every outcome rests on, with links to the run and its commit. */
export function judgedOn(repository: string, check: LatestCheck | null) {
  return check === null
    ? html`No CI run yet`
    : html`<a data-route href=${scoped(runPath(check.id))}>CI run</a> of
        <pb-commit-link .repository=${repository} .commit=${check.commit}></pb-commit-link> · <pb-relative-time .value=${check.received_at}></pb-relative-time>`
}

export interface RequirementsData {
  repository: string
  entry: RepositoryOverviewEntry | undefined
  policy: RepositoryPolicy
  policies: PointInTimeReport['policies']
  policiesLink: SectionLink | undefined
  visible: VisibleRepositories
  /** Absent until read, and when they could not be read. */
  versions?: SetVersions | undefined
  /** The address of the log of the latest CI run, where the run names one and it is read. */
  ciLog?: string | null | undefined
}

/** Whether no policy applies to the repository: none is bound and none requires a Rule Set. */
export function withoutPolicy({
  policy,
  policies,
}: Pick<RequirementsData, 'policy' | 'policies'>) {
  return policy.sets.length === 0 && policies.length === 0
}

/**
 * The requirements in one table: every unmet and waived one, then the upcoming ones up to
 * `upcomingShown`. The met ones are folded below it.
 */
export function requirementsTable(
  data: RequirementsData,
  upcomingShown: number,
  more: unknown,
) {
  const { policy, policies } = data
  const inForce = requiredNow(policy.sets)
  const met = inForce.filter(isMet)
  const sourced = !oneSource(policy.sets, policies) && inForce.length > 0
  const columns = (own: DataTableColumn[]) => (sourced ? withSource(own) : own)
  const required = (entries: readonly RequiredSet[]) =>
    entries.map((entry) => requiredRow(entry, sourced, data))
  const upcoming = upcomingRows(data, sourced)
  const groups = [
    { name: 'Not met', rows: required(unmet(policy.sets)) },
    { name: 'Waived', rows: required(inForce.filter(isWaived)) },
    {
      name: 'Upcoming',
      rows: upcoming.slice(0, upcomingShown),
      count: upcoming.length,
    },
  ].filter(({ rows }) => rows.length > 0)
  return html`${
    groups.length > 0
      ? html`<pb-data-table label="Requirements" name="requirements" hide-caption
          .columns=${columns(listedColumns)}
          .groups=${groups.map(({ name, rows, count = rows.length }) => ({
            key: name,
            heading: counted(name, String(count)),
            rows,
          }))} row-header-column="0"></pb-data-table>`
      : nothing
  }${more}${
    met.length > 0
      ? html`<details class="met">
          <summary>${counted(met.length, met.length === 1 ? 'requirement met' : 'requirements met')}</summary>
          <pb-data-table label="Met requirements" name="met-requirements" hide-caption
            .columns=${columns(metColumns)} .rows=${required(met)}
            row-header-column="0"></pb-data-table>
        </details>`
      : nothing
  }${upcoming.length === 0 ? html`<p class="muted">Nothing upcoming.</p>` : nothing}`
}

/** Whether nothing is required of the repository, now or later, although a policy is bound. */
export function nothingRequired(policy: RepositoryPolicy) {
  return requiredNow(policy.sets).length === 0 && upcomingCount(policy) === 0
}

/** How many stages are announced for the repository. */
export function upcomingCount({ sets }: RepositoryPolicy) {
  return sets.reduce((count, { announced }) => count + announced.length, 0)
}

/** Whether a rule that did not pass keeps a requirement unmet, so that the CI log explains it. */
export function anyFailing({ sets }: RepositoryPolicy) {
  return unmet(sets).some(({ outcome }) => outcome === 'failing')
}
