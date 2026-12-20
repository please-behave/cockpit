import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  ApiError,
  attestationPage,
  report,
  repositoryOverview,
  type RepositoryOverview,
  type RepositoryOverviewEntry,
} from '../api/client'
import type { ErrorState } from '../components/pb-error-state'
import type { CalendarDate } from '../components/pb-date'
import type { StateCounts } from '../components/pb-state-counts'
import type { StatusPill } from '../components/pb-status-pill'
import type { RefreshState } from './cockpit-view'
import { fixtureTargets, respond } from '../../../tools/preview/fixtures.mjs'
import { repositoryState, stateCounts } from '../repository-state'
import { isMine } from '../scope'
import { OverviewView } from './overview'
import { verdict } from './overview-verdict'
import { comingUp } from '../coming-up'

vi.mock(import('../api/client'), async (original) => ({
  ...(await original()),
  repositoryOverview: vi.fn(),
  attestationPage: vi.fn(),
  report: vi.fn(),
}))

const overview = vi.mocked(repositoryOverview)
const fixture = (preview?: string) =>
  respond(
    preview
      ? `${fixtureTargets.repositoryOverview}?preview=${preview}`
      : fixtureTargets.repositoryOverview,
  )!.body as RepositoryOverview
const fixtures = fixture()
const base = fixtures.repositories.find(
  (item) => repositoryState(item)?.state === 'in-order' && item.policy === null,
)!

function entry(
  repository: string,
  patch: Partial<RepositoryOverviewEntry> = {},
): RepositoryOverviewEntry {
  return {
    ...base,
    repository,
    archived: false,
    monitoring: 'full',
    viewer_permission: 'admin',
    ...patch,
  }
}

const failing = (repository: string, since?: string) =>
  entry(repository, {
    latest_check: { ...base.latest_check!, overall: 'FAIL' },
    ...(since ? { since } : {}),
  })

function repositories(
  ...entries: RepositoryOverviewEntry[]
): RepositoryOverview {
  return {
    heartbeat: { completed_at: '2026-11-22T11:18:19Z', stale: false },
    repositories: entries,
  }
}

beforeEach(() => {
  window.history.replaceState(null, '', '/overview?mine=0')
  // Without a recorded history the verdict gains no change; overview-blocks.test.ts covers it.
  vi.mocked(report).mockImplementation(
    async (kind, query) =>
      ({
        ...(respond(`/v1/reports/${kind}?${query}`)!.body as object),
        recorded_since: null,
      }) as never,
  )
})

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.resetAllMocks()
  vi.restoreAllMocks()
})

async function mount() {
  const view = new OverviewView()
  document.body.append(view)
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector(
        '.overview, pb-empty-state, pb-error-state',
      ),
    ).not.toBeNull(),
  )
  await view.updateComplete
  return view
}

const root = (view: OverviewView) => view.shadowRoot!
const text = (element: Element | null | undefined) =>
  element?.textContent?.replace(/[ \t\n]+/gu, ' ').trim()
const section = (view: OverviewView, id: string) =>
  root(view).querySelector(`section[aria-labelledby="${id}"]`)!
const links = (element: Element) =>
  [...element.querySelectorAll('a')].map((link) => [
    text(link),
    link.getAttribute('href'),
  ])

// @verifies REQ-0019.
test.each([
  [
    { 'in-order': 4, 'to-fix': 0, 'not-checked': 0, exempt: 0 },
    'All 4\u00a0repositories are in order.',
  ],
  [
    { 'in-order': 1, 'to-fix': 0, 'not-checked': 0, exempt: 0 },
    'All 1\u00a0repository is in order.',
  ],
  [
    { 'in-order': 0, 'to-fix': 0, 'not-checked': 0, exempt: 2 },
    'All 2\u00a0repositories are exempt.',
  ],
  [
    { 'in-order': 3, 'to-fix': 0, 'not-checked': 0, exempt: 2 },
    '3\u00a0of 5\u00a0repositories are in order; 2\u00a0are exempt.',
  ],
  [
    { 'in-order': 5, 'to-fix': 2, 'not-checked': 1, exempt: 3 },
    '2\u00a0of 11\u00a0repositories are to fix and 1\u00a0is not checked; 5\u00a0are in order and 3\u00a0exempt.',
  ],
  [
    { 'in-order': 0, 'to-fix': 1, 'not-checked': 0, exempt: 0 },
    '1\u00a0of 1\u00a0repository is to fix.',
  ],
  [
    { 'in-order': 2, 'to-fix': 0, 'not-checked': 3, exempt: 0 },
    '3\u00a0of 5\u00a0repositories are not checked; 2\u00a0are in order.',
  ],
  [
    { 'in-order': 0, 'to-fix': 1, 'not-checked': 0, exempt: 1 },
    '1\u00a0of 2\u00a0repositories is to fix; 1\u00a0is exempt.',
  ],
] as const)('words the verdict for %j', (counts, sentence) => {
  expect(verdict(counts)).toBe(sentence)
})

// @verifies REQ-0019, REQ-0020.
test('reads the overview and the compliance report of the trend and shows the verdict, the four numbers and the lists in order', async () => {
  overview.mockResolvedValue(fixtures)
  const view = await mount()
  expect(overview).toHaveBeenCalledTimes(1)
  expect(attestationPage).not.toHaveBeenCalled()
  expect(vi.mocked(report).mock.calls.map(([kind]) => kind)).toEqual([
    'compliance',
    'hook-coverage',
  ])

  const counts = stateCounts(fixtures.repositories)
  expect(text(root(view).querySelector('.verdict'))).toBe(verdict(counts))
  const numbers = root(view).querySelector<StateCounts>('pb-state-counts')!
  expect(numbers.counts).toEqual(counts)
  expect(numbers.hrefs).toEqual({
    'in-order': '/repositories?s=in-order',
    'to-fix': '/repositories?s=to-fix',
    'not-checked': '/repositories?s=not-checked',
    exempt: '/repositories?s=exempt',
  })
  await numbers.updateComplete
  const order = [
    ...numbers.shadowRoot!.querySelectorAll<StatusPill>('pb-status-pill'),
  ].map((pill) => pill.status)
  expect(order).toEqual(['In order', 'To fix', 'Not checked', 'Exempt'])
  const scopedLink = numbers.shadowRoot!.querySelector('a.count')!
  expect(scopedLink.getAttribute('href')).toMatch(/[?&]mine=0$/u)

  expect(
    [...root(view).querySelectorAll('.overview > *')].map(
      (element) => element.getAttribute('aria-labelledby') ?? element.localName,
    ),
  ).toEqual([
    'pb-scope-switch',
    'div',
    'pb-state-counts',
    'changes',
    'to-fix',
    'not-checked',
    'p',
    'coming-up',
    'pb-overview-trend',
    'p',
    'organizations',
    'local-checks',
  ])
})

// @verifies REQ-0019.
test('shows a zero as a muted number without a link', async () => {
  overview.mockResolvedValue(repositories(entry('acme/one')))
  const view = await mount()
  const numbers = root(view).querySelector<StateCounts>('pb-state-counts')!
  await numbers.updateComplete
  const zeros = [...numbers.shadowRoot!.querySelectorAll('.count.zero')]
  expect(zeros.map((zero) => [zero.localName, zero.textContent])).toEqual([
    ['span', '0'],
    ['span', '0'],
    ['span', '0'],
  ])
  const link = numbers.shadowRoot!.querySelector('a.count')!
  expect(link.getAttribute('aria-label')).toBe('1 In order')
  expect(text(root(view).querySelector('.verdict'))).toBe(
    'All 1\u00a0repository is in order.',
  )
})

// @verifies REQ-0019.
test('lists ten repositories to fix, those with a since first and oldest first whatever the reason, then by name', async () => {
  const unmet = (repository: string, unmetSince?: string | null) =>
    entry(repository, {
      policy: {
        outcome: 'failing',
        reasons: [
          {
            set: {
              source: 'github.com/acme/rules',
              path: 'sets',
              id: 'baseline',
            },
            outcome: 'failing',
          },
        ],
        ...(unmetSince === undefined ? {} : { unmet_since: unmetSince }),
      },
    })
  const rows = [
    failing('acme/zeta', '2026-11-20T00:00:00Z'),
    unmet('acme/alpha', '2026-11-21T00:00:00Z'),
    unmet('acme/beta', '2026-11-01T00:00:00Z'),
    unmet('acme/no-since-d', null),
    unmet('acme/no-since-c'),
    ...['b', 'a', 'h', 'g', 'f', 'e'].map((name) =>
      failing(`acme/no-since-${name}`),
    ),
  ].map(({ since, ...rest }) =>
    since === undefined || rest.repository.includes('no-since')
      ? rest
      : { ...rest, since },
  )
  overview.mockResolvedValue(repositories(...rows, entry('acme/fine')))
  const view = await mount()
  const toFix = section(view, 'to-fix')
  const names = [...toFix.querySelectorAll('ul.rows > li > a')].map(text)
  expect(names).toEqual([
    'acme/beta',
    'acme/zeta',
    'acme/alpha',
    'acme/no-since-a',
    'acme/no-since-b',
    'acme/no-since-c',
    'acme/no-since-d',
    'acme/no-since-e',
    'acme/no-since-f',
    'acme/no-since-g',
  ])
  expect(text(toFix.querySelector('ul.rows > li'))).toMatch(
    /^acme\/beta baseline: not passed in full · since$/u,
  )
  expect(toFix.querySelector('ul.rows > li pb-relative-time')).not.toBeNull()
  expect(toFix.querySelector('ul.rows > li > a')!.getAttribute('href')).toBe(
    '/repositories/acme/beta?mine=0',
  )
  expect(links(toFix).at(-1)).toEqual([
    'All 11 to fix',
    '/repositories?s=to-fix&mine=0',
  ])
  expect(toFix.textContent).not.toMatch(/repository page/u)
  expect(
    [...toFix.querySelectorAll('ul.rows > li')]
      .filter((row) => text(row.querySelector('a'))!.includes('no-since'))
      .map((row) => text(row.querySelector('span'))),
  ).not.toContainEqual(expect.stringMatching(/since|–|—/u))
})

// @verifies REQ-0019.
test('says that nothing is to fix and that every repository is checked', async () => {
  const clear = fixture('dashboard-clear')
  overview.mockResolvedValue(clear)
  const view = await mount()
  expect(stateCounts(clear.repositories)['to-fix']).toBe(0)
  expect(text(section(view, 'to-fix').querySelector('p'))).toBe(
    'Nothing to fix.',
  )
  expect(text(section(view, 'not-checked').querySelector('p'))).toBe(
    'Every repository is checked.',
  )
  expect(text(root(view).querySelector('.verdict'))).toBe(
    verdict(stateCounts(clear.repositories)),
  )
})

// @verifies REQ-0019.
test('lists one row per reason not checked, in a fixed order, with a count linking to the list', async () => {
  overview.mockResolvedValue(
    repositories(
      entry('acme/unsynced', {
        state: 'unknown',
        head: {
          branch: 'main',
          commit: 'abc1234',
          committed_at: '2026-11-22T10:00:00Z',
          observed_at: '2026-11-22T10:01:00Z',
          direct_evidence: false,
        },
      }),
      entry('acme/new', { state: 'unknown', head: null }),
      entry('acme/never-a', { state: 'never_integrated', latest_check: null }),
      entry('acme/never-b', { state: 'never_integrated', latest_check: null }),
      entry('acme/late', { state: 'overdue', pending_age_seconds: 7200 }),
    ),
  )
  const view = await mount()
  const rows = [
    ...section(view, 'not-checked').querySelectorAll('ul.rows > li'),
  ]
  expect(
    rows.map((row) => {
      const link = row.querySelector('a')!
      return [
        text(row.querySelector('span')),
        text(link),
        link.getAttribute('aria-label'),
        link.getAttribute('href'),
      ]
    }),
  ).toEqual([
    [
      'Never set up',
      '2',
      '2 Never set up',
      '/repositories?s=not-checked&reason=never&mine=0',
    ],
    [
      'Latest commit not checked for too long',
      '1',
      '1 Latest commit not checked for too long',
      '/repositories?s=not-checked&reason=unchecked&mine=0',
    ],
    [
      'Repository list out of date',
      '1',
      '1 Repository list out of date',
      '/repositories?s=not-checked&reason=not-synced&mine=0',
    ],
    [
      'No commit observed yet',
      '1',
      '1 No commit observed yet',
      '/repositories?s=not-checked&reason=no-commit&mine=0',
    ],
  ])
})

// @verifies REQ-0019.
test('sums up the exempt repositories by reason, and says when none is exempt', async () => {
  overview.mockResolvedValue(
    repositories(
      entry('acme/one', { monitoring: 'ignored' }),
      entry('acme/two', { monitoring: 'ignored' }),
      entry('acme/three', { monitoring: 'lenient', state: 'overdue' }),
      entry('acme/fine'),
    ),
  )
  const view = await mount()
  const line = root(view).querySelector('.overview > p')!
  expect(text(line)).toBe('3 exempt: 2 ignored, 1 lenient')
  expect(links(line)).toEqual([
    ['3 exempt', '/repositories?s=exempt&mine=0'],
    ['2', '/repositories?s=exempt&reason=ignored&mine=0'],
    ['1', '/repositories?s=exempt&reason=lenient&mine=0'],
  ])
  view.remove()

  overview.mockResolvedValue(repositories(entry('acme/fine')))
  const clear = await mount()
  expect(text(root(clear).querySelector('.overview > p'))).toBe(
    'No repository is exempt.',
  )
})

// @verifies REQ-0019.
test.each([
  [
    { completed_at: '2026-11-22T11:18:19Z', stale: true },
    'States may be outdated Repository list synced',
  ],
  [
    { completed_at: null, stale: true },
    'The repository list has not been synced yet.',
  ],
] as const)(
  'notes a sync of %j under the verdict',
  async (heartbeat, notice) => {
    overview.mockResolvedValue({
      heartbeat,
      repositories: [entry('acme/one')],
    })
    const view = await mount()
    const below = root(view).querySelector('.verdict')!.nextElementSibling
    expect(text(below)).toContain(notice)
    expect(below!.querySelector('pb-icon[name="warning"]') !== null).toBe(
      heartbeat.stale && heartbeat.completed_at !== null,
    )
  },
)

// @verifies REQ-0019.
test('shows no notice for a fresh sync', async () => {
  overview.mockResolvedValue(repositories(entry('acme/one')))
  const view = await mount()
  expect(root(view).querySelector('.verdict')!.nextElementSibling).toBeNull()
})

// @verifies REQ-0019.
test('shows loading, then the empty state without repositories', async () => {
  let resolve!: (value: RepositoryOverview) => void
  overview.mockReturnValue(
    new Promise((done) => {
      resolve = done
    }),
  )
  const view = new OverviewView()
  document.body.append(view)
  await vi.waitFor(() =>
    expect(text(root(view).querySelector('[role="status"]'))).toBe('Loading…'),
  )
  resolve(repositories())
  await vi.waitFor(() =>
    expect(root(view).querySelector('pb-empty-state')).not.toBeNull(),
  )
  const empty = root(view).querySelector('pb-empty-state')!
  expect(empty.getAttribute('heading')).toBe('No repositories')
  expect(empty.getAttribute('message')).toBe(
    'The ledger has no repositories to show.',
  )
  expect(root(view).querySelector('pb-state-counts')).toBeNull()
})

type Next = NonNullable<RepositoryOverviewEntry['policy_next']>
const setReason = (
  id: string,
  outcome: Next['reasons'][number]['outcome'],
) => ({
  set: { source: 'github.com/acme/rules', path: `sets/${id}`, id },
  outcome,
})

/** A repository whose next change falls on a date, with the sets it will not meet and an optional waiver that ends then. */
function changing(
  repository: string,
  date: string,
  unmet: string[],
  waiverEnds?: string,
): RepositoryOverviewEntry {
  return entry(repository, {
    policy: waiverEnds
      ? {
          outcome: 'waived',
          reasons: [
            {
              ...setReason(waiverEnds, 'waived'),
              reason: 'Scanner replaced',
              expires: date,
            },
          ],
        }
      : { outcome: 'met', reasons: [] },
    policy_next: {
      date,
      outcome: unmet.length > 0 ? 'missing' : 'met',
      reasons: unmet.map((id) => setReason(id, 'missing')),
    },
  })
}

const comingRows = (view: OverviewView) => [
  ...section(view, 'coming-up').querySelectorAll('ul.rows > li'),
]

// @verifies REQ-0019.
test('lists each date of a next change with what happens, the ready counts and the unmet Rule Sets', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-18T23:30:00Z'))
  overview.mockResolvedValue(
    repositories(
      changing('acme/b', '2027-01-10', ['security', 'baseline']),
      changing('acme/a', '2027-01-10', [
        'security',
        'licensing',
        'retention',
        'audit',
      ]),
      changing('acme/c', '2027-01-10', []),
      changing('acme/d', '2026-12-30', ['security'], 'security'),
      changing('acme/e', '2026-12-30', ['baseline']),
      changing('acme/f', '2027-02-01', [], 'baseline'),
    ),
  )
  const view = await mount()
  const rows = comingRows(view)
  expect(
    rows.map((row) => row.querySelector<CalendarDate>('pb-date')!.value),
  ).toEqual(['2026-12-30', '2027-01-10', '2027-02-01'])
  expect(rows.map((row) => text(row.querySelectorAll('span')[1]))).toEqual([
    'Requirement starts and waiver ends',
    'Requirement starts',
    'Waiver ends',
  ])
  expect(links(rows[1]!)).toEqual([
    ['2 not ready', '/repositories?due=2027-01-10&ready=no&mine=0'],
    ['1 ready', '/repositories?due=2027-01-10&ready=yes&mine=0'],
  ])
  expect(text(rows[1]!.querySelector('span.muted:last-child'))).toBe(
    'security (2), audit (1), baseline (1) and 2\u00a0more',
  )
  expect(text(rows[2]!.querySelector('span:nth-of-type(3)'))).toBe(
    '0 not ready · 1 ready',
  )
  expect(rows[2]!.querySelector('span:nth-of-type(3) a')!.textContent).toBe(
    '1 ready',
  )
  expect(text(section(view, 'coming-up').querySelector('p.muted'))).toBe(
    'Each repository counts with its next change only, so later dates can grow.',
  )
  expect(section(view, 'coming-up').querySelector('p > a')).toBeNull()
})

// @verifies REQ-0019.
test('shows a date today and 90 days ahead, as UTC days, and none after', () => {
  const now = new Date('2026-12-18T23:30:00Z')
  const dates = comingUp(
    [
      changing('acme/today', '2026-12-18', ['security']),
      changing('acme/edge', '2027-03-18', ['security']),
      changing('acme/beyond', '2027-03-19', ['security']),
      changing('acme/past', '2026-12-17', ['security']),
    ],
    now,
  )
  expect(dates.map(({ date }) => date)).toEqual(['2026-12-18', '2027-03-18'])
})

// @verifies REQ-0019.
test('lists five dates and links all upcoming requirements when there are more', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-18T12:00:00Z'))
  overview.mockResolvedValue(
    repositories(
      ...[1, 2, 3, 4, 5, 6].map((day) =>
        changing(`acme/r${day}`, `2027-01-0${day}`, ['security']),
      ),
    ),
  )
  const view = await mount()
  expect(comingRows(view)).toHaveLength(5)
  expect(links(section(view, 'coming-up').querySelector('p')!)).toEqual([
    ['All upcoming requirements', '/policies?mine=0'],
  ])
})

// @verifies REQ-0019.
test('says so when nothing starts or ends in the next 90 days', async () => {
  overview.mockResolvedValue(repositories(entry('acme/one')))
  const view = await mount()
  expect(text(section(view, 'coming-up').querySelector('p'))).toBe(
    'No requirement starts and no waiver ends in the next 90\u00a0days.',
  )
  expect(comingRows(view)).toHaveLength(0)
})

// @verifies REQ-0019, REQ-0062.
test('offers all repositories when the viewer has none of their own', async () => {
  window.history.replaceState(null, '', '/overview?mine=1')
  const notMine = fixture('scope-not-mine')
  expect(notMine.repositories.some((item) => isMine(item))).toBe(false)
  overview.mockResolvedValue(notMine)
  const view = await mount()
  const empty = root(view).querySelector('pb-empty-state')!
  expect(empty.getAttribute('heading')).toBe('No repositories of yours')
  expect(text(empty.querySelector('button'))).toBe('Show all repositories')
})

// @verifies REQ-0003.
test('shows a ledger error without upstream details and retries', async () => {
  overview
    .mockRejectedValueOnce(new ApiError('ledger_unavailable'))
    .mockResolvedValueOnce(repositories(entry('acme/one')))
  const view = await mount()
  const error = root(view).querySelector<ErrorState>('pb-error-state')!
  await error.updateComplete
  expect(error.heading).toBe('Ledger unavailable')
  error.shadowRoot!.querySelector('button')!.click()
  await vi.waitFor(() =>
    expect(root(view).querySelector('.verdict')).not.toBeNull(),
  )
  expect(overview).toHaveBeenCalledTimes(2)
})

function setVisibility(state: 'visible' | 'hidden') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

// @verifies REQ-0020.
test('refreshes every 5\u00a0minutes while visible and keeps focus and the data of a failed refresh', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  overview.mockResolvedValue(
    repositories(failing('acme/one'), failing('acme/two')),
  )
  const view = await mount()
  const rowLinks = () => [
    ...section(view, 'to-fix').querySelectorAll<HTMLAnchorElement>(
      'ul.rows > li > a',
    ),
  ]
  const [first] = rowLinks()
  first!.focus()
  expect(overview).toHaveBeenCalledTimes(1)

  overview.mockResolvedValue(
    repositories(failing('acme/one'), entry('acme/two')),
  )
  await vi.advanceTimersByTimeAsync(300_000)
  await vi.waitFor(() => expect(rowLinks()).toHaveLength(1))
  expect(overview).toHaveBeenCalledTimes(2)
  expect(rowLinks()[0]).toBe(first)
  expect(root(view).activeElement).toBe(first)
  expect(root(view).querySelector('[role=status]')).toBeNull()

  overview.mockRejectedValue(new ApiError('ledger_unavailable'))
  await vi.advanceTimersByTimeAsync(300_000)
  await vi.waitFor(() =>
    expect(root(view).querySelector('[role=status]')?.textContent).toContain(
      'could not be refreshed',
    ),
  )
  expect(rowLinks()).toHaveLength(1)
  expect(root(view).querySelector('pb-error-state')).toBeNull()
  expect(root(view).activeElement).toBe(first)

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
  overview.mockResolvedValue(repositories(entry('acme/one')))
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

// @verifies REQ-0020.
test('does nothing while hidden and refreshes when shown after more than 5\u00a0minutes', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  overview.mockResolvedValue(repositories(entry('acme/one')))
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
  overview.mockResolvedValue(repositories(entry('acme/one')))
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
  overview.mockResolvedValue(repositories(entry('acme/one')))
  const view = await mount()
  await vi.advanceTimersByTimeAsync(299_000)
  expect(overview).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(2000)
  await vi.waitFor(() => expect(overview).toHaveBeenCalledTimes(2))
  expect(() => view.setRefreshInterval(30_000)).not.toThrow()
})
