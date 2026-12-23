import { html, nothing, type TemplateResult } from 'lit'
import type {
  PolicyAssignment,
  PolicyBinding,
  PolicyCompliance,
  PolicyOutcome,
} from '../api/client'
import { dateMarkup, distanceOf } from '../components/pb-date'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-share-bar'
import '../components/pb-widget'
import { anchorOf } from '../glossary'
import { counted, keepTogether } from '../line-breaks'
import { scoped } from '../scope'
import { policyRepositoryLink } from './policy-source'
import { outcomeLabels } from './repository-history'
import {
  assignmentListPath,
  repositoryListPath,
  routePatterns,
  ruleSetPath,
} from './router'

/** One requirement of one policy: an assignment, never merged with that of another policy. */
interface Requirement {
  policy: PolicyCompliance
  assignment: PolicyAssignment
}

/** The outcomes that do not meet a requirement, in the order of their weight, and the excused ones last. */
const shortfalls: PolicyOutcome[] = [
  'outdated',
  'failing',
  'missing',
  'no_evidence',
  'waived',
]

const unmetOutcomes: PolicyOutcome[] = [
  'outdated',
  'failing',
  'missing',
  'no_evidence',
]

function requirementsOf(policies: readonly PolicyCompliance[]): Requirement[] {
  return policies.flatMap((policy) =>
    policy.assignments.map((assignment) => ({ policy, assignment })),
  )
}

function sum(
  requirements: readonly Requirement[],
  outcomes: readonly PolicyOutcome[],
) {
  return requirements.reduce(
    (total, { assignment }) =>
      total +
      outcomes.reduce(
        (count, outcome) => count + (assignment.outcomes?.[outcome] ?? 0),
        0,
      ),
    0,
  )
}

const isOrAre = (count: number) => (count === 1 ? 'is' : 'are')

/** The sentence on the bound policies, and on those whose repository has not registered them. */
function boundSentence(organization: string, bindings: PolicyBinding[]) {
  const bound = bindings.length
  const pending = bindings.filter((entry) => !entry.registration).length
  const opening = `${bound === 1 ? '1 policy is' : `${bound} policies are`} bound for ${organization}.`
  if (pending === 0) {
    return opening
  }
  if (pending === bound) {
    return `${opening} ${
      bound === 1
        ? 'Its repository has not registered it yet, so it requires nothing.'
        : 'Their repositories have not registered them yet, so they require nothing.'
    }`
  }
  return `${opening} ${pending} of them ${isOrAre(pending)} not registered yet and ${pending === 1 ? 'requires' : 'require'} nothing.`
}

const unmetOf = (inForce: readonly Requirement[]) => sum(inForce, unmetOutcomes)

/** The requirements in force that are not met, one per assignment and repository: the number the verdict states. */
export const unmetRequirements = (policies: readonly PolicyCompliance[]) =>
  unmetOf(inForceOf(requirementsOf(policies)))

/** How many of the requirements in force are not met and waived. */
function metSentence(inForce: readonly Requirement[]) {
  const total = sum(inForce, [...shortfalls, 'met'])
  const unmet = unmetOf(inForce)
  const waived = sum(inForce, ['waived'])
  if (inForce.length === 0) {
    return 'Nothing is required yet.'
  }
  const waivedPart = waived > 0 ? `, ${waived} ${isOrAre(waived)} waived` : ''
  if (unmet > 0) {
    return `${unmet} of ${total} requirements ${isOrAre(unmet)} not met${waivedPart}.`
  }
  if (waived > 0) {
    return `No requirement is unmet: ${total - waived} of ${total} are met${waivedPart}.`
  }
  return total === 1
    ? 'The one requirement is met.'
    : `All ${total} requirements are met.`
}

/**
 * The repositories the policies require something of, where the summary gives them without counting a repository
 * twice: a requirement of a class of every repository covers all others.
 */
function requiredRepositories(requirements: readonly Requirement[]) {
  const everyRepository = requirements.find(({ policy, assignment }) =>
    assignment.classes.some(
      (id) => policy.classes.find((entry) => entry.id === id)?.type === 'all',
    ),
  )
  return everyRepository?.assignment.repositories
}

function scopeSentence(requirements: readonly Requirement[]) {
  const sets = new Set(
    requirements.map(({ assignment: { set } }) =>
      JSON.stringify([set.source, set.path, set.id]),
    ),
  ).size
  if (sets === 0) {
    return ''
  }
  const repositories = requiredRepositories(requirements)
  const setsPart = sets === 1 ? '1 Rule Set' : `${sets} Rule Sets`
  return repositories === undefined
    ? `They require ${setsPart}.`
    : `They require ${setsPart} of ${repositories === 1 ? '1 repository' : `${repositories} repositories`}.`
}

function nextSentence(requirements: readonly Requirement[]) {
  const [next] = requirements
    .flatMap(({ assignment }) =>
      assignment.next ? [assignment.next.date] : [],
    )
    .sort()
  return next
    ? `The next requirement starts ${distanceOf(next)}.`
    : 'No requirement is upcoming.'
}

/** The verdict of the policies page: what is bound, how much of it is met, and when the next requirement starts. */
function policiesVerdict(
  organization: string,
  bindings: PolicyBinding[],
  policies: PolicyCompliance[],
) {
  const requirements = requirementsOf(policies)
  if (policies.length === 0) {
    return boundSentence(organization, bindings)
  }
  return [
    boundSentence(organization, bindings),
    metSentence(inForceOf(requirements)),
    scopeSentence(requirements),
    nextSentence(requirements),
  ]
    .filter(Boolean)
    .join(' ')
}

/** The verdict of an organization without a bound policy: what its repositories are judged by. */
export function unboundVerdict(organization: string, repositories: number) {
  const judged =
    repositories === 1
      ? 'Its 1 repository is judged by its'
      : `Its ${repositories} repositories are judged by their`
  return `No policy is bound for ${organization}. ${judged} latest CI run only.`
}

/** How many repositories of the organization no policy reaches; nothing for none. */
export function unreachedSentence(organization: string, count: number) {
  if (count === 0) {
    return nothing
  }
  const href = `${repositoryListPath({ required: 'none' }, organization)}&mine=0`
  return html` <a data-route href=${href}>${counted(count, count === 1 ? 'repository' : 'repositories')}</a> ${
    count === 1 ? 'has' : 'have'
  } nothing required by any policy.`
}

export const glossaryLink = (term: string) =>
  html`<a data-route href=${scoped(`${routePatterns.glossary}#${anchorOf(term)}`)}>Glossary</a>`

export function needs(
  { assignment }: Requirement,
  version: string,
  changes?: string,
) {
  const stated = keepTogether(`Needs ${version} or newer`)
  return html`<a data-route href=${scoped(ruleSetPath(assignment.set))}>${assignment.set.id}</a>
    ${changes ? html`<a data-route href=${scoped(changes)}>${stated}</a>` : stated}`
}

/** The repositories a requirement applies to, as a link to the list of exactly them. */
export function appliesTo({ policy, assignment }: Requirement) {
  const count = assignment.repositories
  const label = counted(count, count === 1 ? 'repository' : 'repositories')
  return html`${assignment.classes.join(', ')} ·
    ${
      count > 0
        ? html`<a data-route href=${scoped(assignmentListPath(policy, assignment.position))}>${label}</a>`
        : label
    }`
}

/** A count of one outcome: a link to the list of its repositories, or the digit 0 as plain text. */
export function outcomeCount(
  { policy, assignment }: Requirement,
  outcome: PolicyOutcome,
  label: string,
) {
  const count = assignment.outcomes?.[outcome] ?? 0
  const text = counted(count, label)
  return count > 0
    ? html`<a data-route href=${scoped(assignmentListPath(policy, assignment.position, outcome))}>${text}</a>`
    : text
}

function shortfallCell(requirement: Requirement) {
  const present = shortfalls.filter(
    (outcome) => (requirement.assignment.outcomes?.[outcome] ?? 0) > 0,
  )
  return present.length > 0
    ? html`${present.map(
        (outcome, index) =>
          html`${index > 0 ? ' · ' : nothing}${outcomeCount(requirement, outcome, outcomeLabels[outcome][0])}`,
      )}`
    : 'None'
}

/** How many of the repositories a requirement applies to meet it. */
function metCell(requirement: Requirement) {
  const { outcomes, repositories } = requirement.assignment
  const met = outcomeCount(requirement, 'met', 'met')
  return outcomes
    ? html`<pb-share-bar tone="passed" .value=${outcomes.met} .total=${repositories}>${met} of&nbsp;${repositories}</pb-share-bar>`
    : met
}

const requiredColumns: DataTableColumn[] = [
  { label: 'Requirement', share: 21, overflow: 'wrap' },
  { label: 'Policy', share: 13 },
  { label: 'Applies to', share: 17, overflow: 'wrap' },
  { label: 'Required since', share: 13, overflow: 'wrap', holds: 'date' },
  { label: 'Met', share: 14, overflow: 'wrap' },
  { label: 'Not met or waived', share: 22, overflow: 'wrap' },
]

type InForce = Requirement & {
  stage: NonNullable<PolicyAssignment['stage']>
}

type Upcoming = Requirement & { next: NonNullable<PolicyAssignment['next']> }

const inForceOf = (requirements: readonly Requirement[]): InForce[] =>
  requirements.flatMap((requirement) =>
    requirement.assignment.stage
      ? [{ ...requirement, stage: requirement.assignment.stage }]
      : [],
  )

const upcomingOf = (requirements: readonly Requirement[]): Upcoming[] =>
  requirements
    .flatMap((requirement) =>
      requirement.assignment.next
        ? [{ ...requirement, next: requirement.assignment.next }]
        : [],
    )
    .sort((left, right) => left.next.date.localeCompare(right.next.date))

const requirementKey = ({ policy, assignment }: Requirement) =>
  JSON.stringify([policy.source, policy.path, policy.ref, assignment.position])

function requiredRow(requirement: InForce) {
  const { stage } = requirement
  return {
    key: requirementKey(requirement),
    cells: [
      needs(requirement, stage.minimum_version),
      policyRepositoryLink(requirement.policy),
      appliesTo(requirement),
      html`required since ${dateMarkup(stage.date)}`,
      metCell(requirement),
      shortfallCell(requirement),
    ] as const,
  }
}

const requiredTable = (requirements: readonly InForce[], name: string) =>
  html`<pb-data-table label="Required now" hide-caption name=${name}
    .columns=${requiredColumns} .rows=${requirements.map(requiredRow)}
    row-header-column="0"></pb-data-table>`

const metByAll = ({ assignment }: Requirement) =>
  assignment.outcomes?.met === assignment.repositories

/** The requirements in force, those with something unmet first and the rest collapsed to one line. */
function requiredNow(requirements: readonly Requirement[]) {
  const inForce = inForceOf(requirements)
  if (inForce.length === 0) {
    return html`<p>No requirement is in force yet.</p>`
  }
  const open = inForce.filter((requirement) => !metByAll(requirement))
  const met = inForce.filter(metByAll)
  return html`${open.length > 0 ? requiredTable(open, 'policy-required') : nothing}
    ${
      met.length > 0
        ? html`<details class="met">
          <summary>${met.length === 1 ? '1 requirement is' : `${met.length} requirements are`} met by every repository</summary>
          ${requiredTable(met, 'policy-required')}
        </details>`
        : nothing
    }`
}

const upcomingColumns: DataTableColumn[] = [
  { label: 'Requirement', share: 24, overflow: 'wrap' },
  { label: 'Policy', share: 16 },
  { label: 'Applies to', share: 20, overflow: 'wrap' },
  { label: 'Required from', share: 20, overflow: 'wrap', holds: 'date' },
  { label: 'Readiness', share: 20, overflow: 'wrap' },
]

/** One upcoming requirement; its readiness counts are text, as the list's readiness filter follows a repository's next change. */
function upcomingRow(requirement: Upcoming) {
  const { next } = requirement
  return {
    key: requirementKey(requirement),
    cells: [
      needs(requirement, next.minimum_version),
      policyRepositoryLink(requirement.policy),
      appliesTo(requirement),
      html`required from ${dateMarkup(next.date)},
        <span class="nowrap">${distanceOf(next.date)}</span>`,
      html`<pb-share-bar tone="passed" .value=${next.ready} .total=${next.ready + next.not_ready}>${counted(next.ready, 'ready')} · ${
        next.not_ready > 0
          ? html`<a data-route href=${scoped(`${ruleSetPath(requirement.assignment.set)}#who-is-not-ready`)}>${counted(next.not_ready, 'not ready')}</a>`
          : counted(next.not_ready, 'not ready')
      }</pb-share-bar>`,
    ] as const,
  }
}

function comingUp(requirements: readonly Requirement[]) {
  const upcoming = upcomingOf(requirements)
  return upcoming.length > 0
    ? html`<pb-data-table label="Coming up" hide-caption name="policy-upcoming"
        .columns=${upcomingColumns} .rows=${upcoming.map(upcomingRow)}
        row-header-column="0"></pb-data-table>`
    : html`<p>No requirement is upcoming.</p>`
}

/** The verdict and the blocks Required now and Coming up of the policies page with a bound policy. */
export function requirementBlocks(
  organization: string,
  bindings: PolicyBinding[],
  policies: PolicyCompliance[],
  unreached: number,
): TemplateResult {
  const requirements = requirementsOf(policies)
  return html`<section class="verdict" aria-label="Verdict">
      <p id="verdict">${keepTogether(policiesVerdict(organization, bindings, policies))}${unreachedSentence(organization, unreached)}</p>
      <p class="definition muted">A requirement is a version of a Rule Set that a
        policy makes mandatory from a date. Each row is judged by its own
        requirement alone, so a repository can meet it while another requirement
        holds it to a higher version. ${glossaryLink('Required now')}</p>
    </section>
    ${
      policies.length > 0
        ? html`<pb-widget id="required-now" heading="Required now">
        ${requiredNow(requirements)}
      </pb-widget>
      <pb-widget id="coming-up" heading="Coming up">
        ${comingUp(requirements)}
      </pb-widget>`
        : nothing
    }`
}
