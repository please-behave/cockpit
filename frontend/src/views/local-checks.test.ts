import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  type HookCoverageReport,
  type HookFrictionReport,
  report,
  repositoryOverview,
  type RepositoryOverview,
} from '../api/client'
import {
  fixtureTargets,
  historyRepository,
  respond,
  youngHistoryRepository,
  youngOwner,
} from '../../../tools/preview/fixtures.mjs'
import { LocalChecksView } from './local-checks'
import { routeFor } from './router'

vi.mock(import('../api/client'), async (original) => ({
  ...(await original()),
  repositoryOverview: vi.fn(),
  report: vi.fn(),
}))

const overview = respond(fixtureTargets.repositoryOverview)!
  .body as RepositoryOverview
const fixtureReport = (kind: string, query: URLSearchParams) =>
  respond(`/v1/reports/${kind}?${query}`)!.body

beforeEach(() => {
  vi.mocked(repositoryOverview).mockResolvedValue(overview)
  vi.mocked(report).mockImplementation(
    async (kind, query) => fixtureReport(kind, query) as never,
  )
})

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.resetAllMocks()
})

const text = (element: Element | null | undefined) =>
  element?.textContent?.replace(/[ \t\n\u00a0]+/gu, ' ').trim()

async function mount(address: string) {
  window.history.replaceState(null, '', address)
  const view = new LocalChecksView()
  const route = routeFor(address)
  view.search = 'search' in route ? route.search : ''
  document.body.append(view)
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector('section[aria-labelledby="reruns"] > h2'),
    ).not.toBeNull(),
  )
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('[role="status"]')).toBeNull(),
  )
  return view
}

const section = (view: LocalChecksView, id: string) =>
  view.shadowRoot!.querySelector(`section[aria-labelledby="${id}"]`)

function readOf<T>(kind: string) {
  const call = vi.mocked(report).mock.calls.find(([name]) => name === kind)!
  return fixtureReport(kind, new URLSearchParams(call[1])) as T
}

// @verifies REQ-0074.
test('states the share of checked commits with local runs and the runs a commit needed', async () => {
  const view = await mount('/local-checks?mine=0')
  const coverage = readOf<HookCoverageReport>('hook-coverage')
  const friction = readOf<HookFrictionReport>('hook-friction')
  const commits = friction.points.reduce(
    (sum, point) => sum + point.commits_with_runs,
    0,
  )
  const runs = friction.points.reduce((sum, point) => sum + point.runs, 0)
  expect(text(view.shadowRoot!.querySelector('.verdict'))).toBe(
    `${Math.round(coverage.share! * 100)} % of the ${coverage.commits.toLocaleString('en')} commits checked in the last 30 days had local runs before the push; a commit needed ${Math.round((runs / commits) * 10) / 10} local runs on average.`,
  )
  expect(view.shadowRoot!.textContent).not.toMatch(/bypass/iu)
  expect(
    vi
      .mocked(report)
      .mock.calls.map(([kind, query]) => [
        kind,
        new URLSearchParams(query).get('all'),
      ]),
  ).toEqual([
    ['hook-coverage', 'true'],
    ['hook-friction', 'true'],
  ])
})

// @verifies REQ-0074.
test('says so when no commit was checked in the period', async () => {
  vi.mocked(report).mockImplementation(async (kind, query) => {
    const data = fixtureReport(kind, query) as HookCoverageReport
    return (
      kind === 'hook-coverage'
        ? { ...data, commits: 0, covered: 0, share: null }
        : data
    ) as never
  })
  const view = await mount('/local-checks?mine=0')
  expect(text(view.shadowRoot!.querySelector('.verdict'))).toBe(
    'No commit was checked in this period.',
  )
})

// @verifies REQ-0074.
test('starts both charts on the first recorded day and says how many repositories and rules are shown', async () => {
  const view = await mount('/local-checks?mine=0')
  const coverage = readOf<HookCoverageReport>('hook-coverage')
  const friction = readOf<HookFrictionReport>('hook-friction')
  for (const [id, data] of [
    ['coverage', coverage],
    ['reruns', friction],
  ] as const) {
    const block = section(view, id)!
    expect(block.querySelector('pb-time-series')).not.toBeNull()
    expect(
      [...block.querySelectorAll('p')].some((line) =>
        text(line)?.startsWith('History starts'),
      ),
      id,
    ).toBe(true)
    expect(data.recorded_since).not.toBeNull()
  }
  expect(text(section(view, 'coverage')!.querySelector('p.muted'))).toBe(
    `Shows 25 of ${coverage.by_repository.total} repositories.`,
  )
  expect(text(section(view, 'reruns')!.querySelector('p.muted'))).toBe(
    `Shows 25 of ${friction.rules.total} rules.`,
  )
  expect(section(view, 'reporters')).toBeNull()
})

// @verifies REQ-0074.
test('names the day from which the charts appear for a young history', async () => {
  const view = await mount(`/local-checks?org=${youngOwner.owner}`)
  for (const id of ['coverage', 'reruns']) {
    const block = section(view, id)!
    expect(block.querySelector('pb-time-series'), id).toBeNull()
    expect(
      [...block.querySelectorAll('p')].some((line) =>
        /^History starts .*\. The chart appears from .*\.$/u.test(text(line)!),
      ),
      id,
    ).toBe(true)
  }
})

// @verifies REQ-0074.
test('names the reporters of one repository only to a viewer who can push to it', async () => {
  const pushed = await mount(
    `/local-checks?${new URLSearchParams({ repository: historyRepository })}`,
  )
  const coverage = readOf<HookCoverageReport>('hook-coverage')
  const reporters = coverage.by_sender.entries.filter(
    (entry) => entry.repository === historyRepository,
  )
  expect(reporters.length).toBeGreaterThan(0)
  const table = section(pushed, 'reporters')!.querySelector('pb-data-table')!
  expect(table.getAttribute('name')).toBe('local-check-reporters')
  expect(
    (table as unknown as { rows: { cells: unknown[] }[] }).rows.map(
      (row) => row.cells[1],
    ),
  ).toEqual(
    reporters.map((entry) =>
      entry.agent === null
        ? expect.anything()
        : `${entry.agent} (self-reported)`,
    ),
  )
  document.body.replaceChildren()
  vi.mocked(report).mockClear()

  const pulled = await mount(
    `/local-checks?${new URLSearchParams({ repository: youngHistoryRepository })}`,
  )
  expect(text(section(pulled, 'reporters'))).toBe(
    'By reporter This breakdown is shown to people who can push to the repository.',
  )
  expect(
    section(pulled, 'reporters')!.querySelector('pb-data-table'),
  ).toBeNull()
})

// @verifies REQ-0074.
test('fails each block on its own', async () => {
  vi.mocked(report).mockImplementation(async (kind, query) => {
    if (kind === 'hook-friction') {
      throw new Error('unavailable')
    }
    return fixtureReport(kind, query) as never
  })
  const view = await mount('/local-checks?mine=0')
  expect(
    section(view, 'reruns')!.querySelector('pb-error-state'),
  ).not.toBeNull()
  expect(section(view, 'coverage')!.querySelector('pb-error-state')).toBeNull()
  expect(
    section(view, 'coverage')!.querySelector('pb-time-series'),
  ).not.toBeNull()
})

// @verifies REQ-0074.
test('reads nothing and shows the empty state without a visible repository', async () => {
  vi.mocked(repositoryOverview).mockResolvedValue({
    ...overview,
    repositories: [],
  })
  const view = await mount('/local-checks?mine=0')
  expect(vi.mocked(report)).not.toHaveBeenCalled()
  expect(
    section(view, 'coverage')!.querySelector('pb-empty-state'),
  ).not.toBeNull()
  expect(
    section(view, 'reruns')!.querySelector('pb-empty-state'),
  ).not.toBeNull()
})
