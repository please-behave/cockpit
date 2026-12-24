import { html, nothing } from 'lit'
import type { Violation } from '../api/client'
import { utcDay } from '../charts'
import { ownerName, shortName } from '../components/pb-short-name'
import { counted } from '../line-breaks'
import { compareText } from '../repository-health'
import { scoped } from '../scope'
import { currentDay, dayOf } from '../time-zone'
import { repositoryPath } from './router'

const dayLength = 86_400_000

/** The calendar days from the start of a stretch to its end, or to today while it is open. */
export function stretchDays({ start, end }: Violation, now: Date) {
  const last = end === null ? currentDay(now) : dayOf(end)
  return Math.max(
    0,
    Math.round(
      (utcDay(last).getTime() - utcDay(dayOf(start)).getTime()) / dayLength,
    ),
  )
}

/** A stretch that began and ended on one day lasted less than a day, not none. */
export const dayLabel = (days: number) => (days === 0 ? '<1' : `${days}`)

function median(values: readonly number[]) {
  const sorted = values.toSorted((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  const upper = sorted[middle] ?? 0
  return sorted.length % 2 === 1
    ? upper
    : ((sorted[middle - 1] ?? 0) + upper) / 2
}

/** Repositories named with their number of stretches before the rest is only counted. */
const namedRepeats = 5

/** How long the ended stretches lasted; one that began before the history has no known length. */
function endedSentence(stretches: readonly Violation[], now: Date) {
  const ended = stretches.filter(({ end }) => end !== null)
  const known = ended.filter(({ history_start }) => !history_start)
  if (known.length === 0) {
    return `${ended.length} ended.`
  }
  const days = median(known.map((entry) => stretchDays(entry, now)))
  const length =
    days < 1 ? 'less than a day' : counted(days, days === 1 ? 'day' : 'days')
  return known.length === ended.length
    ? `${ended.length} ended, after a median of ${length}.`
    : `${ended.length} ended; the ${known.length} with a recorded start took a median of ${length}.`
}

/** The repositories that came back: those with several stretches, the most first. */
function repeats(stretches: readonly Violation[]) {
  const several = [...Map.groupBy(stretches, ({ repository }) => repository)]
    .map(([repository, entries]) => ({ repository, count: entries.length }))
    .filter(({ count }) => count > 1)
    .toSorted(
      (left, right) =>
        right.count - left.count ||
        compareText(left.repository, right.repository),
    )
  if (several.length === 0) {
    return nothing
  }
  const rest = several.length - namedRepeats
  return html` Several stretches: ${several.slice(0, namedRepeats).map(
    ({ repository, count }, index) =>
      html`${index > 0 ? ', ' : ''}<a data-route
        href=${scoped(repositoryPath(repository))}>${ownerName(repository)}/${shortName(repository)}</a> ${count}`,
  )}${rest > 0 ? ` and ${counted(rest, rest === 1 ? 'other repository' : 'other repositories')}` : ''}.`
}

/** How many stretches ended and after how many days, and which repositories have several. */
export function stretchSummary(
  stretches: readonly Violation[],
  oneRepository: boolean,
  now: Date,
) {
  return stretches.length === 0
    ? nothing
    : html`<p id="stretch-days">${endedSentence(stretches, now)}${oneRepository ? nothing : repeats(stretches)}</p>`
}
