import type { Widget } from '../components/pb-widget'
import type { DataTable } from '../components/pb-data-table'
import { html, render } from 'lit'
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
import type { NextSteps } from '../components/pb-next-steps'
import type { CalendarDate } from '../components/pb-date'
import type { RelativeTime } from '../components/pb-relative-time'
import type { StateCounts } from '../components/pb-state-counts'
import type { StatusPill } from '../components/pb-status-pill'
import {
  dashboardOverviews,
  fixtureTargets,
  respond,
  withConditions,
} from '../../../tools/preview/fixtures.mjs'
import { repositoryState, stateCounts } from '../repository-state'
import { isMine } from '../scope'
import { OverviewView } from './overview'
import { verdict, waiverClause } from './overview-verdict'
import { comingUp, nextChange, unreadyWaiverEnds } from '../coming-up'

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
  return withConditions({
    ...base,
    repository,
    archived: false,
    monitoring: 'full',
    viewer_permission: 'admin',
    ...patch,
  })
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

/** A page that is wide enough for two columns of tiles, or not. */
const showPage = ({ wide }: { wide: boolean }) =>
  vi.stubGlobal('matchMedia', () => ({
    matches: wide,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))

beforeEach(() => {
  showPage({ wide: true })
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
  vi.unstubAllGlobals()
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
  root(view).querySelector(`#${id}`)!
const links = (element: Element) =>
  [...element.querySelectorAll('a')].map((link) => [
    text(link),
    link.getAttribute('href'),
  ])

const rendered = (content: unknown) => {
  const container = document.createElement('div')
  render(html`${content}`, container)
  return container
}
const toFixSince = '2026-11-21T00:00:00Z'

// @verifies REQ-0019.
test.each([
  [[4, 0, 0], 0, undefined, 'All 4\u00a0repositories are in order.'],
  [[1, 0, 0], 2, undefined, 'All 1\u00a0repository is in order.'],
  [
    [0, 0, 0],
    2,
    undefined,
    'All 2\u00a0repositories of this scope are ignored and not counted.',
  ],
  [
    [11, 8, 6],
    3,
    toFixSince,
    '8\u00a0of 25\u00a0repositories are to fix, the oldest for , and 6\u00a0are not checked; 11\u00a0are in order.',
  ],
  [
    [5, 2, 1],
    0,
    undefined,
    '2\u00a0of 8\u00a0repositories are to fix and 1\u00a0is not checked; 5\u00a0are in order.',
  ],
  [
    [2, 1, 0],
    0,
    toFixSince,
    '1\u00a0of 3\u00a0repositories is to fix, the oldest for ; 2\u00a0are in order.',
  ],
  [[0, 1, 0], 1, undefined, '1\u00a0of 1\u00a0repository is to fix.'],
  [
    [2, 0, 3],
    0,
    undefined,
    '3\u00a0of 5\u00a0repositories are not checked; 2\u00a0are in order.',
  ],
] as const)(
  'words the verdict for %j and %i ignored, to fix since %s',
  (numbers, ignored, oldest, sentence) => {
    const [inOrder, toFix, notChecked] = numbers
    const container = rendered(
      verdict(
        { 'in-order': inOrder, 'to-fix': toFix, 'not-checked': notChecked },
        ignored,
        oldest,
      ),
    )
    // The duration itself renders in the shadow tree of the relative time.
    expect(text(container)).toBe(sentence)
    const time = container.querySelector<RelativeTime>('pb-relative-time')
    expect(time?.value).toBe(oldest)
    expect(time?.duration).toBe(oldest === undefined ? undefined : true)
  },
)

// @verifies REQ-0019, REQ-0020.
test('reads the overview and the compliance report of the trend and shows the verdict, the three numbers and the lists in order', async () => {
  overview.mockResolvedValue(fixtures)
  const view = await mount()
  expect(overview).toHaveBeenCalledTimes(1)
  expect(attestationPage).not.toHaveBeenCalled()
  expect(vi.mocked(report).mock.calls.map(([kind]) => kind)).toEqual([
    'compliance',
    'state-changes',
    'exemptions',
    'hook-coverage',
  ])

  const { exempt, ...counts } = stateCounts(fixtures.repositories)
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
  expect(total + exempt).toBe(
    fixtures.repositories.filter((item) => !item.archived).length,
  )
  expect(text(root(view).querySelector('.verdict'))).toMatch(
    new RegExp(`^${counts['to-fix']}\u00a0of ${total}\u00a0repositories`, 'u'),
  )
  const numbers = root(view).querySelector<StateCounts>('pb-state-counts')!
  expect(numbers.counts).toEqual(counts)
  expect(numbers.hrefs).toEqual({
    'in-order': '/repositories?s=in-order',
    'to-fix': '/repositories?s=to-fix',
    'not-checked': '/repositories?s=not-checked',
  })
  await numbers.updateComplete
  expect(text(numbers.shadowRoot!.querySelector('h2'))).toBe(
    'Repositories by state',
  )
  expect(
    [...numbers.shadowRoot!.querySelectorAll('pb-widget')].map((card) =>
      card.getAttribute('heading-level'),
    ),
  ).toEqual(['3', '3', '3'])
  const order = [
    ...numbers.shadowRoot!.querySelectorAll<StatusPill>('pb-status-pill'),
  ].map((pill) => pill.status)
  expect(order).toEqual(['In order', 'To fix', 'Not checked'])
  const scopedLink = numbers.shadowRoot!.querySelector('a.count')!
  expect(scopedLink.getAttribute('href')).toMatch(/[?&]mine=0$/u)

  expect(
    [...root(view).querySelectorAll('.overview > *')].map(
      (element) => element.id || element.className || element.localName,
    ),
  ).toEqual([
    'div',
    'numbers',
    'not-checked',
    'pb-overview-trend',
    'tile-columns two',
  ])
  const columns = [...root(view).querySelectorAll('.tile-column')].map(
    (column) => [...column.querySelectorAll('pb-widget')].map(({ id }) => id),
  )
  const priority = [
    'to-fix',
    'changes',
    'most-not-met',
    'coming-up',
    'organizations',
    'local-checks',
  ]
  expect(columns).toHaveLength(2)
  expect(columns[0]![0]).toBe('to-fix')
  expect(columns).toEqual(
    columns.map((column) => priority.filter((id) => column.includes(id))),
  )
  expect(columns.flat().sort()).toEqual([...priority].sort())
  expect(
    [...root(view).querySelector('.headline')!.children].map(
      (element) => element.localName,
    ),
  ).toEqual(['h1', 'pb-scope-switch', 'pb-refresh-status'])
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
  ])
  const link = numbers.shadowRoot!.querySelector('a.count')!
  expect(link.getAttribute('aria-label')).toBe('1 In order')
  expect(text(root(view).querySelector('.verdict'))).toBe(
    'All 1\u00a0repository is in order.',
  )
})

// @verifies REQ-0019.
test('lists five repositories to fix, those with a since first and oldest first whatever the reason, then by name', async () => {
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
  const names = [...toFix.querySelectorAll('a.repository-name')].map((link) =>
    link.getAttribute('aria-label'),
  )
  expect(names).toEqual([
    'acme/beta',
    'acme/zeta',
    'acme/alpha',
    'acme/no-since-a',
    'acme/no-since-b',
  ])
  expect(text(toFix.querySelector('ul.rows > li .reason'))).toBe(
    'baseline: not passed in full',
  )
  expect(
    toFix.querySelector<RelativeTime>('ul.rows > li pb-relative-time')!
      .duration,
  ).toBe(true)
  expect(toFix.querySelector('a.repository-name')!.getAttribute('href')).toBe(
    '/repositories/acme/beta?mine=0',
  )
  expect((toFix as Widget).link).toEqual({
    href: '/repositories?s=to-fix',
    label: 'All 11 to fix',
  })
  expect(toFix.textContent).not.toMatch(/repository page/u)
  expect(
    [...toFix.querySelectorAll('ul.rows > li')]
      .filter((row) => text(row.querySelector('a'))!.includes('no-since'))
      .map((row) => text(row.querySelector('.nowrap'))),
  ).toEqual(['', ''])
})

// @verifies REQ-0019, REQ-0086.
test('gives To fix and Not checked no tile while they are empty', async () => {
  const clear = fixture('dashboard-clear')
  overview.mockResolvedValue(clear)
  const view = await mount()
  expect(root(view).querySelector('#to-fix, #not-checked')).toBeNull()
  expect(text(root(view).querySelector('.verdict'))).toBe(
    text(rendered(verdict(stateCounts(clear.repositories), 0))),
  )
  view.remove()

  overview.mockResolvedValue(repositories(failing('acme/broken')))
  const failingOnly = await mount()
  expect(root(failingOnly).querySelector('#to-fix')).not.toBeNull()
  expect(root(failingOnly).querySelector('#not-checked')).toBeNull()
})

// @verifies REQ-0019.
test('names the reasons not checked in one line, in a fixed order, each with its number linking to the list', async () => {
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
  expect(links(section(view, 'not-checked'))).toEqual([
    ['2 Never set up', '/repositories?s=not-checked&reason=never&mine=0'],
    [
      '1 Latest commit not checked for too long',
      '/repositories?s=not-checked&reason=unchecked&mine=0',
    ],
    [
      '1 Repository list out of date',
      '/repositories?s=not-checked&reason=not-synced&mine=0',
    ],
    [
      '1 No commit observed yet',
      '/repositories?s=not-checked&reason=no-commit&mine=0',
    ],
  ])
  expect((section(view, 'not-checked') as Widget).link).toEqual({
    href: '/repositories?s=not-checked',
    label: 'All 5 not checked',
  })
})

const ignoredLine = (view: OverviewView) => root(view).querySelector('#ignored')

// @verifies REQ-0019.
test('leaves the ignored repositories out of every number and names them in one muted link', async () => {
  const ignored = (repository: string) =>
    entry(repository, {
      ...failing(repository, '2026-01-01T00:00:00Z'),
      policy_next: changing(repository, tomorrow(), ['security']).policy_next!,
      monitoring: 'ignored',
    })
  overview.mockResolvedValue(
    repositories(ignored('acme/one'), ignored('acme/two'), entry('acme/fine')),
  )
  const view = await mount()
  expect(text(root(view).querySelector('.verdict'))).toBe(
    'All 1\u00a0repository is in order.',
  )
  expect(links(ignoredLine(view)!)).toEqual([
    ['2\u00a0ignored', '/repositories?s=exempt&mine=0'],
  ])
  expect(text(ignoredLine(view))).toBe(
    '2\u00a0ignored, 2\u00a0of them would be to fix',
  )
  expect(section(view, 'to-fix')).toBeNull()
  expect(root(view).querySelector('#coming-up pb-data-table')).toBeNull()
  view.remove()

  overview.mockResolvedValue(
    repositories(
      entry('acme/one', { monitoring: 'ignored' }),
      entry('acme/fine'),
    ),
  )
  const single = await mount()
  expect(text(ignoredLine(single))).toBe('1\u00a0ignored')
  single.remove()

  overview.mockResolvedValue(repositories(entry('acme/fine')))
  expect(ignoredLine(await mount())).toBeNull()
})

// @verifies REQ-0019.
test('links the repositories of which nothing is required, the ignored ones included, and leaves a zero out', async () => {
  const required = { policy: { outcome: 'met' as const, reasons: [] } }
  const nothingRequired = (shown: OverviewView) =>
    root(shown).querySelector('#nothing-required')
  overview.mockResolvedValue(
    repositories(
      entry('acme/one', { monitoring: 'ignored' }),
      entry('acme/two'),
      entry('acme/fine', required),
    ),
  )
  const view = await mount()
  expect(text(nothingRequired(view))).toBe('2\u00a0with nothing required')
  expect(nothingRequired(view)!.getAttribute('href')).toBe(
    '/repositories?required=none&mine=0',
  )
  view.remove()

  overview.mockResolvedValue(repositories(entry('acme/fine', required)))
  expect(nothingRequired(await mount())).toBeNull()
})

// @verifies REQ-0019.
test('counts three zeros and says so when every repository of the scope is ignored', async () => {
  const all = fixture('overview-ignored')
  overview.mockResolvedValue(all)
  const view = await mount()
  expect(text(root(view).querySelector('.verdict'))).toBe(
    `All ${all.repositories.length}\u00a0repositories of this scope are ignored and not counted.`,
  )
  const numbers = root(view).querySelector<StateCounts>('pb-state-counts')!
  expect(Object.values(numbers.counts)).toEqual([0, 0, 0])
})

// @verifies REQ-0019, REQ-0069.
test('links each state to its glossary entry and says exempt nowhere', async () => {
  overview.mockResolvedValue(fixtures)
  const view = await mount()
  const numbers = root(view).querySelector<StateCounts>('pb-state-counts')!
  await numbers.updateComplete
  expect(
    [...numbers.shadowRoot!.querySelectorAll('a.term')].map((link) =>
      link.getAttribute('href'),
    ),
  ).toEqual([
    '/glossary?mine=0#in-order',
    '/glossary?mine=0#to-fix',
    '/glossary?mine=0#not-checked',
  ])
  expect(root(view).textContent).not.toMatch(/exempt/iu)
})

// @verifies REQ-0019.
test('names in the verdict the time of the first repository to fix', async () => {
  overview.mockResolvedValue(fixtures)
  const view = await mount()
  const first = section(view, 'to-fix').querySelector<RelativeTime>(
    'ul.rows > li pb-relative-time',
  )!
  const oldest = root(view).querySelector<RelativeTime>(
    '.verdict pb-relative-time',
  )!
  expect(oldest.value).toBe(first.value)
})

const waiverSentence = (entries: readonly RepositoryOverviewEntry[]) =>
  rendered(waiverClause(unreadyWaiverEnds(entries, new Date())))
    .textContent!.replace(/[ \t\n]+/gu, ' ')
    .trimEnd()

const daysAhead = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
const tomorrow = () => daysAhead(1)

// @verifies REQ-0019.
test('adds a sentence for waivers that end within 30 days without the repository being ready', () => {
  const ends = (days: number, unmet = ['security']) =>
    changing(`acme/in-${days}`, daysAhead(days), unmet, 'security')
  expect(waiverSentence([ends(20)])).toBe(
    ' 1\u00a0waiver ends in\u00a020\u00a0days and its repository is not ready.',
  )
  expect(waiverSentence([ends(30), ends(12), ends(0)])).toBe(
    ' 3\u00a0repositories are not ready for a waiver that ends within 30\u00a0days, the first today.',
  )
  expect(
    links(
      rendered(
        waiverClause(unreadyWaiverEnds([ends(30), ends(12)], new Date())),
      ),
    ),
  ).toEqual([
    [
      'the first in\u00a012\u00a0days',
      `/repositories?due=${daysAhead(12)}&ready=no&mine=0`,
    ],
  ])
  expect(
    waiverSentence([
      ends(31),
      ends(5, []),
      changing('acme/stage', daysAhead(5), ['security']),
    ]),
  ).toBe('')
})

// @verifies REQ-0019.
test('shows the waiver sentence only in the fixtures with such a waiver', async () => {
  const shown = new Set<boolean>()
  for (const preview of Object.keys(dashboardOverviews)) {
    const data = fixture(preview)
    overview.mockResolvedValue(data)
    const view = await mount()
    const expected = data.repositories.some((item) => {
      const change = nextChange(item)
      return (
        item.monitoring !== 'ignored' &&
        change?.waiverEnds &&
        !change.ready &&
        change.date <= daysAhead(30)
      )
    })
    const sentence = root(view).querySelector('.notes .hint')?.textContent ?? ''
    expect(/waiver/u.test(sentence), preview).toBe(expected)
    shown.add(expected)
    view.remove()
  }
  expect(shown.size).toBe(2)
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
  expect(root(view).querySelector('.sync-stale')).toBeNull()
  expect(text(root(view).querySelector('.notes'))).not.toMatch(/synced/u)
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

async function comingRows(view: OverviewView) {
  const table = section(view, 'coming-up').querySelector<DataTable>(
    'pb-data-table',
  )!
  await table.updateComplete
  return [...table.shadowRoot!.querySelectorAll('tbody tr')].map((row) => [
    ...row.children,
  ])
}

// @verifies REQ-0019.
test('lists each date of a next change with what happens and how many of its repositories are not ready', async () => {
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
      changing('github.com/acme/d', '2026-12-30', ['security'], 'security'),
      changing('acme/e', '2026-12-30', ['baseline']),
      changing('github.com/acme/f', '2027-02-01', [], 'baseline'),
    ),
  )
  const view = await mount()
  const rows = await comingRows(view)
  expect(
    rows.map(([date]) => date!.querySelector<CalendarDate>('pb-date')!.value),
  ).toEqual(['2026-12-30', '2027-01-10', '2027-02-01'])
  expect(rows.map(([, change]) => text(change))).toEqual([
    'Requirement startsWaiver ends: acme/d (security)',
    'Requirement starts',
    'Waiver ends: acme/f (baseline)',
  ])
  expect(rows.map(([, , notReady]) => text(notReady))).toEqual([
    '2\u00a0of\u00a02',
    '2\u00a0of\u00a03',
    '0\u00a0of\u00a01',
  ])
  expect(rows.map(([, , notReady]) => links(notReady!))).toEqual([
    [['2', '/repositories?due=2026-12-30&ready=no&mine=0']],
    [['2', '/repositories?due=2027-01-10&ready=no&mine=0']],
    [],
  ])
})

/** Answers the overview of a newer ledger, and `later` for the read that asks for every later change. */
function detailed(later: () => Promise<RepositoryOverview>) {
  overview.mockImplementation(async (_signal, { detail } = {}) =>
    detail === 'policy_changes' ? later() : fixture('overview-details'),
  )
}

const detailReads = () =>
  overview.mock.calls.filter(([, options]) => options?.detail !== undefined)

// @verifies REQ-0019.
test('lists every later change once it is read, after the next ones, with the Rule Sets that start', async () => {
  let arrive!: (data: RepositoryOverview) => void
  detailed(
    () =>
      new Promise((resolve) => {
        arrive = resolve
      }),
  )
  const view = await mount()
  const next = await comingRows(view)
  expect(next.map(([, change]) => text(change)).join()).not.toMatch(
    /requirements?\sstarts?:/u,
  )
  arrive(
    respond(
      `${fixtureTargets.repositoryOverview}?preview=overview-details&policy_changes=true`,
    )!.body as RepositoryOverview,
  )
  await vi.waitFor(async () =>
    expect(
      (await comingRows(view)).map(([, change]) => text(change)).join(),
    ).toMatch(/requirements?\sstarts?:/u),
  )
  const several = async () =>
    (await comingRows(view))
      .map(([, change]) => change!)
      .find((change) => /requirements\sstart/u.test(text(change)!))!
  const closed = text(await several())!.replaceAll(/\s/gu, ' ')
  expect(closed).toMatch(/^2 requirements start: \S+ · \d\.\d and 1 more/u)
  ;(await several()).querySelector('button')!.click()
  await view.updateComplete
  expect(text(await several())!.replaceAll(/\s/gu, ' ')).toMatch(
    /^2 requirements start: \S+ · \d\.\d, \S+ · \d\.\d show fewer/u,
  )
  expect(detailReads()).toHaveLength(1)
})

// @verifies REQ-0019.
test('keeps the next changes and says so when the later ones cannot be read', async () => {
  detailed(() => Promise.reject(new Error('unavailable')))
  const view = await mount()
  await vi.waitFor(() =>
    expect(section(view, 'coming-up').textContent).toContain(
      'the later ones could not be read',
    ),
  )
  expect(await comingRows(view)).not.toHaveLength(0)
})

// @verifies REQ-0019.
test('asks an older ledger for no later changes', async () => {
  overview.mockResolvedValue(fixture('coming-up'))
  const view = await mount()
  expect(await comingRows(view)).not.toHaveLength(0)
  expect(detailReads()).toHaveLength(0)
})

// @verifies REQ-0019.
test('names the first repository whose waiver ends with its Rule Sets and opens the others in place', async () => {
  overview.mockResolvedValue(fixture('coming-up'))
  const view = await mount()
  const ends = async () =>
    (await comingRows(view))
      .map(([, change]) => change!)
      .find((change) => change.textContent!.includes('acme/waiver-a'))!
  expect(text(await ends())).toBe(
    'Waivers end: acme/waiver-a (licensing) and 4\u00a0more',
  )
  ;(await ends()).querySelector('button')!.click()
  await view.updateComplete
  expect(text(await ends())).toContain(
    'acme/waiver-a (licensing), acme/waiver-b (licensing, security), acme/waiver-c (security)',
  )
  expect(links(await ends())).toHaveLength(5)
})

const columnsOf = (view: OverviewView) =>
  [...root(view).querySelectorAll('.tile-column')].map((column) =>
    [...column.querySelectorAll<HTMLElement>('.tile')].map(
      ({ dataset }) => dataset.tile,
    ),
  )

// @verifies REQ-0019, REQ-0086, REQ-0087.
test('splits the tiles that have entries and leaves out the others', async () => {
  overview.mockResolvedValue(repositories(entry('acme/one')))
  const view = await mount()
  expect(columnsOf(view)).toEqual([['changes'], ['local-checks']])
})

// @verifies REQ-0088.
test('stacks the tiles by priority in one column on a narrow screen', async () => {
  showPage({ wide: false })
  overview.mockResolvedValue(fixtures)
  const view = await mount()
  expect(columnsOf(view)).toEqual([
    [
      'to-fix',
      'changes',
      'most-not-met',
      'coming-up',
      'organizations',
      'local-checks',
    ],
  ])
})

// @verifies REQ-0088.
test('holds the heights of the tiles before something in them changes and lets them grow for another scope', async () => {
  overview.mockResolvedValue(fixtures)
  const view = await mount()
  const held = () => root(view).querySelector('.tile-columns.held') !== null
  const heights = () =>
    [...root(view).querySelectorAll<HTMLElement>('.tile')].map(({ style }) =>
      style.getPropertyValue('--tile-held'),
    )
  expect(held()).toBe(false)
  expect(new Set(heights())).toEqual(new Set(['']))
  section(view, 'changes').dispatchEvent(
    new MouseEvent('click', { bubbles: true }),
  )
  await view.updateComplete
  expect(held()).toBe(true)
  expect(new Set(heights())).toEqual(new Set(['0px']))
  window.history.replaceState(null, '', '/overview?org=acme&mine=0')
  view.requestUpdate()
  await view.updateComplete
  expect(held()).toBe(false)
  view.search = '?period=90'
  await view.updateComplete
  expect(held()).toBe(true)
})

// @verifies REQ-0019.
test('shows a date today and 90 days ahead and none after', () => {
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

// @verifies REQ-0019, REQ-0086.
test('shows five dates and opens all of them in place', async () => {
  overview.mockResolvedValue(
    repositories(
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((day) =>
        changing(`acme/r${day}`, daysAhead(day), ['security']),
      ),
    ),
  )
  const view = await mount()
  const button = () => section(view, 'coming-up').querySelector('button')!
  expect(await comingRows(view)).toHaveLength(5)
  expect(text(button())).toBe('All 9\u00a0dates')
  button().click()
  await view.updateComplete
  expect(await comingRows(view)).toHaveLength(9)
  expect(text(button())).toBe('First 5 dates')
})

// @verifies REQ-0019.
test('says so when nothing starts or ends in the next 90 days', async () => {
  overview.mockResolvedValue(repositories(entry('acme/one')))
  const view = await mount()
  expect(text(section(view, 'coming-up'))).toBe(
    'No requirement starts and no waiver ends in the next 90\u00a0days.',
  )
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
test('keeps focus on a refresh and the data of a failed one', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  overview.mockResolvedValue(
    repositories(failing('acme/one'), failing('acme/two')),
  )
  const view = await mount()
  const rowLinks = () => [
    ...section(view, 'to-fix').querySelectorAll<HTMLAnchorElement>(
      'a.repository-name',
    ),
  ]
  const [first] = rowLinks()
  first!.focus()

  overview.mockResolvedValue(
    repositories(failing('acme/one'), entry('acme/two')),
  )
  view.refresh()
  await vi.waitFor(() => expect(rowLinks()).toHaveLength(1))
  expect(overview).toHaveBeenCalledTimes(2)
  expect(rowLinks()[0]).toBe(first)
  expect(root(view).activeElement).toBe(first)
  expect(root(view).querySelector('[role=status]')).toBeNull()

  overview.mockRejectedValue(new ApiError('ledger_unavailable'))
  view.refresh()
  await vi.waitFor(() =>
    expect(root(view).querySelector('[role=status]')?.textContent).toContain(
      'could not be refreshed',
    ),
  )
  expect(rowLinks()).toHaveLength(1)
  expect(root(view).querySelector('pb-error-state')).toBeNull()
  expect(root(view).activeElement).toBe(first)
})

// @verifies REQ-0035.
test('review frames read once and again only on demand', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  vi.stubEnv('MODE', 'preview')
  document.documentElement.setAttribute('data-review-frame', '')
  overview.mockResolvedValue(repositories(entry('acme/one')))
  try {
    const view = await mount()
    await vi.advanceTimersByTimeAsync(3_600_000)
    setVisibility('hidden')
    setVisibility('visible')
    expect(overview).toHaveBeenCalledTimes(1)

    view.refresh()
    await vi.waitFor(() => expect(overview).toHaveBeenCalledTimes(2))
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(overview).toHaveBeenCalledTimes(2)
  } finally {
    document.documentElement.removeAttribute('data-review-frame')
    vi.unstubAllEnvs()
  }
})

const nextStepsOf = (view: OverviewView) =>
  root(view).querySelector<NextSteps>('pb-next-steps')

// @verifies REQ-0019.
test('shows the next steps only while no repository of the scope was ever set up', async () => {
  const never = fixture('overview-never')
  overview.mockResolvedValue(never)
  const view = await mount()
  expect(nextStepsOf(view)).not.toBeNull()

  document.body.replaceChildren()
  overview.mockResolvedValue(
    repositories(...never.repositories, entry('github.com/acme/reported')),
  )
  expect(nextStepsOf(await mount())).toBeNull()

  document.body.replaceChildren()
  overview.mockResolvedValue(repositories())
  expect(nextStepsOf(await mount())).toBeNull()
})

// @verifies REQ-0019.
test.each([
  [true, '/policies/acme'],
  [false, undefined],
])(
  'links the policies page from the next steps where the owner is administered: %s',
  async (administers, page) => {
    const never = fixture('overview-never').repositories.map((item) => ({
      ...item,
      viewer_administers_owner: administers,
    }))
    overview.mockResolvedValue(repositories(...never))
    expect(nextStepsOf(await mount())!.policies).toBe(page)
  },
)
