import { html, render } from 'lit'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  type ComplianceReport,
  type ExemptionReport,
  type HookCoverageReport,
  policySummary,
  type PolicySummary,
  report,
  repositoryOverview,
  type RepositoryOverview,
} from '../api/client'
import type { CalendarDate } from '../components/pb-date'
import type { DataTable } from '../components/pb-data-table'
import {
  dashboardOverviews,
  fixtureTargets,
  reportOwner,
  respond,
} from '../../../tools/preview/fixtures.mjs'
import type { Section } from '../components/pb-section'
import type { Sparkline } from '../components/pb-sparkline'
import type { StateCounts } from '../components/pb-state-counts'
import type { StatusPill } from '../components/pb-status-pill'
import type { TimeSeries } from '../components/pb-time-series'
import type { DayState, StateChangesReport } from '../api/report-types'
import type { ReadState } from '../keyed-read'
import { repositoryState, stateCounts } from '../repository-state'
import { classValue, organizationOf } from '../scope'
import {
  changesSection,
  organizationsSection,
  verdictChange,
} from './overview-blocks'
import { unmetItems } from './overview-unmet'
import { staleOrganizations } from './overview-sync'
import { unmetSetKeys } from '../unmet-sets'
import { OverviewView } from './overview'
import type { TrendRead } from './overview-trend'
import { repositoryListPath, routeFor } from './router'

vi.mock(import('../api/client'), async (original) => ({
  ...(await original()),
  repositoryOverview: vi.fn(),
  report: vi.fn(),
  policySummary: vi.fn(),
}))

const overview = respond(fixtureTargets.repositoryOverview)!
  .body as RepositoryOverview
const today = () => new Date().toISOString().slice(0, 10)
const daysBefore = (days: number) =>
  new Date(Date.parse(today()) - days * 86_400_000).toISOString().slice(0, 10)
const summaryOf = (owner: { platform: string; host: string; owner: string }) =>
  respond(`/v1/policy-bindings/summary?${new URLSearchParams(owner)}`)!
    .body as PolicySummary
const fixtureReport = (kind: string, query: URLSearchParams) =>
  respond(`/v1/reports/${kind}?${query}`)!.body

beforeEach(() => {
  vi.mocked(repositoryOverview).mockResolvedValue(overview)
  vi.mocked(report).mockImplementation(
    async (kind, query) => fixtureReport(kind, query) as never,
  )
  vi.mocked(policySummary).mockImplementation(async (owner) => summaryOf(owner))
})

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

const text = (element: Element | null | undefined) =>
  element?.textContent?.replace(/[ \t\n\u00a0]+/gu, ' ').trim()

function day(
  date: string,
  counts: {
    notMet?: number
    waived?: number
    ignored?: number
    overdue?: number
    lenient?: number
    states?: { toFix: number; notChecked: number; exempt?: number }
  },
) {
  return {
    date,
    without_history: 0,
    statuses: {
      current: 0,
      pending: 0,
      overdue: counts.overdue ?? 0,
      never_integrated: 0,
      unknown: 0,
    },
    verdicts: { pass: 0, fail: 0, error: 0 },
    outcomes: {
      met: 0,
      waived: counts.waived ?? 0,
      outdated: 0,
      failing: counts.notMet ?? 0,
      missing: 0,
      no_evidence: 0,
    },
    monitoring: { lenient: counts.lenient ?? 0, ignored: counts.ignored ?? 0 },
    ...(counts.states
      ? {
          states: {
            in_order: 0,
            to_fix: counts.states.toFix,
            not_checked: counts.states.notChecked,
            exempt: counts.states.exempt ?? 0,
          },
        }
      : {}),
  }
}

/** A loaded trend whose first day is a week before its last, with the counts of both days. */
function loaded(
  before: Parameters<typeof day>[1],
  now: Parameters<typeof day>[1],
  since = daysBefore(30),
): ReadState<TrendRead> {
  const days = Array.from({ length: 8 }, (_, index) =>
    day(daysBefore(7 - index), index === 0 ? before : now),
  )
  const data: ComplianceReport = {
    repositories: 3,
    recorded_since: since,
    days,
    owners: [],
  }
  return {
    kind: 'loaded',
    value: { report: data, from: days[0]!.date, to: today() },
  }
}

const noChange: StateChangesReport = {
  repositories: 3,
  total: 0,
  transitions: [],
  entries: [],
}

function changes(
  state: ReadState<TrendRead>,
  names: ReadState<StateChangesReport> = { kind: 'loaded', value: noChange },
  exemptions: ReadState<ExemptionReport> = {
    kind: 'loaded',
    value: { repositories: 3, exemptions: [] },
  },
) {
  const container = document.createElement('div')
  document.body.append(container)
  render(
    changesSection(state, () => {}, names, exemptions, {
      days: 7,
      choose: () => {},
    }),
    container,
  )
  return container
}

/** A state changes read whose entries move between the given states, one repository each. */
function moved(...pairs: [DayState, DayState, number][]): StateChangesReport {
  const entries = pairs.flatMap(([from, to, count]) =>
    Array.from({ length: count }, (_, index) => ({
      repository: `github.com/acme/${to ?? 'none'}-from-${from ?? 'none'}-${index}`,
      from,
      to,
    })),
  )
  return {
    repositories: 20,
    total: entries.length,
    transitions: pairs.map(([from, to, repositories]) => ({
      from,
      to,
      repositories,
    })),
    entries,
  }
}

const statesMoving = loaded(
  { states: { toFix: 4, notChecked: 3, exempt: 1 } },
  { states: { toFix: 7, notChecked: 5, exempt: 1 } },
)

const lists = (container: Element) =>
  [...container.querySelectorAll<HTMLElement>('.change-list')].map((list) => ({
    heading: text(list.querySelector('h3')),
    count: (list.querySelector('pb-section') as Section).count,
    names: [...list.querySelectorAll('li')].map(text),
    rest: text(list.querySelector('p')),
  }))

// @verifies REQ-0019.
test('names the repositories that changed their state in one list each, at most five, linked to their page', () => {
  const container = changes(statesMoving, {
    kind: 'loaded',
    value: moved(
      ['in_order', 'to_fix', 4],
      ['exempt', 'to_fix', 3],
      ['to_fix', 'in_order', 4],
      ['exempt', 'in_order', 1],
      ['in_order', 'not_checked', 2],
      [null, 'to_fix', 1],
      [null, 'not_checked', 1],
    ),
  })
  expect(lists(container)).toEqual([
    {
      heading: 'Newly to fix',
      count: 7,
      names: expect.arrayContaining(['acme/to_fix-from-in_order-0']),
      rest: undefined,
    },
    {
      heading: 'Back in order',
      count: 4,
      names: expect.any(Array),
      rest: undefined,
    },
    {
      heading: 'Newly not checked',
      count: 2,
      names: expect.any(Array),
      rest: undefined,
    },
    {
      heading: 'New repositories',
      count: 2,
      names: ['acme/to_fix-from-none-0', 'acme/not_checked-from-none-0'],
      rest: '1 To fix, 1 Not checked',
    },
    {
      heading: 'No longer ignored',
      count: 1,
      names: ['acme/in_order-from-exempt-0'],
      rest: undefined,
    },
  ])
  const names = lists(container).flatMap((list) => list.names)
  expect(new Set(names).size).toBe(names.length)
  const links = container.querySelectorAll<HTMLAnchorElement>(
    '.change-list:first-child a',
  )
  expect(links).toHaveLength(7)
  expect(links[0]?.getAttribute('href')).toBe(
    '/repositories/acme/to_fix-from-in_order-0',
  )
  expect(text(container)).not.toMatch(/\d requirements?|\d repositor/u)
})

// @verifies REQ-0019.
test('says so when no repository changed, and that the names could not be read', () => {
  const unchanged = changes(statesMoving)
  expect(unchanged.querySelector('.change-lists')).toBeNull()
  expect(text(unchanged)).toMatch(/No repository changed its state since \.$/u)
  expect(unchanged.querySelector<CalendarDate>('pb-date')).toMatchObject({
    value: daysBefore(7),
    plain: true,
  })
  document.body.replaceChildren()

  const failed = changes(statesMoving, { kind: 'failed' })
  expect(failed.querySelector('.change-lists')).toBeNull()
  expect(text(failed)).not.toContain('No repository changed')
  expect(text(failed)).toContain(
    'The repositories behind the changes could not be read.',
  )
  document.body.replaceChildren()

  const loading = changes(statesMoving, { kind: 'loading' })
  expect(text(loading)).toBe('Since Loading what changed…')
})

type Waiver = Extract<ExemptionReport['exemptions'][number], { kind: 'waived' }>

function waived(
  repository: string,
  start: number,
  end: number | null,
  begun = false,
): Waiver {
  return {
    kind: 'waived',
    repository: `github.com/acme/${repository}`,
    set: { source: 'github.com/acme/rules', path: 'sets/a', id: 'security' },
    start: `${daysBefore(start)}T08:00:00Z`,
    end: end === null ? null : `${daysBefore(end)}T08:00:00Z`,
    history_start: begun,
    waiver: null,
  }
}

// @verifies REQ-0019.
test('names what was decided: repositories ignored or not any more, waivers added and ended', () => {
  const container = changes(
    statesMoving,
    {
      kind: 'loaded',
      value: moved(['in_order', 'exempt', 7], ['exempt', 'in_order', 1]),
    },
    {
      kind: 'loaded',
      value: {
        repositories: 20,
        exemptions: [
          waived('new', 6, null),
          waived('short', 3, 1),
          waived('old', 30, 2),
          waived('from-history', 5, null, true),
          waived('on-the-day', 7, 7),
          waived('lasting', 30, null),
        ],
      },
    },
  )
  expect(lists(container)).toEqual([
    {
      heading: 'Newly ignored',
      count: 7,
      names: expect.any(Array),
      rest: undefined,
    },
    {
      heading: 'No longer ignored',
      count: 1,
      names: ['acme/in_order-from-exempt-0'],
      rest: undefined,
    },
    {
      heading: 'Waiver added',
      count: 2,
      names: ['acme/new (security)', 'acme/short (security)'],
      rest: undefined,
    },
    {
      heading: 'Waiver ended',
      count: 2,
      names: ['acme/short (security)', 'acme/old (security)'],
      rest: undefined,
    },
  ])
  expect(
    container
      .querySelector('.change-list:nth-child(3) a')!
      .getAttribute('href'),
  ).toBe('/repositories/acme/new')
})

// @verifies REQ-0019.
test('names five waivers and opens the others in place', () => {
  const exemptions = Array.from({ length: 6 }, (_, index) =>
    waived(`w-${index}`, 1, null),
  )
  const container = changes(statesMoving, undefined, {
    kind: 'loaded',
    value: { repositories: 20, exemptions },
  })
  expect(container.querySelectorAll('.change-list > ul a')).toHaveLength(5)
  expect(text(container.querySelector('.change-list summary'))).toBe(
    'Show all 6',
  )
  expect(container.querySelectorAll('.change-list details a')).toHaveLength(1)
})

// @verifies REQ-0019.
test('keeps the rest of the block when the waivers cannot be read', () => {
  const container = changes(
    statesMoving,
    { kind: 'loaded', value: moved(['in_order', 'exempt', 1]) },
    { kind: 'failed' },
  )
  expect(text(container)).toContain(
    'The waivers that changed could not be read.',
  )
  expect(lists(container).map(({ heading }) => heading)).toEqual([
    'Newly ignored',
  ])
})

// @verifies REQ-0019.
test('compares with the first recorded day while the history is younger than the chosen days', () => {
  const container = changes(loaded({ notMet: 1 }, { notMet: 2 }, daysBefore(6)))
  expect(text(container)).toContain('History exists since')
  expect(container.querySelector<CalendarDate>('pb-date')).toMatchObject({
    value: daysBefore(6),
  })
})

// @verifies REQ-0019.
test('names the day changes appear from while only today is recorded', () => {
  const container = changes(loaded({ notMet: 1 }, { notMet: 2 }, today()))
  expect(container.querySelector('.change-lists')).toBeNull()
  expect(text(container)).toMatch(/^Changes appear from/u)
})

// @verifies REQ-0019.
test('says how many repositories the read no longer names and links their list', () => {
  const read = moved(['in_order', 'to_fix', 2])
  read.transitions[0]!.repositories = 9
  const container = changes(statesMoving, { kind: 'loaded', value: read })
  expect(lists(container)[0]?.count).toBe(9)
  expect(lists(container)[0]?.rest).toBe(
    "and 7 more not listed. All repositories to fix today; the list shows today's state, not the change",
  )
  expect(
    container.querySelector('.change-list a:last-child[href*="s=to-fix"]'),
  ).not.toBeNull()
})

// @verifies REQ-0019.
test.each([
  ['', 7],
  ['&since=1', 1],
  ['&since=30', 30],
  ['&since=12', 7],
])(
  'counts What changed from the days the address %j names',
  async (query, days) => {
    await mount(`/overview?mine=0${query}`)
    await vi.waitFor(() =>
      expect(vi.mocked(report).mock.calls.map(([kind]) => kind)).toContain(
        'exemptions',
      ),
    )
    for (const [kind, params] of vi.mocked(report).mock.calls) {
      if (kind === 'state-changes' || kind === 'exemptions') {
        expect(new URLSearchParams(params).get('from')).toBe(daysBefore(days))
      }
    }
  },
)

// @verifies REQ-0019.
test('adds the change of the requirements not met to the verdict', () => {
  const container = document.createElement('div')
  render(
    html`${verdictChange(loaded({ notMet: 11 }, { notMet: 14 }))}`,
    container,
  )
  expect(text(container)).toBe(
    '14 requirements not met, 3 more than a week ago.',
  )
  render(html`${verdictChange(loaded({}, {}))}`, container)
  expect(text(container)).toBe('')
})

async function mount(address: string) {
  window.history.replaceState(null, '', address)
  const view = new OverviewView()
  const route = routeFor(address)
  view.search = 'search' in route ? route.search : ''
  document.body.append(view)
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('#local-checks')).not.toBeNull(),
  )
  return view
}

const section = (view: OverviewView, id: string) =>
  view.shadowRoot!.querySelector(`#${id}`)

async function cards(view: OverviewView) {
  const counts = view.shadowRoot!.querySelector<StateCounts>('pb-state-counts')!
  await counts.updateComplete
  return Promise.all(
    [...counts.shadowRoot!.querySelectorAll('pb-widget')].map(async (card) => {
      const line = card.querySelector<Sparkline>('pb-sparkline')
      await line?.updateComplete
      return {
        state: card.querySelector<StatusPill>('pb-status-pill')!.status,
        number: Number(text(card.querySelector('.count'))),
        name: line?.shadowRoot
          ?.querySelector('svg')
          ?.getAttribute('aria-label'),
        change: text(card.querySelector('.change')),
        date: card.querySelector<CalendarDate>('.change pb-date')?.value,
      }
    }),
  )
}

const stateFields = [
  ['In order', 'in_order'],
  ['To fix', 'to_fix'],
  ['Not checked', 'not_checked'],
] as const

// @verifies REQ-0019.
test.each([
  '/overview?mine=0',
  '/overview',
  '/overview?org=acme&mine=0',
  '/overview?mine=0&period=90',
])(
  'ends each sparkline at the number of its card and compares it with a week before, for %s',
  async (address) => {
    const view = await mount(address)
    await vi.waitFor(async () =>
      expect((await cards(view))[0]?.name).toBeTruthy(),
    )
    const query = new URLSearchParams(
      vi.mocked(report).mock.calls.find(([kind]) => kind === 'compliance')![1],
    )
    const data = fixtureReport('compliance', query) as ComplianceReport
    const now = data.days.at(-1)!.states!
    const before = data.days.at(-8)!.states!
    const shown = await cards(view)
    expect(shown.map(({ state }) => state)).toEqual(
      stateFields.map(([label]) => label),
    )
    for (const [index, [label, field]] of stateFields.entries()) {
      const { number, name, change, date } = shown[index]!
      expect(number).toBe(now[field])
      const values = data.days.slice(-30).map((entry) => entry.states![field])
      const unchanged = new Set(values).size === 1
      expect(name).toMatch(
        new RegExp(
          unchanged
            ? `^${label}, 30 days: unchanged at ${number}$`
            : `^${label}, 30 days: ${values[0]} to ${number}, lowest ${Math.min(...values)} on .+, highest ${Math.max(...values)} on .+$`,
          'u',
        ),
      )
      const difference = now[field] - before[field]
      expect(change).toBe(
        difference === 0
          ? 'unchanged since'
          : `${Math.abs(difference)} ${difference > 0 ? 'more' : 'fewer'} than on`,
      )
      expect(date).toBe(daysBefore(7))
    }
  },
)

// @verifies REQ-0019.
test('shows the numbers alone without a history that reaches back or a compliance read', async () => {
  const young = await mount('/overview?org=unpolicied')
  await vi.waitFor(() =>
    expect(text(young.shadowRoot!.querySelector('#trend p'))).toContain(
      'The trend appears',
    ),
  )
  for (const { name, change } of await cards(young)) {
    expect(name).toBeUndefined()
    expect(change).toBe('')
  }
  document.body.replaceChildren()

  vi.mocked(report).mockImplementation(async (kind, query) => {
    if (kind === 'compliance') {
      throw new Error('unavailable')
    }
    return fixtureReport(kind, query) as never
  })
  const failed = await mount('/overview?mine=0')
  await vi.waitFor(() =>
    expect(
      section(failed, 'changes')!.querySelector('pb-error-state'),
    ).not.toBeNull(),
  )
  const shown = await cards(failed)
  expect(shown).toHaveLength(3)
  for (const { number, name, change } of shown) {
    expect(Number.isNaN(number)).toBe(false)
    expect(name).toBeUndefined()
    expect(change).toBe('')
  }
})

// @verifies REQ-0019.
test('names the newly ignored repositories and the waivers of the week from the reads of the scope', async () => {
  const view = await mount('/overview?mine=0')
  const listed = (heading: string) =>
    lists(section(view, 'changes')!).find((list) => list.heading === heading)
  await vi.waitFor(() => expect(listed('Waiver ended')).toBeDefined())
  for (const { repository } of overview.repositories.filter(
    (entry) => entry.monitoring === 'ignored' && !entry.archived,
  )) {
    expect(listed('Newly ignored')!.names).toContain(
      repository.split('/').slice(1).join('/'),
    )
  }
  expect(listed('Waiver added')!.names).not.toHaveLength(0)
  const [, query] = vi
    .mocked(report)
    .mock.calls.find(([kind]) => kind === 'exemptions')!
  expect(Object.fromEntries(query)).toEqual({
    all: 'true',
    from: daysBefore(7),
    to: today(),
  })
})

// @verifies REQ-0019.
test('lists a repository without history a week ago under New repositories only', async () => {
  const view = await mount('/overview?mine=0')
  await vi.waitFor(() =>
    expect(
      section(view, 'changes')!.querySelector('.change-list'),
    ).not.toBeNull(),
  )
  const [, query] = vi
    .mocked(report)
    .mock.calls.find(([kind]) => kind === 'state-changes')!
  const read = fixtureReport(
    'state-changes',
    new URLSearchParams(query),
  ) as StateChangesReport
  const fresh = read.entries
    .filter(({ from }) => from === null)
    .map(({ repository }) => repository.split('/').slice(1).join('/'))
  expect(fresh).not.toHaveLength(0)
  for (const list of lists(section(view, 'changes')!)) {
    const names = list.names.filter((name) => fresh.includes(name!))
    expect(names).toEqual(list.heading === 'New repositories' ? fresh : [])
  }
})

/** The three numbers of a day of the compliance report, in the order of the overview. */
const threeStates = ({ states }: ComplianceReport['days'][number]) => [
  states!.in_order,
  states!.to_fix,
  states!.not_checked,
]

// @verifies REQ-0019.
test.each(
  Object.keys(dashboardOverviews).filter(
    (preview) => dashboardOverviews[preview]!.repositories.length > 0,
  ),
)(
  'states the same counts in the verdict, the numbers, the trend and What changed for %s',
  async (preview) => {
    const data = respond(
      `${fixtureTargets.repositoryOverview}?preview=${preview}`,
    )!.body as RepositoryOverview
    vi.mocked(repositoryOverview).mockResolvedValue(data)
    vi.mocked(report).mockImplementation(async (kind, query) => {
      const params = new URLSearchParams(query)
      params.set('preview', preview)
      return fixtureReport(kind, params) as never
    })
    const view = await mount('/overview?mine=0&trend=repositories')
    await vi.waitFor(() =>
      expect(view.shadowRoot!.querySelector('pb-time-series')).not.toBeNull(),
    )
    const params = new URLSearchParams(
      vi.mocked(report).mock.calls.find(([kind]) => kind === 'compliance')![1],
    )
    params.set('preview', preview)
    const { days } = fixtureReport('compliance', params) as ComplianceReport
    const last = days.at(-1)!
    const numbers = threeStates(last)
    expect(
      Object.values(
        view.shadowRoot!.querySelector<StateCounts>('pb-state-counts')!.counts,
      ).toSorted(),
    ).toEqual(numbers.toSorted())
    expect(
      view
        .shadowRoot!.querySelector<TimeSeries>('pb-time-series')!
        .series.map(({ values }) => values.at(-1)),
    ).toEqual(numbers)
    const total = numbers.reduce((sum, count) => sum + count, 0)
    const ignored = last.states!.exempt
    expect(text(view.shadowRoot!.querySelector('.verdict'))).toMatch(
      new RegExp(` ${total || ignored} repositor(y|ies) `, 'u'),
    )
    expect(
      text(view.shadowRoot!.querySelector('.notes a.muted')) ?? '0',
    ).toMatch(new RegExp(`^${ignored}`, 'u'))
    for (const { state, number } of await cards(view)) {
      const [, field] = stateFields.find(([label]) => label === state)!
      expect(number).toBe(last.states![field])
    }
  },
)

// @verifies REQ-0019.
test('keeps the row of an organization whose repositories are all ignored with three zeros', async () => {
  const [first] = overview.repositories
  vi.mocked(repositoryOverview).mockResolvedValue({
    ...overview,
    repositories: [
      ...overview.repositories,
      {
        ...first!,
        repository: 'github.com/quiet/service',
        archived: false,
        monitoring: 'ignored',
      },
    ],
  })
  const view = await mount('/overview?mine=0')
  const rows = await rowsOf(
    section(view, 'organizations')!.querySelector<DataTable>('pb-data-table')!,
  )
  const quiet = rows.find((row) => text(row.querySelector('th')) === 'quiet')!
  expect(
    [...quiet.querySelectorAll('td')].slice(0, 3).map((cell) => text(cell)),
  ).toEqual(['0', '0', '0'])
})

async function rowsOf(table: DataTable) {
  await table.updateComplete
  return [...table.shadowRoot!.querySelectorAll('tbody tr')]
}

// @verifies REQ-0019.
test('lists every organization of the scope with its states linked to its list, and no classes', async () => {
  const view = await mount('/overview?mine=0')
  const organizations = section(view, 'organizations')!
  expect(section(view, 'classes')).toBeNull()
  const table = organizations.querySelector<DataTable>('pb-data-table')!
  const judged = overview.repositories.filter((entry) => repositoryState(entry))
  const names = [...new Set(judged.map((entry) => organizationOf(entry)))]
  expect(table.rows.map((row) => row.key).toSorted()).toEqual(names.toSorted())
  const [first, second] = table.rows as unknown as {
    counts: Record<string, number>
  }[]
  expect(first!.counts['to-fix']).toBeGreaterThanOrEqual(
    second!.counts['to-fix']!,
  )
  const acme = (await rowsOf(table)).find(
    (row) => text(row.querySelector('th')) === reportOwner.owner,
  )!
  const counts = stateCounts(
    judged.filter((entry) => organizationOf(entry) === reportOwner.owner),
  )
  expect(acme.querySelector('th a')!.getAttribute('href')).toMatch(
    /^\/overview\?org=acme/u,
  )
  const links = [...acme.querySelectorAll('td:not(:last-child) a')].map(
    (link) => link.getAttribute('href'),
  )
  expect(links).toEqual(
    (['in-order', 'to-fix', 'not-checked'] as const)
      .filter((state) => counts[state] > 0)
      .map((state) =>
        expect.stringContaining(repositoryListPath({ s: [state] }, 'acme')),
      ),
  )
  expect(table.columns.every((column) => column.compare !== undefined)).toBe(
    true,
  )
  await vi.waitFor(() =>
    expect(text(acme.querySelector('td:nth-last-child(2)'))).toMatch(
      /^\d+, (unchanged since|\d+ (more|fewer) than) a week ago$/u,
    ),
  )
})

async function organizationCells(view: OverviewView) {
  const table = section(view, 'organizations')!.querySelector<DataTable>(
    'pb-data-table',
  )!
  return Promise.all(
    (await rowsOf(table)).map(async (row) => {
      const line = row.querySelector<Sparkline>('pb-sparkline')
      await line?.updateComplete
      return {
        name: text(row.querySelector('th'))!,
        number: text(row.querySelector('.trended > span'))?.split(',')[0],
        line,
        label: line?.shadowRoot
          ?.querySelector('svg')
          ?.getAttribute('aria-label'),
        links: [...row.querySelectorAll('td:last-child a')].map((link) => ({
          text: text(link),
          name: link.getAttribute('aria-label'),
          href: link.getAttribute('href')!,
        })),
      }
    }),
  )
}

async function mountSeveralHosts() {
  const preview = 'overview-hosts'
  const data = dashboardOverviews[preview]!
  vi.mocked(repositoryOverview).mockResolvedValue(data)
  vi.mocked(report).mockImplementation(async (kind, query) => {
    const params = new URLSearchParams(query)
    params.set('preview', preview)
    return fixtureReport(kind, params) as never
  })
  const view = await mount('/overview?mine=0')
  await vi.waitFor(async () =>
    expect(
      (await organizationCells(view)).some(({ label }) => label),
    ).toBeTruthy(),
  )
  const params = new URLSearchParams(
    vi.mocked(report).mock.calls.find(([kind]) => kind === 'compliance')![1],
  )
  params.set('preview', preview)
  return {
    view,
    report: fixtureReport('compliance', params) as ComplianceReport,
  }
}

// @verifies REQ-0019.
test('draws the requirements not met per day of each organization, none for a young history', async () => {
  const { view, report: data } = await mountSeveralHosts()
  const shown = await organizationCells(view)
  let young = 0
  for (const { name, number, line, label } of shown) {
    const owners = data.owners.filter(({ owner }) => owner === name)
    const [since] = owners.flatMap((owner) => owner.recorded_since ?? []).sort()
    const values = data.days.slice(-30).map(({ date }, index) =>
      date < since!
        ? null
        : owners.reduce((total, owner) => {
            const { outcomes } = owner.days.slice(-30)[index]!
            return (
              total + outcomes.outdated + outcomes.failing + outcomes.missing
            )
          }, 0),
    )
    expect(line!.values).toEqual(values)
    expect(String(values.at(-1))).toBe(number)
    if (values.filter((value) => value !== null).length < 7) {
      young += 1
      expect(label).toBeUndefined()
    } else {
      expect(label).toMatch(
        new RegExp(`^Requirements not met of ${name}, \\d+ days: `, 'u'),
      )
    }
  }
  expect(young).toBeGreaterThan(0)
})

// @verifies REQ-0019.
test('sums the sparkline over the owners of an organization from the earliest of their histories', () => {
  const days = Array.from({ length: 8 }, (_, index) => daysBefore(7 - index))
  const owner = (host: string, since: number, notMet: number) => ({
    platform: 'github',
    host,
    owner: 'acme',
    repositories: 1,
    recorded_since: daysBefore(since),
    days: days.map((date) => day(date, { notMet })),
  })
  const entry = overview.repositories.find(
    (candidate) => organizationOf(candidate) === 'acme',
  )!
  const container = document.createElement('div')
  render(
    organizationsSection([entry], [entry], {
      kind: 'loaded',
      value: {
        report: {
          repositories: 2,
          recorded_since: daysBefore(6),
          days: days.map((date) => day(date, {})),
          owners: [
            owner('github.com', 3, 2),
            owner('github.example.com', 6, 5),
          ],
        },
        from: days[0]!,
        to: today(),
      },
    }),
    container,
  )
  const [row] = container.querySelector<DataTable>('pb-data-table')!.rows
  render(html`${row!.cells[4]}`, container)
  expect(container.querySelector<Sparkline>('pb-sparkline')!.values).toEqual([
    null,
    7,
    7,
    7,
    7,
    7,
    7,
    7,
  ])
})

// @verifies REQ-0019.
test('links each organization to its Policies page, once per host', async () => {
  const { view } = await mountSeveralHosts()
  const shown = await organizationCells(view)
  const acme = shown.find(({ name }) => name === 'acme')!
  expect(acme.links.map((link) => [link.text, link.name])).toEqual([
    ['Policies (github.com)', 'Policies (github.com) of acme'],
    ['Policies (github.example.com)', 'Policies (github.example.com) of acme'],
  ])
  expect(
    acme.links.map(({ href }) =>
      new URL(href, 'http://cockpit').searchParams.get('host'),
    ),
  ).toEqual(['github.com', 'github.example.com'])
  for (const { name, links } of shown) {
    if (name !== 'acme') {
      expect(links.map((link) => [link.text, link.name])).toEqual([
        ['Policies', `Policies of ${name}`],
      ])
    }
    for (const { href } of links) {
      expect(routeFor(href).view).toBe('policies')
    }
  }
})

// @verifies REQ-0019.
test('lists the classes of one organization with their members, empty classes and unknown properties, and no organizations', async () => {
  const view = await mount('/overview?org=acme&mine=0')
  expect(section(view, 'organizations')).toBeNull()
  await vi.waitFor(() =>
    expect(
      section(view, 'classes')!.querySelector('pb-data-table'),
    ).not.toBeNull(),
  )
  const [policy] = summaryOf(reportOwner).policies
  const rows = await rowsOf(
    section(view, 'classes')!.querySelector<DataTable>('pb-data-table')!,
  )
  expect(rows).toHaveLength(policy!.classes.length)
  for (const entry of policy!.classes) {
    const row = rows.find(
      (candidate) => text(candidate.querySelector('th')) === entry.id,
    )!
    const members = row.querySelectorAll('td')[2]!
    const link = members.querySelector('a')
    if (entry.members === 0) {
      expect(link).toBeNull()
      expect(text(members)).toBe('0')
    } else {
      const href = new URL(link!.getAttribute('href')!, location.origin)
      expect(href.pathname).toBe('/repositories')
      expect(href.searchParams.get('class')).toBe(classValue(policy!, entry.id))
      expect(href.searchParams.get('org')).toBe('acme')
    }
    expect(text(row.querySelectorAll('td')[3])).toBe(
      entry.unknown === undefined
        ? ''
        : `${entry.unknown} ${entry.unknown === 1 ? 'repository' : 'repositories'}`,
    )
  }
})

// @verifies REQ-0019.
test('says that classes belong to an organization and that an organization binds no policy', async () => {
  const one = overview.repositories.filter(
    (entry) => organizationOf(entry) === reportOwner.owner,
  )
  vi.mocked(repositoryOverview).mockResolvedValue({
    ...overview,
    repositories: one,
  })
  const view = await mount('/overview?mine=0')
  expect(text(section(view, 'classes'))).toBe(
    'Classes belong to an organization: choose one to see its classes.',
  )
  document.body.replaceChildren()

  vi.mocked(policySummary).mockResolvedValue({ policies: [] })
  const unbound = await mount('/overview?org=acme&mine=0')
  await vi.waitFor(() =>
    expect(text(section(unbound, 'classes'))).toBe(
      'This organization binds no policy.',
    ),
  )
})

// @verifies REQ-0019.
test('states the share of checked commits with local runs and links the local checks', async () => {
  const view = await mount('/overview?org=acme&mine=0')
  await vi.waitFor(() =>
    expect(
      section(view, 'local-checks')!.querySelector('p:not([role])'),
    ).not.toBeNull(),
  )
  const query = new URLSearchParams(
    vi.mocked(report).mock.calls.find(([kind]) => kind === 'hook-coverage')![1],
  )
  const data = fixtureReport('hook-coverage', query) as HookCoverageReport
  expect(text(section(view, 'local-checks')!.querySelector('p'))).toBe(
    `${Math.round(data.share! * 100)} % of the ${data.commits.toLocaleString('en')} commits checked in the last 30 days had local runs before the push.`,
  )
  const link = section(view, 'local-checks')!
    .shadowRoot!.querySelector('pb-section')!
    .shadowRoot!.querySelector('a')!
  expect(text(link)).toBe('Local checks')
  const href = new URL(link.getAttribute('href')!, location.origin)
  expect(href.pathname).toBe('/local-checks')
  expect(href.searchParams.get('org')).toBe('acme')
  document.body.replaceChildren()

  vi.mocked(report).mockImplementation(async (kind, params) =>
    kind === 'hook-coverage'
      ? ({
          ...(fixtureReport(kind, params) as object),
          commits: 0,
          covered: 0,
          share: null,
        } as never)
      : (fixtureReport(kind, params) as never),
  )
  const empty = await mount('/overview?mine=0')
  await vi.waitFor(() =>
    expect(text(section(empty, 'local-checks')!.querySelector('p'))).toBe(
      'No commit was checked in the last 30 days.',
    ),
  )
})

// @verifies REQ-0019.
test('fails each block on its own', async () => {
  vi.mocked(policySummary).mockRejectedValue(new Error('unavailable'))
  vi.mocked(report).mockImplementation(async (kind, query) => {
    if (kind === 'hook-coverage') {
      throw new Error('unavailable')
    }
    return fixtureReport(kind, query) as never
  })
  const view = await mount('/overview?org=acme&mine=0')
  await vi.waitFor(() =>
    expect(
      section(view, 'classes')!.querySelector('pb-error-state'),
    ).not.toBeNull(),
  )
  await vi.waitFor(() =>
    expect(
      section(view, 'local-checks')!.querySelector('pb-error-state'),
    ).not.toBeNull(),
  )
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector('#trend pb-time-series'),
    ).not.toBeNull(),
  )
  expect(section(view, 'changes')!.querySelector('pb-error-state')).toBeNull()
})

// @verifies REQ-0019, REQ-0039.
test('ranks the unmet Rule Sets and links each number to exactly those repositories', async () => {
  const read = (
    respond(fixtureTargets.repositoryOverview)!.body as RepositoryOverview
  ).repositories.filter(
    (entry) => !entry.archived && entry.monitoring !== 'ignored',
  )
  const items = unmetItems(read)
  expect(items.length).toBeGreaterThan(1)
  for (const item of items) {
    const unmet = new URL(item.valueHref!, 'http://cockpit').searchParams.get(
      'unmet',
    )!
    expect(
      read.filter((entry) => unmetSetKeys(entry).includes(unmet)),
    ).toHaveLength(item.value)
    expect(item.note).toMatch(/^\d+ /u)
    expect(item.href).toContain('/rule-sets/detail?')
  }
})

// @verifies REQ-0020.
test('names the stale organizations, those that never synchronized first', () => {
  const [sample] = (
    respond(fixtureTargets.repositoryOverview)!.body as RepositoryOverview
  ).repositories
  const member = (
    organization: string,
    state: 'unknown' | 'current',
    completed: string | null,
  ) => ({
    ...sample!,
    repository: `github.com/${organization}/a`,
    archived: false,
    state,
    heartbeat_completed_at: completed,
  })
  const entries = [
    member('fresh', 'current', '2026-12-20T00:00:00Z'),
    member('old', 'unknown', '2026-12-01T00:00:00Z'),
    member('never', 'unknown', null),
    member('no-commit', 'unknown', '2026-12-21T00:00:00Z'),
  ]
  expect(staleOrganizations(entries, entries)).toEqual([
    { organization: 'never', completed: undefined },
    { organization: 'old', completed: '2026-12-01T00:00:00Z' },
  ])
})
