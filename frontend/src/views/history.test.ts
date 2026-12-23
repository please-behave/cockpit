import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  ApiError,
  attestationCount,
  attestationPage,
  repositoryOverview,
  type Summary,
} from '../api/client'
import type { CommitLink } from '../components/pb-commit-link'
import type { DataTable } from '../components/pb-data-table'
import type { FilterBar } from '../components/pb-filter-bar'
import type { ErrorState } from '../components/pb-error-state'
import type { StatusPill } from '../components/pb-status-pill'
import type { RelativeTime } from '../components/pb-relative-time'
import type { Presets } from '../components/pb-presets'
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

const period = { from: expect.any(String), to: expect.any(String) }

let observers: MockObserver[]

class MockObserver {
  readonly observed = new Set<Element>()
  constructor(
    readonly callback: IntersectionObserverCallback,
    readonly options?: IntersectionObserverInit,
  ) {
    observers.push(this)
  }
  observe(element: Element) {
    this.observed.add(element)
  }
  unobserve(element: Element) {
    this.observed.delete(element)
  }
  disconnect() {
    this.observed.clear()
  }
  reach() {
    this.callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    )
  }
}

const summary = (
  n: number,
  repository = 'github.com/acme/widget',
): Summary => ({
  id: `id-${String(n).padStart(4, '0')}`,
  overall: n % 2 ? 'FAIL' : 'PASS',
  repository,
  execution_points: ['check'],
  received_at: '2026-11-22T11:18:19Z',
  sender: 'sender',
  commit: '0123456789abcdef',
  warn_count: 0,
  not_run_count: 0,
  result_count: 1,
})

const range = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => summary(from + index))

beforeEach(() => {
  observers = []
  overview.mockResolvedValue({
    repositories: [],
    last_synced_at: null,
  } as never)
  countRead.mockResolvedValue({ total: 0 })
  vi.stubGlobal('IntersectionObserver', MockObserver)
})

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

async function mount() {
  const view = new HistoryView()
  document.body.append(view)
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector(
        'pb-data-table, pb-empty-state, pb-error-state',
      ),
    ).not.toBeNull(),
  )
  await view.updateComplete
  return view
}

async function tableRoot(view: HistoryView) {
  const table = view.shadowRoot!.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  return table.shadowRoot!
}

const hrefs = (view: HistoryView) =>
  [...view.shadowRoot!.querySelectorAll('pb-data-table')]
    .flatMap((table) => [
      ...table.shadowRoot!.querySelectorAll<RelativeTime>(
        'tbody td pb-relative-time',
      ),
    ])
    .map((time) =>
      time.shadowRoot?.querySelector('a[data-route]')?.getAttribute('href'),
    )

async function rowCount(view: HistoryView) {
  const root = await tableRoot(view)
  return root.querySelectorAll('tbody tr').length
}

const sentinel = (view: HistoryView) =>
  view.shadowRoot!.querySelector('.sentinel')!
const announcement = (view: HistoryView) =>
  view.shadowRoot!.querySelector('.assistive[role=status]')?.textContent

async function reach(view: HistoryView) {
  observers.at(-1)!.reach()
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector('[role=status]:not(.assistive)'),
    ).toBeNull(),
  )
  await view.updateComplete
}

// @verifies REQ-0021.
test('loads the first page of 100, shows the loading state and the heading', async () => {
  let complete!: (summaries: Summary[]) => void
  page.mockReturnValue(
    new Promise<Summary[]>((resolve) => {
      complete = resolve
    }),
  )
  const view = new HistoryView()
  document.body.append(view)
  await view.updateComplete
  const root = view.shadowRoot!
  expect(root.querySelector('[role=status]')?.textContent).toBe('Loading…')
  expect(root.activeElement).toBe(root.querySelector('h1'))
  expect(document.title).toBe('Runs | Please Behave')
  expect(page).toHaveBeenCalledWith(
    { ...period, limit: 100 },
    expect.any(AbortSignal),
  )

  complete(range(1, 100))
  await vi.waitFor(() =>
    expect(root.querySelector('pb-data-table')).not.toBeNull(),
  )
  expect(root.querySelector('[role=status]:not(.assistive)')).toBeNull()
})

// @verifies REQ-0021.
test('shows one row per attestation with its columns, links and tooltips', async () => {
  const report = {
    ...summary(1, 'github.com/acme/widget'),
    id: 'first?query',
    received_at: '2026-11-22T12:00:00Z',
  }
  page.mockResolvedValue([report, summary(2, 'gitlab.com/acme/other')])
  const view = await mount()
  const root = await tableRoot(view)
  expect(root.querySelector('caption.assistive')?.textContent).toBe('Runs')
  expect(
    [...root.querySelectorAll('thead th')].map((cell) =>
      cell.textContent?.trim(),
    ),
  ).toEqual([
    'Time',
    'Repository',
    'Commit',
    'Checkpoint',
    'Variant',
    'Result',
    'Reported by',
  ])
  expect(
    [...root.querySelectorAll('thead th')].map((cell) => cell.className),
  ).toEqual(Array.from({ length: 7 }, (_, index) => `column-${index} truncate`))

  const [first, second] = [...root.querySelectorAll('tbody tr')]
  const time = first!.querySelector<RelativeTime>('pb-relative-time')!
  expect(time.value).toBe('2026-11-22T12:00:00Z')
  await time.updateComplete
  const timestamp = time.shadowRoot!.querySelector('time')!
  expect(timestamp.textContent).toMatch(/ago$|^just now$/u)
  expect(timestamp.dateTime).toBe(report.received_at)
  expect(timestamp.hasAttribute('title')).toBe(false)

  const reported = timestamp.closest('a[data-route]')!
  expect(reported.getAttribute('href')).toBe('/runs/first%3Fquery')
  const exactTime = reported.getAttribute('aria-description')
  expect(exactTime).toContain('2026-11-22T12:00:00.000Z (UTC)')
  expect(reported.parentElement).toMatchObject({
    localName: 'pb-tooltip',
    externalTrigger: true,
    description: exactTime,
  })
  const link = first!.querySelector<HTMLAnchorElement>(
    'pb-tooltip > a[data-route]',
  )!
  expect(link.getAttribute('href')).toBe('/repositories/acme/widget')
  expect(link.textContent).toBe('widget')
  expect(link.getAttribute('aria-label')).toBe('github.com/acme/widget')
  expect(first!.querySelector('.repository-prefix')?.textContent).toBe('acme/')
  expect(link.parentElement).toMatchObject({
    localName: 'pb-tooltip',
    description: report.repository,
  })

  const commit = first!.querySelector<CommitLink>('pb-commit-link')!
  await commit.updateComplete
  const [commitPage, external] =
    commit.shadowRoot!.querySelectorAll<HTMLAnchorElement>('a')
  expect(commitPage!.getAttribute('href')).toContain('/commits/detail?')
  expect(commitPage!.querySelector('code')!.textContent).toBe('0123456')
  expect(external!.getAttribute('href')).toBe(
    'https://github.com/acme/widget/commit/0123456789abcdef',
  )
  expect(external!.target).toBe('_blank')
  expect(external!.rel).toBe('noopener noreferrer')
  expect(external!.getAttribute('aria-label')).toContain('on GitHub')

  const plain = second!.querySelector<CommitLink>('pb-commit-link')!
  await plain.updateComplete
  expect(plain.shadowRoot!.querySelector('a')).toBeNull()
  expect(plain.shadowRoot!.querySelector('code')!.textContent).toBe('0123456')

  expect(
    [...root.querySelectorAll<StatusPill>('pb-status-pill')].map(
      (pill) => pill.status,
    ),
  ).toEqual(['FAIL', 'PASS'])
})

// @verifies REQ-0021.
test('shows linked and unlinked hook runs separately and prefers a reported commit', async () => {
  const markup = '<img src=x onerror=alert(1)>'
  const { commit, ...withoutCommit } = summary(1)
  const linkedCommit = 'e'.repeat(40)
  page.mockResolvedValue([
    {
      ...withoutCommit,
      agent: markup,
      sender: 'workstation',
      execution_points: ['pre-commit'],
      linked_commit: linkedCommit,
    },
    {
      ...withoutCommit,
      id: summary(2).id,
      execution_points: ['commit-msg'],
    },
    { ...summary(3), linked_commit: linkedCommit, auth_method: 'github_oidc' },
  ])
  const view = await mount()
  const root = await tableRoot(view)
  const [linked, unlinked, check] = [...root.querySelectorAll('tbody tr')]
  const cells = (row: Element | undefined) =>
    [...row!.querySelectorAll('td')].map((cell) => cell.textContent?.trim())
  const pointAndSender = (row: Element | undefined) => {
    const values = cells(row)
    return [values[3], values[6]]
  }
  expect(pointAndSender(linked)).toEqual([
    'pre-commit',
    `workstation/${markup} · authentication not recorded`,
  ])
  expect(linked!.querySelector('img')).toBeNull()
  expect(linked!.querySelector('pb-commit-link')).toHaveProperty(
    'commit',
    linkedCommit,
  )
  expect(cells(unlinked)[2]).toBe('')
  expect(unlinked!.querySelector('pb-commit-link')).toBeNull()
  expect(pointAndSender(check)).toEqual(['CI', 'sender'])
  expect(check!.querySelector('pb-commit-link')).toHaveProperty(
    'commit',
    commit,
  )
})

// @verifies REQ-0021.
test('has an explicit empty state without table and sentinel', async () => {
  page.mockResolvedValue([])
  const view = await mount()
  const root = view.shadowRoot!
  expect(root.querySelector('pb-empty-state')!.getAttribute('message')).toBe(
    'No run was reported in this period.',
  )
  expect(root.querySelector('pb-data-table, .sentinel')).toBeNull()
})

// @verifies REQ-0022.
test('loads follow-up pages with the cursor until a short page ends the list', async () => {
  page.mockResolvedValueOnce(
    Array.from({ length: 100 }, (_, i) => summary(1000 - i)),
  )
  const view = await mount()
  expect(observers).toHaveLength(1)
  expect(observers[0]!.options).toEqual({
    root: null,
    rootMargin: `0px 0px ${window.innerHeight}px`,
  })
  expect(observers[0]!.observed.has(sentinel(view))).toBe(true)
  expect(announcement(view)).toBe('100 runs loaded.')
  const lastOfFirst = 'id-0901'
  expect(page.mock.calls).toHaveLength(1)

  page.mockResolvedValueOnce(
    Array.from({ length: 100 }, (_, i) => summary(900 - i)),
  )
  await reach(view)
  expect(page).toHaveBeenLastCalledWith(
    { ...period, before: lastOfFirst, limit: 100 },
    expect.any(AbortSignal),
  )
  expect(await rowCount(view)).toBe(200)
  expect(announcement(view)).toBe('200 runs loaded.')

  page.mockResolvedValueOnce([summary(800), summary(799)])
  await reach(view)
  expect(page).toHaveBeenLastCalledWith(
    { ...period, before: 'id-0801', limit: 100 },
    expect.any(AbortSignal),
  )
  expect(await rowCount(view)).toBe(202)
  expect(view.shadowRoot!.textContent).not.toContain(
    'No older attestations exist.',
  )
  expect(
    view.shadowRoot!.querySelector('[role=status]:not(.assistive)'),
  ).toBeNull()
  expect(announcement(view)).toBe('All 202 runs loaded.')

  observers[0]!.reach()
  await view.updateComplete
  expect(page).toHaveBeenCalledTimes(3)
  expect(new Set(hrefs(view)).size).toBe(202)
  expect(hrefs(view)[0]).toBe('/runs/id-1000')
  expect(hrefs(view).at(-1)).toBe('/runs/id-0799')
  const header = (await tableRoot(view)).querySelector('thead')!
  expect(header.querySelector('button')).toBeNull()
  const sorted = header.querySelector('[aria-sort="descending"]')!
  expect(sorted.textContent?.trim()).toBe('Time')
  expect(sorted.querySelector('pb-icon')?.getAttribute('name')).toBe(
    'sort-descending',
  )
})

// @verifies REQ-0022.
test('announces a short first page as the end without a visible message', async () => {
  page.mockResolvedValue(range(1, 1))
  const view = await mount()
  expect(view.shadowRoot!.textContent).not.toContain(
    'No older attestations exist.',
  )
  expect(
    view.shadowRoot!.querySelector('[role=status]:not(.assistive)'),
  ).toBeNull()
  expect(announcement(view)).toBe('All 1 run loaded.')
  observers[0]!.reach()
  await view.updateComplete
  expect(page).toHaveBeenCalledTimes(1)
})

// @verifies REQ-0022.
test('shows rows that arrive twice once and keeps their order', async () => {
  const firstPage = Array.from({ length: 100 }, (_, i) => summary(500 - i))
  page.mockResolvedValueOnce(firstPage)
  const view = await mount()
  page.mockResolvedValueOnce([
    summary(401),
    summary(400),
    ...Array.from({ length: 98 }, (_, i) => summary(399 - i)),
  ])
  await reach(view)
  expect(await rowCount(view)).toBe(199)
  expect(new Set(hrefs(view)).size).toBe(199)
  expect(hrefs(view).slice(98, 101)).toEqual([
    '/runs/id-0402',
    '/runs/id-0401',
    '/runs/id-0400',
  ])
  expect(page).toHaveBeenLastCalledWith(
    { ...period, before: 'id-0401', limit: 100 },
    expect.any(AbortSignal),
  )
})

// @verifies REQ-0022.
test('stops when a full page adds no new row instead of asking for it again', async () => {
  const firstPage = Array.from({ length: 100 }, (_, i) => summary(500 - i))
  page.mockResolvedValueOnce(firstPage)
  const view = await mount()
  page.mockResolvedValueOnce(firstPage)
  await reach(view)
  expect(await rowCount(view)).toBe(100)
  expect(announcement(view)).toBe('All 100 runs loaded.')
  observers[0]!.reach()
  await view.updateComplete
  expect(page).toHaveBeenCalledTimes(2)
})

// @verifies REQ-0022.
test('loads one page at a time and checks the sentinel again after each page', async () => {
  page.mockResolvedValueOnce(
    Array.from({ length: 100 }, (_, i) => summary(900 - i)),
  )
  const view = await mount()
  let complete!: (summaries: Summary[]) => void
  page.mockReturnValueOnce(
    new Promise<Summary[]>((resolve) => {
      complete = resolve
    }),
  )
  observers[0]!.reach()
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector('[role=status]:not(.assistive)')
        ?.textContent,
    ).toBe('Loading older runs…'),
  )
  observers[0]!.reach()
  expect(page).toHaveBeenCalledTimes(2)
  expect(announcement(view)).toBe('')
  const rows = await rowCount(view)

  complete([summary(800)])
  await vi.waitFor(() =>
    expect(announcement(view)).toBe('All 101 runs loaded.'),
  )
  expect(await rowCount(view)).toBe(rows + 1)
  expect(observers[0]!.observed.has(sentinel(view))).toBe(true)
})

// @verifies REQ-0022.
test('keeps loaded rows on a failed later page, offers an inline retry and continues', async () => {
  page.mockResolvedValueOnce(
    Array.from({ length: 100 }, (_, i) => summary(900 - i)),
  )
  const view = await mount()
  page.mockRejectedValueOnce(new ApiError('ledger_unavailable'))
  observers[0]!.reach()
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('pb-error-state')).not.toBeNull(),
  )
  const error = view.shadowRoot!.querySelector<ErrorState>('pb-error-state')!
  await error.updateComplete
  expect(error.heading).toBe('Older runs unavailable')
  expect(await rowCount(view)).toBe(100)
  expect(
    view.shadowRoot!.querySelector('[role=status]:not(.assistive)'),
  ).toBeNull()
  expect(announcement(view)).toBe('')

  observers[0]!.reach()
  await view.updateComplete
  expect(page).toHaveBeenCalledTimes(2)

  page.mockResolvedValueOnce([summary(800)])
  error.shadowRoot!.querySelector('button')!.click()
  await vi.waitFor(() =>
    expect(announcement(view)).toBe('All 101 runs loaded.'),
  )
  expect(view.shadowRoot!.querySelector('pb-error-state')).toBeNull()
  expect(await rowCount(view)).toBe(101)
  expect(page).toHaveBeenLastCalledWith(
    { ...period, before: 'id-0801', limit: 100 },
    expect.any(AbortSignal),
  )
})

// @verifies REQ-0003.
test('shows the existing error state for a failed first page and retries it', async () => {
  page
    .mockRejectedValueOnce(new ApiError('ledger_unavailable'))
    .mockResolvedValueOnce(range(1, 2))
  const view = await mount()
  const error = view.shadowRoot!.querySelector<ErrorState>('pb-error-state')!
  await error.updateComplete
  expect(error.heading).toBe('Ledger unavailable')
  expect(view.shadowRoot!.querySelector('.sentinel, pb-data-table')).toBeNull()

  error.shadowRoot!.querySelector('button')!.click()
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('pb-data-table')).not.toBeNull(),
  )
  expect(await rowCount(view)).toBe(2)
  expect(view.shadowRoot!.activeElement).toBe(
    view.shadowRoot!.querySelector('h1'),
  )
})

// @verifies REQ-0022.
test('abandons a pending page when the view is removed', async () => {
  page.mockResolvedValueOnce(
    Array.from({ length: 100 }, (_, i) => summary(900 - i)),
  )
  const view = await mount()
  page.mockReturnValueOnce(new Promise(() => {}))
  observers[0]!.reach()
  await vi.waitFor(() => expect(page).toHaveBeenCalledTimes(2))
  view.remove()
  expect(page.mock.calls[1]![1].aborted).toBe(true)
  expect(observers[0]!.observed.size).toBe(0)
})

// @verifies REQ-0020.
test('refreshes by itself at the interval, but not while older runs load', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  page.mockResolvedValueOnce(range(2, 100))
  const view = await mount()
  let complete!: (summaries: Summary[]) => void
  page.mockReturnValueOnce(
    new Promise<Summary[]>((resolve) => {
      complete = resolve
    }),
  )
  observers[0]!.reach()
  await vi.advanceTimersByTimeAsync(300_000)
  expect(page).toHaveBeenCalledTimes(2)

  complete(range(102, 20))
  page.mockResolvedValue(range(2, 100))
  await vi.waitFor(() =>
    expect(announcement(view)).toBe('All 120 runs loaded.'),
  )
  await vi.advanceTimersByTimeAsync(300_000)
  expect(page).toHaveBeenCalledTimes(3)
  expect(hrefs(view)).toHaveLength(120)
  vi.useRealTimers()
})

// @verifies REQ-0020, REQ-0022.
test('a refresh prepends entries without re-anchoring the page or dropping loaded rows', async () => {
  page
    .mockResolvedValueOnce(range(2, 100))
    .mockResolvedValueOnce(range(102, 20))
  const view = await mount()
  await reach(view)
  expect(await rowCount(view)).toBe(120)

  page.mockResolvedValueOnce([summary(1), ...range(2, 99)])
  await view.refresh()
  await vi.waitFor(() => expect(hrefs(view)[0]).toBe('/runs/id-0001'))
  expect(hrefs(view)).toHaveLength(121)
  const sheet = view.shadowRoot!.adoptedStyleSheets.at(-1)!
  expect(
    [...sheet.cssRules].some((rule) =>
      /:host\s*\{\s*overflow-anchor:\s*none/u.test(rule.cssText),
    ),
  ).toBe(true)
  expect(hrefs(view)[1]).toBe('/runs/id-0002')
  expect(page).toHaveBeenLastCalledWith(
    { ...period, limit: 100 },
    expect.any(AbortSignal),
  )
  expect(
    view.shadowRoot!.querySelector('[role=status]:not(.assistive)'),
  ).toBeNull()
})

// @verifies REQ-0022.
test('a refresh page without a loaded entry replaces the list', async () => {
  page
    .mockResolvedValueOnce(range(500, 100))
    .mockResolvedValueOnce(range(600, 20))
  const view = await mount()
  await reach(view)
  expect(await rowCount(view)).toBe(120)

  page.mockResolvedValueOnce(range(1, 100))
  view.refresh()
  await vi.waitFor(() => expect(hrefs(view)[0]).toBe('/runs/id-0001'))
  expect(hrefs(view)).toHaveLength(100)
  expect(announcement(view)).toBe('100 runs loaded.')
})

// @verifies REQ-0022.
test('a failed refresh keeps the loaded entries and shows the notice', async () => {
  page.mockResolvedValueOnce(range(1, 100))
  const view = await mount()
  page.mockRejectedValueOnce(new ApiError('ledger_unavailable'))
  view.refresh()
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector('[role=status]:not(.assistive)')
        ?.textContent,
    ).toContain('could not be refreshed'),
  )
  expect(await rowCount(view)).toBe(100)
  expect(view.shadowRoot!.querySelector('pb-error-state')).toBeNull()
})

function filterBar(view: HistoryView) {
  return view.shadowRoot!.querySelector<FilterBar>('pb-filter-bar')!
}

function listen(view: HistoryView) {
  const changes: { search: string; history: string }[] = []
  view.addEventListener('filter-change', (event) =>
    changes.push((event as CustomEvent).detail),
  )
  return changes
}

// @verifies REQ-0021.
test('sends the filters of the address to the ledger and keeps them for later pages', async () => {
  page.mockResolvedValueOnce(range(101, 100)).mockResolvedValue([])
  const view = new HistoryView()
  view.search =
    '?q=widget&reported-by=ci&reported-by=bot&checkpoint=deploy&variant=JDK+21&result=FAIL&repository=github.com%2Facme%2Fwidget'
  document.body.append(view)
  await vi.waitFor(() => expect(observers.length).toBeGreaterThan(0))
  const filters = {
    q: 'widget',
    sender: ['ci', 'bot'],
    execution_point: ['deploy'],
    context: ['JDK 21'],
    overall: ['FAIL'],
    repository: 'github.com/acme/widget',
  }
  expect(page).toHaveBeenLastCalledWith(
    { ...filters, ...period, limit: 100 },
    expect.any(AbortSignal),
  )
  await view.updateComplete
  await reach(view)
  expect(page).toHaveBeenLastCalledWith(
    { ...filters, ...period, before: 'id-0200', limit: 100 },
    expect.any(AbortSignal),
  )
})

// @verifies REQ-0021.
test('ignores a search without terms and keeps one repository', async () => {
  page.mockResolvedValue([])
  const view = new HistoryView()
  view.search = '?q=%20&repository=a&repository=b'
  document.body.append(view)
  await vi.waitFor(() => expect(page).toHaveBeenCalled())
  expect(page).toHaveBeenLastCalledWith(
    { repository: 'b', ...period, limit: 100 },
    expect.any(AbortSignal),
  )
})

// @verifies REQ-0021.
test('reads again from the first page when the filter changes and drops stale pages', async () => {
  page.mockResolvedValueOnce(range(1, 100))
  const view = await mount()
  expect(await rowCount(view)).toBe(100)

  let stale!: AbortSignal
  page.mockImplementationOnce((_, signal) => {
    stale = signal!
    return new Promise(() => {})
  })
  const more = observers.at(-1)!
  more.reach()
  await vi.waitFor(() => expect(stale).toBeDefined())

  page.mockResolvedValueOnce([summary(500)])
  view.search = '?result=PASS'
  await vi.waitFor(() => expect(rowCount(view)).resolves.toBe(1))
  expect(stale.aborted).toBe(true)
  expect(page).toHaveBeenLastCalledWith(
    { overall: ['PASS'], ...period, limit: 100 },
    expect.any(AbortSignal),
  )
  expect(announcement(view)).toBe('All 1 run loaded.')
})

// @verifies REQ-0021.
test('shows an empty state for a filter without matches and keeps the filter bar', async () => {
  page.mockResolvedValue([])
  const view = new HistoryView()
  view.search = '?reported-by=nobody'
  document.body.append(view)
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector('pb-empty-state')?.getAttribute('heading'),
    ).toBe('No matching runs'),
  )
  expect(filterBar(view)).not.toBeNull()
})

// @verifies REQ-0021.
test('declares the filter keys and suggests senders and execution points of the loaded pages', async () => {
  page.mockResolvedValue([
    { ...summary(1), sender: 'ci', execution_points: ['deploy', 'build'] },
    { ...summary(2), sender: 'bot', execution_points: ['build'] },
  ])
  const view = await mount()
  const { fields } = filterBar(view)
  expect(fields.map(({ key }) => key)).toEqual([
    'result',
    'checkpoint',
    'reported-by',
    'variant',
    'repository',
  ])
  const result = fields.find(({ key }) => key === 'result')
  expect(result?.fixed).toEqual(['FAIL', 'ERROR', 'PASS'])
  expect(result?.fixed?.map((value) => result.label!(value))).toEqual([
    'Failed',
    'Could not run',
    'Passed',
  ])
  expect(fields.find(({ key }) => key === 'checkpoint')?.values).toEqual([
    'build',
    'deploy',
  ])
  expect(fields.find(({ key }) => key === 'reported-by')?.values).toEqual([
    'bot',
    'ci',
  ])
})

// @verifies REQ-0021.
test('adds a filter from a cell and replaces the single repository', async () => {
  page.mockResolvedValue([
    { ...summary(1), sender: 'ci', execution_points: ['deploy', 'build'] },
  ])
  const view = await mount()
  const changes = listen(view)
  const buttons = [
    ...(await tableRoot(view)).querySelectorAll<HTMLButtonElement>(
      'button.filter-cell',
    ),
  ]
  expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
    'Filter by repository: github.com/acme/widget',
    'Filter by checkpoint: deploy',
    'Filter by checkpoint: build',
    'Filter by result: Failed',
    'Filter by reported-by: ci',
  ])
  view.search = '?repository=github.com%2Fother%2Frepository'
  await view.updateComplete
  buttons[0]!.click()
  buttons[4]!.click()
  expect(changes).toEqual([
    {
      search: '?repository=github.com%2Facme%2Fwidget',
      history: 'push',
    },
    {
      search: '?repository=github.com%2Fother%2Frepository&reported-by=ci',
      history: 'push',
    },
  ])
})

// @verifies REQ-0021.
test('shows the context as escaped text with its own filter and suggests the loaded contexts', async () => {
  const markup = '<img src=x onerror=alert(1)>'
  page.mockResolvedValue([
    { ...summary(1), context: 'JDK 21' },
    { ...summary(2), context: markup },
    { ...summary(3), context: 'JDK 17' },
    summary(4),
  ])
  const view = await mount()
  const root = await tableRoot(view)
  const rows = [...root.querySelectorAll('tbody tr')]
  expect(
    rows.map((row) => row.querySelectorAll('td')[4]?.textContent?.trim()),
  ).toEqual(['JDK 21', markup, 'JDK 17', ''])
  expect(root.querySelector('img')).toBeNull()
  expect(
    rows.map((row) =>
      [...row.querySelectorAll('button.filter-cell')]
        .map((button) => button.getAttribute('aria-label'))
        .filter((label) => label?.startsWith('Filter by variant')),
    ),
  ).toEqual([
    ['Filter by variant: JDK 21'],
    [`Filter by variant: ${markup}`],
    ['Filter by variant: JDK 17'],
    [],
  ])
  expect(
    filterBar(view).fields.find(({ key }) => key === 'variant')?.values,
  ).toEqual([markup, 'JDK 17', 'JDK 21'])
  const changes = listen(view)
  rows[0]!
    .querySelector<HTMLButtonElement>(
      'button[aria-label="Filter by variant: JDK 21"]',
    )!
    .click()
  expect(changes).toEqual([{ search: '?variant=JDK+21', history: 'push' }])
})

// @verifies REQ-0021.
test('bounds each repeatable filter to the ledger limit of ten values', async () => {
  page.mockResolvedValue([])
  const view = new HistoryView()
  view.search = `?${Array.from({ length: 12 }, (_, index) => `reported-by=s${index}`).join('&')}`
  document.body.append(view)
  await vi.waitFor(() => expect(page).toHaveBeenCalled())
  const [{ sender }] = page.mock.lastCall!
  expect(sender).toEqual(Array.from({ length: 10 }, (_, i) => `s${i + 2}`))
})

const verdict = (view: HistoryView) =>
  view
    .shadowRoot!.querySelector('#verdict')
    ?.textContent?.replaceAll('\u00a0', ' ')

// @verifies REQ-0021.
test.each([
  [
    'the period while older runs remain',
    '',
    range(1, 100),
    3213,
    '3,213 runs in the last 30 days. Newest 100: 50 failed.',
  ],
  [
    'every run that matches other filters than the result once all are loaded',
    '?repository=github.com%2Facme%2Fwidget&reported-by=sender&period=90',
    [summary(1), { ...summary(2), overall: 'ERROR' }, summary(4)],
    3,
    '3 runs in the last 90 days: 1 failed, 1 could not run.',
  ],
  [
    'the only run, which passed',
    '',
    [summary(2)],
    1,
    '1 run in the last 30 days: passed.',
  ],
  [
    'one selected result, which the filter names already',
    '?result=FAIL',
    range(1, 100),
    3213,
    '3,213 runs in the last 30 days.',
  ],
  [
    'two selected results',
    '?result=FAIL&result=ERROR',
    [summary(1), { ...summary(2), overall: 'ERROR' }],
    2,
    '2 runs in the last 30 days: 1 failed, 1 could not run.',
  ],
  [
    'runs that all passed',
    '',
    [summary(2), summary(4)],
    2,
    '2 runs in the last 30 days: all passed.',
  ],
  [
    'no run for a filter',
    `?${new URLSearchParams({ rule_source: '', rule_path: '', rule_id: 'local' })}`,
    [],
    0,
    'No run in the last 30 days matches these filters.',
  ],
  ['no run at all', '', [], 0, 'No run in the last 30 days.'],
  [
    'the runs of one repository',
    '?repository=github.com%2Facme%2Fwidget',
    [summary(1), summary(2)],
    2,
    '2 runs in the last 30 days: 1 failed.',
  ],
] as const)(
  'words the verdict for %s with the number of the ledger',
  async (_, search, runs, total, sentence) => {
    page.mockResolvedValue([...runs])
    countRead.mockResolvedValue({ total })
    const view = new HistoryView()
    view.search = search
    document.body.append(view)
    await vi.waitFor(() => expect(verdict(view)).toBe(sentence))
  },
)

// @verifies REQ-0021, REQ-0036.
test('offers the result presets without counts, keeping every other parameter', async () => {
  page.mockResolvedValue([])
  const view = new HistoryView()
  view.search = '?repository=a&result=ERROR'
  document.body.append(view)
  await vi.waitFor(() => expect(page).toHaveBeenCalled())
  await view.updateComplete
  const presets = view.shadowRoot!.querySelector<Presets>('pb-presets')!
  expect(
    presets.items.map(({ label, href, count, current }) => ({
      label,
      href,
      count,
      current,
    })),
  ).toEqual([
    {
      label: 'All',
      href: '/evidence?repository=a',
      count: undefined,
      current: false,
    },
    {
      label: 'Failed',
      href: '/evidence?repository=a&result=FAIL',
      count: undefined,
      current: false,
    },
    {
      label: 'Could not run',
      href: '/evidence?repository=a&result=ERROR',
      count: undefined,
      current: true,
    },
    {
      label: 'Passed',
      href: '/evidence?repository=a&result=PASS',
      count: undefined,
      current: false,
    },
  ])
  await presets.updateComplete
  expect(presets.shadowRoot!.querySelector('.count')).toBeNull()
})

const licenseRule = {
  rule_source: 'github.com/acme/rules',
  rule_path: 'checks/license',
  rule_id: 'license-file',
}

// @verifies REQ-0021.
test('passes one rule with its version and result to the ledger and shows it as one removable chip', async () => {
  page.mockResolvedValue([])
  const view = new HistoryView()
  view.search = `?${new URLSearchParams({ ...licenseRule, rule_version: '2.0', rule_status: 'FAIL', repository: 'a' })}`
  document.body.append(view)
  await vi.waitFor(() => expect(page).toHaveBeenCalled())
  expect(page).toHaveBeenLastCalledWith(
    {
      ...licenseRule,
      rule_version: '2.0',
      rule_status: 'FAIL',
      repository: 'a',
      ...period,
      limit: 100,
    },
    expect.any(AbortSignal),
  )
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector('pb-empty-state')?.getAttribute('heading'),
    ).toBe('No matching runs'),
  )
  const chip = view.shadowRoot!.querySelector('.rule-chip')!
  expect(chip.querySelector('span')?.textContent).toBe(
    'Rule license-file 2.0: Failed',
  )
  const changes = listen(view)
  chip.querySelector('button')!.click()
  expect(changes).toEqual([{ search: '?repository=a', history: 'push' }])
})

// @verifies REQ-0021.
test.each([
  ['without the source', { rule_path: 'p', rule_id: 'x' }],
  ['without an identifier', { rule_source: '', rule_path: '', rule_id: '' }],
])('ignores a rule %s', async (_, params) => {
  page.mockResolvedValue([])
  const view = new HistoryView()
  view.search = `?${new URLSearchParams(params)}`
  document.body.append(view)
  await vi.waitFor(() => expect(page).toHaveBeenCalled())
  expect(page).toHaveBeenLastCalledWith(
    { ...period, limit: 100 },
    expect.any(AbortSignal),
  )
  await view.updateComplete
  expect(view.shadowRoot!.querySelector('.rule-chip')).toBeNull()
})
