import { html, nothing } from 'lit'
import { runPath } from './evidence-address'
import type {
  PointInTimeReport,
  PointSummary,
  ReleaseSummary,
  RepositoryPolicy,
  Summary,
} from '../api/client'
import type {
  DataTableColumn,
  DataTableGroup,
} from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-relative-time'
import '../components/pb-status-pill'
import type { SectionLink } from '../components/pb-section'
import '../components/pb-widget'
import '../components/pb-commit-link'
import type { SectionItem } from '../components/pb-section-nav'
import { countLabel } from './report-format'
import { requiredNow, unmet } from './repository-policy'
import { attestationCommit, reportedSender } from '../reported-attestation'

export const visibleRows = 10
/** A checkpoint that has reported nothing for longer than this says so in its group heading. */
const staleAfterDays = 30
const dayLength = 24 * 60 * 60_000

const runColumns = [
  { label: 'Reported', share: 14 },
  { label: 'Commit', share: 12, holds: 'commit' },
  { label: 'Result', share: 10, holds: 'status' },
  { label: 'Checkpoint', share: 22, overflow: 'wrap' },
  { label: 'Reported by', share: 22 },
  { label: 'Variant', share: 20 },
] as const satisfies readonly DataTableColumn[]

type RunRow = ReturnType<typeof runRow>
const latestColumns: DataTableColumn<RunRow>[] = [
  {
    ...runColumns[0],
    compare: (a, b) =>
      Date.parse(a.summary.received_at) - Date.parse(b.summary.received_at),
  },
  {
    ...runColumns[1],
    compare: (a, b) =>
      (a.summary.commit ?? '').localeCompare(b.summary.commit ?? ''),
  },
  {
    ...runColumns[2],
    compare: (a, b) => a.summary.overall.localeCompare(b.summary.overall),
  },
  {
    ...runColumns[3],
    compare: (a, b) => a.cells[3].localeCompare(b.cells[3]),
  },
  {
    ...runColumns[4],
    compare: (a, b) => a.cells[4].localeCompare(b.cells[4]),
  },
  {
    ...runColumns[5],
    compare: (a, b) => a.cells[5].localeCompare(b.cells[5]),
  },
]

const lifecycle = ['pre-commit', 'pre-push', 'check']
const noVariant = 'no variant'

/** The word the cockpit shows for an execution point: the value check is the CI run. */
export function checkpointName(point: string) {
  return point === 'check' ? 'CI' : point
}

function reportedCheckpoints({ execution_points }: Summary) {
  return execution_points.map(checkpointName).join(', ') || 'No checkpoint'
}

type PointRow = ReturnType<typeof pointRow>
const byText = (index: 0 | 1 | 5) => (a: PointRow, b: PointRow) =>
  a.cells[index].localeCompare(b.cells[index])
const pointColumns: DataTableColumn<PointRow>[] = [
  { label: 'Checkpoint', share: 18, compare: byText(0), overflow: 'wrap' },
  { label: 'Variant', share: 17, compare: byText(1) },
  {
    label: 'Reported',
    share: 18,
    overflow: 'wrap',
    compare: (a, b) =>
      Date.parse(a.summary.received_at) - Date.parse(b.summary.received_at),
  },
  {
    label: 'Result',
    share: 13,
    holds: 'status',
    compare: (a, b) => a.summary.overall.localeCompare(b.summary.overall),
  },
  {
    label: 'Commit',
    share: 13,
    holds: 'commit',
    compare: (a, b) =>
      (attestationCommit(a.summary) ?? '').localeCompare(
        attestationCommit(b.summary) ?? '',
      ),
  },
  { label: 'Reported by', share: 21, compare: byText(5) },
]
/** Without a variant the other columns take its share, as in the latest runs. */
const unvariedPointColumns = pointColumns
  .filter((column) => column.label !== 'Variant')
  .map((column, index) => ({
    ...column,
    share: [20, 24, 15, 16, 25][index] ?? 0,
  }))

function runRow(summary: Summary) {
  return {
    key: summary.id,
    summary,
    cells: [
      reportedTime(summary),
      commitCell(summary),
      html`<pb-status-pill .status=${summary.overall}></pb-status-pill>`,
      reportedCheckpoints(summary),
      reportedSender(summary),
      summary.context ?? noVariant,
    ] as const,
  }
}

function reportedTime(summary: Summary) {
  return html`<pb-relative-time .href=${runPath(summary.id)}
    .value=${summary.received_at}></pb-relative-time>`
}

function commitCell(summary: Summary) {
  const commit = attestationCommit(summary)
  return commit
    ? html`<pb-commit-link .repository=${summary.repository} .commit=${commit}></pb-commit-link>`
    : ''
}

function pointRow(checkpoint: string, summary: PointSummary, silent: unknown) {
  return {
    key: JSON.stringify([
      summary.execution_point ?? null,
      summary.context ?? null,
    ]),
    summary,
    cells: [
      checkpoint,
      summary.context ?? noVariant,
      silent === undefined ? reportedTime(summary) : html`${silent}`,
      html`<pb-status-pill .status=${summary.overall}></pb-status-pill>`,
      commitCell(summary),
      reportedSender(summary),
    ] as const,
  }
}

export function lifecycleRank(point: string | undefined) {
  if (point === undefined) {
    return lifecycle.length + 1
  }
  const rank = lifecycle.indexOf(point)
  return rank < 0 ? lifecycle.length : rank
}

/** When a checkpoint last reported, said in its row only once it has been silent. */
function stale(newest: PointSummary) {
  return Date.now() - Date.parse(newest.received_at) >
    staleAfterDays * dayLength
    ? html`nothing for over ${staleAfterDays} days, last reported ${reportedTime(newest)}`
    : undefined
}

function pointGroups(entries: PointSummary[]): DataTableGroup<PointRow>[] {
  const byPoint = new Map<string | undefined, PointSummary[]>()
  for (const entry of entries) {
    const runs = byPoint.get(entry.execution_point) ?? []
    byPoint.set(entry.execution_point, [...runs, entry])
  }
  return [...byPoint]
    .sort(
      ([a], [b]) =>
        lifecycleRank(a) - lifecycleRank(b) || (a ?? '').localeCompare(b ?? ''),
    )
    .map(([point, runs]) => {
      const newest = runs.reduce((left, right) =>
        Date.parse(right.received_at) > Date.parse(left.received_at)
          ? right
          : left,
      )
      const name = point === undefined ? 'No checkpoint' : checkpointName(point)
      return {
        key: point === undefined ? 'none' : `point:${point}`,
        namedOnce: true,
        rows: runs.map((run) =>
          pointRow(name, run, run === newest ? stale(newest) : undefined),
        ),
      }
    })
}

/** The list of all records of one repository. */
export function allOf(label: string, path: string, repository: string) {
  const url = new URL(path, window.location.origin)
  url.searchParams.append('repository', repository)
  return { href: `${url.pathname}${url.search}`, label }
}

export interface Part {
  id: string
  heading: string
  /** The muted sentence of a part without records. */
  empty: string
}

/** One framed block of a section: its records, or one muted sentence when there are none. */
export function part(
  { id, heading, empty }: Part,
  records: unknown,
  link?: SectionLink,
  { lead = nothing, note = nothing }: { lead?: unknown; note?: unknown } = {},
) {
  return html`<pb-widget class="part" id=${id} heading=${heading} heading-level="3"
    ?data-empty=${records === undefined} .link=${link}>
    ${lead}
    ${records === undefined ? html`<p class="muted">${empty}</p>` : records}
    ${note}
  </pb-widget>`
}

export function checkpoints(points: PointSummary[]) {
  if (points.length === 0) {
    return
  }
  const varied = points.some((point) => point.context !== undefined)
  const groups = pointGroups(points)
  return html`<pb-data-table label="By checkpoint" hide-caption
      name="repository-checkpoints"
      .columns=${varied ? pointColumns : unvariedPointColumns}
      .groups=${
        varied
          ? groups
          : groups.map((group) => ({
              ...group,
              rows: group.rows.map((row) => ({
                ...row,
                cells: row.cells.toSpliced(1, 1),
              })),
            }))
      }
      row-header-column="0"></pb-data-table>`
}

/** Without the variant the checkpoint and the reporter take its share. */
const unvariedColumns = latestColumns.slice(0, -1).map((column, index) => ({
  ...column,
  share: [14, 12, 10, 34, 30][index] ?? 0,
}))

export function latestRuns(recent: Summary[]) {
  if (recent.length === 0) {
    return
  }
  const rows = recent.slice(0, visibleRows).map(runRow)
  // Without a variant among the listed runs the column would repeat "no variant" only.
  const varied = rows.some((row) => row.summary.context !== undefined)
  return html`<pb-data-table label="Latest runs" hide-caption
      name="repository-runs"
      .columns=${varied ? latestColumns : unvariedColumns}
      .rows=${varied ? rows : rows.map((row) => ({ ...row, cells: row.cells.slice(0, -1) }))}></pb-data-table>`
}

/** What the sections of the page show, for the details of its navigation. */
export interface SectionData {
  policy: RepositoryPolicy
  points: PointSummary[]
  releases: ReleaseSummary[]
}

function requirementsDetail({ sets }: RepositoryPolicy) {
  const inForce = requiredNow(sets)
  if (inForce.length === 0) {
    return
  }
  const open = unmet(sets).length
  return open > 0
    ? `${open} not met`
    : `${inForce.filter((entry) => entry.waiver === null).length} met`
}

export function sectionItems({
  policy,
  points,
  releases,
}: SectionData): SectionItem[] {
  const groups = new Set(points.map((point) => point.execution_point)).size
  const newest = releases[0]
  return [
    {
      label: 'Requirements',
      section: 'requirements',
      detail: requirementsDetail(policy),
    },
    { label: 'History', section: 'history' },
    {
      label: 'Checks',
      section: 'checks',
      detail:
        groups > 0
          ? countLabel(groups, 'checkpoint', 'checkpoints')
          : undefined,
    },
    {
      label: 'Delivery',
      section: 'delivery',
      detail: newest ? `latest ${newest.version}` : undefined,
    },
  ]
}

/** The sections of a past day, without details. */
export function daySectionItems({ history }: PointInTimeReport): SectionItem[] {
  return [
    ...(history ? [{ label: 'Requirements', section: 'requirements' }] : []),
    { label: 'History', section: 'history' },
  ]
}
