import { html, nothing, type TemplateResult } from 'lit'
import type { Attestation, RegisteredRuleSetVersion } from '../api/client'
import { glossaryLink } from '../components/counting-notes'
import { wrappingVersionedMarkup } from '../line-breaks'
import { scoped } from '../scope'
import { ciCheckpoint } from './evidence-page'
import { rulePath } from './router'
import { identityKey } from './rule-numbers'

type Member = RegisteredRuleSetVersion['members'][number]

/** Whether a member is enabled and registered to run at one of the checkpoints; one registered without its checkpoints is. */
function runsAt(member: Member, points: readonly string[]) {
  return (
    member.enabled &&
    (member.execution_points?.some((point) => points.includes(point)) ?? true)
  )
}

function resultsOf(member: Member, { results }: Attestation) {
  const key = identityKey(member)
  return results.filter(({ rule }) => rule && identityKey(rule) === key)
}

/** Whether a member has a verified pass, or declares triggers and did not run (why:DEC-0073). */
function satisfied(member: Member, attestation: Attestation) {
  const triggered = member.file_change_triggers === true
  const results = resultsOf(member, attestation)
  return (
    (triggered || results.length > 0) &&
    results.every(
      ({ status, verification }) =>
        (status === 'PASS' && verification.status === 'verified') ||
        (status === 'NOT_RUN' && triggered),
    )
  )
}

/**
 * Whether every member that counts is satisfied, judged as the ledger does (why:DEC-0073): in a CI run those
 * that run in CI count, in a local run those of its checkpoints, and a disabled one never (why:DEC-0074).
 */
export function membersSatisfied(
  { members }: RegisteredRuleSetVersion,
  attestation: Attestation,
) {
  const points = attestation.execution_points.includes(ciCheckpoint)
    ? [ciCheckpoint]
    : attestation.execution_points
  return members.every(
    (member) => !runsAt(member, points) || satisfied(member, attestation),
  )
}

/**
 * The enabled members of a bound version that did not run because no changed file matched their triggers: the
 * run names no result or reports them as not run. A run without any result says nothing about its triggers.
 */
export function notTriggered(
  registration: RegisteredRuleSetVersion | undefined,
  attestation: Attestation,
): Member[] {
  if (!registration || attestation.results.length === 0) {
    return []
  }
  return registration.members.filter(
    (member) =>
      member.file_change_triggers === true &&
      runsAt(member, attestation.execution_points) &&
      resultsOf(member, attestation).every(
        ({ status }) => status === 'NOT_RUN',
      ),
  )
}

/** The rules that were not triggered, by Rule Set; nothing when there are none. */
export function notTriggeredList(
  sets: readonly {
    name: string | TemplateResult
    members: readonly Member[]
  }[],
) {
  const left = sets.filter(({ members }) => members.length > 0)
  if (left.length === 0) {
    return nothing
  }
  return html`<p id="not-triggered">${glossaryLink('Not triggered')}: ${left.map(
    ({ name, members }, set) =>
      html`${set > 0 ? '; ' : ''}${members.map(
        (member, index) =>
          html`${index > 0 ? ', ' : ''}<a data-route
            href=${scoped(rulePath(member, member.version))}>${wrappingVersionedMarkup(member.id, member.version)}</a>`,
      )} (${name})`,
  )}</p>`
}
