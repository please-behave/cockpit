import { html } from 'lit'
import { ifDefined } from 'lit/directives/if-defined.js'
import { kindTone } from '../components/pb-badge'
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

/** The evidential weight of a result by its kind. */
const kindWeights: Record<Result['kind'], string> = {
  check: 'deterministic',
  review: 'judged by a model',
  integrity: 'deterministic',
}

const unverifiedReasons = {
  unregistered: 'no registered rule matches',
  mismatch: 'the files that ran differ from the registered rule',
} as const

export const runResultColumns: DataTableColumn<ResultRow>[] = [
  {
    label: 'Rule',
    share: 34,
    overflow: 'wrap',
    part: 'rule-name',
    compare: (a, b) => ruleLabel(a.result).localeCompare(ruleLabel(b.result)),
  },
  {
    label: 'Kind',
    share: 26,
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
    share: 26,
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
  )} <span class="muted">${unverifiedReasons[verification.reason]}</span>`
}

/** A result of a run: the rule, its kind with its weight, the result and whether it is verified, with the reason. */
export function runResultRow(result: Result, index: number): ResultRow {
  return {
    result,
    key: String(index),
    cells: [
      ruleCell(result),
      html`${explainValue(
        html`<pb-badge tone=${ifDefined(kindTone(result.kind))}>${result.kind}</pb-badge>`,
        kindExplanations,
        result.kind,
      )} <span class="muted">${kindWeights[result.kind]}</span>`,
      explainValue(
        html`<pb-status-pill .status=${result.status}></pb-status-pill>`,
        statusExplanations,
        result.status,
      ),
      verificationCell(result),
    ],
  }
}
