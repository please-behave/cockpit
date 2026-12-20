import { utcDay } from '../charts'
import { calendarDate } from './calendar-period'

const noBreakSpace = ' '

const fullDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'long',
  timeZone: 'UTC',
})

/** A report date as text, in full on one line, for headings and statements (why: interface principle "Report dates"). */
export function reportDateText(value: string): string {
  return fullDate.format(utcDay(value)).replaceAll(' ', noBreakSpace)
}

/** The UTC calendar date of a timestamp (why:DEC-0027). */
export function dayOf(timestamp: string): string {
  return calendarDate(new Date(timestamp))
}

/** The length of an interval up to its end, or up to now while it is open. */
export function durationOf(
  start: string,
  end: string | null,
  now: Date,
): number {
  return Math.max(
    0,
    (end === null ? now.getTime() : Date.parse(end)) - Date.parse(start),
  )
}

export function countLabel(value: number, singular: string, plural: string) {
  return `${new Intl.NumberFormat('en').format(value)}${noBreakSpace}${value === 1 ? singular : plural}`
}

const shareFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })

/** A share between 0 and 1 as a percentage with at most one decimal. */
export function percent(share: number): string {
  return `${shareFormat.format(share * 100)}%`
}

/** A share as the number of percent that a chart plots, with one decimal. */
export function percentValue(share: number): number {
  return Math.round(share * 1000) / 10
}

/** The most bars of a ranking a chart draws; its table and the export hold every entry the ledger returned. */
export const rankingLimit = 25
