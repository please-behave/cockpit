import { html, type TemplateResult } from 'lit'
import type {
  DeploymentTarget,
  ReleaseSummary,
  ReleaseVerdict,
} from '../api/client'
import type {
  ColumnContent,
  DataTableColumn,
  DataTableOrder,
  DataTableRow,
} from '../components/pb-data-table'
import type { Preset } from '../components/pb-presets'
import { repositoryReference } from '../components/repository-reference'
import { counted } from '../line-breaks'
import { scoped } from '../scope'
import { targetCell } from './deployment-table'
import { evidencePath, releasePath } from './evidence-address'
import {
  selectedVerdicts,
  type VerdictState,
  verdictCell,
  verdictCounts,
  verdictLabels,
  verdictStates,
} from './release-verdict'
import { compareAuthMethods, senderCell } from './sender'

/** A release of the list; the read of a period returns no check, the latest releases no verdict until it is read. */
export interface ListedRelease
  extends Omit<ReleaseSummary, 'evidence' | 'verdict'> {
  evidence?: ReleaseSummary['evidence']
  verdict?: ReleaseVerdict
}

export type ReleaseRow = DataTableRow & {
  entry: ListedRelease
  places: DeploymentTarget[]
}

/** The result of the CI run of a release commit: the ledger's selected evidence, or none recorded. */
export type Check = 'FAIL' | 'ERROR' | 'PASS' | 'none'

const checkOf = ({ evidence }: ListedRelease): Check =>
  evidence?.overall ?? 'none'

const placeOrder = (places: readonly DeploymentTarget[]) =>
  places.map(({ owner, name }) => `${owner} ${name}`).join(' ')

function column(
  key: string,
  label: string,
  share: number,
  compare: (a: ReleaseRow, b: ReleaseRow) => number,
  { filterKey, holds }: { filterKey?: string; holds?: ColumnContent } = {},
): DataTableColumn<ReleaseRow> {
  return {
    key,
    label,
    share,
    compare,
    ...(filterKey ? { filterKey } : {}),
    ...(holds ? { holds } : {}),
  }
}

const checkOrder: readonly Check[] = ['FAIL', 'ERROR', 'none', 'PASS']

const verdictRank = ({ verdict }: ListedRelease) =>
  verdict ? verdictStates.indexOf(verdict.state) : verdictStates.length

/** Every column the list can show; Check and Evidenced only where their read returns them. */
export const releaseColumns: DataTableColumn<ReleaseRow>[] = [
  column(
    'release',
    'Release',
    13,
    (a, b) =>
      a.entry.version.localeCompare(b.entry.version, undefined, {
        numeric: true,
      }),
    { holds: 'identifier' },
  ),
  column(
    'repository',
    'Repository',
    17,
    (a, b) => a.entry.repository.localeCompare(b.entry.repository),
    { filterKey: 'repository', holds: 'repository' },
  ),
  column(
    'released',
    'Released',
    11,
    (a, b) => Date.parse(a.entry.received_at) - Date.parse(b.entry.received_at),
  ),
  column(
    'check',
    'Check',
    10,
    (a, b) =>
      checkOrder.indexOf(checkOf(a.entry)) -
      checkOrder.indexOf(checkOf(b.entry)),
    { holds: 'status' },
  ),
  column(
    'evidenced',
    'Evidenced',
    11,
    (a, b) => verdictRank(a.entry) - verdictRank(b.entry),
  ),
  column(
    'commit',
    'Commit',
    9,
    (a, b) => a.entry.commit.localeCompare(b.entry.commit),
    { holds: 'identifier' },
  ),
  column(
    'reported-by',
    'Reported by',
    15,
    (a, b) =>
      a.entry.sender.localeCompare(b.entry.sender) ||
      compareAuthMethods(a.entry.auth_method, b.entry.auth_method),
    { filterKey: 'reported-by' },
  ),
  column('where', 'Where it runs', 14, (a, b) =>
    placeOrder(a.places).localeCompare(placeOrder(b.places)),
  ),
]

/** What the rows of a read carry: the check of the latest releases, the verdict once it is read. */
export interface Shown {
  check: boolean
  verdict: boolean
}

export const shownColumns = ({ check, verdict }: Shown) =>
  releaseColumns.filter(
    ({ key }) => (check || key !== 'check') && (verdict || key !== 'evidenced'),
  )

const checkLabels: Record<Check, string> = {
  FAIL: 'Failed',
  ERROR: 'Could not run',
  PASS: 'Passed',
  none: 'No CI run recorded',
}

/** The checks the address selects; any other value counts as absent. */
export function selectedChecks(search: string): Check[] {
  return new URLSearchParams(search)
    .getAll('check')
    .filter((value): value is Check => Object.hasOwn(checkLabels, value))
}

/** Whether a row answers the check and the verdict the address selects. */
export function selected(search: string, shown: Shown) {
  const checks = shown.check ? selectedChecks(search) : []
  const verdicts = shown.verdict ? selectedVerdicts(search) : []
  return ({ entry }: ReleaseRow) =>
    (checks.length === 0 || checks.includes(checkOf(entry))) &&
    (verdicts.length === 0 ||
      (entry.verdict !== undefined && verdicts.includes(entry.verdict.state)))
}

/** Releases not evidenced in full first, or without the verdict those whose commit did not pass, then by repository. */
function attentionFirst(a: ReleaseRow, b: ReleaseRow) {
  const attention = ({ entry }: ReleaseRow) =>
    Number(
      entry.verdict
        ? entry.verdict.state !== 'full'
        : checkOf(entry) !== 'PASS',
    )
  return (
    attention(b) - attention(a) ||
    a.entry.repository.localeCompare(b.entry.repository)
  )
}

/** The rows in the addressed order, else in the read order when it is the order shown, else attention first. */
export function ordered(
  rows: ReleaseRow[],
  order: DataTableOrder | undefined,
  readOrder = false,
) {
  const compare = releaseColumns.find(
    (candidate) => candidate.key === order?.key,
  )?.compare
  if (!(order && compare)) {
    return readOrder ? rows : [...rows].sort(attentionFirst)
  }
  const sign = order.direction === 'descending' ? -1 : 1
  return [...rows].sort(
    (a, b) => sign * (compare(a, b) || attentionFirst(a, b)),
  )
}

/** The address of the tab with one value of a preset parameter, or none; all else is kept. */
export function presetPath(
  search: string,
  key: 'check' | 'verdict',
  value?: string,
) {
  const params = new URLSearchParams(search)
  params.delete('check')
  params.delete('verdict')
  if (value !== undefined) {
    params.set(key, value)
  }
  return evidencePath('releases', params)
}

export function presetItems(
  search: string,
  rows: readonly ReleaseRow[],
  shown: Shown,
): Preset[] {
  const all = {
    label: 'All',
    href: presetPath(search, 'check'),
    count: rows.length,
    current:
      selectedChecks(search).length === 0 &&
      selectedVerdicts(search).length === 0,
  }
  if (shown.verdict) {
    const [selectedVerdict, ...more] = selectedVerdicts(search)
    const single = more.length === 0 ? selectedVerdict : undefined
    const counts = verdictCounts(verdictsOf(rows))
    return [
      all,
      ...(['full', 'not_full', 'not_knowable'] as const).map((state) => ({
        label: verdictLabels[state],
        href: presetPath(search, 'verdict', state),
        count: counts[state],
        current: single === state,
      })),
    ]
  }
  const [selectedCheck, ...more] = selectedChecks(search)
  const single = more.length === 0 ? selectedCheck : undefined
  return [
    all,
    ...(['FAIL', 'none'] as const).map((check) => ({
      label: checkLabels[check],
      href: presetPath(search, 'check', check),
      count: rows.filter((row) => checkOf(row.entry) === check).length,
      current: single === check,
    })),
  ]
}

const verdictsOf = (rows: readonly ReleaseRow[]) =>
  rows.flatMap(({ entry }) => (entry.verdict ? [entry.verdict] : []))

/** A count that links to the list it counts, with its word when one follows. */
export function countLink(count: number, href: string, label?: string) {
  return html`<a data-route href=${scoped(href)}>${label ? counted(count, label) : count}</a>`
}

function joined(parts: TemplateResult[]) {
  if (parts.length < 2) {
    return parts
  }
  return [
    ...parts
      .slice(0, -1)
      .flatMap((part, index) => (index ? [', ', part] : [part])),
    ' and ',
    parts.at(-1),
  ]
}

/** How the CI runs of the release commits shown ended, each number linking to its list. */
export function checkSentence(search: string, rows: readonly ReleaseRow[]) {
  const count = (check: Check) =>
    rows.filter((row) => checkOf(row.entry) === check).length
  const failed = count('FAIL')
  const errors = count('ERROR')
  const none = count('none')
  if (failed + errors + none === 0) {
    return html`The CI run of every release commit passed.`
  }
  const parts = [
    html`The CI run of ${countLink(failed, presetPath(search, 'check', 'FAIL'), failed === 1 ? 'release commit' : 'release commits')} failed`,
    ...(errors > 0
      ? [
          html`${countLink(errors, presetPath(search, 'check', 'ERROR'))} could not run`,
        ]
      : []),
    ...(none > 0
      ? [
          html`${countLink(none, presetPath(search, 'check', 'none'))} ${none === 1 ? 'has' : 'have'} none recorded`,
        ]
      : []),
  ]
  return html`${joined(parts)}.`
}

/** How many releases shown were evidenced in full, not in full and not knowable, each linking to its list. */
export function verdictSentence(search: string, rows: readonly ReleaseRow[]) {
  const counts = verdictCounts(verdictsOf(rows))
  const link = (state: VerdictState) =>
    countLink(counts[state], presetPath(search, 'verdict', state))
  return html`${link('full')} evidenced in full, ${link('not_full')} not in full
    and ${link('not_knowable')} not knowable.`
}

export function releaseRow(
  entry: ListedRelease,
  places: DeploymentTarget[],
  shown: Shown,
): ReleaseRow {
  const check = checkOf(entry)
  const checkCell =
    check === 'none'
      ? html`<span class="muted">Not recorded</span>`
      : html`<pb-status-pill .status=${check}></pb-status-pill>`
  return {
    key: `${entry.repository} ${entry.version}`,
    entry,
    places,
    filters: {
      repository: { value: entry.repository },
      'reported-by': { value: entry.sender },
    },
    cells: [
      html`<pb-tooltip text-value external-trigger .description=${entry.version}>
        <a data-route href=${scoped(releasePath(entry.repository, entry.version))}>${entry.version}</a>
      </pb-tooltip>`,
      repositoryReference(entry.repository),
      html`<pb-relative-time .value=${entry.received_at}></pb-relative-time>`,
      ...(shown.check ? [checkCell] : []),
      ...(shown.verdict && entry.verdict ? [verdictCell(entry.verdict)] : []),
      html`<pb-commit-link .repository=${entry.repository} .commit=${entry.commit}></pb-commit-link>`,
      senderCell(entry.sender, entry.auth_method),
      places.length > 0
        ? html`${places.map(
            (target, index) => html`${index ? ', ' : ''}${targetCell(target)}`,
          )}`
        : html`<span class="muted">Not deployed</span>`,
    ],
  }
}
