// @verifies REQ-0004, REQ-0015, REQ-0016, REQ-0030, REQ-0031, REQ-0036.
import { afterEach, expect, test, vi } from 'vitest'
import { CockpitApp } from '../components/app'
import type { ReleaseSummary } from '../api/client'
import type { DataTable } from '../components/pb-data-table'
import type { RelativeTime } from '../components/pb-relative-time'
import type { RuleSetChip } from '../components/pb-rule-set-chip'
import type { RuleSetSummary } from '../components/pb-rule-set-summary'
import type { StatusPill } from '../components/pb-status-pill'
import type { Tooltip } from '../components/pb-tooltip'
import { respond, fixtureCounts } from '../../../tools/preview/fixtures.mjs'
import type { ReleasesView } from './releases'
import { releasePath, repositoryPath, ruleSetPath } from './router'

const repository = 'github.com/acme/return-navigation'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mockPreview() {
  const fetch = vi.fn(async (path: string) => {
    const fixture = respond(path)!
    return Response.json(fixture.body, { status: fixture.status })
  })
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  return fetch
}

async function open(path: string) {
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  return app
}

async function loaded(app: CockpitApp) {
  const view = app.shadowRoot!.querySelector<ReleasesView>('pb-releases')!
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('pb-data-table')).not.toBeNull(),
  )
  return view
}

test('lists the latest releases across pages with attention first and escapes stored text', async () => {
  const fetch = mockPreview()
  const app = await open('/releases')
  const { shadowRoot: root } = await loaded(app)
  expect(root!.querySelector('h1.assistive')?.textContent).toBe('Releases')
  const table = root!.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  expect(
    table.shadowRoot!.querySelector('caption.assistive')?.textContent,
  ).toBe('Releases')
  expect(
    [...table.shadowRoot!.querySelectorAll('thead th')].map((cell) =>
      cell.textContent?.trim(),
    ),
  ).toEqual([
    'Repository',
    'Evidence',
    'Newest version',
    'Reported',
    'Completed Rule Sets',
    'Sender',
  ])
  const rows = [...table.shadowRoot!.querySelectorAll('tbody tr')]
  expect(rows).toHaveLength(fixtureCounts.latestReleases)
  const names = rows.map(
    (row) => row.querySelector('th a')!.getAttribute('aria-label')!,
  )
  expect(names.slice(0, 4)).toEqual([
    'github.com/acme/evidence-error',
    'github.com/acme/failing-evidence',
    'github.com/acme/missing-evidence',
    expect.stringMatching(/^github.com\/.{100,}/u),
  ])
  expect(names.slice(4)).toEqual(
    names.slice(4).sort((a, b) => a.localeCompare(b)),
  )
  expect(names).not.toContain('github.com/acme/empty')
  const pills = rows.map(
    (row) => row.querySelector<StatusPill>('pb-status-pill')!,
  )
  expect(pills.slice(0, 3).map((pill) => pill.status)).toEqual([
    'ERROR',
    'FAIL',
    'No evidence',
  ])
  expect(pills.every((pill) => !pill.hasAttribute('variant'))).toBe(true)
  const [, , noEvidence] = pills
  await noEvidence!.updateComplete
  expect(
    noEvidence!.shadowRoot?.querySelector('pb-icon')?.getAttribute('name'),
  ).toBe('dash')
  expect(
    rows[2]!.querySelector<RuleSetSummary>('pb-rule-set-summary')!.sets,
  ).toEqual([])

  const latest = rows[names.indexOf(repository)]
  const [deepLink, versionLink] =
    latest!.querySelectorAll<HTMLAnchorElement>('a')
  expect(deepLink!.textContent).toBe('return-navigation')
  expect(latest!.querySelector('.repository-prefix')?.textContent).toBe('acme/')
  expect(versionLink!.textContent).toBe('2.0')
  expect(versionLink!.getAttribute('href')).toBe(releasePath(repository, '2.0'))
  const summary = latest!.querySelector<RuleSetSummary>('pb-rule-set-summary')!
  await summary.updateComplete
  expect(summary.shadowRoot?.querySelector('button')?.textContent).toBe(
    '2 Rule Sets',
  )
  const chips = [
    ...summary.shadowRoot!.querySelectorAll<RuleSetChip>('pb-rule-set-chip'),
  ]
  expect(chips.map((candidate) => candidate.label)).toEqual([
    expect.stringMatching(/^Repository baseline\u00a0·\u00a0[0-9]+\.[0-9]+$/u),
    expect.stringMatching(
      /Security and release readiness.*\u00a0·\u00a0[0-9]+\.[0-9]+$/u,
    ),
  ])
  expect(chips.map((candidate) => candidate.href)).toEqual(
    summary.sets.map((set) => ruleSetPath(set, set.version)),
  )
  const recorded = latest!.querySelector<RelativeTime>('pb-relative-time')!
  await recorded.updateComplete
  const tooltip = recorded.shadowRoot!.querySelector<Tooltip>('pb-tooltip')!
  expect(tooltip.description).toContain('2026')
  expect(
    recorded.shadowRoot?.querySelector('time')?.getAttribute('datetime'),
  ).toBe(recorded.value)

  const markup = rows.find((row) =>
    row.querySelector('td a')?.textContent?.startsWith('release-<'),
  )!
  expect(markup.querySelector('td a')?.textContent?.length).toBeGreaterThan(200)
  expect(markup.querySelector('img')).toBeNull()
  const markupSummary = markup.querySelector<RuleSetSummary>(
    'pb-rule-set-summary',
  )!
  await markupSummary.updateComplete
  const chip =
    markupSummary.shadowRoot!.querySelector<RuleSetChip>('pb-rule-set-chip')!
  await chip.updateComplete
  expect(chip.shadowRoot?.querySelector('a')?.textContent).toContain('<img')
  expect(chip.shadowRoot?.querySelector('img')).toBeNull()

  const paths = fetch.mock.calls.map(
    ([path]) => new URL(path, window.location.origin),
  )
  expect(paths.map((path) => path.pathname)).toEqual([
    '/v1/releases/latest',
    '/v1/releases/latest',
  ])
  const cursor = JSON.parse(paths[1]!.searchParams.get('before')!)
  expect(cursor).toMatchObject({
    repository: expect.stringContaining('project-'),
    version: '1.0',
  })

  deepLink!.click()
  await app.updateComplete
  const view = app.shadowRoot!.querySelector('pb-repository')!
  expect(window.location.pathname + window.location.search).toBe(
    repositoryPath(repository),
  )
  await vi.waitFor(() =>
    expect(view.shadowRoot?.activeElement?.textContent).toBe(
      'return-navigation',
    ),
  )
  expect(
    app
      .shadowRoot!.querySelector('pb-app-shell')!
      .shadowRoot!.querySelector('pb-refresh-status'),
  ).toBeNull()
})

// @verifies REQ-0020.
test('refreshes both release pages in place and retains the sorted list if a later page fails', async () => {
  let version = '2.0'
  let fail = false
  const fetch = vi.fn(async (path: string) => {
    const { body, status } = respond(path)!
    const query = new URL(path, window.location.origin).searchParams
    if (fail && query.has('before')) {
      return Response.json({}, { status: 503 })
    }
    return Response.json(
      (body as ReleaseSummary[]).map((entry) =>
        entry.repository === repository ? { ...entry, version } : entry,
      ),
      { status },
    )
  })
  vi.stubGlobal('fetch', fetch)
  const app = await open('/releases')
  const view = await loaded(app)
  const table = view.shadowRoot!.querySelector<DataTable>('pb-data-table')!
  const rows = () => [...table.shadowRoot!.querySelectorAll('tbody tr')]
  const order = () =>
    rows().map((row) => row.querySelector('th a')!.getAttribute('aria-label'))
  const displayedVersion = () =>
    rows()
      .find(
        (row) =>
          row.querySelector('th a')!.getAttribute('aria-label') === repository,
      )
      ?.querySelector('td a')?.textContent
  const shell = app.shadowRoot!.querySelector('pb-app-shell')!.shadowRoot!
  await vi.waitFor(() =>
    expect(rows()).toHaveLength(fixtureCounts.latestReleases),
  )
  const refresh = shell
    .querySelector('pb-refresh-status')!
    .shadowRoot!.querySelector('button')!
  const initialOrder = order()

  version = '3.0'
  refresh.focus()
  refresh.click()
  await vi.waitFor(() => expect(displayedVersion()).toBe('3.0'))
  expect(order()).toEqual(initialOrder)
  expect(refresh.getRootNode()).toHaveProperty('activeElement', refresh)

  version = '4.0'
  fail = true
  refresh.click()
  await vi.waitFor(() =>
    expect(view.shadowRoot!.textContent).toContain(
      'Showing the last data received',
    ),
  )
  expect(order()).toEqual(initialOrder)
  expect(displayedVersion()).toBe('3.0')
  const requests = fetch.mock.calls.map(([path]) => path)
  expect(requests).toEqual([
    ...requests.slice(0, 2),
    ...requests.slice(0, 2),
    ...requests.slice(0, 2),
  ])
})

test('explains an empty release overview', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json([])),
  )
  const app = await open('/releases')
  const root = app.shadowRoot!.querySelector('pb-releases')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('pb-empty-state')).not.toBeNull(),
  )
  expect(root.querySelector('pb-empty-state')).toHaveProperty(
    'message',
    'No release has been recorded yet.',
  )
  expect(root.querySelector('pb-data-table')).toBeNull()
})

test('restores URL filters, keeps them across pages, and starts search at the first page', async () => {
  const fetch = mockPreview()
  const query =
    'q=PROJECT+1.0&sender=ci%40example.com&sender=release+bot&evidence=PASS'
  const app = await open(`/releases?${query}`)
  const root = (await loaded(app)).shadowRoot!
  const table = root.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  expect(table.rows).toHaveLength(103)

  const requests = () =>
    fetch.mock.calls.map(
      ([path]) => new URL(path, window.location.origin).searchParams,
    )
  expect(requests()).toHaveLength(2)
  for (const params of requests()) {
    expect(params.get('q')).toBe('PROJECT 1.0')
    expect(params.getAll('sender')).toEqual(['ci@example.com', 'release bot'])
    expect(params.getAll('evidence')).toEqual(['PASS'])
  }
  expect(requests()[0]!.has('before')).toBe(false)
  expect(JSON.parse(requests()[1]!.get('before')!)).toEqual({
    repository: 'github.com/acme/project-100',
    version: '1.0',
  })

  const bar = root.querySelector('pb-filter-bar')!
  const input = bar.shadowRoot!.querySelector('input')!
  expect(input.value).toBe('PROJECT 1.0')
  input.value = 'unrecorded'
  input.dispatchEvent(new Event('input'))
  await vi.waitFor(() =>
    expect(root.querySelector('pb-empty-state')).toHaveProperty(
      'heading',
      'No matching releases',
    ),
  )
  expect(root.querySelector('pb-filter-bar')).toBe(bar)
  expect(requests()).toHaveLength(3)
  expect(requests()[2]!.has('before')).toBe(false)
  expect(requests()[2]!.get('q')).toBe('unrecorded')
  expect(requests()[2]!.getAll('sender')).toEqual([
    'ci@example.com',
    'release bot',
  ])
  expect(new URLSearchParams(location.search).get('q')).toBe('unrecorded')
})

test.each([
  [
    'repository',
    'github.com/acme/missing-evidence',
    'github.com/acme/missing-evidence',
  ],
  ['sender', 'ci@example.com', 'ci@example.com'],
  ['evidence', 'none', 'No evidence'],
])(
  'sets the %s filter from both the bar and a cell',
  async (key, value, label) => {
    const fetch = mockPreview()
    const app = await open('/releases')
    const root = (await loaded(app)).shadowRoot!
    const bar = root.querySelector('pb-filter-bar')!
    const input = bar.shadowRoot!.querySelector('input')!
    const cell = root
      .querySelector('pb-data-table')!
      .shadowRoot!.querySelector<HTMLButtonElement>(
        `button[aria-label="Filter by ${key}: ${label}"]`,
      )!
    cell.click()
    await vi.waitFor(() => {
      expect(
        fetch.mock.calls.slice(2).some(([path]) => {
          const params = new URL(path, location.origin).searchParams
          return params.get(key) === value && !params.has('before')
        }),
      ).toBe(true)
    })
    expect(new URLSearchParams(location.search).get(key)).toBe(value)

    input.value = ''
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }))
    await vi.waitFor(() => expect(bar).toHaveProperty('search', ''))
    input.value = `${key}:${value}`
    input.dispatchEvent(new Event('input'))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await vi.waitFor(() =>
      expect(new URLSearchParams(location.search).get(key)).toBe(value),
    )
  },
)

test('shows every release of one repository when the repository filter is set', async () => {
  const fetch = mockPreview()
  const longHistory = 'github.com/acme/long-history'
  const app = await open(
    `/releases?repository=${encodeURIComponent(longHistory)}`,
  )
  const { shadowRoot: root } = await loaded(app)
  const table = root!.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  const rows = [...table.shadowRoot!.querySelectorAll('tbody tr')]
  expect(
    rows.map((row) =>
      (row as HTMLTableRowElement).cells[2]!.textContent!.trim(),
    ),
  ).toEqual(Array.from({ length: 12 }, (_, index) => `3.${index}`))
  expect(fetch.mock.calls.map(([target]) => target)[0]).toBe(
    `/v1/releases?limit=100&repository=${encodeURIComponent(longHistory)}`,
  )
})
