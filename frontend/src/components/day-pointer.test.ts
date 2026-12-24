import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { chartFixtures } from '../../../tools/preview/fixtures.mjs'
import type { DataTable } from './pb-data-table'
import { IntervalTimeline } from './pb-interval-timeline'
import { Sparkline } from './pb-sparkline'
import { TimeSeries } from './pb-time-series'

const followed = vi.fn()

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 640, 200),
  )
  document.addEventListener('click', follow)
})

afterEach(() => {
  document.removeEventListener('click', follow)
  followed.mockReset()
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function follow(event: Event) {
  const link = event
    .composedPath()
    .find((node) => node instanceof HTMLAnchorElement)
  if (link) {
    event.preventDefault()
    followed(link.getAttribute('href'))
  }
}

type Chart = HTMLElement & { updateComplete: Promise<boolean> }

const drawing = (chart: Chart) =>
  chart.shadowRoot!.querySelector<SVGSVGElement>('svg.days')!
const text = (node: Element | null) =>
  node?.textContent?.replace(/\s+/gu, ' ').trim()
const popup = (chart: Chart) =>
  chart.shadowRoot!.querySelector<HTMLElement>('#day-popup:not([hidden])')
const date = (day: string) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(Date.parse(day))
const shownDay = (chart: Chart) =>
  drawing(chart).getAttribute('aria-valuetext')!.replaceAll('\u00a0', ' ')

async function send(chart: Chart, event: Event, target: Element) {
  target.dispatchEvent(event)
  await chart.updateComplete
  await chart.updateComplete
}

const pointer = (type: string, x: number, pointerType = 'mouse', y = 10) =>
  new PointerEvent(type, {
    bubbles: true,
    composed: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    pointerType,
  })
const press = (chart: Chart, key: string) =>
  send(
    chart,
    new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      composed: true,
      cancelable: true,
    }),
    drawing(chart),
  )

function series(link = true) {
  const chart = new TimeSeries()
  chart.heading = 'How did it develop?'
  chart.start = '2026-11-29'
  chart.end = '2026-12-14'
  chart.series = [
    {
      key: 'met',
      label: 'Met',
      tone: 'passed',
      values: Array.from({ length: 16 }, (_, day) => day),
    },
    {
      key: 'failing',
      label: 'Failing',
      tone: 'failed',
      values: Array.from({ length: 16 }, () => 0),
    },
  ]
  chart.markers = [{ date: '2026-12-01', label: 'baseline · 3.0 required' }]
  if (link) {
    chart.dayLink = {
      label: 'Show repositories',
      href: (day, key) => `/list?on=${day}${key ? `&s=${key}` : ''}`,
    }
  }
  return chart
}

async function shown<T extends Chart>(chart: T) {
  document.body.append(chart)
  await chart.updateComplete
  return chart
}

// @verifies REQ-0051. One tab stop per chart: the keys move through the days, and Escape closes.
test('moves through the days by keyboard and follows the day with Enter', async () => {
  const chart = await shown(series())
  expect(chart.shadowRoot!.querySelectorAll('svg[tabindex="0"]')).toHaveLength(
    1,
  )
  expect(popup(chart)).toBeNull()
  expect(shownDay(chart)).toContain(date('2026-12-14'))
  await press(chart, 'Home')
  expect(shownDay(chart)).toBe(`${date('2026-11-29')}: Met 0, Failing 0`)
  await press(chart, 'ArrowLeft')
  expect(shownDay(chart)).toContain(date('2026-11-29'))
  await press(chart, 'ArrowRight')
  await press(chart, 'ArrowRight')
  expect(shownDay(chart)).toBe(
    `${date('2026-12-01')}: Met 2, Failing 0, baseline · 3.0 required`,
  )
  expect(text(popup(chart))).toContain('baseline · 3.0 required')
  await press(chart, 'Enter')
  expect(followed).toHaveBeenCalledExactlyOnceWith('/list?on=2026-12-01')
  await press(chart, 'End')
  expect(popup(chart)).not.toBeNull()
  await press(chart, 'Escape')
  expect(popup(chart)).toBeNull()
  for (const link of chart.shadowRoot!.querySelectorAll('#day-popup a')) {
    expect(link.getAttribute('tabindex')).toBe('-1')
  }
})

// @verifies REQ-0051. A number above zero leads to its own list, a zero to none.
test('names every series of the day pointed at and links its numbers', async () => {
  const chart = await shown(series())
  await send(chart, pointer('pointermove', 639), drawing(chart))
  const lines = [...popup(chart)!.querySelectorAll('li')]
  expect(lines.map(text)).toEqual(['Met15', 'Failing0'])
  expect(
    lines.map((line) => line.querySelector('a')?.getAttribute('href')),
  ).toEqual(['/list?on=2026-12-14&s=met', undefined])
  expect(lines.every((line) => line.querySelector('.swatch'))).toBe(true)
})

// @verifies REQ-0051.
test('follows a click of the mouse, while a tap only shows the popup', async () => {
  const chart = await shown(series())
  await send(chart, pointer('click', 639, 'touch'), drawing(chart))
  expect(popup(chart)).not.toBeNull()
  expect(followed).not.toHaveBeenCalled()
  await send(
    chart,
    pointer('click', 0, 'touch'),
    popup(chart)!.querySelector('.follow')!,
  )
  expect(followed).toHaveBeenCalledExactlyOnceWith('/list?on=2026-12-14')
  expect(popup(chart)).toBeNull()
  await send(chart, pointer('click', 639), drawing(chart))
  expect(followed).toHaveBeenCalledTimes(2)
})

// @verifies REQ-0051. The preview stays while the pointer is over it.
test('keeps the popup under the pointer and closes it when the pointer leaves', async () => {
  vi.useFakeTimers()
  const chart = await shown(series())
  await send(chart, pointer('pointermove', 300), drawing(chart))
  await send(
    chart,
    pointer('pointermove', 300),
    chart.shadowRoot!.querySelector('figcaption')!,
  )
  await send(chart, pointer('pointermove', 300), popup(chart)!)
  vi.advanceTimersByTime(1000)
  await chart.updateComplete
  expect(popup(chart)).not.toBeNull()
  await send(chart, pointer('pointerleave', 300), chart)
  vi.advanceTimersByTime(1000)
  await chart.updateComplete
  expect(popup(chart)).toBeNull()
})

// @verifies REQ-0051. The table holds the chosen day also between its weekly rows.
test('opens the table at the day where a chart has no page for it', async () => {
  const chart = await shown(series(false))
  const table = () =>
    chart.shadowRoot!.querySelector<DataTable>('pb-data-table')!
  expect(table().rows.map(({ key }) => key)).not.toContain('2026-11-29')
  await press(chart, 'Home')
  await press(chart, 'Enter')
  expect(chart.shadowRoot!.querySelector('details')!.open).toBe(true)
  await vi.waitFor(() =>
    expect(
      table().shadowRoot!.activeElement?.getAttribute('aria-current'),
    ).toBe('true'),
  )
  expect(table().rows.map(({ key }) => key)).toEqual([
    '2026-11-29',
    '2026-11-30',
    '2026-12-07',
    '2026-12-14',
  ])
  expect(table().rows.filter(({ chosen }) => chosen)).toHaveLength(1)
  expect(followed).not.toHaveBeenCalled()
})

// @verifies REQ-0051.
test('names the row, its state and its interval on a timeline', async () => {
  const chart = new IntervalTimeline()
  chart.heading = 'How did it change?'
  chart.start = '2026-12-01'
  chart.end = '2026-12-10'
  chart.rows = [
    {
      key: 'state',
      label: 'State',
      intervals: [
        {
          start: '2026-12-01',
          end: '2026-12-05',
          state: 'To fix',
          tone: 'failed',
        },
        { start: '2026-12-05', state: 'In order', tone: 'passed' },
      ],
    },
    {
      key: 'security',
      label: 'security',
      intervals: [{ start: '2026-12-08', state: 'Met', tone: 'passed' }],
    },
  ]
  chart.dayLink = (day) =>
    day < '2026-12-10'
      ? { label: 'Repository on this day', href: `/r?on=${day}` }
      : undefined
  await shown(chart)
  await press(chart, 'Home')
  expect(shownDay(chart)).toBe(`${date('2026-12-01')}, State: To fix`)
  expect(text(popup(chart))).toContain('ended')
  await press(chart, 'ArrowDown')
  expect(shownDay(chart)).toBe(`${date('2026-12-01')}, security: None`)
  await press(chart, 'Enter')
  expect(followed).toHaveBeenCalledExactlyOnceWith('/r?on=2026-12-01')
  await press(chart, 'End')
  expect(text(popup(chart))).toContain('still open')
  expect(popup(chart)!.querySelector('.follow')).toBeNull()
})

// @verifies REQ-0051. A day without a value says so and leads nowhere.
test('says on a sparkline what a day holds and offers no page for a day without a value', async () => {
  const chart = chartFixtures.sparkline.partial
  const line = Object.assign(new Sparkline(), {
    ...chart,
    link: (day: string) => ({
      label: 'Show repositories',
      href: `/list?on=${day}`,
    }),
  })
  await shown(line)
  expect(chart.values[0]).toBeNull()
  await press(line, 'Home')
  expect(text(popup(line))).toContain('Nothing recorded')
  await press(line, 'Enter')
  expect(followed).not.toHaveBeenCalled()
  await press(line, 'End')
  expect(text(popup(line))).toContain(`${chart.values.at(-1)} ${chart.label}`)
  await press(line, 'Enter')
  expect(followed).toHaveBeenCalledExactlyOnceWith(`/list?on=${chart.end}`)
})
