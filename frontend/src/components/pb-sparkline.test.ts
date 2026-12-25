import { html, render } from 'lit'
import { afterEach, expect, test } from 'vitest'
import { chartFixtures } from '../../../tools/preview/fixtures.mjs'
import type { Sparkline } from './pb-sparkline'
import './pb-sparkline'

afterEach(() => {
  render(null, document.body)
})

async function show({
  label,
  tone,
  start,
  end,
  values,
}: (typeof chartFixtures.sparkline)['typical']) {
  render(
    html`<pb-sparkline .label=${label} .tone=${tone} .start=${start} .end=${end} .values=${values}></pb-sparkline>`,
    document.body,
  )
  const element = document.querySelector<Sparkline>('pb-sparkline')!
  await element.updateComplete
  return element.shadowRoot!
}

const drawing = (root: ShadowRoot) => root.querySelector('svg')!
const name = (root: ShadowRoot) =>
  drawing(root).getAttribute('aria-label')!.replaceAll('\u00a0', ' ')
const date = (values: readonly (number | null)[], value: number) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(
    Date.parse(chartFixtures.sparkline.typical.start) +
      values.indexOf(value) * 86_400_000,
  )

// @verifies REQ-0051. The name is all a viewer without the drawing gets.
test('names the period, the first and last value and the extremes with their first days', async () => {
  const chart = chartFixtures.sparkline.typical
  const known = chart.values as number[]
  const [low, high] = [Math.min(...known), Math.max(...known)]
  const root = await show(chart)
  expect(drawing(root).getAttribute('role')).toBe('slider')
  expect(name(root)).toBe(
    `To fix, ${known.length} days: ${known[0]} to ${known.at(-1)}, lowest ${low} on ${date(known, low)}, highest ${high} on ${date(known, high)}`,
  )
  expect(drawing(root).classList.contains('tone-failed')).toBe(true)
  expect(root.querySelector('table, details')).toBeNull()
})

// @verifies REQ-0051.
test('draws a series without change as a level line and says so', async () => {
  const root = await show(chartFixtures.sparkline.level)
  expect(name(root)).toBe('In order, 30 days: unchanged at 9')
  const heights = root
    .querySelector('.line')!
    .getAttribute('d')!
    .split(/[ML]/u)
    .filter(Boolean)
    .map((point) => point.split(' ')[1])
  expect(new Set(heights).size).toBe(1)
})

// @verifies REQ-0051. A day without a value leaves the line open, and nothing is drawn before the first.
test('starts at the first value and leaves the line open over a day without one', async () => {
  const chart = chartFixtures.sparkline.partial
  const first = chart.values.findIndex((value) => value !== null)
  const root = await show(chart)
  const path = root.querySelector('.line')!.getAttribute('d')!
  expect(path.match(/M/gu)).toHaveLength(2)
  expect(Number(/^M([\d.]+)/u.exec(path)![1])).toBeGreaterThan(0)
  expect(name(root)).toContain(`, ${chart.values.length - first} days: `)
})

// @verifies REQ-0051.
test('renders nothing with fewer than seven values', async () => {
  const root = await show(chartFixtures.sparkline.short)
  expect(root.querySelector('svg')).toBeNull()
})

// @verifies REQ-0051.
test.each([
  [[3, 3, 4, 4, 5, 5, 6, 8], 'To fix, 7 days: 3 to 8'],
  [[null, null, null, null, null, null, 6, 8], 'To fix, 1 day: 6 to 8'],
])(
  'counts the days back to the one it compares with and draws what exists of them, for %j',
  async (values, start) => {
    render(
      html`<pb-sparkline compared label="To fix" start="2026-12-14" end="2026-12-21" .values=${values}></pb-sparkline>`,
      document.body,
    )
    const element = document.querySelector<Sparkline>('pb-sparkline')!
    await element.updateComplete
    expect(name(element.shadowRoot!)).toMatch(new RegExp(`^${start}, `, 'u'))
  },
)
