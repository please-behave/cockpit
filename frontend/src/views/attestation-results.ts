import { html } from 'lit'
import { ifDefined } from 'lit/directives/if-defined.js'
import type { CommitAttestation } from '../api/client'
import type { DataTableRow } from '../components/pb-data-table'
import { versionedName } from '../components/pb-rule-set-chip'
import '../components/pb-tooltip'
import { wrappingVersionedMarkup } from '../line-breaks'
import { rulePath } from './router'
import { scoped } from '../scope'

export type Result = CommitAttestation['results'][number]
export type ResultRow = DataTableRow & { result: Result }

export function hasRegisteredVersion(result: Result) {
  return (
    Boolean(result.rule?.version) &&
    !(
      result.verification.status === 'unverified' &&
      result.verification.reason === 'unregistered'
    )
  )
}

function ruleName(result: Result) {
  return hasRegisteredVersion(result) && result.name
    ? result.name
    : (result.rule?.id ?? result.id)
}

export function ruleLabel(result: Result) {
  return versionedName(ruleName(result), result.rule?.version)
}

const teaserLimit = 160

export function teaser(description?: string) {
  const text = description?.trim().replace(/\s+/gu, ' ')
  if (!text) {
    return
  }
  const characters = Array.from(text)
  return characters.length > teaserLimit
    ? `${characters
        .slice(0, teaserLimit - 1)
        .join('')
        .trimEnd()}…`
    : text
}

export function ruleCell(result: Result) {
  const { rule } = result
  if (!rule?.version) {
    return ruleLabel(result)
  }
  const label = wrappingVersionedMarkup(ruleName(result), rule.version)
  const description = teaser(result.description)
  let value = label
  if (hasRegisteredVersion(result)) {
    value = html`<a data-route href=${scoped(rulePath(rule, rule.version))} aria-description=${ifDefined(description)}>${label}</a>`
  } else if (description) {
    value = html`<span tabindex="0" aria-description=${description}>${label}</span>`
  }
  return description
    ? html`<pb-tooltip external-trigger .description=${description}>${value}</pb-tooltip>`
    : value
}
