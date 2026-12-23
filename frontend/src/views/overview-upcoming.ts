import { html, nothing } from 'lit'
import { type ComingUpDate, changeKind } from '../coming-up'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { dateMarkup } from '../components/pb-date'
import '../components/pb-share-bar'
import '../components/pb-widget'
import { counted } from '../line-breaks'
import type { OpenLists } from '../open-lists'
import { scoped } from '../scope'
import { fittedColumns, lineWidths, shownRows, type Tile } from '../tile-layout'
import { repositoryLink, withoutHost } from './overview-changes'
import { repositoryListPath } from './router'

const list = 'dates'
const unmetSets = 3
const waiverRepositories = 3

const columns: DataTableColumn[] = [
  { label: 'Date', share: 20, holds: 'date', sorted: 'ascending' },
  { label: 'Change', share: 40, overflow: 'wrap' },
  { label: 'Not ready', share: 25, overflow: 'wrap' },
  { label: 'Ready', share: 15, holds: 'share' },
]

const rest = (all: readonly unknown[], shown: number) =>
  all.length > shown ? ` and ${counted(all.length - shown, 'more')}` : ''

/** The Rule Sets the repositories that are not ready will not meet, unless the row names them as waived. */
function missing({ notReady, unmet, waivers }: ComingUpDate) {
  const named = new Set(waivers.flatMap((waiver) => waiver.sets))
  if (unmet.every(({ id }) => named.has(id))) {
    return ''
  }
  const sets = unmet
    .slice(0, unmetSets)
    .map(({ id, count }) => (notReady === 1 ? id : `${id} (${count})`))
    .join(', ')
  return `${sets}${rest(unmet, unmetSets)}`
}

/** What happens on a date, with the repositories whose waiver ends, each with its waived Rule Sets. */
function change(day: ComingUpDate) {
  const shown = day.waivers.slice(0, waiverRepositories)
  const more = rest(day.waivers, waiverRepositories)
  const kind = changeKind(day)
  if (shown.length === 0) {
    return { text: kind, markup: html`${kind}` }
  }
  return {
    text: `${kind} for ${shown.map(({ repository, sets }) => `${withoutHost(repository)} (${sets.join(', ')})`).join(', ')}${more}`,
    markup: html`${kind} for ${shown.map(
      ({ repository, sets }, index) =>
        html`${index > 0 ? ', ' : nothing}${repositoryLink(repository)} (${sets.join(', ')})`,
    )}${more}`,
  }
}

/** A count of a date: a link to its repositories, or a muted zero. */
function readinessCount(date: string, ready: 'yes' | 'no', count: number) {
  return count === 0
    ? html`<span class="zero">0</span>`
    : html`<a data-route href=${scoped(repositoryListPath({ due: date, ready }))}
        aria-label=${`${count} ${ready === 'yes' ? 'ready' : 'not ready'}`}>${count}</a>`
}

function row(day: ComingUpDate): DataTableRow {
  const sets = missing(day)
  return {
    key: day.date,
    cells: [
      dateMarkup(day.date),
      change(day).markup,
      html`${readinessCount(day.date, 'no', day.notReady)}${sets ? html` <span class="muted">${sets}</span>` : nothing}`,
      html`<pb-share-bar tone="passed" .value=${day.ready} .total=${day.ready + day.notReady}>${readinessCount(day.date, 'yes', day.ready)}</pb-share-bar>`,
    ],
  }
}

const widthsOf = (dates: readonly ComingUpDate[]) =>
  lineWidths(
    columns,
    dates.map((day) => [
      '',
      change(day).text,
      `${day.notReady} ${missing(day)}`,
      '',
    ]),
  )

/** What the arrangement of tiles needs to know about the dates. */
export function upcomingTile(dates: readonly ComingUpDate[]): Tile | undefined {
  return dates.length === 0
    ? undefined
    : {
        rows: Math.min(dates.length, shownRows),
        width: widthsOf(dates).reduce((sum, width) => sum + width),
        opens: dates.length > shownRows,
      }
}

/** The next dates on which a requirement starts or a waiver ends; all others open in place. */
export function upcomingDates(dates: readonly ComingUpDate[], open: OpenLists) {
  return html`<pb-widget id="coming-up" heading="Coming up" fill>
    <pb-data-table label="Coming up" hide-caption name="overview-upcoming" row-header-column="0"
      .columns=${fittedColumns(columns, widthsOf(dates))}
      .rows=${dates.slice(0, open.rowsOf(list)).map(row)}></pb-data-table>
    ${open.button(list, dates.length, 'dates')}
  </pb-widget>`
}
