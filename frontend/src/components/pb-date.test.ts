import { afterEach, expect, test, vi } from 'vitest'
import { CalendarDate } from './pb-date'
import type { Tooltip } from './pb-tooltip'

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
})

const now = new Date('2026-12-16T23:59:59Z')

async function show(value: string) {
  const date = new CalendarDate()
  date.value = value
  document.body.append(date)
  await date.updateComplete
  return date
}

const shown = async (value: string) =>
  (await show(value)).shadowRoot!.querySelector('time')?.textContent

const distance = async (value: string) =>
  (await show(value)).shadowRoot!.querySelector<Tooltip>('pb-tooltip')!
    .description

const fullDate = (year: number, month: number, day: number) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: 'long',
    timeZone: 'UTC',
  })
    .format(Date.UTC(year, month - 1, day))
    .replaceAll(' ', '\u00a0')

// @verifies REQ-0015. A date is compared by its UTC day: today, in the past and in the future.
test.each([
  ['2026-12-16', 'today'],
  ['2026-12-17', 'tomorrow'],
  ['2026-12-15', 'yesterday'],
  ['2026-12-18', 'in 2 days'],
  ['2027-01-01', 'in 16 days'],
  ['2026-12-01', '15 days ago'],
  ['2027-12-16', 'in 365 days'],
])('shows the distance of %s in the popup as %s', async (value, expected) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  expect(await distance(value)).toBe(expected)
})

// @verifies REQ-0015. The visible value is the full date in the viewer's locale, on one line.
test('shows the full date in the viewer’s locale without a distance from today', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  expect(await shown('2027-01-01')).toBe(fullDate(2027, 1, 1))
  expect(await shown('2027-01-01')).not.toContain(' ')
})

// @verifies REQ-0015.
test('compares the UTC day whatever the time of day', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-16T00:00:00Z'))
  expect(await distance('2026-12-17')).toBe('tomorrow')
  vi.setSystemTime(new Date('2026-12-17T00:00:00Z'))
  expect(await distance('2026-12-16')).toBe('yesterday')
})

test.each(['', 'soon', '2027-1-1', '2027-02-30', '2027-01-01T00:00:00Z'])(
  'shows %j as text because it is no calendar date',
  async (value) => {
    const date = await show(value)
    expect(date.shadowRoot!.textContent).toContain(value)
    expect(date.shadowRoot!.querySelector('time')).toBeNull()
    expect(date.shadowRoot!.querySelector('pb-tooltip')).toBeNull()
  },
)

// @verifies REQ-0015. The distance in the popup stays current.
test('keeps the distance from today current', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(now)
  const date = await show('2027-01-01')
  const time = date.shadowRoot!.querySelector('time')!
  expect(time.dateTime).toBe('2027-01-01')
  const tooltip = () => date.shadowRoot!.querySelector<Tooltip>('pb-tooltip')!
  expect(tooltip().description).toBe('in 16 days')

  vi.setSystemTime(new Date('2026-12-17T00:00:30Z'))
  await vi.advanceTimersByTimeAsync(30_000)
  await date.updateComplete
  expect(tooltip().description).toBe('in 15 days')
})

// @verifies REQ-0051. Reports and chart tables compare days with each other: no distance from today.
test('shows a plain date in full without a popup', async () => {
  const date = new CalendarDate()
  date.value = '2027-01-01'
  date.plain = true
  document.body.append(date)
  await date.updateComplete
  expect(date.shadowRoot!.querySelector('time')!.textContent).toBe(
    fullDate(2027, 1, 1),
  )
  expect(date.shadowRoot!.querySelector('pb-tooltip')).toBeNull()
})
