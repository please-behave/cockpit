import { html } from 'lit'
import { ifDefined } from 'lit/directives/if-defined.js'
import type { CommitAttestation } from '../api/client'
import { kindTone } from '../components/pb-badge'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import { versionedName } from '../components/pb-rule-set-chip'
import '../components/pb-status-pill'
import '../components/pb-tooltip'
import {
  explainValue,
  kindExplanations,
  statusExplanations,
  verificationExplanations,
} from '../components/value-explanations'
import { rulePath } from './router'
import { scoped } from '../scope'

export type Result = CommitAttestation['results'][number]
export type ResultRow = DataTableRow & { result: Result }

export function resultColumns(
  rule: number,
  kind: number,
  status: number,
  verification: number,
): DataTableColumn<ResultRow>[] {
  return [
    {
      label: 'Rule',
      share: rule,
      overflow: 'wrap',
      part: 'rule-name',
      compare: (a, b) => ruleLabel(a.result).localeCompare(ruleLabel(b.result)),
    },
    {
      label: 'Kind',
      share: kind,
      compare: (a, b) => a.result.kind.localeCompare(b.result.kind),
    },
    {
      label: 'Status',
      share: status,
      compare: (a, b) => a.result.status.localeCompare(b.result.status),
    },
    {
      label: 'Verification',
      share: verification,
      compare: (a, b) =>
        a.result.verification.status.localeCompare(
          b.result.verification.status,
        ),
    },
  ]
}

function hasRegisteredVersion(result: Result) {
  return (
    Boolean(result.rule?.version) &&
    !(
      result.verification.status === 'unverified' &&
      result.verification.reason === 'unregistered'
    )
  )
}

export function ruleLabel(result: Result) {
  const name =
    hasRegisteredVersion(result) && result.name
      ? result.name
      : (result.rule?.id ?? result.id)
  return versionedName(name, result.rule?.version)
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
  const label = ruleLabel(result)
  const { rule } = result
  if (!rule?.version) {
    return label
  }
  const description = teaser(result.description)
  let value: string | ReturnType<typeof html> = label
  if (hasRegisteredVersion(result)) {
    value = html`<a data-route href=${scoped(rulePath(rule, rule.version))} aria-description=${ifDefined(description)}>${label}</a>`
  } else if (description) {
    value = html`<span tabindex="0" aria-description=${description}>${label}</span>`
  }
  return description
    ? html`<pb-tooltip external-trigger .description=${description}>${value}</pb-tooltip>`
    : value
}

function verificationCell({ verification }: Result) {
  const verified = verification.status === 'verified'
  return explainValue(
    html`<pb-status-pill .status=${verified ? 'Verified' : 'Unverified'}></pb-status-pill>`,
    verificationExplanations,
    verified ? 'verified' : verification.reason,
  )
}

export function resultRow(result: Result, index: number): ResultRow {
  return {
    result,
    key: String(index),
    cells: [
      ruleCell(result),
      explainValue(
        html`<pb-badge tone=${ifDefined(kindTone(result.kind))}>${result.kind}</pb-badge>`,
        kindExplanations,
        result.kind,
      ),
      explainValue(
        html`<pb-status-pill .status=${result.status}></pb-status-pill>`,
        statusExplanations,
        result.status,
      ),
      verificationCell(result),
    ],
  }
}
