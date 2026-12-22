import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  attestationCount,
  attestationPage,
  repositoryOverview,
  type Summary,
} from '../api/client'
import { HistoryView } from './history'

vi.mock(import('../api/client'), async (original) => ({
  ...(await original()),
  attestationCount: vi.fn(),
  attestationPage: vi.fn(),
  repositoryOverview: vi.fn(),
}))

const page = vi.mocked(attestationPage)
const countRead = vi.mocked(attestationCount)
const overview = vi.mocked(repositoryOverview)

const entry = (repository: string, permission: string) => ({
  repository,
  platform: repository.startsWith('gitlab.com') ? 'gitlab' : 'github',
  viewer_permission: permission,
})

const summary: Summary = {
  id: 'id-1',
  overall: 'PASS',
  repository: 'github.com/acme/widget',
  execution_points: ['check'],
  received_at: '2026-11-22T11:18:19Z',
  sender: 'sender',
  warn_count: 0,
  not_run_count: 0,
  result_count: 1,
}

function entries(...list: ReturnType<typeof entry>[]) {
  overview.mockResolvedValue({
    repositories: list,
    last_synced_at: null,
  } as never)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'))
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  entries(
    entry('github.com/acme/widget', 'push'),
    entry('github.com/globex/engine', 'pull'),
  )
  page.mockResolvedValue([summary])
  countRead.mockResolvedValue({ total: 1 })
})

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

const lastMonth = { from: '2026-11-23', to: '2026-12-22' }
const acme = { platform: 'github', host: 'github.com', owner: 'acme' }

function mount(search: string) {
  window.history.replaceState(null, '', `/evidence${search}`)
  const view = new HistoryView()
  view.search = search
  document.body.append(view)
  return view
}

const element = (view: HistoryView, selector: string) =>
  view.shadowRoot!.querySelector(selector)

const loaded = (view: HistoryView, selector = '#verdict') =>
  vi.waitFor(() => expect(element(view, selector)).not.toBeNull())

// @verifies REQ-0021, REQ-0022, REQ-0077.
test('reads the list and its count for the organization, mine and period of the address', async () => {
  const view = mount('?org=acme&mine=1&period=90&result=FAIL')
  await loaded(view)
  const query = {
    ...acme,
    mine: 'true',
    overall: ['FAIL'],
    from: '2026-09-24',
    to: '2026-12-22',
  }
  expect(page).toHaveBeenLastCalledWith(
    { ...query, limit: 100 },
    expect.any(AbortSignal),
  )
  expect(countRead).toHaveBeenLastCalledWith(query, expect.any(AbortSignal))
  expect(element(view, 'pb-scope-switch')).not.toBeNull()
  expect(element(view, 'pb-period-control')).toHaveProperty('value', 90)
})

// @verifies REQ-0021.
test('reads every repository without scope parameters and asks for the default of mine', async () => {
  const changes: unknown[] = []
  document.body.addEventListener('scope-change', (event) =>
    changes.push((event as CustomEvent).detail),
  )
  const view = mount('?mine=0')
  await loaded(view)
  expect(countRead).toHaveBeenLastCalledWith(lastMonth, expect.any(AbortSignal))
  view.remove()

  const unscoped = mount('')
  await loaded(unscoped)
  expect(countRead).toHaveBeenLastCalledWith(
    { ...lastMonth, mine: 'true' },
    expect.any(AbortSignal),
  )
  expect(changes).toEqual([{ scope: { mine: true }, history: 'replace' }])
})

// @verifies REQ-0021, REQ-0062.
test('takes no scope for the runs of one repository', async () => {
  const view = mount('?org=acme&repository=github.com%2Facme%2Fwidget')
  await loaded(view)
  expect(overview).not.toHaveBeenCalled()
  expect(element(view, 'pb-scope-switch')).toBeNull()
  expect(countRead).toHaveBeenLastCalledWith(
    { ...lastMonth, repository: 'github.com/acme/widget' },
    expect.any(AbortSignal),
  )
})

// @verifies REQ-0021, REQ-0022.
test('reads again from the first page when the period or the scope changes', async () => {
  const view = mount('?mine=0')
  await loaded(view)
  const changes: unknown[] = []
  view.addEventListener('filter-change', (event) =>
    changes.push((event as CustomEvent).detail),
  )
  element(view, 'pb-period-control')!.dispatchEvent(
    new CustomEvent('period-select', { detail: 400 }),
  )
  expect(changes).toEqual([{ search: '?mine=0&period=400', history: 'push' }])
  window.history.replaceState(null, '', '/evidence?mine=0&period=400')
  view.search = '?mine=0&period=400'
  await vi.waitFor(() =>
    expect(countRead).toHaveBeenLastCalledWith(
      { from: '2025-11-18', to: '2026-12-22' },
      expect.any(AbortSignal),
    ),
  )
  window.history.replaceState(null, '', '/evidence?org=acme&mine=0&period=400')
  view.search = '?org=acme&mine=0&period=400'
  await vi.waitFor(() =>
    expect(page).toHaveBeenLastCalledWith(
      { ...acme, from: '2025-11-18', to: '2026-12-22', limit: 100 },
      expect.any(AbortSignal),
    ),
  )
})

// @verifies REQ-0021.
test('lists no runs of an organization on several hosts and links each host', async () => {
  entries(
    entry('github.com/acme/widget', 'push'),
    entry('gitlab.com/acme/elsewhere', 'push'),
  )
  const view = mount('?org=acme&mine=0')
  await loaded(view, '.hosts')
  const hosts = element(view, '.hosts')!
  expect(hosts.textContent?.replaceAll(/\s+/gu, ' ').trim()).toBe(
    'Runs are kept per host, and this organization has owners on github.com and gitlab.com.',
  )
  expect(
    [...hosts.querySelectorAll('a')].map((link) => link.getAttribute('href')),
  ).toEqual([
    '/evidence?host=github.com&org=acme&mine=0',
    '/evidence?host=gitlab.com&org=acme&mine=0',
  ])
  expect(element(view, '#verdict, pb-data-table, pb-empty-state')).toBeNull()
  expect(page).not.toHaveBeenCalled()
  expect(countRead).not.toHaveBeenCalled()
})

// @verifies REQ-0021.
test('lists the runs of the host the address names', async () => {
  entries(
    entry('github.com/acme/widget', 'push'),
    entry('gitlab.com/acme/elsewhere', 'push'),
  )
  const view = mount('?org=acme&mine=0&host=gitlab.com')
  await loaded(view)
  expect(countRead).toHaveBeenLastCalledWith(
    { ...lastMonth, platform: 'gitlab', host: 'gitlab.com', owner: 'acme' },
    expect.any(AbortSignal),
  )
  expect(element(view, '.hosts [aria-current]')?.textContent).toBe('gitlab.com')
})

// @verifies REQ-0062.
test('offers all organizations for one the viewer cannot see', async () => {
  const view = mount('?org=nowhere&mine=0')
  await loaded(view, 'pb-empty-state')
  expect(element(view, 'pb-empty-state')?.getAttribute('heading')).toBe(
    'Organization not found',
  )
  expect(page).not.toHaveBeenCalled()
})
