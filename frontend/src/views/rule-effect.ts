import { html, nothing, type TemplateResult } from 'lit'
import {
  type HookFrictionReport,
  type PolicyOwner,
  type RegisteredVersion,
  type RuleEffectivenessReport,
  report,
} from '../api/client'
import { formatValue, type Series } from '../charts'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-time-series'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import type { PeriodDays } from '../period'
import { percent } from './report-format'
import { identityKey, type RuleReads, ruleNumbers } from './rule-numbers'
import { checkpointName } from './repository-sections'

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
  const [ranked, friction] = await Promise.all([
    report('rule-effectiveness', base, signal),
    report('hook-friction', base, signal),
  ])
  const points = checkpointsOf(version, ranked)
  const series = await Promise.all(
    points.map(
      async (point) =>
        (
          await report(
            'rule-effectiveness',
            selection(base, version, point),
            signal,
          )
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

/** The failures of the version in one organization, as far as its ranking names the version. */
export type OrganizationFailures =
  | {
      owner: PolicyOwner
      named: true
      runs: number
      failed: number
      couldNotRun: number
      lastFailure: string | undefined
    }
  | { owner: PolicyOwner; named: false; complete: boolean }

function organizationFailures(
  owner: PolicyOwner,
  ranked: RuleEffectivenessReport,
  version: Version,
): OrganizationFailures {
  const failed = ranked.failed.entries.filter((entry) =>
    sameVersion(entry.rule, version),
  )
  const passed = ranked.never_failed.entries.filter((entry) =>
    sameVersion(entry.rule, version),
  )
  if (failed.length + passed.length === 0) {
    return {
      owner,
      named: false,
      complete:
        ranked.failed.total <= ranked.failed.entries.length &&
        ranked.never_failed.total <= ranked.never_failed.entries.length,
    }
  }
  const couldNotRun = failed.reduce(
    (sum, entry) => sum + (entry.errors ?? 0),
    0,
  )
  return {
    owner,
    named: true,
    runs: [...failed, ...passed].reduce((sum, entry) => sum + entry.runs, 0),
    failed:
      failed.reduce((sum, entry) => sum + entry.failures, 0) - couldNotRun,
    couldNotRun,
    lastFailure: failed
      .map((entry) => entry.last_failure)
      .sort()
      .at(-1),
  }
}

/** Reads the ranking of each organization for the period and finds the version in it. */
export function readOrganizationFailures(
  owners: readonly PolicyOwner[],
  period: { from: string; to: string },
  version: Version,
  signal: AbortSignal,
): Promise<OrganizationFailures[]> {
  return Promise.all(
    owners.map(async (owner) => {
      const params = new URLSearchParams({
        platform: owner.platform,
        host: owner.host,
        owner: owner.owner,
        from: period.from,
        to: period.to,
      })
      return organizationFailures(
        owner,
        await report('rule-effectiveness', params, signal),
        version,
      )
    }),
  )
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
): TemplateResult {
  if (runs === 0) {
    return html`It did not run in the last ${counted(period, 'days')}.`
  }
  const notRun =
    couldNotRun > 0 ? ` It could not run ${times(couldNotRun)}.` : ''
  if (failed === 0 || lastFailed === undefined) {
    return html`In the last ${counted(period, 'days')} it ran ${times(runs)} and never failed.${notRun}`
  }
  return html`In the last ${counted(period, 'days')} it ran ${times(runs)} and failed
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
        )
      : pending
  return html`<p id="verdict" class="verdict">${stateSentences(state)}${numbers}</p>`
}

const checkpointColumns: DataTableColumn[] = [
  { key: 'checkpoint', label: 'Checkpoint', share: 22, overflow: 'wrap' },
  { key: 'runs', label: 'Runs', share: 12, overflow: 'wrap' },
  { key: 'failed', label: 'Failed', share: 12, overflow: 'wrap' },
  { key: 'rate', label: 'Rate', share: 12, overflow: 'wrap' },
  { key: 'could-not-run', label: 'Could not run', share: 16, overflow: 'wrap' },
  { key: 'last-failed', label: 'Last failed', share: 26, overflow: 'wrap' },
]

function checkpointRow(point: CheckpointNumbers): DataTableRow {
  return {
    key: point.checkpoint,
    cells: [
      checkpointName(point.checkpoint),
      formatValue(point.runs),
      formatValue(point.failed),
      point.runs > 0 ? percent(point.failed / point.runs) : 'No run',
      formatValue(point.couldNotRun),
      point.lastFailed
        ? reportDateMarkup(point.lastFailed)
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
    .valueLabel=${'Results'}></pb-time-series>`
}

function historyStart(recordedSince: string | null | undefined) {
  return recordedSince
    ? html`History starts ${reportDateMarkup(recordedSince)}.`
    : 'Nothing is recorded yet.'
}

function rerunSentence(reruns: Reruns) {
  if (reruns.named) {
    return `After a local run that did not pass, it did not pass ${times(reruns.reruns)} more on ${counted(formatValue(reruns.commits), reruns.commits === 1 ? 'commit' : 'commits')} in local reruns.`
  }
  return reruns.complete
    ? 'It caused no local reruns in this period.'
    : `It is not among the ${formatValue(reruns.total)} rules with the most local reruns in this period.`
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
  return html`
    ${
      checkpoints.length > 0
        ? html`<pb-data-table label="Effectiveness per checkpoint" name="rule-checkpoints" hide-caption
          .columns=${checkpointColumns} .rows=${checkpoints.map(checkpointRow)}
          row-header-column="0"></pb-data-table>`
        : html`<p>This version has not run at any checkpoint.</p>`
    }
    ${days.some((day) => day.runs > 0) ? dailyChart(days, period) : nothing}
    <p>${historyStart(recordedSince)} ${rerunSentence(reruns)}</p>
    <p class="muted">Failed counts FAIL results; Could not run counts the results
      that ended in an error, which are not violations. Rate is Failed per run.
      Local reruns count further local runs of a commit after one that did not pass.</p>
  `
}

const organizationColumns: DataTableColumn[] = [
  { key: 'organization', label: 'Organization', share: 28, overflow: 'wrap' },
  { key: 'runs', label: 'Runs', share: 14, overflow: 'wrap' },
  { key: 'failed', label: 'Failed', share: 14, overflow: 'wrap' },
  { key: 'could-not-run', label: 'Could not run', share: 18, overflow: 'wrap' },
  { key: 'last-failed', label: 'Last failed', share: 26, overflow: 'wrap' },
]

function organizationLabel(owner: PolicyOwner, owners: readonly PolicyOwner[]) {
  const clash = owners.filter((other) => other.owner === owner.owner).length > 1
  return clash ? `${owner.owner} (${owner.host})` : owner.owner
}

function failingIn(entries: readonly OrganizationFailures[]) {
  return entries.filter(
    (entry): entry is Extract<OrganizationFailures, { named: true }> =>
      entry.named && entry.failed + entry.couldNotRun > 0,
  )
}

function restSentence(entries: readonly OrganizationFailures[], shown: number) {
  const unknown = entries.filter(
    (entry) => !(entry.named || entry.complete),
  ).length
  const clean = entries.length - shown - unknown
  return html`${
    clean > 0
      ? `${shown === 0 ? `It did not fail in any of the ${counted(formatValue(clean), clean === 1 ? 'organization' : 'organizations')} you can see` : `It did not fail in ${counted(formatValue(clean), clean === 1 ? 'other organization' : 'other organizations')}`}. `
      : nothing
  }${
    unknown > 0
      ? `In ${counted(formatValue(unknown), unknown === 1 ? 'organization' : 'organizations')} the report holds more rules than it names, and this version is not among them.`
      : nothing
  }`
}

/** Where the shown version fails, by organization, until the ledger names repositories and runs. */
export function whereItFailsBlock(effect: ReadState<OrganizationFailures[]>) {
  const intro = html`<p class="muted">The failures by organization in this period. The repositories in which
    it fails and the failing run in each are named here once the ledger serves them.</p>`
  if (effect.kind !== 'loaded') {
    return html`${intro}<p class="muted">${
      effect.kind === 'failed'
        ? 'Where this version fails could not be read.'
        : 'Loading…'
    }</p>`
  }
  const owners = effect.value.map((entry) => entry.owner)
  const failing = failingIn(effect.value)
  const rows: DataTableRow[] = failing.map((entry) => ({
    key: `${entry.owner.host}/${entry.owner.owner}`,
    cells: [
      organizationLabel(entry.owner, owners),
      formatValue(entry.runs),
      formatValue(entry.failed),
      formatValue(entry.couldNotRun),
      entry.lastFailure
        ? reportDateMarkup(entry.lastFailure)
        : 'Not in this period',
    ],
  }))
  return html`
    ${intro}
    ${
      rows.length > 0
        ? html`<pb-data-table label="Failures by organization" name="rule-organizations" hide-caption
          .columns=${organizationColumns} .rows=${rows} row-header-column="0"></pb-data-table>`
        : nothing
    }
    ${
      effect.value.length === 0
        ? html`<p>You can see no organization.</p>`
        : html`<p>${restSentence(effect.value, rows.length)}</p>`
    }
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
        ? `It is not among the rules the reports of the last ${counted(period, 'days')} name.`
        : `It did not run in the last ${counted(period, 'days')}.`
    }</p>`
  }
  return html`<p id="verdict" class="verdict">${intro}${numbersSentence(period, numbers)}</p>`
}
