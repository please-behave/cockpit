import { html, nothing, type TemplateResult } from 'lit'
import type { Attestation, RegisteredRuleSetVersion } from '../api/client'
import { glossaryLink } from '../components/counting-notes'
import { versionedMarkup } from '../line-breaks'
import { scoped } from '../scope'
import { rulePath } from './router'

type Member = RegisteredRuleSetVersion['members'][number]

/**
 * The members of a bound version that this run left out because no changed file matched their
 * triggers. A run without any result says nothing about its triggers.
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
      member.enabled &&
      member.file_change_triggers === true &&
      member.execution_points?.some((point) =>
        execution_points.includes(point),
      ) &&
      !results.some(
        ({ rule }) =>
          rule?.source === member.source &&
          rule.path === member.path &&
          rule.id === member.id,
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
