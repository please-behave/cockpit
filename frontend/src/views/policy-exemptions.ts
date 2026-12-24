import { html, nothing, type TemplateResult } from 'lit'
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
import { dayOf } from '../time-zone'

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

const standingColumns: DataTableColumn[] = [
  { label: 'Repository', share: 18, holds: 'repository' },
  { label: 'Monitoring', share: 13 },
  { label: 'Reason', share: 36, overflow: 'wrap' },
  { label: 'Set by', share: 18, overflow: 'wrap' },
  { label: 'Since', share: 15, holds: 'date' },
]

const endedColumns: DataTableColumn[] = [
  { label: 'Repository', share: 18, holds: 'repository' },
  { label: 'Exemption', share: 18, overflow: 'wrap' },
  { label: 'Reason', share: 25, overflow: 'wrap' },
  { label: 'By', share: 13, overflow: 'wrap' },
  { label: 'From', share: 13, holds: 'date' },
  { label: 'To', share: 13, holds: 'date' },
]

const declaredColumns: DataTableColumn[] = [
  { label: 'Repository', share: 24, holds: 'repository' },
  { label: 'Exemption', share: 20, overflow: 'wrap' },
  { label: 'Reason', share: 34, overflow: 'wrap' },
  { label: 'Until', share: 22, overflow: 'wrap', holds: 'date' },
]

const repositoryName = (repository: string, withHost = false) =>
  repositoryReference(repository, { showOwner: false, withHost })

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

/** The earliest end first and the waivers without a stored end last. */
const byEnd = (left: Waived, right: Waived) =>
  Number(left.waiver === null) - Number(right.waiver === null) ||
  compareText(left.waiver?.expires ?? '', right.waiver?.expires ?? '') ||
  compareText(left.repository, right.repository) ||
  compareText(left.set.id, right.set.id)

/** The oldest first. */
const byStart = (left: Monitored, right: Monitored) =>
  Date.parse(left.start) - Date.parse(right.start) ||
  compareText(left.repository, right.repository)

/** The waivers in effect. */
function endingRows(
  waived: readonly Waived[],
  overview: readonly RepositoryOverviewEntry[],
): DataTableRow[] {
  const now = new Date()
  const entries = new Map(
    overview.map((entry) => [entry.repository.toLowerCase(), entry]),
  )
  return waived.toSorted(byEnd).map((entry) => ({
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

/** The monitoring modes in effect. */
function standingRows(monitored: readonly Monitored[]): DataTableRow[] {
  return monitored.toSorted(byStart).map((entry) => ({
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

/** The columns of the exemptions in effect over all organizations. */
export const acrossColumns: DataTableColumn[] = [
  { label: 'Repository', share: 28, holds: 'repository' },
  { label: 'Exemption', share: 22, overflow: 'wrap' },
  { label: 'Ends', share: 18, overflow: 'wrap', holds: 'date' },
  { label: 'Reason', share: 32, overflow: 'wrap' },
]

/** The exemptions in effect over all organizations: the waivers by their end, then the monitoring modes. */
export function acrossRows({ exemptions }: ExemptionReport): DataTableRow[] {
  const current = exemptions.filter(({ end }) => end === null)
  const waived = current.filter((entry) => entry.kind === 'waived')
  const monitored = current.filter((entry) => entry.kind !== 'waived')
  const ends = (entry: Exemption) => {
    if (entry.kind !== 'waived') {
      return 'No end date'
    }
    return entry.waiver ? dateMarkup(entry.waiver.expires) : notRecorded
  }
  return [...waived.toSorted(byEnd), ...monitored.toSorted(byStart)].map(
    (entry) => ({
      key: keyOf(entry),
      cells: [
        repositoryReference(entry.repository),
        entry.kind === 'waived'
          ? html`Waiver for <a data-route href=${scoped(ruleSetPath(entry.set))}>${entry.set.id}</a>`
          : exemptionName(entry),
        ends(entry),
        reasonOf(entry),
      ],
    }),
  )
}

function endedRow(entry: Exemption & { end: string }): DataTableRow {
  return {
    key: keyOf(entry),
    cells: [
      repositoryName(entry.repository),
      exemptionName(entry),
      reasonOf(entry),
      grantedBy(entry),
      dateMarkup(dayOf(entry.start)),
      dateMarkup(dayOf(entry.end)),
    ],
  }
}

/** One part of the exemptions: its table, open under a heading or folded behind its number, and the words for none. */
interface Part {
  name: string
  label: string
  columns: readonly DataTableColumn[]
  rows: readonly DataTableRow[]
  /** What stands in the line of the empty parts. */
  empty: string
  folded?: string
}

function part({ name, label, columns, rows, folded }: Part) {
  const table = html`<pb-data-table label=${label} hide-caption name=${name} .columns=${columns}
    .rows=${rows} row-header-column="0"></pb-data-table>`
  return folded === undefined
    ? html`<div><h3>${keepTogether(label)}</h3>${table}</div>`
    : html`<details><summary>${keepTogether(folded)}</summary>${table}</details>`
}

function endedPart(report: ExemptionReport): Part {
  const rows = report.exemptions
    .filter((entry): entry is Exemption & { end: string } => entry.end !== null)
    .map(endedRow)
  const label = `Ended in the last ${endedDays} days`
  return {
    name: 'policy-exemptions-ended',
    label,
    columns: endedColumns,
    rows,
    empty: `none ended in the last ${endedDays} days`,
    folded: `${rows.length} ended in the last ${endedDays} days`,
  }
}

function declaredPart(waivers: ReturnType<typeof declaredWaivers>): Part {
  return {
    name: 'policy-exemptions-declared',
    label: 'Declared, not in effect yet',
    columns: declaredColumns,
    rows: waivers.map((waiver) => ({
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
        dateMarkup(waiver.expires),
      ],
    })),
    empty: 'none declared for later',
    folded: `${waivers.length} declared, not in effect yet`,
  }
}

/** The exemptions of an organization: in effect now, and folded those that ended and those declared for later. */
export function exemptionParts(
  report: ExemptionReport,
  registrations: readonly PolicyRegistration[] | undefined,
  overview: readonly RepositoryOverviewEntry[],
  today: string,
) {
  const current = report.exemptions.filter((entry) => entry.end === null)
  const parts: Part[] = [
    {
      name: 'policy-exemptions-ending',
      label: 'Ending',
      columns: endingColumns,
      rows: endingRows(
        current.filter((entry) => entry.kind === 'waived'),
        overview,
      ),
      empty: 'no waiver in effect',
    },
    {
      name: 'policy-exemptions-standing',
      label: 'Standing',
      columns: standingColumns,
      rows: standingRows(current.filter((entry) => entry.kind !== 'waived')),
      empty: 'no standing exemption',
    },
    endedPart(report),
    ...(registrations
      ? [declaredPart(declaredWaivers(registrations, report.exemptions, today))]
      : []),
  ]
  const empty = parts.filter(({ rows }) => rows.length === 0)
  const line = empty.map((entry) => entry.empty).join(', ')
  return html`${parts.filter(({ rows }) => rows.length > 0).map(part)}
    ${
      empty.length > 0
        ? html`<p>${keepTogether(`${line.charAt(0).toUpperCase()}${line.slice(1)}.`)}</p>`
        : nothing
    }
    ${
      registrations
        ? nothing
        : html`<p>The registered policies could not be read, so the waivers they declare are not shown.</p>`
    }`
}
