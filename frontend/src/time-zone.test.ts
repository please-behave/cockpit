import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { respond } from '../../tools/preview/fixtures.mjs'
import { isComingUp } from './coming-up'
import { distanceOf, reportDateText } from './components/pb-date'
import { periodRange } from './period'
import { currentDay, dayOf, readTimeZone, timeZone } from './time-zone'
import { periodQuery } from './views/overview-trend'

const signal = () => new AbortController().signal
let access: () => Response

const stated = (zone?: string) => () =>
  Response.json({ eligible: true, ...(zone ? { time_zone: zone } : {}) })

async function useZone(zone?: string) {
  access = stated(zone)
  await readTimeZone(signal())
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input === '/v1/viewer/access') {
        return access()
      }
      const { status, body } = respond(input)!
      return Response.json(body, { status })
    }),
  )
  vi.useFakeTimers({ toFake: ['Date'] })
})

afterEach(async () => {
  await useZone()
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

// @verifies REQ-0084. The hours around midnight in zones ahead of and behind UTC.
test.each([
  ['Europe/Berlin', '2026-12-20T22:59:59Z', '2026-12-20'],
  ['Europe/Berlin', '2026-12-20T23:00:00Z', '2026-12-21'],
  ['Pacific/Auckland', '2026-12-20T10:59:59Z', '2026-12-20'],
  ['Pacific/Auckland', '2026-12-20T11:00:00Z', '2026-12-21'],
  ['America/New_York', '2026-12-21T04:59:59Z', '2026-12-20'],
  ['America/New_York', '2026-12-21T05:00:00Z', '2026-12-21'],
  [undefined, '2026-12-20T23:59:59.999Z', '2026-12-20'],
  [undefined, '2026-12-21T00:00:00Z', '2026-12-21'],
])('in %s the instant %s is on %s', async (zone, instant, day) => {
  await useZone(zone)
  expect(dayOf(instant)).toBe(day)
  vi.setSystemTime(new Date(instant))
  expect(currentDay()).toBe(day)
})

// @verifies REQ-0084. A day has 23 or 25 hours when daylight saving time changes.
test.each([
  ['Europe/Berlin', '2026-03-29', '2026-03-28T23:00:00Z', 23],
  ['Europe/Berlin', '2026-10-25', '2026-10-24T22:00:00Z', 25],
  ['America/New_York', '2026-03-08', '2026-03-08T05:00:00Z', 23],
  ['America/New_York', '2026-11-01', '2026-11-01T04:00:00Z', 25],
])(
  'in %s the day %s starts at %s and has %i hours',
  async (zone, day, start, hours) => {
    await useZone(zone)
    const first = Date.parse(start)
    const end = first + hours * 3_600_000
    const at = (instant: number) => dayOf(new Date(instant).toISOString())
    expect(at(first - 1)).not.toBe(day)
    expect(at(first)).toBe(day)
    expect(at(end - 1)).toBe(day)
    expect(at(end)).not.toBe(day)
  },
)

// @verifies REQ-0084. The zone of the browser never changes a day.
test.each(['America/Los_Angeles', 'Asia/Tokyo', 'UTC'])(
  'counts the days of the ledger in a browser in %s',
  async (browser) => {
    vi.stubEnv('TZ', browser)
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(browser)
    await useZone('Europe/Berlin')
    vi.setSystemTime(new Date('2026-12-20T23:30:00Z'))
    expect(currentDay()).toBe('2026-12-21')
    expect(distanceOf('2026-12-21')).toBe('today')
    expect(reportDateText('2026-12-21')).toContain('21')
  },
)

// @verifies REQ-0084. Periods, hints and days taken from timestamps follow the zone.
test('ends periods, hints and distances on the day of the ledger', async () => {
  await useZone('America/New_York')
  vi.setSystemTime(new Date('2026-12-21T03:00:00Z'))
  expect(periodQuery('all=true', 30)).toMatchObject({
    from: '2026-11-21',
    to: '2026-12-20',
  })
  expect(periodRange(30, currentDay()).to).toBe('2026-12-20')
  expect(distanceOf('2026-12-21')).toBe('tomorrow')
  expect(isComingUp('2026-12-20', new Date())).toBe(true)
  expect(isComingUp('2026-12-19', new Date())).toBe(false)
})

// @verifies REQ-0084. A period over a change of daylight saving time holds each day once.
test('keeps the length of a period over a change of daylight saving time', async () => {
  await useZone('Europe/Berlin')
  vi.setSystemTime(new Date('2026-10-25T22:30:00Z'))
  expect(periodRange(30, currentDay())).toEqual({
    from: '2026-09-26',
    to: '2026-10-25',
  })
})

// @verifies REQ-0084.
test('counts days in UTC when the ledger states no zone', async () => {
  await useZone('Europe/Berlin')
  await useZone()
  expect(timeZone()).toBe('UTC')
})

const rootOf = (name: string) =>
  document.querySelector('pb-app')?.shadowRoot?.querySelector<HTMLElement>(name)
    ?.shadowRoot

// @verifies REQ-0084.
test('knows no zone after the read named an unknown one until it is read again', async () => {
  access = stated('Mars/Olympus')
  await expect(readTimeZone(signal())).rejects.toThrow(RangeError)
  expect(timeZone()).toBeUndefined()
  access = stated('Europe/Berlin')
  await readTimeZone(signal())
  expect(timeZone()).toBe('Europe/Berlin')
})

// @verifies REQ-0084. A failed read of the zone is an error with a retry, never a day of an assumed zone.
test('shows an error with a retry when the read fails', async () => {
  access = () => new Response(null, { status: 503 })
  vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
  window.history.replaceState(null, '', '/statement?org=acme&mine=0')
  await import('./main')
  const retry = await vi.waitFor(() => {
    const button = rootOf('pb-statement')
      ?.querySelector('pb-error-state')
      ?.shadowRoot?.querySelector('button')
    expect(button).toBeTruthy()
    return button!
  })
  expect(timeZone()).toBeUndefined()
  expect(rootOf('pb-statement')!.querySelector('#verdict')).toBeNull()
  access = stated('Europe/Berlin')
  retry.click()
  await vi.waitFor(() =>
    expect(
      rootOf('pb-statement')?.querySelector('#verdict')?.textContent,
    ).toContain('time zone Europe/Berlin'),
  )
})
