import { afterEach, expect, test, vi } from 'vitest'
import {
  defaultRefreshInterval,
  refreshIntervalLabel,
  refreshIntervals,
  storedRefreshInterval,
  storeRefreshInterval,
} from './refresh-interval'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

// @verifies REQ-0020.
test('offers 10\u00a0seconds, 30\u00a0seconds, 1\u00a0minute, 2\u00a0minutes and 5\u00a0minutes, with 5\u00a0minutes as the default', () => {
  expect(refreshIntervals.map(refreshIntervalLabel)).toEqual([
    '10\u00a0seconds',
    '30\u00a0seconds',
    '1\u00a0minute',
    '2\u00a0minutes',
    '5\u00a0minutes',
  ])
  expect(defaultRefreshInterval).toBe(300_000)
  expect(storedRefreshInterval()).toBe(300_000)
})

// @verifies REQ-0020.
test('stores the choice under one key and ignores unknown values', () => {
  storeRefreshInterval(30_000)
  expect(localStorage.getItem('cockpit-refresh-interval')).toBe('30000')
  expect(storedRefreshInterval()).toBe(30_000)

  localStorage.setItem('cockpit-refresh-interval', '1000')
  expect(storedRefreshInterval()).toBe(defaultRefreshInterval)
})

// @verifies REQ-0020.
test('applies the default when storage is missing or fails', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('denied')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('denied')
  })
  expect(storedRefreshInterval()).toBe(defaultRefreshInterval)
  expect(() => storeRefreshInterval(10_000)).not.toThrow()
})
