import { html, nothing, type TemplateResult } from 'lit'
import {
  type HookFrictionReport,
  type RegisteredVersion,
  type RuleEffectivenessReport,
  type RuleFailureEntry,
  type RuleFailures,
  report,
} from '../api/client'
import { formatValue, type Series } from '../charts'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import { repositoryReference } from '../components/repository-reference'
import '../components/pb-time-series'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import type { PeriodDays } from '../period'
import { scoped } from '../scope'
import { percent } from './report-format'
import { ruleRunsPath, runPath } from './evidence-address'
import { compareVersions, newestVersion } from '../version-order'
import { rulePath } from './router'
import {
  identityKey,
  type RuleReads,
  ruleNumbers,
  whatRan,
} from './rule-numbers'
import { checkpointName } from '../reported-attestation'
import { dayOf } from '../time-zone'

/** The checkpoints whose failures are caught before a push reaches the platform. */
const localCheckpoints = new Set(['pre-commit', 'commit-msg', 'pre-push'])

/** One day of the rule at every checkpoint together, with failures apart from results that could not run. */
export interface RuleDay {
  date: string
  runs: number
  failed: number
  couldNotRun: number
}

/** The numbers of the rule version at one checkpoint over the period. */
export interface CheckpointNumbers {
  checkpoint: string
  runs: number
  failed: number
  couldNotRun: number
  lastFailed: string | undefined
  /** The newest day with a result that failed or could not run. */
  lastFailure: string | undefined
}

/** Local reruns of the rule version, or how many rules the report names when it does not name this one. */
type Reruns =
  | { named: true; reruns: number; commits: number }
  | { named: false; total: number; complete: boolean }

export interface RuleEffect {
  checkpoints: CheckpointNumbers[]
  days: RuleDay[]
  recordedSince: string | null | undefined
  reruns: Reruns
}

type Version = Pick<RegisteredVersion, 'source' | 'path' | 'id' | 'version'>

const sameVersion = (
  rule: { source: string; path: string; id: string; version: string },
  version: Version,
) =>
  rule.source === version.source &&
  rule.path === version.path &&
  rule.id === version.id &&
  rule.version === version.version

/** Every checkpoint the version ran at, from all its results and from the report of the period. */
function checkpointsOf(
  version: Version & Pick<RegisteredVersion, 'results'>,
  ranked: RuleEffectivenessReport,
) {
  const named = [...ranked.failed.entries, ...ranked.never_failed.entries]
    .filter((entry) => sameVersion(entry.rule, version))
    .map((entry) => entry.execution_point)
  return [
    ...new Set([
      ...version.results.map((result) => result.execution_point),
      ...named,
    ]),
  ].sort()
}

function selection(base: URLSearchParams, version: Version, point: string) {
  const params = new URLSearchParams(base)
  params.set('rule_source', version.source)
  params.set('rule_path', version.path)
  params.set('rule_id', version.id)
  params.set('rule_version', version.version)
  params.set('execution_point', point)
  return params
}

type SeriesDay = NonNullable<RuleEffectivenessReport['series']>['days'][number]

function checkpointNumbers(
  checkpoint: string,
  days: readonly SeriesDay[],
): CheckpointNumbers {
  const failedOn = (day: SeriesDay) => day.failures - (day.errors ?? 0)
  return {
    checkpoint,
    runs: days.reduce((sum, day) => sum + day.runs, 0),
    failed: days.reduce((sum, day) => sum + failedOn(day), 0),
    couldNotRun: days.reduce((sum, day) => sum + (day.errors ?? 0), 0),
    lastFailed: days.findLast((day) => failedOn(day) > 0)?.date,
    lastFailure: days.findLast((day) => day.failures > 0)?.date,
  }
}

function addDays(series: readonly (readonly SeriesDay[])[]): RuleDay[] {
  const [first = []] = series
  return first.map(({ date }, index) => {
    const same = series.map((days) => days[index])
    const sum = (value: (day: SeriesDay) => number) =>
      same.reduce((total, day) => total + (day ? value(day) : 0), 0)
    return {
      date,
      runs: sum((day) => day.runs),
      failed: sum((day) => day.failures - (day.errors ?? 0)),
      couldNotRun: sum((day) => day.errors ?? 0),
    }
  })
}

function rerunsOf(friction: HookFrictionReport, version: Version): Reruns {
  const entries = friction.rules.entries.filter((entry) =>
    sameVersion(entry.rule, version),
  )
  if (entries.length === 0) {
    return {
      named: false,
      total: friction.rules.total,
      complete: friction.rules.total <= friction.rules.entries.length,
    }
  }
  return {
    named: true,
    reruns: entries.reduce((sum, entry) => sum + entry.runs_not_passed, 0),
    commits: entries.reduce((sum, entry) => sum + entry.commits, 0),
  }
}

/**
 * Reads the effectiveness of a rule version for the scope and period in `base`: the daily series of
 * each checkpoint it ran at, which counts exactly whatever the ranking leaves out, and the local reruns.
 */
export async function readRuleEffect(
  version: Version & Pick<RegisteredVersion, 'results'>,
  base: URLSearchParams,
  signal: AbortSignal,
): Promise<RuleEffect> {
  const [effectiveness, friction] = await Promise.all([
    report('rule-effectiveness', base, signal),
    report('hook-friction', base, signal),
  ])
  const ranked = whatRan(effectiveness)
  const points = checkpointsOf(version, ranked)
  const series = await Promise.all(
    points.map(
      async (point) =>
        whatRan(
          await report(
            'rule-effectiveness',
            selection(base, version, point),
            signal,
          ),
        ).series?.days ?? [],
    ),
  )
  return {
    checkpoints: points.map((point, index) =>
      checkpointNumbers(point, series[index] ?? []),
    ),
    days: addDays(series),
    recordedSince: ranked.recorded_since,
    reruns: rerunsOf(friction, version),
  }
}

/** How many of the failures happened at a checkpoint before the push. */
function caughtBeforePush(checkpoints: readonly CheckpointNumbers[]) {
  return checkpoints
    .filter(({ checkpoint }) => localCheckpoints.has(checkpoint))
    .reduce((sum, { failed }) => sum + failed, 0)
}

function times(count: number) {
  return count === 1 ? 'once' : counted(formatValue(count), 'times')
}

function totalsOf(checkpoints: readonly CheckpointNumbers[]) {
  return {
    runs: checkpoints.reduce((sum, point) => sum + point.runs, 0),
    failed: checkpoints.reduce((sum, point) => sum + point.failed, 0),
    couldNotRun: checkpoints.reduce((sum, point) => sum + point.couldNotRun, 0),
    lastFailed: checkpoints
      .map((point) => point.lastFailed)
      .filter((day) => day !== undefined)
      .sort()
      .at(-1),
  }
}

function caughtSentence(failed: number, caught: number) {
  if (failed === 1) {
    return caught === 1
      ? 'The failure was caught before the push.'
      : 'The failure was not caught before the push.'
  }
  const failures = counted(formatValue(failed), 'failures')
  if (caught === failed) {
    return `All ${failures} were caught before the push.`
  }
  if (caught === 0) {
    return `None of the ${failures} was caught before the push.`
  }
  return `${formatValue(caught)} of the ${failures} were caught before the push.`
}

type Totals = ReturnType<typeof totalsOf>

/** The verdict sentence on numbers over the period; `caught` counts the failures at a local checkpoint when known. */
function numbersSentence(
  period: PeriodDays,
  { runs, failed, couldNotRun, lastFailed }: Totals,
  caught?: number,
  repositories?: number,
): TemplateResult {
  if (runs === 0) {
    return html`It did not run in the last ${counted(period, 'days')}.`
  }
  const notRun =
    couldNotRun > 0 ? ` It could not run ${times(couldNotRun)}.` : ''
  const where =
    repositories === undefined
      ? ''
      : ` in ${counted(formatValue(repositories), repositories === 1 ? 'repository' : 'repositories')}`
  if (failed === 0 || lastFailed === undefined) {
    return html`In the last ${counted(period, 'days')} it ran ${times(runs)}${where} and never failed.${notRun}`
  }
  return html`In the last ${counted(period, 'days')} it ran ${times(runs)}${where} and failed
    ${times(failed)} (${percent(failed / runs)}), last ${reportDateMarkup(lastFailed)}.
    ${caught === undefined ? '' : caughtSentence(failed, caught)}${notRun}`
}

/** What the verdict names before the numbers: the state of the rule and of the shown version. */
export interface RuleState {
  archived: boolean
  /** The day of the first registration when it is fewer than seven days ago. */
  registeredRecently: string | undefined
  /** The newest version and its address when an older version is shown. */
  newest: { version: string; href: string } | undefined
  shown: string
}

function stateSentences(state: RuleState) {
  return html`${
    state.archived
      ? html`This rule is archived and left out of every count and list. `
      : nothing
  }${
    state.registeredRecently
      ? html`It was registered ${reportDateMarkup(state.registeredRecently)},
        fewer than seven days ago, so the period holds only the days since. `
      : nothing
  }${
    state.newest
      ? html`This is version ${state.shown}; the newest is
        <a data-route href=${state.newest.href}>${state.newest.version}</a>. `
      : nothing
  }`
}

/** The verdict of the rule page for the shown version and period. */
export function ruleVerdict(
  state: RuleState,
  period: PeriodDays,
  effect: ReadState<RuleEffect>,
  failures: ReadState<RuleFailures>,
) {
  const pending =
    effect.kind === 'failed'
      ? 'How the rule fared in this period could not be read.'
      : 'Loading…'
  const numbers =
    effect.kind === 'loaded'
      ? numbersSentence(
          period,
          totalsOf(effect.value.checkpoints),
          caughtBeforePush(effect.value.checkpoints),
          failures.kind === 'loaded' ? failures.value.repositories : undefined,
        )
      : pending
  return html`<p id="verdict" class="verdict">${stateSentences(state)}${numbers}</p>`
}

const checkpointColumns: DataTableColumn[] = [
  { key: 'checkpoint', label: 'Checkpoint', share: 22, overflow: 'wrap' },
  { key: 'runs', label: 'Runs', share: 12, holds: 'number', overflow: 'wrap' },
  {
    key: 'failed',
    label: 'Failed',
    share: 12,
    holds: 'number',
    overflow: 'wrap',
  },
  { key: 'rate', label: 'Rate', share: 12, holds: 'number', overflow: 'wrap' },
  {
    key: 'could-not-run',
    label: 'Could not run',
    share: 16,
    holds: 'number',
    overflow: 'wrap',
  },
  {
    key: 'last-failed',
    label: 'Last problem',
    share: 26,
    overflow: 'wrap',
    holds: 'date',
  },
]

function checkpointRow(point: CheckpointNumbers): DataTableRow {
  return {
    key: point.checkpoint,
    cells: [
      checkpointName(point.checkpoint),
      formatValue(point.runs),
      formatValue(point.failed),
      percent(point.failed / point.runs),
      formatValue(point.couldNotRun),
      point.lastFailure
        ? reportDateMarkup(point.lastFailure)
        : 'Not in this period',
    ],
  }
}

function dailyChart(
  days: readonly RuleDay[],
  period: { from: string; to: string },
) {
  const series: Series[] = [
    {
      key: 'runs',
      label: 'Runs',
      tone: 'neutral',
      values: days.map((day) => day.runs),
    },
    {
      key: 'failed',
      label: 'Failed',
      tone: 'failed',
      values: days.map((day) => day.failed),
    },
    {
      key: 'could-not-run',
      label: 'Could not run',
      tone: 'error',
      values: days.map((day) => day.couldNotRun),
    },
  ]
  return html`<pb-time-series class="chart" .heading=${'How often did it run, fail and not run per day?'}
    .start=${period.from} .end=${period.to} .series=${series}
    .valueLabel=${'Results'} bars></pb-time-series>`
}

/** Where the history starts, when that is inside the period. */
function historyStart(recordedSince: string | null | undefined, from: string) {
  if (!recordedSince) {
    return 'Nothing is recorded yet. '
  }
  return recordedSince > from
    ? html`History starts ${reportDateMarkup(recordedSince)}. `
    : nothing
}

function rerunSentence(reruns: Reruns) {
  if (reruns.named) {
    return `${counted(formatValue(reruns.reruns), reruns.reruns === 1 ? 'local rerun' : 'local reruns')} did not pass, on ${counted(formatValue(reruns.commits), reruns.commits === 1 ? 'commit' : 'commits')}.`
  }
  return reruns.complete
    ? 'It caused no local reruns in this period.'
    : `It is not among the ${formatValue(reruns.total)} rules with the most local reruns in this period.`
}

/** The checkpoints in the order a change passes them, CI last. */
const lifecycle = ['pre-commit', 'commit-msg', 'pre-push', 'check']

const lifecycleRank = (point: string) => {
  const rank = lifecycle.indexOf(point)
  return rank < 0 ? lifecycle.length : rank
}

/** One sentence naming the checkpoints of the version that had no run in the period. */
function idleSentence(checkpoints: readonly CheckpointNumbers[]) {
  const idle = checkpoints
    .filter((point) => point.runs === 0)
    .map((point) => point.checkpoint)
    .sort((a, b) => lifecycleRank(a) - lifecycleRank(b) || a.localeCompare(b))
    .map(checkpointName)
  if (idle.length === 0) {
    return nothing
  }
  const names =
    idle.length === 1
      ? idle[0]
      : `${idle.slice(0, -1).join(', ')} or ${idle.at(-1)}`
  return html`<p id="checkpoints-without-runs">No runs at ${names}.</p>`
}

/** The effectiveness of the shown version per checkpoint and day over the period. */
export function effectivenessBlock(
  effect: ReadState<RuleEffect>,
  period: { from: string; to: string },
) {
  if (effect.kind !== 'loaded') {
    return html`<p class="muted">${
      effect.kind === 'failed'
        ? 'The effectiveness of this version could not be read.'
        : 'Loading…'
    }</p>`
  }
  const { checkpoints, days, recordedSince, reruns } = effect.value
  const ran = checkpoints.filter((point) => point.runs > 0)
  return html`
    ${
      ran.length > 0
        ? html`<pb-data-table label="Effectiveness per checkpoint" name="rule-checkpoints" hide-caption
          .columns=${checkpointColumns} .rows=${ran.map(checkpointRow)}
          row-header-column="0"></pb-data-table>
          ${idleSentence(checkpoints)}`
        : html`<p>This version has not run at any checkpoint.</p>`
    }
    ${days.some((day) => day.runs > 0) ? dailyChart(days, period) : nothing}
    <p>${historyStart(recordedSince, period.from)}${rerunSentence(reruns)}</p>
  `
}

const repositoryColumns: DataTableColumn[] = [
  {
    key: 'repository',
    label: 'Repository',
    share: 26,
    overflow: 'wrap',
    holds: 'repository',
  },
  {
    key: 'failed',
    label: 'Failed',
    share: 12,
    holds: 'number',
    overflow: 'wrap',
  },
  {
    key: 'could-not-run',
    label: 'Could not run',
    share: 16,
    holds: 'number',
    overflow: 'wrap',
  },
  {
    key: 'last-failed',
    label: 'Last problem',
    share: 20,
    overflow: 'wrap',
    holds: 'date',
  },
  { key: 'run', label: 'Failing runs', share: 26, overflow: 'wrap' },
]

/**
 * The newest run in which the version failed, or could not run when it never failed there, and the
 * list of every such run of the repository.
 */
function failingRuns(
  entry: RuleFailureEntry,
  version: Version,
  period: PeriodDays,
) {
  const { failed_attestation, errored_attestation, repository } = entry
  const id = failed_attestation ?? errored_attestation
  const status = failed_attestation ? 'FAIL' : 'ERROR'
  const all = html`<a data-route href=${scoped(ruleRunsPath(version, { status, repository, period }))}>${
    status === 'FAIL' ? 'All failed' : 'All that could not run'
  }</a>`
  if (id === null) {
    return all
  }
  return html`<a data-route href=${scoped(runPath(id))}>Newest</a> · ${all}`
}

function repositoryRow(
  entry: RuleFailureEntry,
  version: Version,
  period: PeriodDays,
): DataTableRow {
  return {
    key: entry.repository,
    cells: [
      repositoryReference(entry.repository),
      formatValue(entry.failures - entry.errors),
      formatValue(entry.errors),
      reportDateMarkup(dayOf(entry.last_failure_at)),
      failingRuns(entry, version, period),
    ],
  }
}

/** Where the shown version failed in the period: one row per repository with its latest failing run. */
export function whereItFailsBlock(
  failures: ReadState<RuleFailures>,
  period: PeriodDays,
  version: Version,
) {
  const runs = html`<p><a data-route href=${scoped(ruleRunsPath({ source: version.source, path: version.path, id: version.id }, { period }))}>All runs with this rule</a>
    · <a data-route href=${scoped(ruleRunsPath(version, { status: 'FAIL', period }))}>Runs in which version ${version.version} failed</a></p>`
  if (failures.kind !== 'loaded') {
    return html`${runs}<p class="muted">${
      failures.kind === 'failed'
        ? 'Where this version fails could not be read.'
        : 'Loading…'
    }</p>`
  }
  const { entries, total } = failures.value
  if (entries.length === 0) {
    return html`${runs}<p>It did not fail in any repository you can see in the last
      ${counted(period, 'days')}.</p>`
  }
  const repositories = (count: number) =>
    counted(formatValue(count), count === 1 ? 'repository' : 'repositories')
  return html`
    ${runs}
    ${
      total > entries.length
        ? html`<p class="muted">Shown are ${formatValue(entries.length)} of ${repositories(total)}, those with the most
            failures first.</p>`
        : nothing
    }
    <pb-data-table label="Failures by repository" name="rule-repositories" hide-caption
      .columns=${repositoryColumns} .rows=${entries.map((entry) => repositoryRow(entry, version, period))}
      row-header-column="0"></pb-data-table>
  `
}

/** Whether either ranking holds rules it does not name. */
function capped({ effectiveness, errors }: RuleReads) {
  return [effectiveness, errors].some(
    ({ failed, never_failed: passed }) =>
      failed.total > failed.entries.length ||
      passed.total > passed.entries.length,
  )
}

/** The verdict for an identifier with no registration, from the rankings of every repository. */
export function unregisteredVerdict(
  identity: URLSearchParams,
  period: PeriodDays,
  reads: ReadState<RuleReads>,
) {
  const intro =
    'This identifier is not registered, so the ledger holds no definition of it. '
  if (reads.kind !== 'loaded') {
    return html`<p id="verdict" class="verdict">${intro}${
      reads.kind === 'failed'
        ? 'How it fared in this period could not be read.'
        : 'Loading…'
    }</p>`
  }
  const numbers = ruleNumbers(reads.value).get(
    identityKey({
      source: identity.get('source') ?? '',
      path: identity.get('path') ?? '',
      id: identity.get('id') ?? '',
    }),
  )
  if (!numbers) {
    return html`<p id="verdict" class="verdict">${intro}${
      capped(reads.value)
        ? `It is not among the rules with runs that the reports of the last ${counted(period, 'days')} name.`
        : `It did not run in the last ${counted(period, 'days')}.`
    }</p>`
  }
  return html`<p id="verdict" class="verdict">${intro}${numbersSentence(period, numbers)}</p>`
}

/** The fewest results of each version from which two rates are worth comparing. */
const comparableResults = 20

function overallResults({ results }: Pick<RegisteredVersion, 'results'>) {
  const runs = results.reduce((sum, point) => sum + point.runs, 0)
  const notPassed = results.reduce((sum, point) => sum + point.failures, 0)
  return { runs, notPassed }
}

/**
 * How often the shown version failed or could not run in all its results, against the version before
 * it; nothing without enough results of both. The registry does not state how many of them are NOT_RUN.
 */
export function versionComparison(
  versions: readonly RegisteredVersion[],
  shown: RegisteredVersion,
) {
  const before = newestVersion(
    versions.filter(
      ({ version }) => compareVersions(version, shown.version) < 0,
    ),
  )
  if (!before) {
    return nothing
  }
  const [now, then] = [overallResults(shown), overallResults(before)]
  if (now.runs < comparableResults || then.runs < comparableResults) {
    return nothing
  }
  const rate = ({ runs, notPassed }: typeof now) =>
    html`<span class="nowrap">${percent(notPassed / runs)}</span> of ${counted(formatValue(runs), 'results')}`
  return html`<p id="version-before">Since it was registered, ${rate(now)} failed or could not run; <a data-route href=${scoped(rulePath(before, before.version))}>version ${before.version}</a>: ${rate(then)}.</p>`
}
