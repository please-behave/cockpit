import { html } from 'lit'
import type { ReleaseSummary } from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-empty-state'
import '../components/pb-relative-time'
import '../components/pb-rule-set-summary'
import '../components/pb-status-pill'
import '../components/pb-tooltip'
import { scoped } from '../scope'
import { compareRuleSets, compareStatus } from './deployment-table'
import { releasePath } from './evidence-address'

type ReleaseRow = DataTableRow & { entry: ReleaseSummary }

function releaseColumn(
  label: string,
  share: number,
  compare: (a: ReleaseSummary, b: ReleaseSummary) => number,
): DataTableColumn<ReleaseRow> {
  return { label, share, compare: (a, b) => compare(a.entry, b.entry) }
}

const historyColumns: DataTableColumn<ReleaseRow>[] = [
  releaseColumn('Version', 16, (a, b) =>
    a.version.localeCompare(b.version, undefined, { numeric: true }),
  ),
  {
    ...releaseColumn('Commit', 21, (a, b) => a.commit.localeCompare(b.commit)),
    holds: 'commit',
  },
  releaseColumn(
    'Reported',
    21,
    (a, b) => Date.parse(a.received_at) - Date.parse(b.received_at),
  ),
  releaseColumn('Evidence', 22, (a, b) =>
    compareStatus(
      a.evidence?.overall ?? 'No evidence',
      b.evidence?.overall ?? 'No evidence',
    ),
  ),
  releaseColumn('Rule Sets', 20, (a, b) =>
    compareRuleSets(
      a.evidence?.completed_rule_sets ?? [],
      b.evidence?.completed_rule_sets ?? [],
    ),
  ),
]

function historyRow(entry: ReleaseSummary): ReleaseRow {
  return {
    key: entry.version,
    entry,
    cells: [
      html`<pb-tooltip text-value external-trigger .description=${entry.version}>
        <a data-route href=${scoped(releasePath(entry.repository, entry.version))}>${entry.version}</a>
      </pb-tooltip>`,
      html`<pb-commit-link .repository=${entry.repository} .commit=${entry.commit}></pb-commit-link>`,
      html`<pb-relative-time .value=${entry.received_at}></pb-relative-time>`,
      html`<pb-status-pill .status=${entry.evidence?.overall ?? 'No evidence'}></pb-status-pill>`,
      html`<pb-rule-set-summary .sets=${entry.evidence?.completed_rule_sets ?? []}></pb-rule-set-summary>`,
    ],
  }
}

/** The release history of one repository, newest first, as the repository page shows it. */
export function releaseHistoryTable(entries: ReleaseSummary[]) {
  if (entries.length === 0) {
    return html`<pb-empty-state heading="No releases"
      message="No release has been recorded for this repository."></pb-empty-state>`
  }
  return html`<pb-data-table label="Release history" name="release-history" hide-caption .columns=${historyColumns}
    .rows=${entries.map(historyRow)} row-header-column="0"></pb-data-table>`
}
