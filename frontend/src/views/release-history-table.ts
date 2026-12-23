import { html } from 'lit'
import type { ReleaseSummary, ReleaseVerdict } from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-relative-time'
import '../components/pb-rule-set-summary'
import '../components/pb-status-pill'
import '../components/pb-tooltip'
import type { ReadState } from '../keyed-read'
import { scoped } from '../scope'
import { compareRuleSets, compareStatus } from './deployment-table'
import { releasePath } from './evidence-address'
import { verdictCell, verdictStates } from './release-verdict'

type ReleaseRow = DataTableRow & { entry: ReleaseSummary }

function releaseColumn(
  label: string,
  share: number,
  compare: (a: ReleaseSummary, b: ReleaseSummary) => number,
): DataTableColumn<ReleaseRow> {
  return { label, share, compare: (a, b) => compare(a.entry, b.entry) }
}

/** The verdicts of the listed releases by version, read apart from the releases. */
export type VerdictsRead = ReadState<ReadonlyMap<string, ReleaseVerdict>>

function verdictText(entry: ReleaseSummary, read: VerdictsRead) {
  if (read.kind === 'loaded') {
    const verdict = read.value.get(entry.version)
    return verdict ? verdictCell(verdict) : ''
  }
  return html`<span class="muted">${read.kind === 'failed' ? 'Could not be read' : 'Loading…'}</span>`
}

const verdictRank = (entry: ReleaseSummary, read: VerdictsRead) => {
  const verdict =
    read.kind === 'loaded' ? read.value.get(entry.version) : undefined
  return verdict ? verdictStates.indexOf(verdict.state) : verdictStates.length
}

const historyColumns = (
  verdicts: VerdictsRead,
): DataTableColumn<ReleaseRow>[] => [
  releaseColumn('Version', 15, (a, b) =>
    a.version.localeCompare(b.version, undefined, { numeric: true }),
  ),
  {
    ...releaseColumn('CI run', 16, (a, b) =>
      compareStatus(
        a.evidence?.overall ?? 'No evidence',
        b.evidence?.overall ?? 'No evidence',
      ),
    ),
    holds: 'status',
  },
  {
    ...releaseColumn(
      'Requirements',
      22,
      (a, b) => verdictRank(a, verdicts) - verdictRank(b, verdicts),
    ),
    overflow: 'wrap',
  },
  {
    ...releaseColumn('Commit', 15, (a, b) => a.commit.localeCompare(b.commit)),
    holds: 'commit',
  },
  releaseColumn(
    'Reported',
    16,
    (a, b) => Date.parse(a.received_at) - Date.parse(b.received_at),
  ),
  releaseColumn('Rule Sets', 16, (a, b) =>
    compareRuleSets(
      a.evidence?.completed_rule_sets ?? [],
      b.evidence?.completed_rule_sets ?? [],
    ),
  ),
]

function historyRow(entry: ReleaseSummary, verdicts: VerdictsRead): ReleaseRow {
  return {
    key: entry.version,
    entry,
    cells: [
      html`<pb-tooltip text-value external-trigger .description=${entry.version}>
        <a data-route href=${scoped(releasePath(entry.repository, entry.version))}>${entry.version}</a>
      </pb-tooltip>`,
      html`<pb-status-pill .status=${entry.evidence?.overall ?? 'No evidence'}></pb-status-pill>`,
      verdictText(entry, verdicts),
      html`<pb-commit-link .repository=${entry.repository} .commit=${entry.commit}></pb-commit-link>`,
      html`<pb-relative-time .value=${entry.received_at}></pb-relative-time>`,
      html`<pb-rule-set-summary .sets=${entry.evidence?.completed_rule_sets ?? []}></pb-rule-set-summary>`,
    ],
  }
}

/** The release history of one repository, newest first, as the repository page shows it. */
export function releaseHistoryTable(
  entries: readonly ReleaseSummary[],
  verdicts: VerdictsRead,
) {
  return html`<pb-data-table label="Release history" name="release-history" hide-caption .columns=${historyColumns(verdicts)}
    .rows=${entries.map((entry) => historyRow(entry, verdicts))} row-header-column="0"></pb-data-table>`
}
