import { html, nothing } from 'lit'
import type { CommitAttestation } from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-status-pill'
import {
  explainValue,
  verificationExplanations,
} from '../components/value-explanations'
import { counted } from '../line-breaks'
import { scoped } from '../scope'
import {
  hasRegisteredVersion,
  type Result,
  ruleCell,
  ruleLabel,
} from './attestation-results'
import { runPath } from './evidence-address'
import { checkpointName } from '../reported-attestation'
import { lifecycleRank } from './repository-sections'

/** What one checkpoint says about one rule: the newest run that reports it, out of all that do. */
interface Cell {
  run: CommitAttestation
  result: Result
  runs: number
}

export type MatrixRow = DataTableRow & {
  label: string
  /** In the order of the checkpoints; absent where no run at the checkpoint reports the rule. */
  reported: readonly (Cell | undefined)[]
}

const passed = ({ status }: Result) => status !== 'FAIL' && status !== 'ERROR'

function identity({ id, rule }: Result) {
  return rule
    ? JSON.stringify([rule.source, rule.path, rule.id, rule.version ?? null])
    : JSON.stringify([id])
}

/** The checkpoints the runs reported, in the order of the repository page; undefined stands for none. */
function matrixCheckpoints(runs: readonly CommitAttestation[]) {
  const points = new Set(
    runs.flatMap(({ execution_points }) =>
      execution_points.length > 0 ? execution_points : [undefined],
    ),
  )
  return [...points].sort(
    (a, b) =>
      lifecycleRank(a) - lifecycleRank(b) || (a ?? '').localeCompare(b ?? ''),
  )
}

const reportsAt = (run: CommitAttestation, point: string | undefined) =>
  point === undefined
    ? run.execution_points.length === 0
    : run.execution_points.includes(point)

/** The result of a run for a rule; one that did not pass stands for a run that reports it twice. */
function resultOf(run: CommitAttestation, rule: string) {
  const own = run.results.filter((result) => identity(result) === rule)
  return own.find((result) => !passed(result)) ?? own[0]
}

/** The runs come newest first. */
function cellAt(
  runs: readonly CommitAttestation[],
  rule: string,
): Cell | undefined {
  const reporting = runs.flatMap((run) => {
    const result = resultOf(run, rule)
    return result ? [{ run, result }] : []
  })
  const [newest] = reporting
  return newest && { ...newest, runs: reporting.length }
}

function matrixCell(cell: Cell | undefined) {
  if (!cell) {
    return html`<span class="muted">Not reported</span>`
  }
  const { run, result, runs } = cell
  const { verification } = result
  return html`<a data-route href=${scoped(runPath(run.id))}><pb-status-pill .status=${result.status}></pb-status-pill></a>${
    verification.status === 'unverified'
      ? html` ${explainValue(
          html`<pb-status-pill .status=${'Unverified'}></pb-status-pill>`,
          verificationExplanations,
          verification.reason,
        )}`
      : nothing
  }${runs > 1 ? html` <span class="muted">of ${counted(runs, 'runs')}</span>` : nothing}`
}

/** One row per rule of the runs, those with a result that did not pass first, then by rule name. */
export function matrixRows(runs: readonly CommitAttestation[]): MatrixRow[] {
  const byRule = new Map<string, Result[]>()
  for (const result of runs.flatMap(({ results }) => results)) {
    const key = identity(result)
    byRule.set(key, [...(byRule.get(key) ?? []), result])
  }
  const columns = matrixCheckpoints(runs).map((point) =>
    runs.filter((run) => reportsAt(run, point)),
  )
  return [...byRule]
    .flatMap(([key, results]) => {
      const named = results.find(hasRegisteredVersion) ?? results[0]
      if (!named) {
        return []
      }
      const reported = columns.map((column) => cellAt(column, key))
      return [
        {
          key,
          label: ruleLabel(named),
          reported,
          cells: [ruleCell(named), ...reported.map(matrixCell)],
        },
      ]
    })
    .sort(
      (a, b) =>
        Number(allPassed(a)) - Number(allPassed(b)) ||
        a.label.localeCompare(b.label),
    )
}

function allPassed({ reported }: MatrixRow) {
  return reported.every((cell) => !cell || passed(cell.result))
}

const ruleShare = 34

export function matrixColumns(
  runs: readonly CommitAttestation[],
): DataTableColumn<MatrixRow>[] {
  const points = matrixCheckpoints(runs)
  return [
    {
      label: 'Rule',
      share: ruleShare,
      overflow: 'wrap',
      part: 'rule-name',
      compare: (a, b) => a.label.localeCompare(b.label),
    },
    ...points.map(
      (point, index): DataTableColumn<MatrixRow> => ({
        label: point === undefined ? 'No checkpoint' : checkpointName(point),
        share: (100 - ruleShare) / points.length,
        holds: 'status',
        overflow: 'wrap',
        // A rule the checkpoint did not report sorts after every reported status.
        compare: (a, b) => {
          const [left, right] = [a, b].map(
            (row) => row.reported[index]?.result.status,
          )
          return (
            Number(!left) - Number(!right) ||
            (left ?? '').localeCompare(right ?? '')
          )
        },
      }),
    ),
  ]
}
