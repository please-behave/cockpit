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
  unsteadyRerunsRepository,
  youngHistoryRepository,
  youngOwner,
} from '../../../tools/preview/fixtures.mjs'
import type { RankedBars } from '../components/pb-ranked-bars'
import { meanRuns } from './local-check-numbers'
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
    expect(view.shadowRoot!.querySelector('pb-widget#reruns')).not.toBeNull(),
  )
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('[role="status"]')).toBeNull(),
  )
  return view
}

const section = (view: LocalChecksView, id: string) =>
  view.shadowRoot!.querySelector(`pb-widget#${id}`)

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
    `${Math.round(coverage.share! * 100)} % of ${coverage.commits.toLocaleString('en')} commits had local runs before the push, ${Math.round((runs / commits) * 10) / 10} runs each on average.`,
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
test('says where the history starts once and only when that lies in the period', async () => {
  const started = await mount('/local-checks?mine=0')
  expect(started.shadowRoot!.textContent).not.toContain('History starts')
  expect(section(started, 'reporters')).toBeNull()
  document.body.replaceChildren()
  vi.mocked(report).mockClear()

  const view = await mount('/local-checks?mine=0&period=400')
  const coverage = readOf<HookCoverageReport>('hook-coverage')
  const friction = readOf<HookFrictionReport>('hook-friction')
  expect(
    section(view, 'coverage')!.querySelector('pb-time-series'),
  ).not.toBeNull()
  expect(coverage.recorded_since).not.toBeNull()
  expect(friction.recorded_since).toBe(coverage.recorded_since)
  expect(text(section(view, 'coverage'))).toContain('History starts')
  expect(text(section(view, 'reruns'))).not.toContain('History starts')
})

// @verifies REQ-0074, REQ-0083, REQ-0086.
test('ranks repositories and rules in one row and opens both with one control that says how many there are', async () => {
  const view = await mount('/local-checks?mine=0')
  const coverage = readOf<HookCoverageReport>('hook-coverage')
  const friction = readOf<HookFrictionReport>('hook-friction')
  const ranking = async (id: string) => {
    const bars = section(view, id)!.querySelector<RankedBars>('pb-ranked-bars')!
    await bars.updateComplete
    return bars
  }
  const repositories = await ranking('unrun-repositories')
  expect(repositories.unit).toBe('%')
  expect(repositories.items).toHaveLength(
    Math.min(coverage.by_repository.entries.length, 25),
  )
  const rules = await ranking('failing-rules')
  const shownRows = (bars: RankedBars) =>
    (
      bars.shadowRoot!.querySelector('pb-data-table') as unknown as {
        rows: unknown[]
      }
    ).rows.length
  const row = () => view.shadowRoot!.querySelector('.tile-row')!
  const control = () => view.shadowRoot!.querySelector('#all-rankings')!
  expect([...row().children].map(({ id }) => id)).toEqual([
    'unrun-repositories',
    'failing-rules',
  ])
  expect(row().classList.contains('stacked')).toBe(false)
  expect([shownRows(repositories), shownRows(rules)]).toEqual([5, 5])
  expect(repositories.shadowRoot!.querySelector('button')).toBeNull()
  expect(text(control())).toBe(
    `25 of ${coverage.by_repository.total} repositories and 25 of ${friction.rules.total} rules`,
  )
  ;(control() as HTMLButtonElement).click()
  await view.updateComplete
  await Promise.all([repositories.updateComplete, rules.updateComplete])
  expect([shownRows(repositories), shownRows(rules)]).toEqual([25, 25])
  expect(text(control())).toBe('First 5 repositories and rules')
})

// @verifies REQ-0074, REQ-0083.
test('puts two short rankings in one row without a control', async () => {
  const preview = 'local-checks-short'
  vi.mocked(repositoryOverview).mockResolvedValue(
    respond(`${fixtureTargets.repositoryOverview}?preview=${preview}`)!
      .body as RepositoryOverview,
  )
  vi.mocked(report).mockImplementation(async (kind, query) => {
    const params = new URLSearchParams(query)
    params.set('preview', preview)
    return fixtureReport(kind, params) as never
  })
  const short = await mount('/local-checks?mine=0')
  expect(
    [...short.shadowRoot!.querySelectorAll('.tile-row > pb-widget')].map(
      ({ id }) => id,
    ),
  ).toEqual(['unrun-repositories', 'failing-rules'])
  expect(short.shadowRoot!.querySelector('#all-rankings')).toBeNull()
})

// @verifies REQ-0074.
test('says the runs per commit in one sentence while the daily values move by less than half a run', async () => {
  const view = await mount('/local-checks?mine=0')
  const friction = readOf<HookFrictionReport>('hook-friction')
  const daily = friction.days
    .map((day) => meanRuns(day.points, 1))
    .filter((value) => value !== null)
  const block = section(view, 'reruns')!
  expect(block.querySelector('pb-time-series')).toBeNull()
  const one = (value: number) => value.toFixed(1)
  expect(text(block.querySelector('#runs-per-commit'))).toBe(
    `Every day between ${one(Math.min(...daily))} and ${one(Math.max(...daily))} runs per commit.`,
  )
})

// @verifies REQ-0074.
test('draws the runs per commit when the daily values move by half a run or more', async () => {
  const view = await mount(
    `/local-checks?${new URLSearchParams({ repository: unsteadyRerunsRepository })}`,
  )
  const block = section(view, 'reruns')!
  expect(block.querySelector('pb-time-series')).not.toBeNull()
  expect(block.querySelector('#runs-per-commit')).toBeNull()
})

// @verifies REQ-0074.
test('names the day from which the charts appear for a young history', async () => {
  const view = await mount(`/local-checks?org=${youngOwner.owner}`)
  for (const id of ['coverage', 'reruns']) {
    expect(section(view, id)!.querySelector('pb-time-series'), id).toBeNull()
  }
  expect(
    [...section(view, 'coverage')!.querySelectorAll('p')].some((line) =>
      /^History starts .*\. The chart appears from .*\.$/u.test(text(line)!),
    ),
  ).toBe(true)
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
    'This breakdown is shown to people who can push to the repository.',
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
