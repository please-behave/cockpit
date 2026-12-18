import { html, nothing } from 'lit'
import type { PointSummary, Summary } from '../api/client'
import type {
  DataTableColumn,
  DataTableGroup,
} from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-relative-time'
import '../components/pb-status-pill'
import '../components/pb-commit-link'
import '../components/pb-widget'
import {
  attestationCommit,
  contextLabel,
  executionPointLabel,
  reportedExecutionPoint,
  reportedSender,
  senderLabel,
} from '../reported-attestation'
import { scoped } from '../scope'

export const visibleRows = 10
const attestationColumns = [
  { label: 'Reported', share: 14 },
  { label: 'Commit', share: 12 },
  { label: 'Overall', share: 10 },
  { label: executionPointLabel, share: 22, overflow: 'wrap' },
  { label: senderLabel, share: 22 },
  { label: contextLabel, share: 20 },
] as const satisfies readonly DataTableColumn[]

type AttestationRow = ReturnType<typeof attestationRow>
const recentColumns: DataTableColumn<AttestationRow>[] = [
  {
    ...attestationColumns[0],
    compare: (a, b) =>
      Date.parse(a.summary.received_at) - Date.parse(b.summary.received_at),
  },
  {
    ...attestationColumns[1],
    compare: (a, b) =>
      (a.summary.commit ?? '').localeCompare(b.summary.commit ?? ''),
  },
  {
    ...attestationColumns[2],
    compare: (a, b) => a.summary.overall.localeCompare(b.summary.overall),
  },
  {
    ...attestationColumns[3],
    compare: (a, b) => a.cells[3].localeCompare(b.cells[3]),
  },
  {
    ...attestationColumns[4],
    compare: (a, b) => a.cells[4].localeCompare(b.cells[4]),
  },
  {
    ...attestationColumns[5],
    compare: (a, b) => a.cells[5].localeCompare(b.cells[5]),
  },
]

const lifecycle = ['pre-commit', 'pre-push', 'check']
const noContext = 'No context'

type PointRow = ReturnType<typeof pointRow>
const byText = (index: 0 | 4) => (a: PointRow, b: PointRow) =>
  a.cells[index].localeCompare(b.cells[index])
const pointColumns: DataTableColumn<PointRow>[] = [
  { label: contextLabel, share: 24, compare: byText(0) },
  {
    label: 'Reported',
    share: 16,
    compare: (a, b) =>
      Date.parse(a.summary.received_at) - Date.parse(b.summary.received_at),
  },
  {
    label: 'Commit',
    share: 14,
    compare: (a, b) =>
      (attestationCommit(a.summary) ?? '').localeCompare(
        attestationCommit(b.summary) ?? '',
      ),
  },
  {
    label: 'Overall',
    share: 14,
    compare: (a, b) => a.summary.overall.localeCompare(b.summary.overall),
  },
  { label: senderLabel, share: 32, compare: byText(4) },
]

function attestationRow(summary: Summary) {
  return {
    key: summary.id,
    summary,
    cells: [
      reportedTime(summary),
      commitCell(summary),
      html`<pb-status-pill .status=${summary.overall}></pb-status-pill>`,
      reportedExecutionPoint(summary),
      reportedSender(summary),
      summary.context ?? '',
    ] as const,
  }
}

function reportedTime(summary: Summary) {
  return html`<pb-relative-time .href=${`/attestations/${encodeURIComponent(summary.id)}`}
    .value=${summary.received_at}></pb-relative-time>`
}

function commitCell(summary: Summary) {
  const commit = attestationCommit(summary)
  return commit
    ? html`<pb-commit-link .repository=${summary.repository} .commit=${commit}></pb-commit-link>`
    : ''
}

function pointRow(summary: PointSummary) {
  return {
    key: JSON.stringify([
      summary.execution_point ?? null,
      summary.context ?? null,
    ]),
    summary,
    cells: [
      summary.context ?? noContext,
      reportedTime(summary),
      commitCell(summary),
      html`<pb-status-pill .status=${summary.overall}></pb-status-pill>`,
      reportedSender(summary),
    ] as const,
  }
}

function lifecycleRank(point: string | undefined) {
  if (point === undefined) {
    return lifecycle.length + 1
  }
  const rank = lifecycle.indexOf(point)
  return rank < 0 ? lifecycle.length : rank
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
      return {
        key: point === undefined ? 'none' : `point:${point}`,
        heading: html`${point ?? 'No execution point'} · Last run
          <pb-relative-time .value=${newest.received_at}></pb-relative-time>`,
        rows: runs.map(pointRow),
      }
    })
}

export function seeAll(label: string, path: string, repository: string) {
  const query = new URLSearchParams({ repository })
  return html`<p class="see-all"><a data-route href=${scoped(`${path}?${query}`)}>${label}</a></p>`
}

interface CardSection {
  id: string
  heading: string
  empty: unknown
  /** The share of a wide row; a section without one spans the full width. */
  span?: 'half' | 'third' | 'two-thirds'
}

/** A section with records is a card; one without keeps its muted line and no card. */
export function card(
  { id, heading, empty, span }: CardSection,
  records: unknown,
) {
  const width = span ?? nothing
  return records === undefined
    ? html`<section class=${width} id=${id} aria-labelledby=${`${id}-heading`}><h2 id=${`${id}-heading`}>${heading}</h2>${
        typeof empty === 'string' ? html`<p class="muted">${empty}</p>` : empty
      }</section>`
    : html`<pb-widget class=${width} id=${id} heading=${heading}>${records}</pb-widget>`
}

export function executionPoints(points: PointSummary[]) {
  return points.length > 0
    ? html`<pb-data-table label="Execution points" hide-caption
        name="repository-execution-points"
        .columns=${pointColumns} .groups=${pointGroups(points)}
        row-header-column="0"></pb-data-table>`
    : undefined
}

export function recentAttestations(recent: Summary[], repository: string) {
  return recent.length > 0
    ? html`<pb-data-table label="Recent attestations" hide-caption
        name="repository-attestations"
        .columns=${recentColumns}
        .rows=${recent.slice(0, visibleRows).map(attestationRow)}></pb-data-table>
        ${
          recent.length > visibleRows
            ? seeAll('See all attestations', '/attestations', repository)
            : nothing
        }`
    : undefined
}
