import { html } from 'lit'
import type {
  HookCoverageReport,
  HookFrictionPoint,
  HookFrictionReport,
} from '../api/client'
import { formatValue, type RankedItem, type Series } from '../charts'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-ranked-bars'
import { versionedName } from '../components/pb-rule-set-chip'
import '../components/pb-time-series'
import {
  countLabel,
  percent,
  percentValue,
  rankingLimit,
  rankingNote,
} from './report-format'
import type { Period } from './report-request'
import { repositoryPath, rulePath } from './router'

/** Runs per commit that had runs, over the execution points of a day, or `null` on a day without runs. */
export function meanRuns(
  points: readonly HookFrictionPoint[],
  decimals = 2,
): number | null {
  const commits = points.reduce(
    (sum, point) => sum + point.commits_with_runs,
    0,
  )
  const runs = points.reduce((sum, point) => sum + point.runs, 0)
  const scale = 10 ** decimals
  return commits === 0 ? null : Math.round((runs / commits) * scale) / scale
}

/** The rule versions with the most runs not passed, each linking its rule page where the rule is known. */
export function failingRules(rules: HookFrictionReport['rules']): RankedItem[] {
  return rules.entries.slice(0, rankingLimit).map((entry) => ({
    key: JSON.stringify([entry.rule, entry.execution_point]),
    label: `${versionedName(entry.rule.id, entry.rule.version)} (${entry.execution_point})`,
    ...(entry.rule.source
      ? { href: rulePath(entry.rule, entry.rule.version) }
      : {}),
    value: entry.runs_not_passed,
  }))
}

const pointColumns: DataTableColumn[] = [
  { label: 'Execution point', share: 19, overflow: 'wrap' },
  { label: 'Commits with runs', share: 13 },
  { label: 'With repeats', share: 12 },
  { label: 'Repeat share', share: 12 },
  { label: 'Runs', share: 11 },
  { label: 'Runs not passed', share: 17 },
  { label: 'Mean runs', share: 16 },
]

function pointRows(points: readonly HookFrictionPoint[]): DataTableRow[] {
  return points.map((point) => ({
    key: point.execution_point,
    cells: [
      point.execution_point,
      formatValue(point.commits_with_runs),
      formatValue(point.commits_with_repeats),
      percent(point.repeat_share),
      formatValue(point.runs),
      formatValue(point.runs_not_passed),
      formatValue(Math.round(point.mean_runs * 100) / 100),
    ],
  }))
}

export function hookFrictionContent(
  report: HookFrictionReport,
  period: Period,
) {
  if (report.commits === 0) {
    return html`<p class="statement">No commit was first pushed in this period, so there is no friction to show.</p>`
  }
  const series: Series[] = [
    {
      key: 'mean-runs',
      label: 'Runs per commit',
      tone: 'neutral',
      values: report.days.map((day) => meanRuns(day.points)),
    },
  ]
  const rules = failingRules(report.rules)
  return html`
    <p class="statement">${countLabel(report.commits, 'commit was', 'commits were')} first pushed in this period.
      A run is a local hook run linked to such a commit; a commit has a repeat when it has more than one run at an execution point.
      Commits without runs at a point do not count there: the hook coverage report shows them.</p>
    <pb-time-series class="chart" .heading=${'How many runs did a pushed commit have per day?'}
      .start=${period.from} .end=${period.to} .series=${series}
      .valueLabel=${'Runs per commit'}></pb-time-series>
    ${rankingNote(report.rules, ['rule version', 'rule versions'])}
    <pb-ranked-bars class="chart" .heading=${'Which rules did not pass in the most runs?'}
      .items=${rules} .labelHeading=${'Rule (execution point)'}
      .valueHeading=${'Runs not passed'}></pb-ranked-bars>
    <section class="entries">
      <h2>Runs per execution point</h2>
      <pb-data-table label="Runs per execution point" name="report-friction-points" hide-caption
        .columns=${pointColumns} .rows=${pointRows(report.points)} row-header-column="0"></pb-data-table>
    </section>
  `
}

const coverageColumns: DataTableColumn[] = [
  { label: 'Repository', share: 28, overflow: 'wrap' },
  { label: 'Sender', share: 20, overflow: 'wrap' },
  { label: 'Agent', share: 14, overflow: 'wrap' },
  { label: 'Checked commits', share: 14 },
  { label: 'With linked runs', share: 13 },
  { label: 'Share', share: 11, sorted: 'ascending' },
]

/** The known causes of a gap, which the ledger names (ledger:CON-0048). */
const gapCauses = [
  'The commit was made with a CLI older than push records and commit links.',
  'The Git hooks were not installed in the clone that made the commit.',
  'The push record or the runs failed to reach the ledger.',
  'The platform created the commit, such as a squash or merge commit of a pull request, which no local hook saw.',
  'The push record was truncated and leaves out some of the pushed commits.',
]

function gapExplanation() {
  return html`<section class="entries">
    <h2>Why a commit can lack linked runs</h2>
    <p>Coverage counts the checked commits to which local hook runs are linked. It measures missing evidence, never intent: a commit without linked runs is not evidence that a hook was skipped. Known causes of a gap:</p>
    <ul>${gapCauses.map((cause) => html`<li>${cause}</li>`)}</ul>
  </section>`
}

export function hookCoverageContent(
  report: HookCoverageReport,
  period: Period,
) {
  if (report.commits === 0) {
    return html`<p class="statement">No commit was first checked in this period, so there is no coverage to show.</p>${gapExplanation()}`
  }
  const series: Series[] = [
    {
      key: 'share',
      label: 'Commits with linked runs',
      tone: 'neutral',
      values: report.days.map((day) =>
        day.share === null ? null : percentValue(day.share),
      ),
    },
  ]
  const repositories: RankedItem[] = report.by_repository.entries
    .slice(0, rankingLimit)
    .map((entry) => ({
      key: entry.repository,
      label: entry.repository,
      href: repositoryPath(entry.repository),
      value: percentValue(1 - entry.share),
    }))
  const rows: DataTableRow[] = report.by_sender.entries.map((entry, index) => ({
    key: `${index}`,
    cells: [
      entry.repository,
      entry.sender,
      entry.agent ?? html`<span class="muted">None named</span>`,
      formatValue(entry.commits),
      formatValue(entry.covered),
      percent(entry.share),
    ],
  }))
  return html`
    <p class="statement">${formatValue(report.covered)} of ${countLabel(report.commits, 'commit', 'commits')} first checked in this period
      ${report.covered === 1 ? 'has' : 'have'} linked local runs${report.share === null ? '' : html` (${percent(report.share)})`}.</p>
    <pb-time-series class="chart" .heading=${'What share of the checked commits had linked local runs per day?'}
      .start=${period.from} .end=${period.to} .series=${series}
      .valueLabel=${'Percent of commits'}></pb-time-series>
    ${rankingNote(report.by_repository, ['repository', 'repositories'])}
    <pb-ranked-bars class="chart" .heading=${'Which repositories had the lowest share of commits with linked runs?'}
      .items=${repositories} .labelHeading=${'Repository'}
      .valueHeading=${'Commits without linked runs (%)'}></pb-ranked-bars>
    <section class="entries">
      <h2>Coverage per repository, sender and agent, lowest share first</h2>
      ${rankingNote(report.by_sender, ['combination', 'combinations'])}
      <pb-data-table label="Coverage per repository, sender and agent" name="report-coverage-senders" hide-caption
        .columns=${coverageColumns} .rows=${rows} row-header-column="0"></pb-data-table>
    </section>
    ${gapExplanation()}
  `
}
