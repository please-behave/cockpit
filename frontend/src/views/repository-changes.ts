import { html, nothing } from 'lit'
import type { RuleIdentity } from '../api/client'
import { reportDateMarkup } from '../components/pb-date'
import { keepTogether } from '../line-breaks'
import { scoped } from '../scope'
import { shownRows } from '../tile-layout'
import { countLabel } from './report-format'
import { ruleSetPath } from './router'

/** One change within the drawn days of a repository's history. */
export interface HistoryChange {
  date: string
  kind: 'state' | 'outcome' | 'stage' | 'monitoring'
  /** The Rule Set an outcome or a stage belongs to, linked before the text. */
  set?: RuleIdentity
  text: string
}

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

/** The five newest changes, newest first, folded; the table of the timeline holds every one. */
export function latestChanges(changes: readonly HistoryChange[]) {
  if (changes.length === 0) {
    return nothing
  }
  const newest = changes
    .toSorted(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind),
    )
    .slice(0, shownRows)
  return html`<details>
    <summary>Latest ${countLabel(newest.length, 'change', 'changes')}</summary>
    <ul id="latest-changes">${newest.map(
      (change) =>
        html`<li>${reportDateMarkup(change.date)}: ${changeText(change)}</li>`,
    )}</ul>
  </details>`
}
