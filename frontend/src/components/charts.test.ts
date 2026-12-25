import { render } from 'lit'
import { afterEach, expect, test } from 'vitest'
import type { DataTable } from './pb-data-table'
import { IntervalTimeline } from './pb-interval-timeline'
import type { RankedBar } from './pb-ranked-bar'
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

// @verifies REQ-0051. The chart has a text title, names its drawing and comes with a table of the same data.
test('titles the chart, names the drawing and tables the same data', async () => {
  const root = await show(timeSeries(false))
  expect(root.querySelector('figcaption')?.textContent).toBe(
    'Is compliance improving?',
  )
  expect(root.querySelector('figure > svg')?.getAttribute('aria-label')).toBe(
    'Is compliance improving? Choose a day',
  )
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

// @verifies REQ-0051. A count per day with empty days as bars: no mark and no line on a day without a count.
test('draws a count per day as bars, the first faint behind the others, and no bar on a day without a count', async () => {
  const chart = new TimeSeries()
  chart.heading = 'How often did it run, fail and not run per day?'
  chart.start = '2026-11-29'
  chart.end = '2026-12-03'
  chart.bars = true
  chart.valueLabel = 'Results'
  chart.series = [
    { key: 'runs', label: 'Runs', tone: 'neutral', values: [4, 0, 0, 6, 2] },
    { key: 'failed', label: 'Failed', tone: 'failed', values: [1, 0, 0, 2, 0] },
    {
      key: 'could-not-run',
      label: 'Could not run',
      tone: 'error',
      values: [1, 0, 0, 0, 0],
    },
  ]
  const root = await show(chart)
  expect(root.querySelectorAll('path')).toHaveLength(0)
  expect(root.querySelectorAll('circle')).toHaveLength(0)
  const bars = [...root.querySelectorAll<SVGRectElement>('rect.bar')]
  expect(
    bars.filter((bar) => bar.classList.contains('tone-neutral')),
  ).toHaveLength(3)
  expect(
    bars.filter((bar) => bar.classList.contains('tone-failed')),
  ).toHaveLength(2)
  expect(
    bars.filter((bar) => bar.classList.contains('tone-error')),
  ).toHaveLength(1)
  expect(
    bars.every(
      (bar) =>
        bar.classList.contains('faint') ===
        bar.classList.contains('tone-neutral'),
    ),
  ).toBe(true)
  const [first, second] = bars
    .filter((bar) => bar.getAttribute('x') === bars[0]!.getAttribute('x'))
    .slice(1)
  // Could not run stands on Failed in front of the faint Runs bar.
  expect(
    Number(second?.getAttribute('y')) + Number(second?.getAttribute('height')),
  ).toBeCloseTo(Number(first?.getAttribute('y')))
  expect(root.querySelectorAll('.legend .swatch.faint')).toHaveLength(1)
  expect(table(root).rows.map((row) => row.cells.slice(1))).toEqual([
    ['4', '1', '1'],
    ['0', '0', '0'],
    ['0', '0', '0'],
    ['6', '2', '0'],
    ['2', '0', '0'],
  ])
})

// @verifies REQ-0051. Series of one family tell apart by pattern in the drawing and the legend.
test('draws a hatched and a dotted line and names their patterns in the legend', async () => {
  const chart = timeSeries(false)
  chart.series = [
    { key: 'a', label: 'Version 2', tone: 'neutral', values: [1, 2, 3, 4] },
    {
      key: 'b',
      label: 'Version 1',
      tone: 'rule-set',
      pattern: 'hatched',
      values: [2, 2, 1, 1],
    },
    {
      key: 'c',
      label: 'Older',
      tone: 'muted',
      pattern: 'dotted',
      values: [1, 1, 1, 0],
    },
  ]
  const root = await show(chart)
  expect(
    [...root.querySelectorAll('path.line')].map(
      (line) =>
        ['hatched', 'dotted'].find((pattern) =>
          line.classList.contains(pattern),
        ) ?? 'solid',
    ),
  ).toEqual(['solid', 'hatched', 'dotted'])
  expect(
    [...root.querySelectorAll('.legend .swatch')].map(
      (swatch) =>
        ['hatched', 'dotted'].find((pattern) =>
          swatch.classList.contains(pattern),
        ) ?? 'solid',
    ),
  ).toEqual(['solid', 'hatched', 'dotted'])
  // Forced colors drop backgrounds but keep SVG strokes, so the swatches draw their pattern.
  expect(
    [...root.querySelectorAll('.legend .swatch')].map(
      (swatch) => `${swatch.localName} ${swatch.firstElementChild?.localName}`,
    ),
  ).toEqual(['svg rect', 'svg line', 'svg line'])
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
  expect(root.querySelector('details')).toBeNull()
})

function ranked() {
  const chart = new RankedBars()
  chart.heading = 'Which rules fail most often?'
  chart.headings = { label: 'Rule', value: 'Failures' }
  chart.items = [
    { key: 'tests', label: 'tests', value: 15 },
    {
      key: 'lint',
      label: 'lint',
      href: '/rules/detail?rule=lint',
      value: 1200,
    },
  ]
  return chart
}

/** The rendered rows of a ranking: label, length of the bar in percent and number. */
async function rankingRows(root: ShadowRoot) {
  const data = table(root)
  await data.updateComplete
  return Promise.all(
    [...data.shadowRoot!.querySelectorAll('tbody tr')].map(async (row) => {
      const bar = row.querySelector<RankedBar>('pb-ranked-bar')!
      await bar.updateComplete
      return {
        label: row.children[0]!,
        width: Number.parseFloat(
          bar.shadowRoot!.querySelector('svg')?.getAttribute('width') ?? '0',
        ),
        number: bar.textContent!.trim(),
      }
    }),
  )
}

// @verifies REQ-0051. One table in descending order, labels linked, bars comparable, numbers at their end.
test('ranks the items in one table with a bar in each row', async () => {
  const root = await show(ranked())
  const [lint, tests] = await rankingRows(root)
  expect(lint!.label.querySelector('a')?.getAttribute('href')).toBe(
    '/rules/detail?rule=lint',
  )
  expect([lint!.number, tests!.number]).toEqual(['1,200', '15'])
  expect(lint!.width).toBeGreaterThan(tests!.width)
  expect(tests!.width).toBeGreaterThan(0)
  expect(root.querySelector('details, figure')).toBeNull()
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

// @verifies REQ-0051. Rows of different height, a legend grouped by label and day marks across the rows.
test('draws a taller row, groups the legend under labels and marks days across the rows', async () => {
  const chart = new IntervalTimeline()
  chart.heading = 'How did the state, the requirements and monitoring change?'
  chart.start = '2026-12-01'
  chart.end = '2026-12-10'
  chart.markersLabel = 'Requirement started'
  chart.markers = [
    { date: '2026-12-04', label: 'baseline 2.0', row: 'baseline' },
    { date: '2026-12-20', label: 'baseline 3.0', row: 'baseline' },
  ]
  chart.rows = [
    {
      key: 'state',
      label: 'State',
      group: 'State of the repository',
      tall: true,
      intervals: [
        {
          start: '2026-12-01',
          end: '2026-12-05',
          state: 'In order',
          tone: 'passed',
        },
        {
          start: '2026-12-05',
          state: 'Not checked: never set up',
          legend: 'Not checked',
          tone: 'not-run',
        },
      ],
    },
    {
      key: 'baseline',
      label: 'baseline',
      group: 'Each requirement',
      intervals: [
        {
          start: '2026-12-01',
          end: '2026-12-03',
          state: 'Version too old',
          legend: 'Not met',
          tone: 'failed',
        },
        {
          start: '2026-12-03',
          state: 'Not adopted',
          legend: 'Not met',
          tone: 'failed',
        },
      ],
    },
    {
      key: 'monitoring',
      label: 'Monitoring',
      intervals: [{ start: '2026-12-02', state: 'Lenient', tone: 'allowed' }],
    },
  ]
  const root = await show(chart)
  const heights = [...root.querySelectorAll('rect.segment')].map((segment) =>
    Number(segment.getAttribute('height')),
  )
  expect(heights[0]).toBeGreaterThan(heights[2]!)
  expect(heights[1]).toBe(heights[0])
  expect(
    [...root.querySelectorAll('.legend-group')].map((group) => [
      group.querySelector('.legend-label')?.textContent ?? null,
      [...group.querySelectorAll('li')].map((entry) => entry.textContent),
    ]),
  ).toEqual([
    ['State of the repository', ['In order', 'Not checked']],
    ['Each requirement', ['Not met']],
    [null, ['Lenient', 'Requirement started']],
  ])
  expect(root.querySelectorAll('line.day-mark')).toHaveLength(1)
  expect(table(root).rows.map((row) => row.cells[1])).toEqual([
    'In order',
    'Not checked: never set up',
    'Version too old',
    'Not adopted',
    'Lenient',
    'baseline 2.0',
  ])
})

// @verifies REQ-0051, REQ-0086. Five rows with the unit after each number, the others in place.
test('shows five items of a ranking and opens the others in place', async () => {
  const chart = new RankedBars()
  chart.heading = 'Which repositories had the highest share?'
  chart.headings = { label: 'Repository', value: 'Share' }
  chart.unit = '%'
  chart.noun = 'repositories'
  chart.total = 12
  chart.items = [12.5, 50, 33.3, 0, 7, 8, 6, 5, 4].map((value, index) => ({
    key: `r${index}`,
    label: `r${index}`,
    value,
  }))
  const root = await show(chart)
  const numbers = async () =>
    (await rankingRows(root)).map(({ number }) => number)
  expect(await numbers()).toEqual([
    '50\u00a0%',
    '33.3\u00a0%',
    '12.5\u00a0%',
    '8\u00a0%',
    '7\u00a0%',
  ])
  const button = root.querySelector('button')!
  expect(button.textContent).toBe('9 of 12\u00a0repositories')
  button.click()
  await chart.updateComplete
  expect(await numbers()).toHaveLength(9)
  expect((await rankingRows(root)).at(-1)!.width).toBe(0)
  expect(button.textContent).toBe('First 5 repositories')
  chart.items = chart.items.slice(0, 8)
  chart.total = 8
  await chart.updateComplete
  expect(await numbers()).toHaveLength(8)
  expect(root.querySelector('button')).toBeNull()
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

/** A time series of `length` days ending on 2026-12-31, with a forecast in its last three days. */
function longSeries(length: number) {
  const chart = new TimeSeries()
  chart.heading = 'How many repositories fail?'
  const end = Date.UTC(2026, 11, 31)
  const day = (offset: number) =>
    new Date(end - offset * 86_400_000).toISOString().slice(0, 10)
  chart.start = day(length - 1)
  chart.end = day(0)
  chart.forecastFrom = day(2)
  chart.series = [
    {
      key: 'failing',
      label: 'Failing',
      tone: 'failed',
      values: Array.from({ length }, (_, index) => index),
    },
  ]
  return chart
}

// @verifies REQ-0051. Every chart folds its table directly under the drawing, closed by default.
test('folds the table of every chart under the drawing, closed by default', async () => {
  const charts = [timeSeries(false), timeline()]
  for (const chart of charts) {
    const root = await show(chart)
    const details = root.querySelector<HTMLDetailsElement>(
      'figure > .foot > details',
    )!
    expect(details.open).toBe(false)
    expect(
      details.parentElement!.previousElementSibling?.previousElementSibling
        ?.localName,
    ).toBe('svg')
    expect(details.querySelector('summary')?.textContent).toBe('Show as table')
    expect(details.querySelector('pb-data-table')).not.toBeNull()
  }
  const [first, second] = charts.map(
    (chart) => chart.shadowRoot!.querySelector<HTMLDetailsElement>('details')!,
  )
  first!.open = true
  expect(second!.open).toBe(false)
})

// @verifies REQ-0051. A time series shows one row per week on the page and every day in print.
test.each([
  [7, 7],
  [8, 2],
  [90, 13],
  [400, 58],
])('tables %i days in %i rows on the page', async (length, expected) => {
  const root = await show(longSeries(length))
  const tables = [...root.querySelectorAll<DataTable>('details pb-data-table')]
  const [page] = tables
  expect(page!.rows).toHaveLength(expected)
  const chart = root.host as TimeSeries
  expect(page!.rows.at(-1)!.key).toBe(chart.end)
  const keys = page!.rows.map((row) => row.key)
  expect(keys).toEqual(keys.toSorted())
  expect(page!.columns.map((column) => column.label)).toEqual([
    'Day',
    'Failing',
    'Kind',
  ])
  expect(page!.rows.at(-1)!.cells.at(-1)).toBe('Forecast')
  const note = root.querySelector('details .sampled')
  if (length <= 7) {
    expect(tables).toHaveLength(1)
    expect(note).toBeNull()
    return
  }
  expect(note?.textContent).toBe(
    'One day per week is shown. Every day is in the export and in print.',
  )
  expect(page!.closest('.screen-only')).not.toBeNull()
  const print = root.querySelector<DataTable>('.print-only pb-data-table')!
  expect(print.rows).toHaveLength(length)
  expect(print.rows.map((row) => row.cells[1])).toEqual(
    Array.from({ length }, (_, index) => String(index)),
  )
})

// @verifies REQ-0051. A series in the table only is neither drawn nor in the legend, and areas of one tone differ by pattern.
test('fills areas of one tone by pattern and keeps a series in the table only out of the drawing', async () => {
  const chart = timeSeries(true)
  chart.series = [
    {
      key: 'a',
      label: 'Not passed in full',
      tone: 'failed',
      values: [1, 1, 2, 2],
    },
    {
      key: 'b',
      label: 'Version too old',
      tone: 'failed',
      pattern: 'hatched',
      values: [2, 2, 1, 1],
    },
    {
      key: 'c',
      label: 'No CI run',
      tone: 'warning',
      pattern: 'forced-stripes',
      values: [1, 1, 1, 1],
    },
    {
      key: 'd',
      label: 'Met',
      tone: 'passed',
      tableOnly: true,
      values: [90, 90, 90, 90],
    },
  ]
  const root = await show(chart)
  expect(root.querySelectorAll('path.area')).toHaveLength(3)
  expect(
    [...root.querySelectorAll('path.overlay')].map((path) => [
      path.getAttribute('class'),
      path.getAttribute('fill'),
    ]),
  ).toEqual([
    ['overlay hatched', 'url(#fill-hatched)'],
    ['overlay forced-stripes', 'url(#fill-forced-stripes)'],
  ])
  expect(root.querySelector('pattern#fill-hatched')).not.toBeNull()
  expect(
    [...root.querySelectorAll('.legend li')].map((entry) => [
      entry.textContent,
      entry.querySelector('.overlay')?.getAttribute('fill') ?? 'solid',
    ]),
  ).toEqual([
    ['Not passed in full', 'solid'],
    ['Version too old', 'url(#fill-hatched)'],
    ['No CI run', 'url(#fill-forced-stripes)'],
  ])
  // The value axis spans what is drawn, not the series in the table.
  expect(
    [...root.querySelectorAll('figure > svg text')].map((t) => t.textContent),
  ).not.toContain('90')
  expect(table(root).columns.map((column) => column.label)).toContain('Met')
})

// @verifies REQ-0051. Marked days are numbered from the earliest and listed under the drawing, one number per day.
test('numbers the marked days and lists them under the drawing', async () => {
  const chart = timeSeries(true)
  chart.markers = [
    { date: '2026-12-01', label: 'release 1.1 required' },
    { date: '2026-11-30', label: 'security 2.0 required' },
    { date: '2026-12-01', label: 'licensing 3.0 required' },
    { date: '2026-12-02', label: 'tests 1.0 required' },
    { date: '2026-12-20', label: 'outside 1.0 required' },
  ]
  const root = await show(chart)
  expect(
    [...root.querySelectorAll('text.mark-number')].map((t) => t.textContent),
  ).toEqual(['1', '2', '3'])
  expect(root.querySelectorAll('line.day-mark')).toHaveLength(3)
  const list = root.querySelector('ol.marks')!
  expect(list.closest('[aria-hidden]')).toBeNull()
  expect(
    [...list.querySelectorAll('li')].map((item) => [
      item.textContent?.replace(/\s+/gu, ' ').split(':')[0]?.trim(),
      item.querySelector<HTMLElement & { value: string }>('pb-date')?.value,
      item.textContent?.split(': ').at(-1),
    ]),
  ).toEqual([
    ['1 ·', '2026-11-30', 'security 2.0 required'],
    ['2 ·', '2026-12-01', 'release 1.1 required, licensing 3.0 required'],
    ['3 ·', '2026-12-02', 'tests 1.0 required'],
  ])
  expect([...root.querySelectorAll('.legend li')].at(-1)?.textContent).toBe(
    'Requirement started',
  )
  expect(list.compareDocumentPosition(root.querySelector('details')!)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  )
})
