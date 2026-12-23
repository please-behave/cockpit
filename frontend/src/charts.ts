import { scaleLinear, scaleUtc } from 'd3-scale'
import { stack } from 'd3-shape'

/** The status or palette token a chart mark is drawn in. */
export type ChartTone =
  | 'passed'
  | 'failed'
  | 'error'
  | 'warning'
  | 'not-run'
  | 'allowed'
  | 'neutral'
  | 'rule-set'
  | 'muted'

const dayLength = 86_400_000

const calendarDate = /^\d{4}-\d{2}-\d{2}$/u

/** The place of a calendar date on an axis of equally long days, or an error for anything but a valid date. */
export function utcDay(value: string): Date {
  const day = new Date(`${value}T00:00:00Z`)
  if (!(calendarDate.test(value) && day.toISOString().startsWith(value))) {
    throw new RangeError(`Not a calendar date: ${value}`)
  }
  return day
}

function calendarDateOf(day: Date): string {
  return day.toISOString().slice(0, 10)
}

export function nextDay(value: string): string {
  return calendarDateOf(new Date(utcDay(value).getTime() + dayLength))
}

/** Every calendar date from start to end, both included. */
export function periodDays(start: string, end: string): string[] {
  const days: string[] = []
  for (
    let day = utcDay(start).getTime();
    day <= utcDay(end).getTime();
    day += dayLength
  ) {
    days.push(calendarDateOf(new Date(day)))
  }
  return days
}

/** A time scale over calendar days from start to end. */
export function dayScale(start: string, end: string, range: [number, number]) {
  return scaleUtc()
    .domain([utcDay(start), utcDay(end)])
    .range(range)
}

export interface DayTick {
  day: string
  label: string
}

const monthDay = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

/**
 * Up to about `count` ticks on whole days. A tick names its month when it is the first tick or
 * the month differs from the previous tick's, so a period over a month boundary reads "Nov 29, Dec 6, 13".
 */
export function dayTicks(start: string, end: string, count: number): DayTick[] {
  const span = Math.round(
    (utcDay(end).getTime() - utcDay(start).getTime()) / dayLength,
  )
  const ticks = scaleUtc()
    .domain([utcDay(start), utcDay(end)])
    .ticks(Math.max(1, Math.min(count, span)))
    .filter((tick) => tick.getTime() % dayLength === 0)
  return ticks.map((tick, index) => {
    const previous = ticks[index - 1]
    const named = previous?.getUTCMonth() !== tick.getUTCMonth()
    return {
      day: calendarDateOf(tick),
      label: named ? monthDay.format(tick) : String(tick.getUTCDate()),
    }
  })
}

/** A value scale from zero with rounded ends, which still spans a range when every value is zero. */
export function valueScale(maximum: number, range: [number, number]) {
  return scaleLinear()
    .domain([0, Math.max(maximum, 1)])
    .nice()
    .range(range)
}

/**
 * Tells series of a similar tone apart, also in greyscale, print and forced colors: a stroke pattern
 * on a line, a fill pattern on an area. `forced-stripes` fills an area only in forced colors, where
 * tones no longer tell apart, and leaves it solid otherwise.
 */
export type ChartPattern = 'hatched' | 'dotted' | 'forced-stripes'

export interface Series {
  key: string
  label: string
  tone: ChartTone
  /** Solid without one. */
  pattern?: ChartPattern
  /** In the table only, neither in the drawing nor in the legend. */
  tableOnly?: boolean
  /** One value per day of the chart; `null` on a day without a value, which a line leaves open. */
  values: readonly (number | null)[]
}

/** The lower and upper bound of each series on each day when the series are stacked in order. */
export function stackSeries(
  series: readonly Series[],
  dayCount: number,
): [number, number][][] {
  const rows = Array.from({ length: dayCount }, (_, day) => day)
  return stack<number, number>()
    .keys(series.map((_, index) => index))
    .value((day, index) => series[index]?.values[day] ?? 0)(rows)
    .map((layer) => layer.map(([lower, upper]) => [lower, upper]))
}

/** A day on which something happened, such as a requirement starting. */
export interface DayMark {
  date: string
  label: string
}

/** Labels of the same day joined under one mark, in day order. */
export function groupMarks(marks: readonly DayMark[]) {
  const days = new Map<string, Set<string>>()
  for (const { date, label } of marks) {
    days.set(date, (days.get(date) ?? new Set()).add(label))
  }
  return [...days]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, labels]) => ({ date, labels: [...labels] }))
}

/**
 * Centres for labels wanted at ascending positions, inside 0 to `width` and `gap` apart. Labels that
 * do not fit one row take turns on several.
 */
export function spreadLabels(
  labels: readonly { at: number; width: number }[],
  width: number,
  gap: number,
): { at: number; row: number }[] {
  const total = labels.reduce((sum, label) => sum + label.width + gap, 0)
  const rows = Math.max(1, Math.ceil(total / width))
  const placed = labels.map((label, index) => ({
    at: label.at,
    row: index % rows,
    half: label.width / 2,
  }))
  for (let row = 0; row < rows; row += 1) {
    const line = placed.filter((label) => label.row === row)
    let edge = 0
    for (const label of line) {
      label.at = Math.max(label.at, edge + label.half)
      edge = label.at + label.half + gap
    }
    let limit = width
    for (const label of line.toReversed()) {
      label.at = Math.min(label.at, limit - label.half)
      limit = label.at - label.half - gap
    }
  }
  return placed.map(({ at, row }) => ({ at, row }))
}

export interface Interval {
  /** First day the state held. */
  start: string
  /** First day the state no longer held; absent while the interval is open. */
  end?: string
  state: string
  tone: ChartTone
  /** A change expected from a date alone and not yet recorded (why:DEC-0072). */
  forecast?: boolean
  /** Said after the first day in the table, such as that the state may have begun earlier. */
  startNote?: string
  /** Said after the end in the table, such as what followed. */
  endNote?: string
  /** The legend entry of the segment, where several states share one, such as "Not met". */
  legend?: string
}

export interface ClippedInterval {
  start: string
  /** Exclusive end within the period: the day after the period for an open interval. */
  end: string
  open: boolean
}

/** The part of an interval inside a period of whole days, or undefined when they do not overlap. */
export function clipInterval(
  interval: Interval,
  periodStart: string,
  periodEnd: string,
): ClippedInterval | undefined {
  const limit = nextDay(periodEnd)
  const start = interval.start < periodStart ? periodStart : interval.start
  const end =
    interval.end === undefined || interval.end > limit ? limit : interval.end
  if (start >= end) {
    return undefined
  }
  return { start, end, open: interval.end === undefined }
}

export interface RankedItem {
  key: string
  label: string
  href?: string
  value: number
  /** The page behind the number, such as the list of what it counts. */
  valueHref?: string
  /** What the number is made of, in a column of its own. */
  note?: string
  /** Only for a bar that carries an outcome; the other bars share the neutral token. */
  tone?: ChartTone
}

/** Items by value in descending order, ties by label. */
export function rankItems(items: readonly RankedItem[]): RankedItem[] {
  return [...items].sort(
    (left, right) =>
      right.value - left.value || left.label.localeCompare(right.label),
  )
}

const numberFormat = new Intl.NumberFormat('en')

export function formatValue(value: number): string {
  return numberFormat.format(value)
}

/** Shares of table columns in percent that add up to 100: the first column takes `first`. */
export function columnShares(first: number, others: number): number[] {
  const share = Math.floor((100 - first) / others)
  const shares = Array.from({ length: others }, () => share)
  return [first + (100 - first - share * others), ...shares]
}
