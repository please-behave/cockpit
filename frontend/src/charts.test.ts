import { expect, test } from 'vitest'
import {
  clipInterval,
  columnShares,
  dayScale,
  dayTicks,
  periodDays,
  rankItems,
  spreadLabels,
  stackSeries,
  utcDay,
  valueScale,
} from './charts'

// @verifies REQ-0051. The day axis maps UTC days independent of the viewer's time zone.
test('maps UTC days onto the range', () => {
  const scale = dayScale('2026-11-01', '2026-11-11', [0, 100])
  expect(scale(utcDay('2026-11-01'))).toBe(0)
  expect(scale(utcDay('2026-11-06'))).toBe(50)
  expect(scale(utcDay('2026-11-11'))).toBe(100)
})

test('lists every day of a period over a month boundary', () => {
  expect(periodDays('2026-11-29', '2026-12-02')).toEqual([
    '2026-11-29',
    '2026-11-30',
    '2026-12-01',
    '2026-12-02',
  ])
})

test('rejects values that are no calendar date', () => {
  expect(() => utcDay('2026-02-30')).toThrow(RangeError)
  expect(() => utcDay('2026-12-01T10:00:00Z')).toThrow(RangeError)
})

// @verifies REQ-0051. Ticks fall on whole UTC days and name the month at the first tick and at each change.
test('names the month at the first tick and where it changes', () => {
  const ticks = dayTicks('2026-11-20', '2026-12-20', 5)
  expect(ticks.map((tick) => tick.day)).toEqual([
    '2026-11-22',
    '2026-11-29',
    '2026-12-06',
    '2026-12-13',
    '2026-12-20',
  ])
  expect(ticks.map((tick) => tick.label)).toEqual([
    'Nov 22',
    '29',
    'Dec 6',
    '13',
    '20',
  ])
})

// @verifies REQ-0051.
test('places no tick between days in a short period', () => {
  const ticks = dayTicks('2026-12-30', '2027-01-01', 10)
  expect(ticks.map((tick) => tick.label)).toEqual(['Dec 30', '31', 'Jan 1'])
})

test('starts the value scale at zero with a rounded end', () => {
  const scale = valueScale(47, [100, 0])
  expect(scale.domain()).toEqual([0, 50])
  expect(scale.ticks(4)).toEqual([0, 10, 20, 30, 40, 50])
})

test('keeps a value range when every value is zero', () => {
  expect(valueScale(0, [100, 0]).domain()).toEqual([0, 1])
})

// @verifies REQ-0051. Stacked areas add the series in order.
test('stacks series in order', () => {
  const layers = stackSeries(
    [
      { key: 'met', label: 'Met', tone: 'passed', values: [3, 4] },
      { key: 'failing', label: 'Failing', tone: 'failed', values: [1, 0] },
      { key: 'exempt', label: 'Exempt', tone: 'allowed', values: [2] },
    ],
    2,
  )
  expect(layers).toEqual([
    [
      [0, 3],
      [0, 4],
    ],
    [
      [3, 4],
      [4, 4],
    ],
    [
      [4, 6],
      [4, 4],
    ],
  ])
})

test('stacks no series to no layers', () => {
  expect(stackSeries([], 5)).toEqual([])
})

// @verifies REQ-0051. Open intervals reach the end of the period; intervals are clipped to it.
test.each([
  [
    'an open interval to the end of the period',
    { start: '2026-12-05' },
    { start: '2026-12-05', end: '2026-12-11', open: true },
  ],
  [
    'an interval that began before the period',
    { start: '2026-11-20', end: '2026-12-03' },
    { start: '2026-12-01', end: '2026-12-03', open: false },
  ],
  [
    'an interval that ends after the period',
    { start: '2026-12-08', end: '2027-01-03' },
    { start: '2026-12-08', end: '2026-12-11', open: false },
  ],
])('clips %s', (_, bounds, expected) => {
  expect(
    clipInterval(
      { ...bounds, state: 'Failing', tone: 'failed' },
      '2026-12-01',
      '2026-12-10',
    ),
  ).toEqual(expected)
})

test.each([
  [{ start: '2026-11-01', end: '2026-12-01' }],
  [{ start: '2026-12-11' }],
])('drops an interval outside the period', (bounds) => {
  expect(
    clipInterval(
      { ...bounds, state: 'Failing', tone: 'failed' },
      '2026-12-01',
      '2026-12-10',
    ),
  ).toBeUndefined()
})

// @verifies REQ-0051.
test('ranks items by value in descending order, ties by label', () => {
  const ranked = rankItems([
    { key: 'b', label: 'b', value: 2 },
    { key: 'c', label: 'c', value: 9 },
    { key: 'a', label: 'a', value: 2 },
  ])
  expect(ranked.map((item) => item.key)).toEqual(['c', 'a', 'b'])
})

test('splits column shares to a total of 100', () => {
  expect(columnShares(25, 3)).toEqual([25, 25, 25, 25])
  expect(columnShares(25, 4)).toEqual([28, 18, 18, 18, 18])
})

// @verifies REQ-0051. Numbers of days that lie close together are offset and never overlap.
test('offsets labels that would overlap, inside the width, and takes rows when one cannot hold them', () => {
  const apart = (placed: { at: number; row: number }[], width: number) =>
    placed.every(
      (label, index) =>
        label.at - 5 >= 0 &&
        label.at + 5 <= width &&
        placed.every(
          (other, otherIndex) =>
            index === otherIndex ||
            label.row !== other.row ||
            Math.abs(label.at - other.at) >= 12,
        ),
    )
  const close = [100, 102, 298, 300].map((at) => ({ at, width: 10 }))
  const spread = spreadLabels(close, 300, 2)
  expect(spread.map(({ row }) => row)).toEqual([0, 0, 0, 0])
  expect(apart(spread, 300)).toBe(true)
  const many = Array.from({ length: 30 }, (_, index) => ({
    at: index * 3,
    width: 10,
  }))
  const rows = spreadLabels(many, 100, 2)
  expect(new Set(rows.map(({ row }) => row)).size).toBeGreaterThan(1)
  expect(apart(rows, 100)).toBe(true)
})
