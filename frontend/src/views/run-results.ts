import { html } from 'lit'
import { ifDefined } from 'lit/directives/if-defined.js'
import { kindName, kindTone } from '../components/pb-badge'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-status-pill'
import {
  explainValue,
  kindExplanations,
  statusExplanations,
  verificationExplanations,
} from '../components/value-explanations'
import {
  type Result,
  type ResultRow,
  ruleCell,
  ruleLabel,
} from './attestation-results'

const unverifiedReasons = {
  unregistered: 'not registered',
  mismatch: 'files differ',
} as const

export const runResultColumns: DataTableColumn<ResultRow>[] = [
  {
    label: 'Rule',
    share: 42,
    overflow: 'wrap',
    part: 'rule-name',
    compare: (a, b) => ruleLabel(a.result).localeCompare(ruleLabel(b.result)),
  },
  {
    label: 'Kind',
    share: 14,
    compare: (a, b) => a.result.kind.localeCompare(b.result.kind),
  },
  {
    label: 'Result',
    share: 14,
    holds: 'status',
    compare: (a, b) => a.result.status.localeCompare(b.result.status),
  },
  {
    label: 'Verification',
    share: 30,
    holds: 'status',
    overflow: 'wrap',
    compare: (a, b) =>
      a.result.verification.status.localeCompare(b.result.verification.status),
  },
]

export function verificationCell({
  verification,
}: Pick<Result, 'verification'>) {
  if (verification.status === 'verified') {
    return explainValue(
      html`<pb-status-pill .status=${'Verified'}></pb-status-pill>`,
      verificationExplanations,
      'verified',
    )
  }
  return html`${explainValue(
    html`<pb-status-pill .status=${'Unverified'}></pb-status-pill>`,
    verificationExplanations,
    verification.reason,
  )}<span class="muted">: ${unverifiedReasons[verification.reason]}</span>`
}

/** A result of a run: the rule, its kind, the result and whether it is verified, with the reason. */
export function runResultRow(result: Result, index: number): ResultRow {
  return {
    result,
    key: String(index),
    cells: [
      ruleCell(result),
      explainValue(
        html`<pb-badge tone=${ifDefined(kindTone(result.kind))}>${kindName(result.kind)}</pb-badge>`,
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
