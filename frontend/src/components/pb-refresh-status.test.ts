import { afterEach, expect, test, vi } from 'vitest'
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

const arc = (status: RefreshStatus) =>
  status.shadowRoot!.querySelector<SVGPathElement>('.arc-progress')!
const select = (status: RefreshStatus) =>
  status.shadowRoot!.querySelector('select')!

// @verifies REQ-0020.
test('names the interval menu, lists the intervals and exposes the current value', async () => {
  const status = new RefreshStatus()
  status.updatedAt = new Date()
  status.interval = 120_000
  document.body.append(status)
  await status.updateComplete
  const menu = select(status)
  expect(menu.getAttribute('aria-label')).toBe('Refresh interval')
  expect([...menu.options].map((option) => option.textContent!.trim())).toEqual(
    [
      '10\u00a0seconds',
      '30\u00a0seconds',
      '1\u00a0minute',
      '2\u00a0minutes',
      '5\u00a0minutes',
    ],
  )
  expect(menu.value).toBe('120000')
  expect(menu.selectedOptions[0]!.textContent!.trim()).toBe('2\u00a0minutes')
})

// @verifies REQ-0020.
test('defaults to 5\u00a0minutes', async () => {
  expect(select(await mount(new Date())).value).toBe('300000')
})

// @verifies REQ-0015.
test('uses the shared icon control focus ring on the interval select itself', async () => {
  const status = await mount(new Date())
  const menu = select(status)
  menu.focus()
  expect(menu.matches('.icon-control:focus-visible')).toBe(true)
  expect(
    status.shadowRoot!.querySelector('button')?.matches('.icon-control'),
  ).toBe(true)
  const css = RefreshStatus.styles.toString()
  expect(css).toMatch(
    /\.icon-control:focus-visible\s*\{\s*outline: var\(--focus-ring\);/u,
  )
  expect(css).toMatch(/\.icon-control\s*\{\s*background: var\(--surface\);/u)
  expect(css).toMatch(
    /\.icon-control:hover\s*\{\s*background: var\(--surface-hover\);/u,
  )
  expect(css).toMatch(/select\.icon-control\s*\{\s*appearance: none;/u)
})

// @verifies REQ-0020.
test('reports a chosen interval, which a native select lets the keyboard operate', async () => {
  const status = await mount(new Date())
  const chosen = vi.fn()
  status.addEventListener('interval-change', (event) =>
    chosen((event as CustomEvent<number>).detail),
  )
  const menu = select(status)
  menu.focus()
  menu.value = '10000'
  menu.dispatchEvent(new Event('change'))
  expect(chosen).toHaveBeenCalledWith(10_000)
  expect(menu.tabIndex).toBe(0)
})

// @verifies REQ-0020.
test.each([
  ['start', 0, 30_000, 0],
  ['middle', 15_000, 30_000, -15_000],
  ['end', 30_000, 30_000, -30_000],
  ['past the end', 45_000, 30_000, -30_000],
])(
  'fills the arrow arc over the interval: %s',
  async (_name, elapsed, interval, delay) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now })
    const status = new RefreshStatus()
    status.updatedAt = now
    status.interval = interval
    status.cycleStart = now.getTime() - elapsed
    document.body.append(status)
    await status.updateComplete
    const sheet = status.shadowRoot!.adoptedStyleSheets.at(-1)!
    const timing = (sheet.cssRules[0] as CSSStyleRule).style
    expect(timing.getPropertyValue('--arc-duration')).toBe(`${interval}ms`)
    expect(Number.parseFloat(timing.getPropertyValue('--arc-delay')) || 0).toBe(
      delay,
    )
    expect(arc(status).hasAttribute('style')).toBe(false)
  },
)

// @verifies REQ-0020.
test('restarts the fill when a new cycle begins or the interval changes', async () => {
  const status = await mount(new Date())
  const first = arc(status)
  status.cycleStart += 1000
  await status.updateComplete
  const second = arc(status)
  expect(second).not.toBe(first)
  status.interval = 10_000
  await status.updateComplete
  expect(arc(status)).not.toBe(second)
})

// @verifies REQ-0020.
test('moves the arc fill in steps and keeps the busy arrow still with reduced motion', () => {
  const css = RefreshStatus.styles.toString()
  const reduced = css.slice(css.indexOf('prefers-reduced-motion'))
  expect(reduced).toMatch(
    /\.arc-progress\s*\{\s*animation-timing-function: steps\(\d+\)/u,
  )
  expect(reduced).toMatch(/\.busy svg\.icon\s*\{\s*animation: none/u)
})

// @verifies REQ-0020.
test('fills along the muted arrow arc inside one decorative icon', async () => {
  const status = await mount(new Date())
  const path = arc(status)
  const button = status.shadowRoot!.querySelector('button')!
  const icon = button.querySelector('svg')!
  expect(icon.getAttribute('aria-hidden')).toBe('true')
  expect(path.namespaceURI).toBe('http://www.w3.org/2000/svg')
  expect(path.getAttribute('d')).toBe(
    icon.querySelector('.arc-track')!.getAttribute('d'),
  )
  expect(path.getAttribute('pathLength')).toBe('100')
  expect(button.querySelectorAll('svg')).toHaveLength(1)
  expect(button.querySelector('circle')).toBeNull()
})

// @verifies REQ-0020.
test('offers no interval menu and no interval progress when the view refreshes only on demand', async () => {
  const status = new RefreshStatus()
  status.updatedAt = new Date()
  status.interval = undefined
  document.body.append(status)
  await status.updateComplete
  const root = status.shadowRoot!
  expect(root.querySelector('button')?.getAttribute('aria-label')).toBe(
    'Refresh',
  )
  expect(root.querySelector('select')).toBeNull()
  expect(root.querySelector('.arc-progress')).toBeNull()
})
