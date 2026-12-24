import { html, nothing, type TemplateResult } from 'lit'
import type { Attestation, RegisteredRuleSetVersion } from '../api/client'
import { glossaryLink } from '../components/counting-notes'
import { versionedMarkup } from '../line-breaks'
import { scoped } from '../scope'
import { ciCheckpoint } from './evidence-page'
import { rulePath } from './router'

type Member = RegisteredRuleSetVersion['members'][number]

/** Whether a member is enabled and registered to run at one of the checkpoints; undefined when its registration does not say where. */
function runsAt(member: Member, points: readonly string[]) {
  return (
    member.enabled &&
    member.execution_points?.some((point) => points.includes(point))
  )
}

/**
 * The members on which a Rule Set depends in this run (why:DEC-0055): in a CI run those that run in CI,
 * in a local run those of its checkpoints. A member registered without its checkpoints counts.
 */
export function countingMembers(
  { members }: RegisteredRuleSetVersion,
  { execution_points }: Attestation,
): Member[] {
  const points = execution_points.includes(ciCheckpoint)
    ? [ciCheckpoint]
    : execution_points
  return members.filter((member) => runsAt(member, points) ?? true)
}

/**
 * The members of a bound version that did not run because no changed file matched their triggers: the
 * run names no result or reports them as not run. A run without any result says nothing about its triggers.
 */
export function notTriggered(
  registration: RegisteredRuleSetVersion | undefined,
  { execution_points, results }: Attestation,
): Member[] {
  if (!registration || results.length === 0) {
    return []
  }
  return registration.members.filter(
    (member) =>
      member.file_change_triggers === true &&
      runsAt(member, execution_points) &&
      results.every(
        ({ rule, status }) =>
          status === 'NOT_RUN' ||
          rule?.source !== member.source ||
          rule.path !== member.path ||
          rule.id !== member.id,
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
            href=${scoped(rulePath(member, member.version))}>${versionedMarkup(member.id, member.version)}</a>`,
      )} (${name})`,
  )}</p>`
}
