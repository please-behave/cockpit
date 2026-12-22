import { now } from './clock.mjs'

const dayLength = 86_400_000

const fullDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'long',
  timeZone: 'UTC',
})

/** The calendar date of a day relative to the current UTC day, as `pb-date` shows it: in full on one line. */
export function fullDateIn(days) {
  const today = new Date(now).setUTCHours(0, 0, 0, 0)
  return fullDate.format(today + days * dayLength).replaceAll(' ', ' ')
}

/** As `fullDateIn`, with ordinary spaces, for text in which white space is collapsed. */
export function collapsedDateIn(days) {
  return fullDateIn(days).replaceAll(' ', ' ')
}
