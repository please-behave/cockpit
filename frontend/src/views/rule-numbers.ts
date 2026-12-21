import { html, type TemplateResult } from 'lit'
import {
  type HookFrictionReport,
  type RegisteredRule,
  report,
  type RuleEffectivenessReport,
  type RuleSetCompliance,
} from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import type { Preset } from '../components/pb-presets'
import { reportDateMarkup } from '../components/pb-date'
import { counted } from '../line-breaks'
import { percent } from './report-format'

/** What the page reads for the numbers of its rules: the default ranking, the ranking by errors and the local reruns. */
export interface RuleReads {
  effectiveness: RuleEffectivenessReport
  errors: RuleEffectivenessReport
  friction: HookFrictionReport
}

/** Reads the three reports behind the numbers of the rules for a scope and period. */
export async function readRuleReports(
  params: URLSearchParams,
  signal: AbortSignal,
): Promise<RuleReads> {
  const byErrors = new URLSearchParams(params)
  byErrors.set('rank', 'errors')
  const [effectiveness, errors, friction] = await Promise.all([
    report('rule-effectiveness', params, signal),
    report('rule-effectiveness', byErrors, signal),
    report('hook-friction', params, signal),
  ])
  return { effectiveness, errors, friction }
}

/** The numbers of one rule over every version and checkpoint the reports name. */
export interface RuleNumbers {
  runs: number
  /** FAIL results only; the results that could not run are apart. */
  failed: number
  couldNotRun: number
  lastFailed: string | undefined
  /** The newest day with a result that failed or could not run: the ledger's last failure covers both. */
  lastFailure: string | undefined
}

interface Identity {
  source: string
  path: string
  id: string
}

export const identityKey = ({ source, path, id }: Identity) =>
  JSON.stringify([source, path, id])

type FailedEntry = RuleEffectivenessReport['failed']['entries'][number]

/** Every rule version at a checkpoint either ranking names once, with the counts the ledger stated. */
function entriesOf({ effectiveness, errors }: RuleReads) {
  const entries = new Map<
    string,
    Pick<FailedEntry, 'rule' | 'runs' | 'failures' | 'errors'> & {
      last_failure?: string
    }
  >()
  const entryKey = (entry: Pick<FailedEntry, 'rule' | 'execution_point'>) =>
    JSON.stringify([entry.rule, entry.execution_point])
  for (const entry of [
    ...effectiveness.failed.entries,
    ...errors.failed.entries,
  ]) {
    entries.set(entryKey(entry), entry)
  }
  for (const entry of effectiveness.never_failed.entries) {
    entries.set(entryKey(entry), { ...entry, failures: 0, errors: 0 })
  }
  return entries.values()
}

/** The numbers of each rule the reports name, keyed by its identity. */
export function ruleNumbers(reads: RuleReads) {
  const numbers = new Map<string, RuleNumbers>()
  for (const entry of entriesOf(reads)) {
    const key = identityKey(entry.rule)
    const known = numbers.get(key) ?? {
      runs: 0,
      failed: 0,
      couldNotRun: 0,
      lastFailed: undefined,
      lastFailure: undefined,
    }
    const couldNotRun = entry.errors ?? 0
    const failed = entry.failures - couldNotRun
    const lastFailed =
      failed > 0 &&
      entry.last_failure !== undefined &&
      (known.lastFailed === undefined || entry.last_failure > known.lastFailed)
        ? entry.last_failure
        : known.lastFailed
    const lastFailure = [known.lastFailure, entry.last_failure]
      .filter((day) => day !== undefined)
      .sort()
      .at(-1)
    numbers.set(key, {
      runs: known.runs + entry.runs,
      failed: known.failed + failed,
      couldNotRun: known.couldNotRun + couldNotRun,
      lastFailed,
      lastFailure,
    })
  }
  return numbers
}

/** The local reruns each rule caused, keyed by its identity. */
export function rerunsOf({ friction }: RuleReads) {
  const reruns = new Map<string, number>()
  for (const entry of friction.rules.entries) {
    const key = identityKey(entry.rule)
    reruns.set(key, (reruns.get(key) ?? 0) + entry.runs_not_passed)
  }
  return reruns
}

/** The rules a report names that the registry does not hold, newest version first per identity. */
export function unregisteredRules(
  reads: RuleReads,
  registered: ReadonlySet<string>,
) {
  const found = new Map<string, Identity & { version: string }>()
  const named = [
    ...reads.effectiveness.failed.entries,
    ...reads.errors.failed.entries,
    ...reads.effectiveness.never_failed.entries,
    ...reads.friction.rules.entries,
  ]
  for (const { rule } of named) {
    const key = identityKey(rule)
    if (!(registered.has(key) || found.has(key))) {
      found.set(key, rule)
    }
  }
  return [...found.values()]
}

/** The rules whose pass in the latest CI run of a repository in scope is not verified. */
export function unverifiedRules(entries: readonly RuleSetCompliance[]) {
  return new Set(
    entries.flatMap((entry) =>
      entry.non_passing_members
        .filter((member) => member.status === 'PASS')
        .map(identityKey),
    ),
  )
}

const complete = (ranking: { total: number; entries: readonly unknown[] }) =>
  ranking.total <= ranking.entries.length

/** One row of the rules table: a registered rule or an identifier that ran without registration. */
export interface NumberedRuleRow extends DataTableRow {
  name: string
  version: string
  kind: RegisteredRule['kind'] | undefined
  owner: string | undefined
  setNames: string
  identity: string
  numbers: RuleNumbers | undefined
  reruns: number | undefined
  /** An identifier that ran in the period without a registration. */
  unregistered?: true
}

/** The state of the reads behind the numbers, for the cells of every row. */
export interface NumberState {
  reads: RuleReads | undefined
  failed: boolean
}

const presetChoices = [
  { key: 'all', label: 'All' },
  { key: 'fail-most', label: 'Fail most' },
  { key: 'never-fail', label: 'Never fail' },
  { key: 'could-not-run', label: 'Could not run' },
  { key: 'reruns', label: 'Cause most local reruns' },
  { key: 'unverified', label: 'Unverified' },
  { key: 'unregistered', label: 'Not registered' },
] as const

type PresetKey = (typeof presetChoices)[number]['key']

export function presetOf(search: string): PresetKey {
  const value = new URLSearchParams(search).get('preset')
  return presetChoices.find(({ key }) => key === value)?.key ?? 'all'
}

/** Whether a row answers the question of a preset. */
export function inPreset(
  row: NumberedRuleRow,
  preset: PresetKey,
  unverified: ReadonlySet<string>,
) {
  const { numbers, reruns } = row
  if (row.unregistered || preset === 'unregistered') {
    return row.unregistered === true && preset === 'unregistered'
  }
  switch (preset) {
    case 'fail-most':
      return (numbers?.failed ?? 0) > 0
    case 'never-fail':
      return (
        numbers !== undefined &&
        numbers.failed === 0 &&
        numbers.couldNotRun === 0
      )
    case 'could-not-run':
      return (numbers?.couldNotRun ?? 0) > 0
    case 'reruns':
      return (reruns ?? 0) > 0
    case 'unverified':
      return unverified.has(row.identity)
    default:
      return true
  }
}

/** The order of a preset when the address names none. */
export const presetOrder: Record<
  PresetKey,
  { key: string; direction: 'descending' } | undefined
> = {
  all: undefined,
  'fail-most': { key: 'failed', direction: 'descending' },
  'never-fail': { key: 'runs', direction: 'descending' },
  'could-not-run': { key: 'could-not-run', direction: 'descending' },
  reruns: { key: 'reruns', direction: 'descending' },
  unverified: undefined,
  unregistered: undefined,
}

/** The address of a preset that keeps every other parameter but the order. */
export function presetPath(search: string, key: PresetKey) {
  const params = new URLSearchParams(search)
  params.delete('preset')
  params.delete('rule-sort')
  params.delete('rule-dir')
  if (key !== 'all') {
    params.set('preset', key)
  }
  return `/rules${params.size > 0 ? `?${params}` : ''}`
}

/** The presets with the rows each would show, as links that keep every other parameter. */
export function presetItems(
  rows: readonly NumberedRuleRow[],
  search: string,
  unverified: ReadonlySet<string>,
): Preset[] {
  const current = presetOf(search)
  return presetChoices.map(({ key, label }) => ({
    label,
    href: presetPath(search, key),
    count: rows.filter((row) => inPreset(row, key, unverified)).length,
    current: key === current,
  }))
}

const rankings: Partial<
  Record<
    PresetKey,
    [(reads: RuleReads) => { total: number; entries: unknown[] }, string]
  >
> = {
  'fail-most': [
    (reads) => reads.effectiveness.failed,
    'rule versions at a checkpoint that failed or could not run',
  ],
  'never-fail': [
    (reads) => reads.effectiveness.never_failed,
    'rule versions at a checkpoint that never failed',
  ],
  'could-not-run': [
    (reads) => reads.errors.failed,
    'rule versions at a checkpoint that could not run',
  ],
  reruns: [
    (reads) => reads.friction.rules,
    'rule versions at a checkpoint that caused local reruns',
  ],
}

/** States how many rules a preset shows of how many the report holds, when it holds more than it returns. */
export function presetLimit(
  preset: PresetKey,
  shown: number,
  reads: RuleReads | undefined,
) {
  const ranking = rankings[preset]
  if (!(ranking && reads)) {
    return
  }
  const [read, noun] = ranking
  const { total, entries } = read(reads)
  return complete({ total, entries })
    ? undefined
    : `Shows ${counted(shown, shown === 1 ? 'rule' : 'rules')}: the report names ${entries.length} of ${total}\u00a0${noun} and returns at most 100.`
}

/** Why a rule has no numbers: the reads are pending or failed, or the reports name it nowhere. */
function missing({ reads, failed }: NumberState) {
  if (failed) {
    return 'Unknown: the reports could not be read'
  }
  if (!reads) {
    return 'Loading…'
  }
  return complete(reads.effectiveness.failed) &&
    complete(reads.effectiveness.never_failed)
    ? 'No run in this period'
    : 'Not among the rules the report names'
}

function rerunsCell(row: NumberedRuleRow, state: NumberState) {
  if (row.reruns !== undefined) {
    return String(row.reruns)
  }
  if (!state.reads) {
    return state.failed ? 'Unknown' : ''
  }
  return complete(state.reads.friction.rules) ? '0' : 'Not named by the report'
}

/** The number cells of a row, from Runs to Local reruns. */
export function numberCells(
  row: NumberedRuleRow,
  state: NumberState,
): (string | TemplateResult)[] {
  const { numbers } = row
  if (!numbers) {
    return [missing(state), '', '', '', '', rerunsCell(row, state)]
  }
  return [
    String(numbers.runs),
    String(numbers.failed),
    String(numbers.couldNotRun),
    percent(numbers.failed / numbers.runs),
    numbers.lastFailure === undefined
      ? 'Not in this period'
      : reportDateMarkup(numbers.lastFailure),
    rerunsCell(row, state),
  ]
}

/** The local reruns of a row as a number, when the report names it or names every rule. */
function rerunsValue(row: NumberedRuleRow, state: NumberState) {
  if (row.reruns !== undefined) {
    return row.reruns
  }
  return state.reads && complete(state.reads.friction.rules) ? 0 : undefined
}

/** The columns that may give way to one sentence when every shown row has the same value in them. */
const collapsible: {
  key: string
  value: (row: NumberedRuleRow, state: NumberState) => string | undefined
  shown: (value: string) => string | TemplateResult
}[] = [
  {
    key: 'could-not-run',
    value: (row) => row.numbers && String(row.numbers.couldNotRun),
    shown: (value) => value,
  },
  {
    key: 'last-failed',
    value: (row) => row.numbers && (row.numbers.lastFailure ?? ''),
    shown: (value) =>
      value === '' ? 'Not in this period' : reportDateMarkup(value),
  },
  {
    key: 'reruns',
    value: (row, state) => rerunsValue(row, state)?.toString(),
    shown: (value) => value,
  },
]

/**
 * The columns whose value is the same in every one of two or more shown rows, each with the sentence
 * that states it; a column the table is ordered by stays.
 */
export function sharedColumns(
  rows: readonly NumberedRuleRow[],
  state: NumberState,
  orderKey: string | undefined,
) {
  if (rows.length < 2) {
    return []
  }
  return collapsible.flatMap(({ key, value, shown }) => {
    const values = new Set(rows.map((row) => value(row, state)))
    const [only] = values
    const column = numberedRuleColumns.find((entry) => entry.key === key)
    return values.size === 1 && only !== undefined && key !== orderKey && column
      ? [
          {
            key,
            sentence: html`${column.label}: ${shown(only)} for every rule shown.`,
          },
        ]
      : []
  })
}

/** The columns without the left out ones, their shares grown in proportion so that they add up to 100 again. */
export function remainingColumns(left: ReadonlySet<string>) {
  const kept = numberedRuleColumns.filter(
    (column) => !left.has(column.key ?? ''),
  )
  const total = kept.reduce((sum, column) => sum + column.share, 0)
  const shares = kept.map((column) => Math.floor((column.share * 100) / total))
  const rest = 100 - shares.reduce((sum, share) => sum + share, 0)
  return kept.map((column, index) => ({
    ...column,
    share: (shares[index] ?? 0) + (index === 0 ? rest : 0),
  }))
}

/** The kind with the weight of its results. */
export function kindLabel(kind: RegisteredRule['kind']) {
  return html`<pb-badge tone=${kind}>${
    kind === 'check' ? 'check · deterministic' : 'review · judged by a model'
  }</pb-badge>`
}

const byNumber =
  (value: (row: NumberedRuleRow) => number | undefined) =>
  (a: NumberedRuleRow, b: NumberedRuleRow) =>
    (value(a) ?? -1) - (value(b) ?? -1)

export const numberedRuleColumns: DataTableColumn<NumberedRuleRow>[] = [
  {
    key: 'rule',
    label: 'Rule',
    part: 'rule-name',
    share: 18,
    overflow: 'wrap',
    compare: (a, b) => a.name.localeCompare(b.name),
  },
  {
    key: 'kind',
    label: 'Kind',
    share: 10,
    overflow: 'wrap',
    compare: (a, b) => (a.kind ?? '').localeCompare(b.kind ?? ''),
  },
  {
    key: 'owner',
    label: 'Owner',
    part: 'rule-owner',
    share: 11,
    overflow: 'wrap',
    compare: (a, b) => (a.owner ?? '').localeCompare(b.owner ?? ''),
  },
  {
    key: 'sets',
    label: 'In Rule Sets',
    share: 14,
    overflow: 'wrap',
    filterKey: 'set',
    compare: (a, b) => a.setNames.localeCompare(b.setNames),
  },
  {
    key: 'runs',
    label: 'Runs',
    share: 8,
    holds: 'number',
    overflow: 'wrap',
    compare: byNumber((row) => row.numbers?.runs),
  },
  {
    key: 'failed',
    label: 'Failed',
    share: 6,
    holds: 'number',
    overflow: 'wrap',
    compare: byNumber((row) => row.numbers?.failed),
  },
  {
    key: 'could-not-run',
    label: 'Could not run',
    share: 7,
    holds: 'number',
    overflow: 'wrap',
    compare: byNumber((row) => row.numbers?.couldNotRun),
  },
  {
    key: 'rate',
    label: 'Rate',
    share: 6,
    holds: 'number',
    compare: byNumber((row) =>
      row.numbers ? row.numbers.failed / row.numbers.runs : undefined,
    ),
  },
  {
    key: 'last-failed',
    label: 'Last failed or could not run',
    share: 12,
    overflow: 'wrap',
    holds: 'date',
    compare: (a, b) =>
      (a.numbers?.lastFailure ?? '').localeCompare(
        b.numbers?.lastFailure ?? '',
      ),
  },
  {
    key: 'reruns',
    label: 'Local reruns',
    share: 8,
    holds: 'number',
    overflow: 'wrap',
    compare: byNumber((row) => row.reruns),
  },
]

/** The definition line under the rules table. */
export const numbersDefinition = html`<p class="muted">The numbers count every
  version of a rule at every checkpoint in the period. Failed counts the results
  that failed; Could not run those that could not reach a verdict, apart from
  them. Rate is Failed per run. Last failed or could not run is the newest day
  with either. Local reruns counts the commits whose local runs
  did not pass because of the rule.</p>`

/** The definition line under the rules table of the preset Not registered. */
export const unregisteredDefinition = html`<p class="muted">These identifiers
  ran in the period, but no registration names them, so they have no page,
  kind, owner or Rule Set.</p>`
