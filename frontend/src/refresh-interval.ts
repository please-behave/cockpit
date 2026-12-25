import { counted } from './line-breaks'

const storageKey = 'cockpit-refresh-interval'

/** Tells the open page about a new choice, with the interval as its detail. */
export const intervalChange = 'refresh-interval-change'

/** Milliseconds between two automatic refreshes; 0 means that a view reads on request only. */
export const refreshIntervals = [
  10_000, 30_000, 60_000, 120_000, 300_000, 0,
] as const
export const defaultRefreshInterval = 300_000

export function refreshIntervalLabel(interval: number): string {
  if (interval === 0) {
    return 'Off'
  }
  const seconds = interval / 1000
  if (seconds < 60) {
    return counted(seconds, 'seconds')
  }
  const minutes = seconds / 60
  return counted(minutes, minutes === 1 ? 'minute' : 'minutes')
}

export function isRefreshInterval(value: unknown): value is number {
  return refreshIntervals.some((interval) => interval === value)
}

/** The interval the viewer chose for all views, or the default when it is missing or storage fails. */
export function storedRefreshInterval(): number {
  try {
    const value = window.localStorage.getItem(storageKey)
    return (
      refreshIntervals.find((interval) => String(interval) === value) ??
      defaultRefreshInterval
    )
  } catch {
    return defaultRefreshInterval
  }
}

export function storeRefreshInterval(interval: number) {
  try {
    window.localStorage.setItem(storageKey, String(interval))
  } catch {
    // The choice then applies to this view only.
  }
  window.dispatchEvent(
    new CustomEvent<number>(intervalChange, { detail: interval }),
  )
}
