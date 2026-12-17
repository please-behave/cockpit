import { render } from 'lit'
import { afterEach, expect, test } from 'vitest'
import type { DataTable } from './pb-data-table'
import { IntervalTimeline } from './pb-interval-timeline'
import { RankedBars } from './pb-ranked-bars'
import { TimeSeries } from './pb-time-series'

afterEach(() => {
  document.body.replaceChildren()
})

async function show<
  Chart extends HTMLElement & { updateComplete: Promise<boolean> },
>(chart: Chart) {
  document.body.append(chart)
  await chart.updateComplete
  return chart.shadowRoot!
}

function table(root: ShadowRoot) {
  return root.querySelector<DataTable>('pb-data-table')!
}

function timeSeries(stacked: boolean, forecastFrom?: string) {
  const chart = new TimeSeries()
  chart.heading = 'Is compliance improving?'
  chart.start = '2026-11-29'
  chart.end = '2026-12-02'
  chart.stacked = stacked
  chart.valueLabel = 'Repositories'
  if (forecastFrom) {
    chart.forecastFrom = forecastFrom
  }
  chart.series = [
    { key: 'met', label: 'Met', tone: 'passed', values: [3, 4, 5, 6] },
    { key: 'failing', label: 'Failing', tone: 'failed', values: [2, 1, 1, 0] },
  ]
  return chart
}

// @verifies REQ-0051. The chart has a text title, hides its drawing and comes with a table of the same data.
test('titles the chart, hides the drawing and tables the same data', async () => {
  const root = await show(timeSeries(false))
  expect(root.querySelector('figcaption')?.textContent).toBe(
    'Is compliance improving?',
  )
  expect(root.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  expect(root.querySelector('.legend')?.getAttribute('aria-hidden')).toBe(
    'true',
  )
  const data = table(root)
  expect(data.label).toBe('Is compliance improving?')
  expect(data.columns.map((column) => column.label)).toEqual([
    'Day',
    'Met',
    'Failing',
  ])
  expect(data.rows.map((row) => row.key)).toEqual([
    '2026-11-29',
    '2026-11-30',
    '2026-12-01',
    '2026-12-02',
  ])
  expect(data.rows.map((row) => row.cells.slice(1))).toEqual([
    ['3', '2'],
    ['4', '1'],
    ['5', '1'],
    ['6', '0'],
  ])
})

// @verifies REQ-0051. Lines per series, with the forecast part drawn distinctly.
test('draws a line per series and the forecast part distinctly', async () => {
  const root = await show(timeSeries(false, '2026-12-01'))
  const recorded = root.querySelectorAll('path.line:not(.forecast)')
  const forecast = root.querySelectorAll('path.line.forecast')
  expect(recorded).toHaveLength(2)
  expect(forecast).toHaveLength(2)
  expect(recorded[0]?.classList.contains('tone-passed')).toBe(true)
  expect(root.querySelector('.forecast-mark')).not.toBeNull()
  expect(table(root).rows.map((row) => row.cells.at(-1))).toEqual([
    'Recorded',
    'Recorded',
    'Forecast',
    'Forecast',
  ])
  expect(
    [...root.querySelectorAll('.legend li')].map((entry) => entry.textContent),
  ).toEqual(['Met', 'Failing', 'Forecast'])
})

// @verifies REQ-0051.
// @verifies REQ-0051. A day without a value leaves the line open, and a lone day is marked with a point.
test('leaves a line open on a day without a value and marks a lone day', async () => {
  const chart = timeSeries(false)
  chart.series = [
    {
      key: 'share',
      label: 'Share',
      tone: 'neutral',
      values: [1, null, 2, null],
    },
  ]
  const root = await show(chart)
  expect(root.querySelectorAll('.line')).toHaveLength(1)
  expect(root.querySelector('.line')?.getAttribute('d')).not.toMatch(/[LC]/u)
  expect(root.querySelectorAll('.point')).toHaveLength(2)
  const cells = [...table(root).shadowRoot!.querySelectorAll('tbody tr')].map(
    (row) => row.querySelectorAll('td')[0]?.textContent?.trim(),
  )
  expect(cells).toEqual(['1', 'No value', '2', 'No value'])
})

test('stacks areas when the parts add up to a whole', async () => {
  const root = await show(timeSeries(true))
  expect(root.querySelectorAll('path.area')).toHaveLength(2)
  expect(root.querySelectorAll('path.line')).toHaveLength(0)
  expect(root.querySelector('.forecast-mark')).toBeNull()
})

// @verifies REQ-0051. A chart without data shows its title and a message.
test('shows the title and a message without data', async () => {
  const chart = timeSeries(true)
  chart.series = []
  const root = await show(chart)
  expect(root.querySelector('figcaption')?.textContent).toBe(
    'Is compliance improving?',
  )
  expect(root.querySelector('.empty')?.textContent).toBe(
    'No data in this period.',
  )
  expect(root.querySelector('svg')).toBeNull()
  expect(root.querySelector('pb-data-table')).toBeNull()
})

// @verifies REQ-0051. Bars in descending order, labels linked, numbers at the end.
test('ranks bars and links their labels', async () => {
  const chart = new RankedBars()
  chart.heading = 'Which rules fail most often?'
  chart.labelHeading = 'Rule'
  chart.valueHeading = 'Failures'
  chart.items = [
    { key: 'tests', label: 'tests', value: 15 },
    {
      key: 'lint',
      label: 'lint',
      href: '/rules/detail?rule=lint',
      value: 1200,
    },
  ]
  const root = await show(chart)
  const labels = [...root.querySelectorAll('svg text.label')].map(
    (text) => text.textContent,
  )
  expect(labels).toEqual(['lint', '1,200', 'tests', '15'])
  const link = root.querySelector('svg a')
  expect(link?.getAttribute('href')).toBe('/rules/detail?rule=lint')
  expect(link?.getAttribute('tabindex')).toBe('-1')
  const bars = [...root.querySelectorAll('rect.bar')]
  expect(bars.every((bar) => bar.closest('.tone-neutral'))).toBe(true)
  expect(Number(bars[0]?.getAttribute('width'))).toBeGreaterThan(
    Number(bars[1]?.getAttribute('width')),
  )
  const data = table(root)
  expect(data.columns.map((column) => column.label)).toEqual([
    'Rule',
    'Failures',
  ])
  expect(data.rows.map((row) => row.key)).toEqual(['lint', 'tests'])
})

function timeline() {
  const chart = new IntervalTimeline()
  chart.heading = 'Since when does a repository fail?'
  chart.labelHeading = 'Repository'
  chart.start = '2026-12-01'
  chart.end = '2026-12-10'
  chart.rows = [
    {
      key: 'api',
      label: 'github.com/acme/api',
      intervals: [
        {
          start: '2026-11-20',
          end: '2026-12-03',
          state: 'Failing',
          tone: 'failed',
        },
        { start: '2026-12-06', state: 'Failing', tone: 'failed' },
        { start: '2027-01-02', state: 'Exempt', tone: 'allowed' },
      ],
    },
    {
      key: 'web',
      label: 'github.com/acme/web',
      intervals: [
        {
          start: '2026-12-09',
          state: 'Failing',
          tone: 'failed',
          forecast: true,
        },
      ],
    },
    { key: 'docs', label: 'github.com/acme/docs', intervals: [] },
  ]
  return chart
}

// @verifies REQ-0051. Open intervals reach the period end with a marked end; forecasts are distinct.
test('draws open intervals to the end of the period and forecasts distinctly', async () => {
  const chart = timeline()
  const root = await show(chart)
  const segments = [...root.querySelectorAll('rect.segment')]
  expect(segments).toHaveLength(3)
  const [closed, open, forecast] = segments
  expect(Number(closed?.getAttribute('x'))).toBe(0)
  const end =
    Number(open?.getAttribute('x')) + Number(open?.getAttribute('width'))
  expect(end).toBeCloseTo(chart.width - 12)
  expect(root.querySelectorAll('path.open-end')).toHaveLength(2)
  expect(forecast?.classList.contains('forecast')).toBe(true)
  expect(open?.classList.contains('forecast')).toBe(false)
})

// @verifies REQ-0051.
test('tables the intervals inside the period', async () => {
  const root = await show(timeline())
  const data = table(root)
  expect(data.columns.map((column) => column.label)).toEqual([
    'Repository',
    'State',
    'From',
    'Ended',
    'Kind',
  ])
  expect(
    data.rows.map((row) => [
      row.cells[1],
      row.cells[3] === 'Open',
      row.cells[4],
    ]),
  ).toEqual([
    ['Failing', false, 'Recorded'],
    ['Failing', true, 'Recorded'],
    ['Failing', true, 'Forecast'],
    ['None', false, ''],
  ])
  expect(
    [...root.querySelectorAll('.legend li')].map((entry) => entry.textContent),
  ).toEqual(['Failing', 'Forecast'])
})

// @verifies REQ-0051. Chart tables show dates in full, without a distance from today.
test('shows the dates of the chart tables as plain dates', async () => {
  const dates = async (chart: TimeSeries | IntervalTimeline) => {
    const host = document.createElement('div')
    const { rows } = table(await show(chart))
    render(
      rows.flatMap((row) => row.cells),
      host,
    )
    return [...host.querySelectorAll('pb-date')]
  }
  for (const chart of [timeSeries(false), timeline()]) {
    const found = await dates(chart)
    expect(found.length).toBeGreaterThan(0)
    expect(found.every((date) => date.hasAttribute('plain'))).toBe(true)
  }
})
