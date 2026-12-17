import { html, nothing } from 'lit'
import type { PolicyOutcome, PointInTimeReport } from '../api/client'
import { utcDay } from '../charts'
import { reportDateMarkup } from '../components/pb-date'
import { outcomeLabels } from './policy-source'
import { calendarDate, type Period } from './report-request'

const noBreakSpace = ' '
const hour = 3_600_000
const day = 24 * hour

const fullDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'long',
  timeZone: 'UTC',
})

/** A report date as text, in full on one line, for headings and statements (why: interface principle "Report dates"). */
export function reportDateText(value: string): string {
  return fullDate.format(utcDay(value)).replaceAll(' ', noBreakSpace)
}

export function periodMarkup({ from, to }: Period) {
  return html`${reportDateMarkup(from)} to ${reportDateMarkup(to)}`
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

function counted(value: number, unit: string) {
  return `${value}${noBreakSpace}${unit}${value === 1 ? '' : 's'}`
}

export function formatDuration(milliseconds: number): string {
  if (milliseconds < hour) {
    return `under${noBreakSpace}1${noBreakSpace}hour`
  }
  if (milliseconds < 2 * day) {
    return counted(Math.floor(milliseconds / hour), 'hour')
  }
  return counted(Math.floor(milliseconds / day), 'day')
}

export function countLabel(value: number, singular: string, plural: string) {
  return `${new Intl.NumberFormat('en').format(value)}${noBreakSpace}${value === 1 ? singular : plural}`
}

export const reportOutcomeLabels: Record<
  PolicyOutcome | 'not_required',
  string
> = { ...outcomeLabels, not_required: 'Not required' }

export const verdictLabels: Record<
  NonNullable<NonNullable<PointInTimeReport['status']>['verdict']>,
  string
> = { PASS: 'Pass', FAIL: 'Fail', ERROR: 'Error' }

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

/** States what the ledger left out of a ranking and what the chart leaves out of the entries. */
export function rankingNote(
  ranking: { total: number; entries: readonly unknown[] },
  noun: [string, string],
) {
  const entries = ranking.entries.length
  const notes: string[] = []
  if (entries < ranking.total) {
    notes.push(
      `The ledger ranks ${countLabel(ranking.total, ...noun)} and returns the first ${entries}.`,
    )
  }
  if (entries > rankingLimit) {
    notes.push(`The chart shows the first ${rankingLimit}.`)
  }
  return notes.length > 0
    ? html`<p class="limit" role="note">${notes.join(' ')} The table and the JSON export hold all returned entries.</p>`
    : nothing
}
