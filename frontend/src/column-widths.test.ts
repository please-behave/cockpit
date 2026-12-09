import { afterEach, expect, test, vi } from 'vitest'
import {
  storedColumnProportions,
  storeColumnProportions,
} from './column-widths'

afterEach(() => {
  window.localStorage.clear()
  vi.restoreAllMocks()
})

// @verifies REQ-0018.
test('restores stored proportions under one key per table', () => {
  storeColumnProportions('repositories', [0.5, 0.25, 0.25])
  expect(window.localStorage.getItem('cockpit-columns-repositories')).toBe(
    '[0.5,0.25,0.25]',
  )
  expect(storedColumnProportions('repositories', 3)).toEqual([0.5, 0.25, 0.25])
})

// @verifies REQ-0018.
test.each([
  ['missing', null],
  ['corrupt', '{'],
  ['not a list', '{"a":1}'],
  ['another column count', '[0.5,0.5]'],
  ['not summing to one', '[0.5,0.25,0.5]'],
  ['non-positive', '[1.25,-0.25,0]'],
  ['not numbers', '["a","b","c"]'],
])('ignores %s stored proportions', (_name, stored) => {
  if (stored !== null) {
    window.localStorage.setItem('cockpit-columns-repositories', stored)
  }
  expect(storedColumnProportions('repositories', 3)).toBeUndefined()
})

// @verifies REQ-0018.
test('falls back when storage fails', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  expect(storedColumnProportions('repositories', 3)).toBeUndefined()
  expect(() => storeColumnProportions('repositories', [1])).not.toThrow()
})
