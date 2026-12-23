import { html, type TemplateResult } from 'lit'
import type {
  PolicyOwner,
  PolicySource,
  RegisteredRule,
  RegisteredRuleSet,
  RuleIdentity,
  RuleSetCompliance,
} from '../api/client'
import { formatValue } from '../charts'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import { counted, wrappingVersionedMarkup } from '../line-breaks'
import { scoped } from '../scope'
import type { OwnerPolicies } from './overview-blocks'
import { identityKey, type RuleReads, ruleNumbers } from './rule-numbers'
import {
  assignmentListPath,
  policiesPath,
  rulePath,
  ruleSetPath,
} from './router'

const sameIdentity = (left: RuleIdentity, right: RuleIdentity) =>
  left.source === right.source &&
  left.path === right.path &&
  left.id === right.id

const plural = (count: number, one: string, many: string) =>
  counted(count, count === 1 ? one : many)

/** The organization that publishes a Rule Set, from its source; null for a source of another form. */
function publisherOf({ source }: RegisteredRuleSet) {
  const [host, owner, repository, extra] = source.split('/')
  return host && owner && repository && extra === undefined
    ? { host, owner }
    : null
}

/** The organization of each Rule Set, with its host where two hosts hold one name. */
export function organizationNames(sets: readonly RegisteredRuleSet[]) {
  const hosts = new Map<string, Set<string>>()
  for (const set of sets) {
    const publisher = publisherOf(set)
    if (publisher) {
      hosts.set(
        publisher.owner,
        (hosts.get(publisher.owner) ?? new Set()).add(publisher.host),
      )
    }
  }
  return (set: RegisteredRuleSet) => {
    const publisher = publisherOf(set)
    if (!publisher) {
      return set.source
    }
    return (hosts.get(publisher.owner)?.size ?? 0) > 1
      ? `${publisher.owner} on ${publisher.host}`
      : publisher.owner
  }
}

/** Of how many repositories and by which policies the organizations in scope require a Rule Set. */
export interface Requirement {
  /** The repositories, undefined while a summary is not read. */
  repositories: number | undefined
  /** Whether the number may count a repository twice, so it is a lower bound. */
  atLeast: boolean
  /** The only assignment that requires the set, whose list the number links. */
  single: { policy: PolicySource; position: number } | undefined
  policies: { owner: PolicyOwner; policy: PolicySource }[]
}

export function requirementOf(
  set: RuleIdentity,
  read: readonly OwnerPolicies[],
): Requirement {
  let repositories = 0
  let atLeast = false
  const assignments: { policy: PolicySource; position: number }[] = []
  const policies: Requirement['policies'] = []
  for (const { owner, policies: bound } of read) {
    const matching = bound.flatMap((policy) =>
      policy.assignments
        .filter((assignment) => sameIdentity(assignment.set, set))
        .map((assignment) => ({ policy, assignment })),
    )
    if (matching.length === 0) {
      continue
    }
    for (const { policy } of matching) {
      if (!policies.some((entry) => entry.policy === policy)) {
        policies.push({ owner, policy })
      }
    }
    assignments.push(
      ...matching.map(({ policy, assignment }) => ({
        policy,
        position: assignment.position,
      })),
    )
    const everyRepository = matching
      .flatMap(({ policy, assignment }) =>
        policy.classes.filter(
          (entry) =>
            entry.type === 'all' && assignment.classes.includes(entry.id),
        ),
      )
      .at(0)
    if (everyRepository) {
      repositories += everyRepository.members
    } else {
      repositories += Math.max(
        ...matching.map(({ assignment }) => assignment.repositories),
      )
      atLeast ||= matching.length > 1
    }
  }
  return {
    repositories,
    atLeast,
    single: assignments.length === 1 ? assignments[0] : undefined,
    policies,
  }
}

/** The member rule that keeps the most repositories in scope from passing the set in full. */
function blockedMostBy(entries: readonly RuleSetCompliance[]) {
  const blocked = new Map<
    string,
    { member: RuleIdentity & { version: string }; repositories: Set<string> }
  >()
  for (const entry of entries) {
    for (const member of entry.non_passing_members) {
      const key = JSON.stringify([
        member.source,
        member.path,
        member.id,
        member.version,
      ])
      const found = blocked.get(key) ?? { member, repositories: new Set() }
      found.repositories.add(entry.repository)
      blocked.set(key, found)
    }
  }
  return [...blocked.values()].sort(
    (a, b) =>
      b.repositories.size - a.repositories.size ||
      a.member.id.localeCompare(b.member.id),
  )[0]
}

export interface SetMeasures extends DataTableRow {
  set: RegisteredRuleSet
  organization: string
  requirement: Requirement | undefined
  usedBy: number
  metBy: number
  blocker: ReturnType<typeof blockedMostBy>
}

/** Used by, Met by and Blocked most by of a set, from its entries in scope. */
export function adoptionOf(entries: readonly RuleSetCompliance[]) {
  const used = new Set(entries.map((entry) => entry.repository))
  const met = new Set(
    entries.filter((entry) => entry.complete).map((entry) => entry.repository),
  )
  return {
    usedBy: used.size,
    metBy: met.size,
    blocker: blockedMostBy(entries),
  }
}

const requiredOfNumber = ({ requirement }: SetMeasures) =>
  requirement?.repositories ?? -1

export const ruleSetColumns: DataTableColumn<SetMeasures>[] = [
  {
    key: 'set',
    label: 'Rule Set',
    share: 24,
    overflow: 'wrap',
    compare: (a, b) => a.set.name.localeCompare(b.set.name),
  },
  {
    key: 'organization',
    label: 'Organization',
    share: 10,
    overflow: 'wrap',
    compare: (a, b) => a.organization.localeCompare(b.organization),
  },
  {
    key: 'required-of',
    label: 'Required of repositories',
    share: 14,
    overflow: 'wrap',
    compare: (a, b) => requiredOfNumber(a) - requiredOfNumber(b),
  },
  {
    key: 'required-by',
    label: 'Required by',
    share: 19,
    overflow: 'wrap',
    compare: (a, b) =>
      (a.requirement ? organizationsOf(a.requirement).length : -1) -
      (b.requirement ? organizationsOf(b.requirement).length : -1),
  },
  {
    key: 'used-by',
    label: 'Used by',
    share: 7,
    holds: 'number',
    compare: (a, b) => a.usedBy - b.usedBy,
  },
  {
    key: 'met-by',
    label: 'Met by',
    share: 7,
    holds: 'number',
    compare: (a, b) => a.metBy - b.metBy,
  },
  {
    key: 'blocked-most-by',
    label: 'Blocked most by',
    share: 19,
    overflow: 'wrap',
    compare: (a, b) =>
      (a.blocker?.repositories.size ?? 0) - (b.blocker?.repositories.size ?? 0),
  },
]

/** The order of the table when the address names none. */
export const defaultSetOrder = {
  key: 'used-by',
  direction: 'descending',
} as const

function requiredOfCell(requirement: Requirement | undefined, failed: boolean) {
  if (!requirement) {
    return failed ? 'Not known' : 'Loading…'
  }
  if (requirement.policies.length === 0) {
    return 'Not required'
  }
  const count = formatValue(requirement.repositories ?? 0)
  if (requirement.atLeast) {
    return `at least ${count}`
  }
  return requirement.single
    ? html`<a data-route href=${scoped(
        assignmentListPath(
          requirement.single.policy,
          requirement.single.position,
        ),
      )}>${count}</a>`
    : count
}

/** The organizations that require a Rule Set, each once with how it is shown, by name. */
function organizationsOf({ policies }: Requirement) {
  const owners = new Map(
    policies.map(({ owner }) => [`${owner.host}/${owner.owner}`, owner]),
  )
  const names = [...owners.values()].map(({ owner }) => owner)
  return [...owners.values()]
    .map((owner) => ({
      owner,
      label:
        names.filter((name) => name === owner.owner).length > 1
          ? `${owner.owner} on ${owner.host}`
          : owner.owner,
    }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

/** With more organizations than this, the first ones are named and the others counted. */
const namedOrganizations = 3

/** The organizations by name; the Rule Set page names the policies and those left out here. */
function requiredByCell({ requirement, set }: SetMeasures) {
  if (!requirement) {
    return ''
  }
  const organizations = organizationsOf(requirement)
  const named = organizations.slice(
    0,
    organizations.length > namedOrganizations
      ? namedOrganizations - 1
      : namedOrganizations,
  )
  const more = organizations.length - named.length
  return html`${named.map(
    ({ owner, label }, index) =>
      html`${index > 0 ? ', ' : ''}<a data-route href=${scoped(policiesPath(owner, true))}>${label}</a>`,
  )}${
    more > 0
      ? html` and <a data-route href=${scoped(`${ruleSetPath(set, set.version)}#required-by`)}>${counted(more, 'more')}</a>`
      : ''
  }`
}

function blockedCell(
  measures: SetMeasures,
  rules: readonly RegisteredRule[],
): string | TemplateResult {
  const { blocker, usedBy } = measures
  if (usedBy === 0) {
    return 'Not used'
  }
  if (!blocker) {
    return 'None'
  }
  const { member, repositories } = blocker
  const name =
    rules.find((rule) => sameIdentity(rule, member))?.name ?? member.id
  return html`<a data-route href=${scoped(rulePath(member, member.version))}>${wrappingVersionedMarkup(
    name,
    member.version,
  )}</a>, ${plural(repositories.size, 'repository', 'repositories')}`
}

/** The cells of a row, once its measures are known. */
export function setCells(
  measures: SetMeasures,
  rules: readonly RegisteredRule[],
  summariesFailed: boolean,
  setLink: TemplateResult,
) {
  return [
    setLink,
    measures.organization,
    requiredOfCell(measures.requirement, summariesFailed),
    requiredByCell(measures),
    String(measures.usedBy),
    String(measures.metBy),
    blockedCell(measures, rules),
  ]
}

/** The organization every shown Rule Set comes from, which then needs no column. */
export function sharedOrganization(
  rows: readonly SetMeasures[],
  orderKey: string,
) {
  const [first] = rows
  return first &&
    rows.length > 1 &&
    orderKey !== 'organization' &&
    rows.every(({ organization }) => organization === first.organization)
    ? first.organization
    : undefined
}

interface VerdictInput {
  /** Every registered rule, archived ones included. */
  rules: readonly {
    source: string
    path: string
    id: string
    archived: boolean
  }[]
  sets: number
  period: number
  reads: RuleReads | undefined
}

const partial = (ranking: { total: number; entries: readonly unknown[] }) =>
  ranking.total > ranking.entries.length

/** The verdict of the page: what is registered and how many rules failed in the period. */
export function rulesVerdict({ rules, sets, period, reads }: VerdictInput) {
  const active = new Set(
    rules.filter((rule) => !rule.archived).map(identityKey),
  )
  if (active.size === 0) {
    return 'No rule is registered yet.'
  }
  const registered = `${plural(active.size, 'rule', 'rules')} in ${plural(sets, 'Rule Set', 'Rule Sets')}`
  if (!reads) {
    return `${registered}.`
  }
  const { failed, never_failed: neverFailed } = reads.effectiveness
  const during = `in the last ${counted(period, 'days')}`
  if (failed.total === 0 && neverFailed.total === 0) {
    return `${registered}, none ran ${during} in this scope.`
  }
  const failing = [...ruleNumbers(reads)].filter(
    ([key, entry]) => active.has(key) && entry.failed > 0,
  ).length
  return `${registered}, ${partial(failed) ? 'at least ' : ''}${counted(failing, 'failed')} ${during}.`
}
