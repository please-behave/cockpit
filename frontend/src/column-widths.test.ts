import { afterEach, expect, test, vi } from 'vitest'
import {
  effectiveProportions,
  headerWidth,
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

test('keeps the proportions while every column fits the minimum', () => {
  expect(effectiveProportions([0.5, 0.3, 0.2], 1000, [48, 48, 48])).toEqual([
    0.5, 0.3, 0.2,
  ])
  expect(effectiveProportions([0.5, 0.5], 0, [48, 48])).toEqual([0.5, 0.5])
})

test('raises narrow columns to the minimum and takes the width from the others in proportion', () => {
  const result = effectiveProportions([0.6, 0.3, 0.1], 300, [60, 60, 60])!
  expect(result[2]).toBeCloseTo(0.2)
  expect(result[0]! / result[1]!).toBeCloseTo(2)
  expect(result.reduce((sum, part) => sum + part, 0)).toBeCloseTo(1)
})

test('reports that the table scrolls once the minimums fill the container', () => {
  expect(effectiveProportions([0.5, 0.3, 0.2], 144, [48, 48, 48])).toBeNull()
})

test('raises a wrapping column to its larger minimum and scrolls when the mixed minimums fill the container', () => {
  const result = effectiveProportions([0.7, 0.2, 0.1], 400, [48, 120, 48])!
  expect(result[1]).toBeCloseTo(0.3)
  expect(result[2]).toBeCloseTo(0.12)
  expect(result.reduce((sum, part) => sum + part, 0)).toBeCloseTo(1)
  expect(effectiveProportions([0.4, 0.3, 0.3], 200, [48, 120, 48])).toBeNull()
})

// @verifies REQ-0018.
test('asks for the longest word of a header and the sort control beside it', () => {
  expect(headerWidth('Required of repositories', false)).toBe(
    headerWidth('repositories', false),
  )
  expect(headerWidth('Required of repositories', true)).toBeGreaterThan(
    headerWidth('repositories', false),
  )
})
