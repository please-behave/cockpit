import { afterEach, expect, test, vi } from 'vitest'
import { relativeTime } from '../relative-time'
import { RelativeTime } from './pb-relative-time'
import { describeTime } from './pb-time'
import type { Tooltip } from './pb-tooltip'

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
})

const now = new Date('2026-11-22T12:00:00Z')
const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000)

// @verifies REQ-0019.
test.each([
  [0, 'just now'],
  [59, 'just now'],
  [-30, 'just now'],
  [60, '1\u00a0minute\u00a0ago'],
  [300, '5\u00a0minutes\u00a0ago'],
  [3599, '59\u00a0minutes\u00a0ago'],
  [3600, '1\u00a0hour\u00a0ago'],
  [3 * 3600, '3\u00a0hours\u00a0ago'],
  [86_400, '1\u00a0day\u00a0ago'],
  [2 * 86_400, '2\u00a0days\u00a0ago'],
])('describes %i seconds as %s', (seconds, expected) => {
  expect(relativeTime(ago(seconds), now)).toBe(expected)
})

test('keeps the text current without new data and stops when removed', async () => {
  vi.useFakeTimers({ now: new Date('2026-11-22T12:00:30Z') })
  const element = new RelativeTime()
  element.value = '2026-11-22T12:00:00Z'
  document.body.append(element)
  await element.updateComplete
  const read = () => element.shadowRoot!.querySelector('time')!
  expect(read().textContent).toBe('just now')
  expect(read().dateTime).toBe('2026-11-22T12:00:00Z')
  expect(read().hasAttribute('title')).toBe(false)
  const tooltip = element.shadowRoot!.querySelector<Tooltip>('pb-tooltip')!
  expect(tooltip.description).toBe(
    describeTime(new Date(element.value), element.value),
  )
  expect(tooltip.description).toContain('2026-11-22T12:00:00.000Z (UTC)')
  expect(tooltip.hint).toBe(false)

  await vi.advanceTimersByTimeAsync(60_000)
  expect(read().textContent).toBe('1\u00a0minute\u00a0ago')

  element.remove()
  expect(vi.getTimerCount()).toBe(0)
})

test('shows an unparseable value as plain text', async () => {
  const element = new RelativeTime()
  element.value = 'later'
  document.body.append(element)
  await element.updateComplete
  expect(element.shadowRoot!.querySelector('time')).toBeNull()
  expect(element.shadowRoot!.textContent).toBe('later')
})
