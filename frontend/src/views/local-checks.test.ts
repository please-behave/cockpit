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
import type { DataTable } from '../components/pb-data-table'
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
  expect(
    section(view, 'coverage')!.querySelector('pb-time-series'),
  ).not.toBeNull()
  for (const [id, data] of [
    ['coverage', coverage],
    ['reruns', friction],
  ] as const) {
    const block = section(view, id)!
    expect(
      [...block.querySelectorAll('p')].some((line) =>
        text(line)?.startsWith('History starts'),
      ),
      id,
    ).toBe(true)
    expect(data.recorded_since).not.toBeNull()
  }
  expect(
    text(section(view, 'unrun-repositories')!.querySelector('p.muted')),
  ).toBe(`Shows 25 of ${coverage.by_repository.total} repositories.`)
  expect(text(section(view, 'failing-rules')!.querySelector('p.muted'))).toBe(
    `Shows 25 of ${friction.rules.total} rules.`,
  )
  expect(section(view, 'reporters')).toBeNull()
})

// @verifies REQ-0074.
test('draws the ten repositories with the highest share without local runs, each with its unit, and tables all', async () => {
  const view = await mount('/local-checks?mine=0')
  const coverage = readOf<HookCoverageReport>('hook-coverage')
  const block = section(view, 'unrun-repositories')!
  const ranking = block.querySelector<RankedBars>('pb-ranked-bars')!
  await ranking.updateComplete
  expect(ranking.heading).toBe(
    'Which repositories had the highest share of commits without local runs?',
  )
  expect(ranking.valueHeading).toBe('Commits without local runs (%)')
  const shown = Math.min(coverage.by_repository.entries.length, 25)
  expect(ranking.items).toHaveLength(shown)
  const numbers = [
    ...ranking.shadowRoot!.querySelectorAll('svg text.label'),
  ].filter((label) => label.hasAttribute('x'))
  expect(numbers).toHaveLength(10)
  for (const number of numbers) {
    expect(number.textContent).toMatch(/^\d+(\.\d)?\u00a0%$/u)
  }
  expect(text(block.querySelector('.drawn'))).toBe(
    `The 10 highest of ${shown} are drawn; all ${shown} are in the table.`,
  )
  expect(
    ranking.shadowRoot!.querySelector<DataTable>('pb-data-table')!.rows,
  ).toHaveLength(shown)
  const rules = section(view, 'failing-rules')!.querySelector<RankedBars>(
    'pb-ranked-bars',
  )!
  await rules.updateComplete
  expect(rules.limit).toBe(10)
  expect(
    rules.shadowRoot!.querySelector<DataTable>('pb-data-table')!.rows,
  ).toHaveLength(rules.items.length)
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
    `A pushed commit had ${one(meanRuns(friction.points, 1)!)} local runs on average, between ${one(Math.min(...daily))} and ${one(Math.max(...daily))} per day.`,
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
