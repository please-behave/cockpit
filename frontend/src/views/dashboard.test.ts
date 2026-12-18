import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  ApiError,
  attestationPage,
  completedRuleSets,
  newestDeployments,
  newestReleases,
  repositoryOverview,
  type Deployment,
  type ReleaseSummary,
  type RepositoryOverview,
  type RepositoryOverviewEntry,
  type Summary,
} from '../api/client'
import type { ActivityFeed } from '../components/pb-activity-feed'
import type { ErrorState } from '../components/pb-error-state'
import type { NeedsAttention } from '../components/pb-needs-attention'
import type { RepoChip } from '../components/pb-repo-chip'
import type { RepositoryMap } from '../components/pb-repository-map'
import type { RuleSetChip } from '../components/pb-rule-set-chip'
import type { StatTile } from '../components/pb-stat-tile'
import type { RelativeTime } from '../components/pb-relative-time'
import { describeTime } from '../components/pb-time'
import type { Tooltip } from '../components/pb-tooltip'
import { fixtureTargets, respond } from '../../../tools/preview/fixtures.mjs'
import type { RefreshState } from './cockpit-view'
import { DashboardView } from './dashboard'
import { countedHealths, dashboardHealth } from '../repository-health'
import { ruleSetPath } from './router'

vi.mock(import('../api/client'), async (original) => ({
  ...(await original()),
  repositoryOverview: vi.fn(),
  completedRuleSets: vi.fn(),
  attestationPage: vi.fn(),
  newestReleases: vi.fn(),
  newestDeployments: vi.fn(),
}))

const overview = vi.mocked(repositoryOverview)
const completed = vi.mocked(completedRuleSets)
const attestations = vi.mocked(attestationPage)
const releases = vi.mocked(newestReleases)
const deployments = vi.mocked(newestDeployments)
const fixtures = respond(fixtureTargets.repositoryOverview)!
  .body as RepositoryOverview

const monitored = fixtures.repositories.filter(
  ({ monitoring }) => monitoring !== 'ignored',
)
const healthLabels = {
  failed: 'Fail',
  warning: 'Warn',
  'not-run': 'Not run',
  passed: 'Pass',
  exception: 'Exception',
} as const
const healthGroups = Object.keys(healthLabels) as (keyof typeof healthLabels)[]
const countHealth = (
  entries: readonly RepositoryOverviewEntry[],
  status: keyof typeof healthLabels,
) => entries.filter((item) => dashboardHealth(item) === status).length
const healthCounts = (entries: readonly RepositoryOverviewEntry[]) =>
  healthGroups.map((status) => {
    const count = countHealth(entries, status)
    const plural = status === 'exception' && count !== 1 ? 's' : ''
    return `${count} ${healthLabels[status]}${plural}`
  })

function entry(
  repository: string,
  receivedAt = '2026-11-22T11:18:19Z',
): RepositoryOverviewEntry {
  const current = fixtures.repositories.find(
    (item) => item.state === 'current' && item.latest_check?.overall === 'PASS',
  )!
  return {
    ...current,
    repository,
    latest_check: { ...current.latest_check!, received_at: receivedAt },
  }
}

function repositories(
  ...entries: RepositoryOverviewEntry[]
): RepositoryOverview {
  return {
    heartbeat: { completed_at: null, stale: true },
    repositories: entries,
  }
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  completed.mockResolvedValue([])
  attestations.mockResolvedValue([])
  releases.mockResolvedValue([])
  deployments.mockResolvedValue([])
})

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.resetAllMocks()
  vi.restoreAllMocks()
})

async function mount(search = '') {
  const view = new DashboardView()
  view.search = search
  document.body.append(view)
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector(
        '.widgets, pb-empty-state, pb-error-state',
      ),
    ).not.toBeNull(),
  )
  await view.updateComplete
  return view
}

const map = (view: DashboardView) =>
  view.shadowRoot!.querySelector<RepositoryMap>('pb-repository-map')!
const chips = (view: DashboardView) => [
  ...map(view).shadowRoot!.querySelectorAll<RepoChip>('pb-repo-chip'),
]
const names = (view: DashboardView) =>
  chips(view).map((chip) => chip.entry!.repository)
const tiles = (view: DashboardView) => [
  ...view.shadowRoot!.querySelectorAll<StatTile>('pb-stat-tile'),
]

test('retains full health counts and previews when all dashboard caps apply', async () => {
  const capped = respond(
    `${fixtureTargets.repositoryOverview}?preview=dashboard-capped`,
  )!.body as RepositoryOverview
  const entries = capped.repositories.filter(
    ({ monitoring }) => monitoring !== 'ignored',
  )
  overview.mockResolvedValue(capped)
  const view = await mount('?status=passed')
  const attention =
    view.shadowRoot!.querySelector<NeedsAttention>('pb-needs-attention')!
      .shadowRoot!
  expect(attention.querySelectorAll('li')).toHaveLength(10)
  expect(attention.querySelector('p > a')?.textContent).toBe(
    `and ${entries.length - countHealth(entries, 'passed') - countHealth(entries, 'exception') - 10}\u00a0more`,
  )
  const mapRoot = map(view).shadowRoot!
  expect(mapRoot.querySelectorAll('.organizations > section')).toHaveLength(10)
  expect(
    mapRoot.querySelectorAll(
      '.organizations > section:first-child pb-repo-chip',
    ),
  ).toHaveLength(24)
  expect(
    tiles(view).map((tile) =>
      tile.shadowRoot!.querySelector('a')!.getAttribute('aria-label'),
    ),
  ).toEqual(healthCounts(entries))
  for (const tile of tiles(view)) {
    const matching = entries.filter(
      (candidate) => dashboardHealth(candidate) === tile.status,
    )
    const preview = tile.shadowRoot!.querySelector('#preview')?.textContent
    const shown = matching
      .slice(0, 3)
      .map(({ repository }) => repository)
      .join(', ')
    expect(matching.length > 3 ? preview : null).toBe(
      matching.length > 3
        ? `${shown} and ${matching.length - 3}\u00a0more`
        : null,
    )
  }
})

// @verifies REQ-0028.
test('passes completed sets to the matching map preview and clears them on refresh', async () => {
  const set = {
    source: 'github.com/acme/rules',
    path: 'sets/security',
    id: 'security',
    version: '1.0',
    name: 'Security',
  }
  overview.mockResolvedValue(repositories(entry('a/one'), entry('a/two')))
  completed.mockResolvedValue([{ repository: 'a/one', sets: [set] }])

  const view = await mount()
  const [one, two] = chips(view)
  const link = one!.shadowRoot!.querySelector<RuleSetChip>('pb-rule-set-chip')!
  expect(link.href).toBe(ruleSetPath(set, set.version))
  expect(two!.shadowRoot!.querySelector('pb-rule-set-chip')).toBeNull()

  completed.mockResolvedValue([])
  view.refresh()
  await vi.waitFor(() => {
    expect(completed).toHaveBeenCalledTimes(2)
    expect(one!.shadowRoot!.querySelector('pb-rule-set-chip')).toBeNull()
  })
})

// @verifies REQ-0019.
test('shows loading and then the empty state and missing sync status', async () => {
  let complete!: (data: RepositoryOverview) => void
  overview.mockReturnValue(
    new Promise<RepositoryOverview>((resolve) => {
      complete = resolve
    }),
  )
  const view = new DashboardView()
  document.body.append(view)
  await view.updateComplete
  const root = view.shadowRoot!
  expect(root.querySelector('[role=status]')?.textContent).toBe('Loading…')
  expect(root.activeElement).toBe(root.querySelector('h1'))
  expect(document.title).toBe('Dashboard | Please Behave')

  complete(repositories())
  await vi.waitFor(() =>
    expect(root.querySelector('pb-empty-state')).not.toBeNull(),
  )
  expect(root.querySelector('pb-empty-state')!.getAttribute('message')).toBe(
    'The ledger has no repositories to show.',
  )
  expect(root.querySelector('[role=status], .widgets')).toBeNull()
  expect(
    root.querySelector('pb-widget[heading="Repository health"] .sync')
      ?.textContent,
  ).toBe('The repository list has not been synced yet.')
})

test('counts the overview and composes the widgets in reading order', async () => {
  overview.mockResolvedValue(fixtures)
  const view = await mount()
  const root = view.shadowRoot!
  const widgets = root.querySelector('.widgets')!.children
  expect(Array.from(widgets, (widget) => widget.localName)).toEqual([
    'pb-widget',
    'pb-needs-attention',
    'pb-activity-feed',
    'pb-repository-map',
  ])
  const [health] = widgets
  expect(health!.getAttribute('heading')).toBe('Repository health')
  expect(health!.hasAttribute('prominent')).toBe(true)
  const row = health!.querySelector('ul.status-counts[role="list"]')!
  expect(row.querySelectorAll(':scope > li > pb-stat-tile')).toHaveLength(
    healthGroups.length,
  )
  expect(DashboardView.styles.at(-1)!.cssText).toMatch(
    /\.status-counts\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*wrap;/u,
  )
  const counts = tiles(view).map((tile) =>
    tile.shadowRoot!.querySelector('a')!.getAttribute('aria-label'),
  )
  expect(counts).toEqual(healthCounts(monitored))
  expect(names(view)).toHaveLength(monitored.length)
  expect(names(view)).toHaveLength(new Set(names(view)).size)
  expect(names(view)).not.toContain('github.com/acme/archived')
})

// @verifies REQ-0019.
test('lists linked and unlinked hook runs in Recent activity without changing tiles or Needs attention', async () => {
  overview.mockResolvedValue(fixtures)
  const view = await mount()
  const before = {
    counts: tiles(view).map((tile) => tile.shadowRoot!.textContent),
    attention:
      view.shadowRoot!.querySelector('pb-needs-attention')!.shadowRoot!
        .textContent,
  }

  const hooks = activityFixtures.attestations.filter(
    (summary) => !summary.execution_points.includes('check'),
  )
  expect(hooks.some((summary) => summary.overall === 'FAIL')).toBe(true)
  attestations.mockResolvedValue(hooks.slice(0, 10))
  view.refresh()
  await vi.waitFor(() =>
    expect(feed(view).entries.some((candidate) => candidate.reported)).toBe(
      true,
    ),
  )
  await feed(view).updateComplete

  const facts = [...feed(view).shadowRoot!.querySelectorAll('li .fact')].map(
    (fact) => fact.textContent!.replace(/\s+/gu, ' '),
  )
  expect(facts).toEqual(
    expect.arrayContaining([
      expect.stringContaining('pre-commit · MacBook/Claude'),
      expect.stringContaining('pre-push · MacBook ·'),
    ]),
  )
  const entries = [...feed(view).shadowRoot!.querySelectorAll('li .fact')]
  const linked = entries.find((fact) =>
    fact.textContent?.includes('pre-commit · MacBook/Claude'),
  )
  const unlinked = entries.find((fact) =>
    fact.textContent?.includes('commit-msg · <'),
  )
  expect(linked?.querySelector('pb-commit-link')).toHaveProperty(
    'commit',
    'e'.repeat(40),
  )
  expect(unlinked?.querySelector('pb-commit-link')).toBeNull()
  expect(tiles(view).map((tile) => tile.shadowRoot!.textContent)).toEqual(
    before.counts,
  )
  expect(
    view.shadowRoot!.querySelector('pb-needs-attention')!.shadowRoot!
      .textContent,
  ).toBe(before.attention)
})

// @verifies REQ-0019. JSDOM does not lay out grids, so check the desktop CSS.
test('assigns the dashboard widgets to desktop columns', () => {
  const styles = DashboardView.styles.at(-1)!.cssText
  const desktop = styles.slice(styles.indexOf('@media (min-width: 56rem)'))
  expect(desktop).toMatch(
    /grid-template-areas:\s*"health activity"\s*"attention activity"\s*"map activity";/u,
  )
  expect(desktop).toMatch(/\.widgets > pb-widget\s*\{ grid-area: health; \}/u)
  expect(desktop).toMatch(
    /\.widgets > pb-needs-attention\s*\{ grid-area: attention; \}/u,
  )
  expect(desktop).toMatch(
    /\.widgets > pb-activity-feed\s*\{ grid-area: activity; \}/u,
  )
  expect(desktop).toMatch(
    /\.widgets > pb-repository-map\s*\{ grid-area: map; \}/u,
  )
})

const activityFixtures = {
  attestations: respond('/v1/attestations?limit=10')!.body as Summary[],
  releases: respond('/v1/releases/latest?limit=10')!.body as ReleaseSummary[],
  deployments: respond('/v1/deployments?limit=10')!.body as Deployment[],
}

const feed = (view: DashboardView) =>
  view.shadowRoot!.querySelector<ActivityFeed>('pb-activity-feed')!
const feedRows = (view: DashboardView) =>
  [...feed(view).shadowRoot!.querySelectorAll('li')].map((row) =>
    row.textContent!.replace(/\s+/gu, ' ').trim(),
  )

// @verifies REQ-0019, REQ-0020.
test('reads the three kinds with a small limit together with the overview and merges them', async () => {
  overview.mockResolvedValue(fixtures)
  attestations.mockResolvedValue(activityFixtures.attestations.slice(0, 10))
  releases.mockResolvedValue(activityFixtures.releases.slice(0, 10))
  deployments.mockResolvedValue(activityFixtures.deployments.slice(0, 10))
  const view = await mount()
  await feed(view).updateComplete

  expect(attestations).toHaveBeenCalledWith(
    { limit: 10 },
    expect.any(AbortSignal),
  )
  expect(releases).toHaveBeenCalledWith(10, expect.any(AbortSignal))
  expect(deployments).toHaveBeenCalledWith(10, expect.any(AbortSignal))
  expect(feed(view).entries).toHaveLength(10)
  expect(feed(view).failed).toEqual([])
  const times = feed(view).entries.map((candidate) =>
    Date.parse(candidate.receivedAt),
  )
  expect(times).toEqual([...times].sort((left, right) => right - left))
})

test('shows the other kinds and a notice when one read fails, and keeps the entries of a failing refresh', async () => {
  overview.mockResolvedValue(fixtures)
  attestations.mockResolvedValue(activityFixtures.attestations.slice(0, 3))
  releases.mockRejectedValue(new ApiError('ledger_unavailable'))
  deployments.mockResolvedValue(activityFixtures.deployments.slice(0, 3))
  const view = await mount()
  await feed(view).updateComplete
  expect(feed(view).entries).toHaveLength(6)
  expect(
    feed(view).entries.some((candidate) => candidate.kind === 'release'),
  ).toBe(false)
  expect(feed(view).failed).toEqual(['release'])
  expect(
    feed(view).shadowRoot!.querySelector('[role=status]')?.textContent,
  ).toBe(
    'Could not read the latest releases. The feed may be incomplete or outdated.',
  )

  releases.mockResolvedValue(activityFixtures.releases.slice(0, 2))
  view.refresh()
  await vi.waitFor(() =>
    expect(
      feed(view).entries.filter((candidate) => candidate.kind === 'release'),
    ).toHaveLength(2),
  )
  expect(feed(view).failed).toEqual([])

  releases.mockRejectedValue(new ApiError('timeout'))
  deployments.mockRejectedValue(new ApiError('timeout'))
  view.refresh()
  await vi.waitFor(() =>
    expect(feed(view).failed).toEqual(['release', 'deployment']),
  )
  expect(feed(view).entries).toHaveLength(8)
  expect(feedRows(view)).toHaveLength(8)
})

test('shows an empty feed as a message without a notice', async () => {
  overview.mockResolvedValue(fixtures)
  const view = await mount()
  await feed(view).updateComplete
  expect(feed(view).shadowRoot!.querySelector('p')?.textContent).toBe(
    'No attestations, releases or deployments have been received.',
  )
  expect(feed(view).shadowRoot!.querySelector('[role=status]')).toBeNull()
})

test.each([...countedHealths, 'bogus'])(
  'filters only the map for status=%s',
  async (status) => {
    overview.mockResolvedValue(fixtures)
    const view = await mount(`?status=${status}`)
    expect(chips(view)).toHaveLength(
      status === 'bogus'
        ? monitored.length
        : countHealth(monitored, status as keyof typeof healthLabels),
    )
    const attention =
      view.shadowRoot!.querySelector<NeedsAttention>('pb-needs-attention')!
    expect(attention.repositories).toEqual(monitored)
    expect(
      tiles(view).every(
        (tile) => tile.repositories.length === monitored.length,
      ),
    ).toBe(true)
    expect(tiles(view).find((tile) => tile.active)?.status).toBe(
      status === 'bogus' ? undefined : status,
    )
  },
)

test('keeps the organization heading and full counts when the filter hides every other section', async () => {
  overview.mockResolvedValue(fixtures)
  const view = await mount('?status=warning')
  expect(names(view)).toEqual(
    monitored
      .filter((item) => dashboardHealth(item) === 'warning')
      .map(({ repository }) => repository),
  )
  const root = map(view).shadowRoot!
  expect(
    [...root.querySelectorAll('h3')].map((heading) => heading.textContent),
  ).toEqual(['acme'])
  expect(
    [...root.querySelectorAll('.counts span')].map((span) => span.textContent),
  ).toEqual(
    healthCounts(
      monitored.filter(
        ({ repository }) => repository.split('/').at(-2) === 'acme',
      ),
    ).filter((count) => !count.startsWith('0 Exception')),
  )
  expect(map(view).link).toEqual({ href: '/', label: 'Clear status filter' })
})

test.each([
  ['failed', 'dashboard-clear'],
  ['warning', 'dashboard-clear'],
  ['not-run', 'dashboard-clear'],
  ['passed', 'dashboard-unsynced'],
])(
  'explains an empty %s filter and offers a clear link',
  async (status, fixture) => {
    const data = respond(
      `${fixtureTargets.repositoryOverview}?preview=${fixture}`,
    )!.body as RepositoryOverview
    overview.mockResolvedValue(data)
    const view = await mount(`?preview=${fixture}&status=${status}`)
    expect(chips(view)).toHaveLength(0)
    expect(map(view).shadowRoot!.querySelector('p')?.textContent).toBe(
      'No repositories match this status.',
    )
    expect(map(view).link).toEqual({
      href: `/?preview=${fixture}`,
      label: 'Clear status filter',
    })
    const active = tiles(view).find((tile) => tile.active)!
    expect(active.status).toBe(status)
    expect(
      active
        .shadowRoot!.querySelector('a[aria-current="true"]')
        ?.getAttribute('href'),
    ).toBe(`/?preview=${fixture}&status=${status}`)
  },
)

// @verifies REQ-0019.
test.each([
  ['', true, '2\u00a0days\u00a0ago'],
  ['?preview=dashboard-clear', false, '25\u00a0minutes\u00a0ago'],
] as const)(
  'shows the completed sync time for fixture %j',
  async (query, stale, relative) => {
    const fixture = respond(fixtureTargets.repositoryOverview + query)!
      .body as RepositoryOverview
    const completedAt = new Date(fixture.heartbeat.completed_at!)
    vi.setSystemTime(
      new Date(completedAt.getTime() + (stale ? 2 * 86_400_000 : 25 * 60_000)),
    )
    overview.mockResolvedValue(fixture)

    const view = await mount()
    const sync = view.shadowRoot!.querySelector(
      'pb-widget[heading="Repository health"] .sync',
    )!
    expect(sync.textContent).toContain('Repository list synced')
    expect(sync.classList.contains('sync-stale')).toBe(stale)
    expect(sync.querySelector('strong')?.textContent).toBe(
      stale ? 'Statuses may be outdated' : undefined,
    )
    expect(sync.textContent?.includes('· stale')).toBe(stale)
    expect(sync.querySelector('pb-icon[name="warning"]') !== null).toBe(stale)
    expect(
      (stale ? sync.nextElementSibling : sync.previousElementSibling)?.matches(
        'ul.status-counts',
      ),
    ).toBe(true)

    const time = sync.querySelector<RelativeTime>('pb-relative-time')!
    await time.updateComplete
    expect(time.shadowRoot!.querySelector('time')?.textContent).toBe(relative)
    expect(time.shadowRoot!.querySelector('time')?.dateTime).toBe(
      fixture.heartbeat.completed_at,
    )
    const tooltip = time.shadowRoot!.querySelector<Tooltip>('pb-tooltip')!
    await tooltip.updateComplete
    expect(
      tooltip
        .shadowRoot!.querySelector('button')
        ?.getAttribute('aria-describedby'),
    ).toBe('description')
    expect(
      tooltip
        .shadowRoot!.querySelector('[role="tooltip"]')
        ?.textContent?.trim(),
    ).toBe(describeTime(completedAt, fixture.heartbeat.completed_at!))
  },
)

// @verifies REQ-0019.
test('shows when the listed repositories have no completed sync', async () => {
  overview.mockResolvedValue(
    respond(`${fixtureTargets.repositoryOverview}?preview=dashboard-unsynced`)!
      .body as RepositoryOverview,
  )

  const view = await mount()
  const sync = view.shadowRoot!.querySelector(
    'pb-widget[heading="Repository health"] .sync',
  )!
  expect(tiles(view)).toHaveLength(healthGroups.length)
  expect(sync.textContent).toBe('The repository list has not been synced yet.')
  expect(sync.querySelector('pb-relative-time, pb-icon')).toBeNull()
})

// @verifies REQ-0003.
test('shows a ledger error without upstream details and retries', async () => {
  overview
    .mockRejectedValueOnce(new ApiError('ledger_unavailable'))
    .mockResolvedValueOnce(repositories())
  const view = await mount()
  const error = view.shadowRoot!.querySelector<ErrorState>('pb-error-state')!
  await error.updateComplete
  expect(error.heading).toBe('Ledger unavailable')
  expect(error.message).toBe('Cockpit could not load data from the ledger.')

  error.shadowRoot!.querySelector('button')!.click()
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('pb-empty-state')).not.toBeNull(),
  )
  expect(overview).toHaveBeenCalledTimes(2)
  expect(view.shadowRoot!.activeElement).toBe(
    view.shadowRoot!.querySelector('h1'),
  )
})

function setVisibility(state: 'visible' | 'hidden') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

// @verifies REQ-0020.
test('refreshes every 5\u00a0minutes while visible, keeps focus and the active filter on a keyed map chip', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  const reports = [entry('a/one'), entry('a/two')]
  overview.mockResolvedValue(repositories(...reports))
  const view = await mount('?status=passed')
  const [firstChip] = chips(view)
  const link =
    firstChip!.shadowRoot!.querySelector<HTMLAnchorElement>(
      'a.repository-name',
    )!
  link.focus()
  expect(overview).toHaveBeenCalledTimes(1)

  overview.mockResolvedValue(
    repositories(reports[0]!, {
      ...reports[1]!,
      latest_check: {
        ...reports[1]!.latest_check!,
        id: 'new',
        overall: 'FAIL',
      },
    }),
  )
  await vi.advanceTimersByTimeAsync(300_000)
  await vi.waitFor(() => expect(names(view)).toEqual(['a/one']))
  expect(overview).toHaveBeenCalledTimes(2)
  expect(chips(view)[0]).toBe(firstChip)
  expect(map(view).shadowRoot!.activeElement).toBe(firstChip)
  expect(firstChip!.shadowRoot!.activeElement).toBe(link)
  expect(view.search).toBe('?status=passed')
  expect(view.shadowRoot!.querySelector('[role=status]')).toBeNull()

  overview.mockRejectedValue(new ApiError('ledger_unavailable'))
  await vi.advanceTimersByTimeAsync(300_000)
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector('[role=status]')?.textContent,
    ).toContain('could not be refreshed'),
  )
  expect(chips(view)).toHaveLength(1)
  expect(view.shadowRoot!.querySelector('pb-error-state')).toBeNull()
  expect(map(view).shadowRoot!.activeElement).toBe(firstChip)
  expect(firstChip!.shadowRoot!.activeElement).toBe(link)

  overview.mockResolvedValue(repositories(...reports))
  await vi.advanceTimersByTimeAsync(300_000)
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('[role=status]')).toBeNull(),
  )

  view.remove()
  const calls = overview.mock.calls.length
  await vi.advanceTimersByTimeAsync(600_000)
  expect(overview).toHaveBeenCalledTimes(calls)
})

// @verifies REQ-0035.
test('review previews read initially and on demand with automatic refresh suspended', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  vi.stubEnv('MODE', 'preview')
  document.documentElement.setAttribute('data-review-frame', '')
  overview.mockResolvedValue(repositories(entry('a/one')))
  try {
    const view = await mount()
    await vi.advanceTimersByTimeAsync(600_000)
    setVisibility('hidden')
    await vi.advanceTimersByTimeAsync(600_000)
    setVisibility('visible')
    expect(overview).toHaveBeenCalledTimes(1)

    view.refresh()
    await vi.waitFor(() => expect(overview).toHaveBeenCalledTimes(2))
    await vi.advanceTimersByTimeAsync(600_000)
    expect(overview).toHaveBeenCalledTimes(2)
  } finally {
    document.documentElement.removeAttribute('data-review-frame')
    vi.unstubAllEnvs()
  }
})

test('does nothing while hidden and refreshes when shown after more than 5\u00a0minutes', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  overview.mockResolvedValue(repositories(entry('a/one')))
  await mount()

  setVisibility('hidden')
  await vi.advanceTimersByTimeAsync(600_000)
  expect(overview).toHaveBeenCalledTimes(1)

  setVisibility('visible')
  await vi.waitFor(() => expect(overview).toHaveBeenCalledTimes(2))

  setVisibility('hidden')
  await vi.advanceTimersByTimeAsync(60_000)
  setVisibility('visible')
  expect(overview).toHaveBeenCalledTimes(2)
})

// @verifies REQ-0020.
test('refreshes at the stored interval and applies a changed interval from then on', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  localStorage.setItem('cockpit-refresh-interval', '30000')
  overview.mockResolvedValue(repositories(entry('a/one')))
  const view = await mount()

  const states: RefreshState[] = []
  view.addEventListener('refresh-state', (event) =>
    states.push((event as CustomEvent<RefreshState>).detail),
  )

  await vi.advanceTimersByTimeAsync(29_000)
  expect(overview).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(2000)
  await vi.waitFor(() => expect(overview).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(states.at(-1)?.interval).toBe(30_000))

  view.setRefreshInterval(10_000)
  expect(localStorage.getItem('cockpit-refresh-interval')).toBe('10000')
  await vi.advanceTimersByTimeAsync(11_000)
  await vi.waitFor(() => expect(overview).toHaveBeenCalledTimes(3))
  await vi.waitFor(() => expect(states.at(-1)?.interval).toBe(10_000))

  view.setRefreshInterval(1234)
  expect(localStorage.getItem('cockpit-refresh-interval')).toBe('10000')
  localStorage.clear()
})

// @verifies REQ-0020.
test('refreshes at the default interval without usable storage', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('denied')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('denied')
  })
  overview.mockResolvedValue(repositories(entry('a/one')))
  const view = await mount()
  await vi.advanceTimersByTimeAsync(299_000)
  expect(overview).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(2000)
  await vi.waitFor(() => expect(overview).toHaveBeenCalledTimes(2))
  expect(() => view.setRefreshInterval(30_000)).not.toThrow()
})

// @verifies REQ-0019.
test('counts exceptions apart from the four health counts and links them to the list filter', async () => {
  const capped = respond(
    `${fixtureTargets.repositoryOverview}?preview=dashboard-capped`,
  )!.body as RepositoryOverview
  const entries = capped.repositories.filter(
    ({ monitoring }) => monitoring !== 'ignored',
  )
  overview.mockResolvedValue(capped)
  const view = await mount()
  const exceptions = entries.filter(
    (item) => dashboardHealth(item) === 'exception',
  )
  const labels = healthCounts(entries)
  expect(exceptions.length).toBeGreaterThan(0)
  expect(
    labels.reduce((sum, label) => sum + Number.parseInt(label, 10), 0),
  ).toBe(entries.length)
  const tile = tiles(view).find(({ status }) => status === 'exception')!
  const link = tile.shadowRoot!.querySelector('a')!
  expect(link.getAttribute('aria-label')).toBe(labels.at(-1))
  expect(new URL(link.href, location.href).search).toBe(
    '?s=exempt&reason=lenient',
  )
  expect(tile.shadowRoot!.querySelector('.muted')).not.toBeNull()
  const attention =
    view.shadowRoot!.querySelector<NeedsAttention>('pb-needs-attention')!
  expect(
    attention.shadowRoot!.querySelector('p > a')?.textContent,
  ).not.toContain(String(exceptions.length))
  const chipped = chips(view).filter(
    (chip) => dashboardHealth(chip.entry!) === 'exception',
  )
  expect(chipped.map((chip) => chip.entry)).toEqual(
    exceptions.filter((item) => names(view).includes(item.repository)),
  )
})

// @verifies REQ-0019.
test('keeps ignored repositories out of every widget and lenient heads without evidence out of the findings', async () => {
  const base = entry('github.com/acme/base')
  const ignored = {
    ...entry('github.com/acme/readme'),
    state: 'never_integrated',
    latest_check: null,
    monitoring: 'ignored',
  } as RepositoryOverviewEntry
  const lenient = {
    ...entry('github.com/acme/elsewhere'),
    state: 'overdue',
    overdue_step: 4,
    overdue_steps: 4,
    monitoring: 'lenient',
  } as RepositoryOverviewEntry
  const lenientNever = {
    ...entry('github.com/acme/never'),
    state: 'never_integrated',
    latest_check: null,
    monitoring: 'lenient',
  } as RepositoryOverviewEntry
  overview.mockResolvedValue(repositories(base, ignored, lenient, lenientNever))
  attestations.mockResolvedValue([
    { ...activityFixtures.attestations[0]!, repository: ignored.repository },
    { ...activityFixtures.attestations[1]!, repository: base.repository },
  ])
  const view = await mount()
  await vi.waitFor(() => expect(feed(view).entries.length).toBeGreaterThan(0))
  expect(names(view)).not.toContain(ignored.repository)
  expect(names(view)).toContain(lenient.repository)
  expect(
    tiles(view).map((tile) =>
      tile.shadowRoot!.querySelector('a')!.getAttribute('aria-label'),
    ),
  ).toEqual(['1 Fail', '0 Warn', '0 Not run', '1 Pass', '1 Exception'])
  expect(
    view
      .shadowRoot!.querySelector<NeedsAttention>('pb-needs-attention')!
      .shadowRoot!.querySelectorAll('li'),
  ).toHaveLength(1)
  expect(feed(view).entries.map(({ repository }) => repository)).toEqual([
    base.repository,
  ])
})
