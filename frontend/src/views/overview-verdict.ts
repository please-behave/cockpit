import { html, nothing } from 'lit'
import { hintWindowDays } from '../repository-health'
import { distanceOf } from '../components/pb-date'
import '../components/pb-relative-time'
import { counted } from '../line-breaks'
import {
  type CountedState,
  countedStates,
  repositoryState,
} from '../repository-state'
import type { RepositoryOverviewEntry } from '../api/client'
import { scoped } from '../scope'
import { repositoryListPath } from './router'

export type Counts = Record<CountedState, number>

const are = (count: number) => (count === 1 ? 'is' : 'are')

/** A count bound to the word after it, so that a line never breaks between them. */
const bound = (count: number, word: string) => `${count}\u00a0${word}`

const repositories = (count: number) =>
  counted(count, count === 1 ? 'repository' : 'repositories')

/**
 * One sentence from the three counts, a part with zero left out. `oldest` is since when the repository
 * that is to fix the longest has been so.
 */
export function verdict(counts: Counts, ignored: number, oldest?: string) {
  const total = countedStates.reduce((sum, state) => sum + counts[state], 0)
  const { 'to-fix': toFix, 'not-checked': notChecked } = counts
  const inOrder = counts['in-order']
  if (total === 0) {
    return html`All ${repositories(ignored)} of this scope ${are(ignored)} ignored and not counted.`
  }
  if (inOrder === total) {
    return html`All ${repositories(total)} ${are(total)} in order.`
  }
  const rest = inOrder > 0 ? `; ${bound(inOrder, are(inOrder))} in order.` : '.'
  if (toFix === 0) {
    return html`${bound(notChecked, 'of')} ${repositories(total)} ${are(notChecked)} not checked${rest}`
  }
  const age = oldest
    ? html`, the oldest for <pb-relative-time duration .value=${oldest}></pb-relative-time>`
    : nothing
  const unchecked =
    notChecked > 0
      ? `${oldest ? ',' : ''} and ${bound(notChecked, are(notChecked))} not checked`
      : ''
  return html`${bound(toFix, 'of')} ${repositories(total)} ${are(toFix)} to fix${age}${unchecked}${rest}`
}

/** The sentence the verdict gains from waivers that end soon for repositories that are not ready, by their dates. */
export function waiverClause([first, ...later]: readonly string[]) {
  if (first === undefined) {
    return nothing
  }
  const href = scoped(repositoryListPath({ due: first, ready: 'no' }))
  const distance = distanceOf(first).replaceAll(' ', '\u00a0')
  if (later.length === 0) {
    return html` <a data-route href=${href}>${counted(1, 'waiver')}</a> ends ${distance} and its repository is not ready.`
  }
  return html` ${repositories(later.length + 1)} are not ready for a waiver that ends within ${counted(hintWindowDays, 'days')}, <a data-route href=${href}>the first ${distance}</a>.`
}

/** The muted link to the repositories of which no policy requires anything. */
export function nothingRequiredLine(count: number) {
  return count === 0
    ? nothing
    : html`<a id="nothing-required" class="muted" data-route href=${scoped(repositoryListPath({ required: 'none' }))}>${bound(count, 'with nothing required')}</a>`
}

/** The muted link to the repositories that the numbers leave out, and how many of them the exemption keeps from being to fix. */
export function ignoredLine(entries: readonly RepositoryOverviewEntry[]) {
  const ignored = entries.filter(({ monitoring }) => monitoring === 'ignored')
  if (ignored.length === 0) {
    return nothing
  }
  const excused = ignored.filter(
    (entry) =>
      repositoryState({ ...entry, monitoring: 'full' })?.state === 'to-fix',
  ).length
  return html`<span id="ignored" class="muted"><a class="muted" data-route href=${scoped(repositoryListPath({ s: ['exempt'] }))}>${bound(ignored.length, 'ignored')}</a>${
    excused > 0 ? `, ${bound(excused, 'of them')} would be to fix` : nothing
  }</span>`
}
