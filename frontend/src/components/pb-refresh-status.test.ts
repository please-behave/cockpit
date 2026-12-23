import { afterEach, expect, test, vi } from 'vitest'
import { refreshIntervalLabel, refreshIntervals } from '../refresh-interval'
import { RefreshStatus } from './pb-refresh-status'
import { describeTime } from './pb-time'
import type { Tooltip } from './pb-tooltip'

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
})

const now = new Date('2026-11-22T12:00:00Z')
const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000)

// @verifies REQ-0020.
test.each([
  [0, 'Updated a few seconds ago'],
  [59, 'Updated a few seconds ago'],
  [60, 'Updated 1\u00a0minute\u00a0ago'],
  [119, 'Updated 1\u00a0minute\u00a0ago'],
  [120, 'Updated 2\u00a0minutes\u00a0ago'],
  [3600, 'Updated 1\u00a0hour\u00a0ago'],
])('describes %i seconds as "%s"', async (seconds, expected) => {
  vi.useFakeTimers({ toFake: ['Date'], now })
  const status = await mount(ago(seconds))
  expect(status.shadowRoot!.querySelector('time')?.textContent).toBe(expected)
})

async function mount(updatedAt: Date, busy = false) {
  const status = new RefreshStatus()
  status.updatedAt = updatedAt
  status.busy = busy
  document.body.append(status)
  await status.updateComplete
  return status
}

// @verifies REQ-0020.
test('shows the age with the exact time, a named button, and no live region', async () => {
  const status = await mount(new Date())
  const root = status.shadowRoot!
  expect(root.querySelector('time')?.textContent).toBe(
    'Updated a few seconds ago',
  )
  expect(root.querySelector<Tooltip>('pb-tooltip')!.description).toBe(
    describeTime(status.updatedAt),
  )
  expect(root.querySelector<Tooltip>('pb-tooltip')!.description).toContain(
    `${status.updatedAt.toISOString()} (UTC)`,
  )
  expect(root.querySelector('button')?.getAttribute('aria-label')).toBe(
    'Refresh',
  )
  expect(
    root.querySelector('[aria-live], [role=status], [role=alert]'),
  ).toBeNull()
})

// @verifies REQ-0020.
test('updates the text every 10\u00a0seconds without a request and stops when removed', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  const status = await mount(new Date())
  const text = () => status.shadowRoot!.querySelector('time')!.textContent
  expect(text()).toBe('Updated a few seconds ago')

  await vi.advanceTimersByTimeAsync(60_000)
  await status.updateComplete
  expect(text()).toBe('Updated 1\u00a0minute\u00a0ago')

  status.remove()
  expect(vi.getTimerCount()).toBe(0)
})

// @verifies REQ-0020.
test('requests a refresh and ignores clicks while busy', async () => {
  const status = await mount(new Date())
  const refresh = vi.fn()
  status.addEventListener('refresh', refresh)
  const button = status.shadowRoot!.querySelector('button')!
  button.click()
  expect(refresh).toHaveBeenCalledTimes(1)

  status.busy = true
  await status.updateComplete
  expect(button.getAttribute('aria-disabled')).toBe('true')
  expect(button.classList.contains('busy')).toBe(true)
  button.click()
  expect(refresh).toHaveBeenCalledTimes(1)
})

// @verifies REQ-0020.
test('offers the interval as a named menu that shows its value', async () => {
  const status = await mount(new Date())
  status.interval = 30_000
  await status.updateComplete
  const select = status.shadowRoot!.querySelector('select')!
  expect(select.getAttribute('aria-label')).toBe('Refresh interval')
  expect(select.selectedOptions[0]!.textContent).toBe('30\u00a0seconds')
  expect([...select.options].map((option) => option.textContent)).toEqual(
    refreshIntervals.map(refreshIntervalLabel),
  )

  const change = vi.fn()
  status.addEventListener('interval-change', (event) =>
    change((event as CustomEvent<number>).detail),
  )
  select.value = '0'
  select.dispatchEvent(new Event('change'))
  expect(change).toHaveBeenCalledWith(0)
})

const arc = (status: RefreshStatus) =>
  status.shadowRoot!.querySelector<SVGPathElement>('.arc-progress')

async function filling(interval: number, cycleStart: number | undefined) {
  const status = new RefreshStatus()
  status.updatedAt = now
  status.interval = interval
  status.cycleStart = cycleStart
  document.body.append(status)
  await status.updateComplete
  return status
}

// @verifies REQ-0020.
test.each([
  ['at the start', 0, 0],
  ['in the middle', 15_000, -15_000],
  ['past the end', 45_000, -30_000],
])(
  'fills the arc for the time until the next read %s',
  async (_, elapsed, delay) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now })
    const status = await filling(30_000, now.getTime() - elapsed)
    const sheet = status.shadowRoot!.adoptedStyleSheets.at(-1)!
    const timing = (sheet.cssRules[0] as CSSStyleRule).style
    expect(timing.getPropertyValue('--arc-duration')).toBe('30000ms')
    expect(Number.parseFloat(timing.getPropertyValue('--arc-delay')) || 0).toBe(
      delay,
    )
    expect(arc(status)!.hasAttribute('style')).toBe(false)
  },
)

// @verifies REQ-0020.
test('starts the arc anew with a new cycle and a new interval', async () => {
  const status = await filling(30_000, Date.now())
  const first = arc(status)
  status.cycleStart = Date.now() + 1000
  await status.updateComplete
  const second = arc(status)
  expect(second).not.toBe(first)
  status.interval = 10_000
  await status.updateComplete
  expect(arc(status)).not.toBe(second)
})

// @verifies REQ-0020.
test.each([
  ['with Off', 0, 1],
  ['without a running interval', 30_000, undefined],
])('draws no arc %s', async (_, interval, cycleStart) => {
  const status = await filling(interval, cycleStart)
  expect(arc(status)).toBeNull()
  expect(status.shadowRoot!.querySelector('.arc-track')).toBeNull()
})

// @verifies REQ-0020.
test('fills in steps with reduced motion', () => {
  const css = RefreshStatus.styles.toString()
  expect(css.slice(css.indexOf('prefers-reduced-motion'))).toMatch(
    /\.arc-progress\s*\{\s*animation-timing-function: steps\(\d+\)/u,
  )
})
