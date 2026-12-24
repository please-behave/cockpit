import { html, nothing } from 'lit'
import { type ComingUpDate, changeKind } from '../coming-up'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { dateMarkup } from '../components/pb-date'
import '../components/pb-share-bar'
import '../components/pb-widget'
import { counted, versionedMarkup } from '../line-breaks'
import type { OpenLists } from '../open-lists'
import { scoped } from '../scope'
import { repositoryLink } from './overview-changes'
import { repositoryListPath, ruleSetPath } from './router'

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

/** The Rule Sets the repositories that are not ready will not meet, unless the row names them already. */
function missing({ notReady, unmet, waivers, starting }: ComingUpDate) {
  const named = new Set(waivers.flatMap((waiver) => waiver.sets))
  const [only, ...others] = starting
  if (only && others.length === 0 && waivers.length === 0) {
    named.add(only.set.id)
  }
  if (unmet.every(({ id }) => named.has(id))) {
    return ''
  }
  const sets = unmet
    .slice(0, unmetSets)
    .map(({ id, count }) => (notReady === 1 ? id : `${id} (${count})`))
    .join(', ')
  return `${sets}${rest(unmet, unmetSets)}`
}

/** The Rule Sets whose requirement starts, linked, where the ledger names them. */
function startingSets({ starting }: ComingUpDate) {
  if (starting.length === 0) {
    return nothing
  }
  return html`: ${starting
    .slice(0, unmetSets)
    .map(
      ({ set, version }, index) =>
        html`${index > 0 ? ', ' : ''}<a data-route href=${scoped(ruleSetPath(set))}>${versionedMarkup(set.id, version)}</a>`,
    )}${rest(starting, unmetSets)}`
}

/** What happens on a date, with the repositories whose waiver ends, each with its waived Rule Sets. */
function change(day: ComingUpDate) {
  const shown = day.waivers.slice(0, waiverRepositories)
  const more = rest(day.waivers, waiverRepositories)
  if (shown.length === 0) {
    return html`${changeKind(day)}${startingSets(day)}`
  }
  const start = day.requirementStarts
    ? html`Requirement starts${startingSets(day)} and waiver ends`
    : 'Waiver ends'
  return html`${start} for ${shown.map(
    ({ repository, sets }, index) =>
      html`${index > 0 ? ', ' : nothing}${repositoryLink(repository)} (${sets.join(', ')})`,
  )}${more}`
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
      change(day),
      html`${readinessCount(day.date, 'no', day.notReady)}${sets ? html` <span class="muted">${sets}</span>` : nothing}`,
      html`<pb-share-bar tone="passed" .value=${day.ready} .total=${day.ready + day.notReady}>${readinessCount(day.date, 'yes', day.ready)}</pb-share-bar>`,
    ],
  }
}

/**
 * The next dates on which a requirement starts or a waiver ends; all others open in place. The tile always
 * takes the full width, because its rows name repositories and Rule Sets. `partial` says that the changes
 * behind the next one of each repository could not be read.
 */
export function upcomingDates(
  dates: readonly ComingUpDate[],
  open: OpenLists,
  partial: boolean,
) {
  return html`<pb-widget id="coming-up" heading="Coming up">
    <pb-data-table label="Coming up" hide-caption name="overview-upcoming" row-header-column="0"
      .columns=${columns}
      .rows=${dates.slice(0, open.rowsOf(list, dates.length)).map(row)}></pb-data-table>
    ${open.button(list, dates.length, 'dates')}
    ${partial ? html`<p class="muted">Only the next change of each repository: the later ones could not be read.</p>` : nothing}
  </pb-widget>`
}
