import { html, type TemplateResult } from 'lit'
import type {
  Exemption,
  ExemptionReport,
  PolicyRegistration,
  PolicyWaiver,
  RepositoryOverviewEntry,
  RuleIdentity,
} from '../api/client'
import { changeShortfall, isComingUp, nextChange } from '../coming-up'
import { dateMarkup } from '../components/pb-date'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { repositoryReference } from '../components/repository-reference'
import {
  compareText,
  hintWindowDays,
  monitoringLabels,
} from '../repository-health'
import { keepTogether } from '../line-breaks'
import { scoped } from '../scope'
import { repositoryPath, ruleSetPath } from './router'

/** How far back the ended exemptions reach, in days including today. */
export const endedDays = 90

type Waived = Extract<Exemption, { kind: 'waived' }>
type Monitored = Exclude<Exemption, { kind: 'waived' }>

const notRecorded = 'Not recorded'

const sameSet = (left: RuleIdentity, right: RuleIdentity) =>
  left.source === right.source &&
  left.path === right.path &&
  left.id === right.id

const sameRepository = (left: string, right: string) =>
  left.toLowerCase() === right.toLowerCase()

/** The waivers the registered policies declare that have not expired and do not excuse a repository now. */
function declaredWaivers(
  registrations: readonly PolicyRegistration[],
  exemptions: readonly Exemption[],
  today: string,
): (PolicyWaiver & { policy: PolicyRegistration })[] {
  return registrations.flatMap((policy) =>
    (policy.document.waivers ?? [])
      .filter(
        (waiver) =>
          waiver.expires >= today &&
          !exemptions.some(
            (entry) =>
              entry.kind === 'waived' &&
              entry.end === null &&
              sameRepository(entry.repository, waiver.repository) &&
              sameSet(entry.set, waiver.rule_set),
          ),
      )
      .map((waiver) => ({ ...waiver, policy })),
  )
}

const endingColumns: DataTableColumn[] = [
  { label: 'Repository', share: 18, holds: 'repository' },
  { label: 'Rule Set', share: 13, overflow: 'wrap' },
  { label: 'Reason', share: 21, overflow: 'wrap' },
  { label: 'Declared by', share: 15, overflow: 'wrap' },
  { label: 'Waived until', share: 15, overflow: 'wrap', holds: 'date' },
  { label: 'Ready for the end', share: 18, overflow: 'wrap' },
]

/* Standing and ended share a row of the page: their columns do without the wider minimum widths. */
const standingColumns: DataTableColumn[] = [
  { label: 'Repository', share: 24 },
  { label: 'Monitoring', share: 15 },
  { label: 'Reason', share: 26, overflow: 'wrap' },
  { label: 'Set by', share: 14 },
  { label: 'Since', share: 21, holds: 'date' },
]

const endedColumns: DataTableColumn[] = [
  { label: 'Repository', share: 22 },
  { label: 'Exemption', share: 19, overflow: 'wrap' },
  { label: 'Reason', share: 23, overflow: 'wrap' },
  { label: 'By', share: 15 },
  { label: 'When', share: 21, overflow: 'wrap', holds: 'date' },
]

const declaredColumns: DataTableColumn[] = [
  { label: 'Repository', share: 24, holds: 'repository' },
  { label: 'Exemption', share: 20, overflow: 'wrap' },
  { label: 'Reason', share: 34, overflow: 'wrap' },
  { label: 'When', share: 22, overflow: 'wrap', holds: 'date' },
]

const repositoryName = (repository: string, withHost = false) =>
  repositoryReference(repository, { showOwner: false, withHost })

const dayOf = (timestamp: string) => timestamp.slice(0, 10)

function exemptionName(entry: Exemption) {
  return entry.kind === 'waived'
    ? `Waiver for ${entry.set.id}`
    : `Monitoring ${monitoringLabels[entry.kind]}`
}

function reasonOf(entry: Exemption) {
  return entry.kind === 'waived'
    ? (entry.waiver?.reason ?? notRecorded)
    : entry.note
}

/** Who granted an exemption: the sender that registered the waiver, or the person who set the monitoring mode. */
function grantedBy(entry: Exemption) {
  return entry.kind === 'waived'
    ? (entry.waiver?.sender ?? notRecorded)
    : entry.actor_name || entry.actor
}

const keyOf = (entry: Exemption) =>
  JSON.stringify([
    entry.kind,
    entry.repository,
    entry.start,
    entry.kind === 'waived' ? entry.set : null,
  ])

/** The end of a waiver and whether its repository is ready for it, as far as the overview knows its next change. */
function waiverEnd(
  { repository, waiver }: Waived,
  entry: RepositoryOverviewEntry | undefined,
  now: Date,
): [end: string | TemplateResult, readiness: string | TemplateResult] {
  if (waiver === null) {
    return [notRecorded, 'Not known']
  }
  const end = dateMarkup(waiver.expires)
  const change = entry && nextChange(entry)
  if (change === undefined || change.date > waiver.expires) {
    return [end, 'Not known']
  }
  if (change.date < waiver.expires) {
    return [
      end,
      html`<a data-route href=${scoped(repositoryPath(repository))}>An earlier change comes first</a>`,
    ]
  }
  const shortfall = changeShortfall(change)
  if (shortfall === undefined) {
    return [end, 'Ready']
  }
  return [
    isComingUp(waiver.expires, now, hintWindowDays)
      ? html`<span class="hint">${end}</span>`
      : end,
    `Not ready: ${shortfall}`,
  ]
}

/** The waivers in effect, the earliest end first and those without a stored waiver last. */
function endingRows(
  waived: readonly Waived[],
  overview: readonly RepositoryOverviewEntry[],
): DataTableRow[] {
  const now = new Date()
  const entries = new Map(
    overview.map((entry) => [entry.repository.toLowerCase(), entry]),
  )
  return waived
    .toSorted(
      (left, right) =>
        Number(left.waiver === null) - Number(right.waiver === null) ||
        compareText(left.waiver?.expires ?? '', right.waiver?.expires ?? '') ||
        compareText(left.repository, right.repository) ||
        compareText(left.set.id, right.set.id),
    )
    .map((entry) => ({
      key: keyOf(entry),
      cells: [
        repositoryName(entry.repository),
        html`<a data-route href=${scoped(ruleSetPath(entry.set))}>${entry.set.id}</a>`,
        reasonOf(entry),
        grantedBy(entry),
        ...waiverEnd(entry, entries.get(entry.repository.toLowerCase()), now),
      ],
    }))
}

/** The monitoring modes in effect, the oldest first. */
function standingRows(monitored: readonly Monitored[]): DataTableRow[] {
  return monitored
    .toSorted(
      (left, right) =>
        Date.parse(left.start) - Date.parse(right.start) ||
        compareText(left.repository, right.repository),
    )
    .map((entry) => ({
      key: keyOf(entry),
      cells: [
        repositoryName(entry.repository),
        monitoringLabels[entry.kind],
        reasonOf(entry),
        grantedBy(entry),
        dateMarkup(dayOf(entry.start)),
      ],
    }))
}

function endedRow(entry: Exemption & { end: string }): DataTableRow {
  return {
    key: keyOf(entry),
    cells: [
      repositoryName(entry.repository),
      exemptionName(entry),
      reasonOf(entry),
      grantedBy(entry),
      html`from ${dateMarkup(dayOf(entry.start))} to ${dateMarkup(dayOf(entry.end))}`,
    ],
  }
}

function table(
  { name, label, half }: { name: string; label: string; half?: boolean },
  columns: readonly DataTableColumn[],
  rows: readonly DataTableRow[],
  empty: string,
) {
  return html`<div class=${half ? 'half' : 'whole'}><h3>${keepTogether(label)}</h3>${
    rows.length > 0
      ? html`<pb-data-table label=${label} hide-caption name=${name} .columns=${columns}
        .rows=${rows} row-header-column="0"></pb-data-table>`
      : html`<p>${keepTogether(empty)}</p>`
  }</div>`
}

/** The exemptions of an organization: ending and standing now, ended in the last 90 days and declared for later. */
export function exemptionParts(
  report: ExemptionReport,
  registrations: readonly PolicyRegistration[] | undefined,
  overview: readonly RepositoryOverviewEntry[],
  today: string,
) {
  const current = report.exemptions.filter((entry) => entry.end === null)
  const ended = report.exemptions.filter(
    (entry): entry is Exemption & { end: string } => entry.end !== null,
  )
  const declared =
    registrations === undefined
      ? undefined
      : declaredWaivers(registrations, report.exemptions, today)
  return html`${table(
    { name: 'policy-exemptions-ending', label: 'Ending' },
    endingColumns,
    endingRows(
      current.filter((entry) => entry.kind === 'waived'),
      overview,
    ),
    'No waiver is in effect.',
  )}
    ${table(
      { name: 'policy-exemptions-standing', label: 'Standing', half: true },
      standingColumns,
      standingRows(current.filter((entry) => entry.kind !== 'waived')),
      'No repository is monitored leniently or ignored.',
    )}
    ${table(
      {
        name: 'policy-exemptions-ended',
        label: `Ended in the last ${endedDays} days`,
        half: true,
      },
      endedColumns,
      ended.map(endedRow),
      `No exemption ended in the last ${endedDays} days.`,
    )}
    ${
      declared === undefined
        ? html`<div class="whole"><h3>Declared, not in effect yet</h3>
          <p>The registered policies could not be read, so the waivers they declare are not shown.</p></div>`
        : table(
            {
              name: 'policy-exemptions-declared',
              label: 'Declared, not in effect yet',
            },
            declaredColumns,
            declared.map((waiver) => ({
              key: JSON.stringify([
                waiver.policy.source,
                waiver.policy.path,
                waiver.policy.ref,
                waiver.repository,
                waiver.rule_set,
              ]),
              cells: [
                repositoryName(waiver.repository, true),
                `Waiver for ${waiver.rule_set.id}`,
                waiver.reason,
                html`until ${dateMarkup(waiver.expires)}`,
              ],
            })),
            'No declared waiver waits to take effect.',
          )
    }`
}
