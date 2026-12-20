import { html, nothing } from 'lit'
import type { RuleIdentity } from '../api/client'
import { reportDateMarkup } from '../components/pb-date'
import { keepTogether } from '../line-breaks'
import { scoped } from '../scope'
import { ruleSetPath } from './router'

/** One change within the drawn days of a repository's history. */
export interface HistoryChange {
  date: string
  kind: 'state' | 'outcome' | 'stage' | 'monitoring'
  /** The Rule Set an outcome or a stage belongs to, linked before the text. */
  set?: RuleIdentity
  text: string
}

const shown = 5
const kindOrder = ['state', 'outcome', 'stage', 'monitoring']

function changeText({ kind, set, text }: HistoryChange) {
  if (!set) {
    return text
  }
  const link = html`<a data-route href=${scoped(ruleSetPath(set))}>${set.id}</a>`
  return kind === 'stage'
    ? html`${link} · ${keepTogether(text)}`
    : html`${link}: ${text}`
}

/** The five newest changes, newest first, under the heading "Latest changes". */
export function latestChanges(changes: readonly HistoryChange[]) {
  const newest = changes
    .toSorted(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind),
    )
    .slice(0, shown)
  return html`<section class="part" id="latest-changes-part" aria-labelledby="latest-changes-heading">
    <h3 id="latest-changes-heading">Latest changes</h3>
    ${
      newest.length === 0
        ? html`<p class="muted" id="no-changes">Nothing changed in this period.</p>`
        : html`<ul id="latest-changes" aria-labelledby="latest-changes-heading">${newest.map(
            (change) =>
              html`<li>${reportDateMarkup(change.date)}: ${changeText(change)}</li>`,
          )}</ul>`
    }
    ${
      changes.length > shown
        ? html`<p id="more-changes">All changes are in the table under the timeline.</p>`
        : nothing
    }</section>`
}
