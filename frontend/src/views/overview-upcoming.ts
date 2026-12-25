import { html, nothing, type TemplateResult } from 'lit'
import type { ComingUpDate } from '../coming-up'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { dateMarkup } from '../components/pb-date'
import '../components/pb-widget'
import { counted, versionedMarkup } from '../line-breaks'
import type { OpenLists } from '../open-lists'
import { scoped } from '../scope'
import { textHeight } from '../text-lines'
import {
  contentWidth,
  lineGap,
  listButton,
  tableHeight,
  tileFrame,
} from '../tile-height'
import { closedRows, type ColumnTile } from '../tile-layout'
import { repositoryLink } from './overview-changes'
import { repositoryListPath, ruleSetPath } from './router'

const list = 'dates'

const onlyNext =
  'Only the next change of each repository: the later ones could not be read.'

const columns: DataTableColumn[] = [
  { label: 'Date', share: 28, holds: 'date', sorted: 'ascending' },
  { label: 'Change', share: 54, overflow: 'wrap' },
  { label: 'Not ready', share: 18 },
]

/** The first of the parts and a button for the others, which opens them in the sentence. */
function firstOf(
  open: OpenLists,
  key: string,
  parts: readonly TemplateResult[],
  what: string,
) {
  const shown = open.isOpen(key) ? parts : parts.slice(0, 1)
  return html`${shown.map((part, index) => html`${index > 0 ? ', ' : nothing}${part}`)}${
    parts.length > 1
      ? html` ${open.moreButton(key, parts.length - 1, what)}`
      : nothing
  }`
}

/** The requirements that start, by their Rule Sets where the ledger names them. */
function starts({ date, starting }: ComingUpDate, open: OpenLists) {
  if (starting.length === 0) {
    return html`Requirement starts`
  }
  const sets = starting.map(
    ({ set, version }) =>
      html`<a data-route href=${scoped(ruleSetPath(set))}>${versionedMarkup(set.id, version)}</a>`,
  )
  const label =
    starting.length === 1 ? 'requirement starts' : 'requirements start'
  return html`${counted(starting.length, label)}: ${firstOf(open, `starting-${date}`, sets, `starting ${date}`)}`
}

/** The repositories whose waiver ends, each with its waived Rule Sets. */
function ends({ date, waivers }: ComingUpDate, open: OpenLists) {
  const repositories = waivers.map(
    ({ repository, sets }) =>
      html`${repositoryLink(repository)} (${sets.join(', ')})`,
  )
  return html`${waivers.length === 1 ? 'Waiver ends' : 'Waivers end'}: ${firstOf(open, `ending-${date}`, repositories, `with a waiver that ends ${date}`)}`
}

/** The repositories that are not ready, linked, out of those that change on the date. */
function notReady({ date, notReady: count, ready }: ComingUpDate) {
  const number =
    count === 0
      ? html`<span class="zero">0</span>`
      : html`<a data-route href=${scoped(repositoryListPath({ due: date, ready: 'no' }))}
          aria-label=${`${count} not ready`}>${count}</a>`
  return html`<span class="out-of">${number}\u00a0of\u00a0${count + ready}</span>`
}

function row(day: ComingUpDate, open: OpenLists): DataTableRow {
  const changes = [
    ...(day.requirementStarts ? [starts(day, open)] : []),
    ...(day.waivers.length > 0 ? [ends(day, open)] : []),
  ]
  return {
    key: day.date,
    cells: [
      dateMarkup(day.date),
      html`${changes.map((change, index) => (index > 0 ? html`<br>${change}` : change))}`,
      notReady(day),
    ],
  }
}

/**
 * The next dates on which a requirement starts or a waiver ends; all others open in place. `partial` says that the changes
 * behind the next one of each repository could not be read.
 */
export function upcomingDates(
  dates: readonly ComingUpDate[],
  open: OpenLists,
  partial: boolean,
): ColumnTile {
  const rows = dates
    .slice(0, open.rowsOf(list, dates.length))
    .map((day) => row(day, open))
  const height =
    tileFrame.plain +
    tableHeight(columns, rows) +
    (dates.length > closedRows(dates.length) ? listButton : 0) +
    (partial ? lineGap + textHeight(onlyNext, contentWidth()) : 0)
  const content = html`<pb-widget fill id="coming-up" heading="Coming up">
    <pb-data-table label="Coming up" hide-caption name="overview-upcoming" row-header-column="0"
      .columns=${columns}
      .rows=${rows}></pb-data-table>
    ${open.button(list, dates.length, 'dates')}
    ${partial ? html`<p class="muted">${onlyNext}</p>` : nothing}
  </pb-widget>`
  return { id: 'coming-up', height, content }
}
