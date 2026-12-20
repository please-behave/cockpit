import { utcDay } from '../charts'

/** Calendar dates in UTC, both included. */
export interface Period {
  from: string
  to: string
}

const maxPeriodDays = 400
const dayLength = 86_400_000

export function calendarDate(day: Date): string {
  return day.toISOString().slice(0, 10)
}

export function todayUtc(now = new Date()): string {
  return calendarDate(now)
}

function isDate(value: string) {
  try {
    utcDay(value)
    return true
  } catch {
    return false
  }
}

function periodLength({ from, to }: Period): number {
  return (
    Math.round((utcDay(to).getTime() - utcDay(from).getTime()) / dayLength) + 1
  )
}

/** Why the ledger would reject a period, or undefined for a valid one. */
export function periodProblem(
  period: Period,
  today: string,
): { field: 'from' | 'to'; message: string } | undefined {
  if (!isDate(period.from)) {
    return { field: 'from', message: 'Enter the first day of the period.' }
  }
  if (!isDate(period.to)) {
    return { field: 'to', message: 'Enter the last day of the period.' }
  }
  if (period.to > today) {
    return { field: 'to', message: 'The period cannot end after today.' }
  }
  if (period.from > period.to) {
    return {
      field: 'from',
      message: 'The period cannot start after its last day.',
    }
  }
  if (periodLength(period) > maxPeriodDays) {
    return {
      field: 'from',
      message: `The period can have at most ${maxPeriodDays} days.`,
    }
  }
  return undefined
}
