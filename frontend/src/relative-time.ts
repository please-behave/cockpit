import { counted } from './line-breaks'

/** The time from then to now in whole units, as an age ("3 days ago") or a duration ("3 days"). */
export function relativeTime(then: Date, now: Date, duration = false): string {
  const seconds = Math.max(
    0,
    Math.floor((now.getTime() - then.getTime()) / 1000),
  )
  const units = [
    [86_400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ] as const
  for (const [size, unit] of units) {
    if (seconds >= size) {
      const count = Math.floor(seconds / size)
      return `${counted(count, `${unit}${count === 1 ? '' : 's'}${duration ? '' : ' ago'}`)}`
    }
  }
  return duration ? 'less than a minute' : 'just now'
}
