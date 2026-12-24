/** The periods of a history in days, ending today; the first is the default. */
export const periods = [30, 90, 400] as const
export type PeriodDays = (typeof periods)[number]
export const defaultPeriod: PeriodDays = 30
export const longestPeriod: PeriodDays = 400

const dayLength = 86_400_000

/** The period an address names; an invalid or absent value is the default. */
export function periodOf(value: string | null | undefined): PeriodDays {
  return periods.find((days) => String(days) === value) ?? defaultPeriod
}

/** The calendar dates of a period, both included. */
export function periodRange(
  days: PeriodDays,
  today: string,
): { from: string; to: string } {
  const from = new Date(Date.parse(today) - (days - 1) * dayLength)
  return { from: from.toISOString().slice(0, 10), to: today }
}

/** The shortest period that reaches back to the given day, or the longest one. */
export function coveringPeriod(from: string, today: string): PeriodDays {
  return (
    periods.find((days) => periodRange(days, today).from <= from) ??
    longestPeriod
  )
}
