import { read } from './api/client'

interface ViewerAccess {
  /** The IANA name of the zone; a ledger before 3.2.0 does not state it and counts days in UTC. */
  time_zone?: string
}

const dayFormat = (name: string) =>
  new Intl.DateTimeFormat('en', {
    timeZone: name,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })

const undated = 'UTC'
let zone = { name: undated, format: dayFormat(undated) }
let missing = false

/** The time zone of every calendar day (why:DEC-0027); absent after a failed read. */
export const timeZone = () => (missing ? undefined : zone.name)

/** Reads the time zone of the ledger, which holds until the page loads again. */
export async function readTimeZone(signal: AbortSignal): Promise<void> {
  missing = true
  const { time_zone: name = undated } = await read<ViewerAccess>(
    '/v1/viewer/access',
    signal,
  )
  zone = { name, format: dayFormat(name) }
  missing = false
}

/** The calendar day of an instant, as YYYY-MM-DD. */
function dayAt(instant: Date): string {
  const { year, month, day } = Object.fromEntries(
    zone.format.formatToParts(instant).map(({ type, value }) => [type, value]),
  )
  return `${year}-${month}-${day}`
}

/** The calendar day of a timestamp. */
export const dayOf = (timestamp: string) => dayAt(new Date(timestamp))

/** The calendar day of now. */
export const currentDay = (now = new Date()) => dayAt(now)
