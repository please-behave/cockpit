import { html, nothing } from 'lit'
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

/** By verdict, those not evidenced in full first, or without it those whose commit did not pass; then by repository. */
function attentionFirst(a: ReleaseRow, b: ReleaseRow) {
  const unchecked = ({ entry }: ReleaseRow) =>
    Number(!entry.verdict && checkOf(entry) !== 'PASS')
  return (
    verdictRank(a.entry) - verdictRank(b.entry) ||
    unchecked(b) - unchecked(a) ||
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
function presetPath(search: string, key: 'check' | 'verdict', value?: string) {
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
    ...(['FAIL', 'ERROR', 'none'] as const).map((check) => ({
      label: checkLabels[check],
      href: presetPath(search, 'check', check),
      count: rows.filter((row) => checkOf(row.entry) === check).length,
      current: single === check,
    })),
  ]
}

const verdictsOf = (rows: readonly ReleaseRow[]) =>
  rows.flatMap(({ entry }) => (entry.verdict ? [entry.verdict] : []))

/** The targets that run a release, the first two by name and the rest as a number once more than three run it. */
function placesCell(places: readonly DeploymentTarget[]) {
  if (places.length === 0) {
    return html`<span class="muted">Not deployed</span>`
  }
  const named = places.length > 3 ? places.slice(0, 2) : places
  const rest = places.length - named.length
  return html`${named.map(
    (target, index) => html`${index ? ', ' : ''}${targetCell(target)}`,
  )}${rest > 0 ? ` and ${counted(rest, 'more')}` : nothing}`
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
      placesCell(places),
    ],
  }
}
