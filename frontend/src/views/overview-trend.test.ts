import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  type ComplianceReport,
  report,
  repositoryOverview,
  type RepositoryOverview,
} from '../api/client'
import type { TimeSeries } from '../components/pb-time-series'
import {
  fixtureTargets,
  reportOwner,
  respond,
  youngOwner,
} from '../../../tools/preview/fixtures.mjs'
import { periodRange } from '../period'
import { OverviewView } from './overview'
import { trendSelection } from './overview-trend'
import { outcomeLabels } from './repository-history'
import { repositoryStateLabels, stateCounts } from '../repository-state'
import { routeFor } from './router'

vi.mock(import('../api/client'), async (original) => ({
  ...(await original()),
  repositoryOverview: vi.fn(),
  report: vi.fn(),
}))

const overview = respond(fixtureTargets.repositoryOverview)!
  .body as RepositoryOverview
const today = () => new Date().toISOString().slice(0, 10)
const daysBefore = (days: number) =>
  new Date(Date.parse(today()) - days * 86_400_000).toISOString().slice(0, 10)
const fixtureReport = (query: URLSearchParams) =>
  respond(`/v1/reports/compliance?${query}`)!.body as ComplianceReport
/** Every report but the compliance report of the trend, as the fixtures answer it. */
const otherReport = (kind: string, query: URLSearchParams) =>
  respond(`/v1/reports/${kind}?${query}`)!.body as never

beforeEach(() => {
  vi.mocked(repositoryOverview).mockResolvedValue(overview)
  vi.mocked(report).mockImplementation(async (kind, query) =>
    kind === 'compliance'
      ? (fixtureReport(query) as never)
      : otherReport(kind, query),
  )
})

afterEach(() => {
  document.body.replaceChildren()
  vi.resetAllMocks()
})

async function mount(address: string) {
  window.history.replaceState(null, '', address)
  const view = new OverviewView()
  const route = routeFor(address)
  view.search = 'search' in route ? route.search : ''
  document.body.append(view)
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('#trend')).not.toBeNull(),
  )
  return view
}

const trendOf = (view: OverviewView) =>
  view.shadowRoot!.querySelector<HTMLElement>('#trend')!
const text = (element: Element | null | undefined) =>
  element?.textContent?.replace(/[ \t\n]+/gu, ' ').trim()
const readQuery = () =>
  new URLSearchParams(vi.mocked(report).mock.calls.at(-1)![1])

async function chartOf(view: OverviewView) {
  await vi.waitFor(() =>
    expect(trendOf(view).querySelector('pb-time-series')).not.toBeNull(),
  )
  return trendOf(view).querySelector<TimeSeries>('pb-time-series')!
}

// @verifies REQ-0062.
test.each([
  [{ mine: false }, { all: 'true' }],
  [{ mine: true }, { mine: 'true' }],
  [{ org: 'acme', mine: false }, reportOwner],
  [
    { org: 'acme', mine: true },
    { ...reportOwner, mine: 'true' },
  ],
])('reads the trend of the scope %j with %j', (scope, parameters) => {
  expect(trendSelection(overview.repositories, scope)).toEqual({
    query: `${new URLSearchParams(parameters)}`,
  })
})

// @verifies REQ-0062.
test('reads nothing for an organization with owners on several hosts and names the hosts', async () => {
  const entries = [
    { repository: 'github.com/split/one', platform: 'github' },
    { repository: 'git.example.test/split/two', platform: 'gitlab' },
  ] as const
  expect(trendSelection(entries, { org: 'split' })).toEqual({
    hosts: ['git.example.test', 'github.com'],
  })
  const base = overview.repositories[0]!
  vi.mocked(repositoryOverview).mockResolvedValue({
    ...overview,
    repositories: entries.map((entry) => ({ ...base, ...entry })),
  })
  const view = await mount('/overview?org=split&mine=0')
  expect(text(trendOf(view).querySelector('p:last-of-type'))).toBe(
    'A history is kept per host, and this organization has owners on git.example.test and github.com.',
  )
  expect(report).not.toHaveBeenCalled()
})

// @verifies REQ-0019.
test('draws the required Rule Sets by default and the three counted states of the repositories on request', async () => {
  const requirements = await chartOf(await mount('/overview?mine=0'))
  expect(requirements.heading).toBe(
    'How many required Rule Sets were not met per day?',
  )
  expect(requirements.stacked).toBe(true)
  expect(
    requirements.series.map(({ label, tone, pattern, tableOnly }) => [
      label,
      tone,
      pattern ?? (tableOnly ? 'table only' : 'solid'),
    ]),
  ).toEqual([
    ['Not passed in full', 'failed', 'solid'],
    ['Version too old', 'failed', 'hatched'],
    ['Not adopted', 'failed', 'dotted'],
    ['No CI run', 'warning', 'forced-stripes'],
    ['Waived', 'allowed', 'table only'],
    ['Met', 'passed', 'table only'],
  ])
  document.body.replaceChildren()

  const view = await mount('/overview?mine=0&trend=repositories')
  const repositories = await chartOf(view)
  expect(repositories.heading).toBe(
    'How did the state of the repositories develop?',
  )
  expect(repositories.series.map(({ label, tone }) => [label, tone])).toEqual([
    [repositoryStateLabels['in-order'], 'passed'],
    [repositoryStateLabels['to-fix'], 'failed'],
    [repositoryStateLabels['not-checked'], 'not-run'],
  ])
  expect(repositories.stacked).toBe(true)
  expect(text(trendOf(view))).toContain(
    'A day shows the state of each repository at its end in UTC; repositories without history on a day and ignored repositories are not drawn.',
  )
  expect(text(trendOf(view))).not.toMatch(
    /not recorded per day|latest commit was checked/u,
  )
})

// @verifies REQ-0019, REQ-0072.
test.each([
  ['', 30],
  ['&period=90', 90],
  ['&period=400', 400],
  ['&period=7', 30],
] as const)(
  'reads the period of the address %s as %i days ending today',
  async (period, days) => {
    await chartOf(await mount(`/overview?mine=0${period}`))
    const query = readQuery()
    const range = periodRange(days, today())
    expect([query.get('from'), query.get('to')]).toEqual([range.from, range.to])
  },
)

// @verifies REQ-0019, REQ-0072.
test('writes a chosen period and view into the address with their defaults omitted', async () => {
  const view = await mount('/overview?mine=0')
  await chartOf(view)
  const changes: string[] = []
  view.addEventListener('filter-change', (event) =>
    changes.push((event as CustomEvent<{ search: string }>).detail.search),
  )
  trendOf(view)
    .querySelector('pb-period-control')!
    .dispatchEvent(
      new CustomEvent('period-select', {
        detail: 90,
        bubbles: true,
        composed: true,
      }),
    )
  trendOf(view).dispatchEvent(
    new CustomEvent('trend-select', {
      detail: 'repositories',
      bubbles: true,
      composed: true,
    }),
  )
  view.search = '?period=90&trend=repositories'
  trendOf(view)
    .querySelector('pb-period-control')!
    .dispatchEvent(
      new CustomEvent('period-select', {
        detail: 30,
        bubbles: true,
        composed: true,
      }),
    )
  expect(changes).toEqual([
    '?period=90',
    '?trend=repositories',
    '?trend=repositories',
  ])
})

// @verifies REQ-0019.
test('draws the trend of an organization as the reload of its address does, today equal to the last row', async () => {
  const address = '/overview?org=acme&mine=0&period=90&trend=repositories'
  const first = await chartOf(await mount(address))
  const data = fixtureReport(readQuery())
  const firstSeries = first.series
  document.body.replaceChildren()
  const again = await chartOf(await mount(address))
  expect(again.series).toEqual(firstSeries)
  const last = data.days.at(-1)!
  const counts = stateCounts(
    // The report of the owner covers the overview's repositories of that owner.
    overview.repositories.filter(
      (entry) =>
        !entry.archived &&
        entry.platform === reportOwner.platform &&
        entry.repository.startsWith(
          `${reportOwner.host}/${reportOwner.owner}/`,
        ),
    ),
  )
  expect(last.states).toEqual({
    in_order: counts['in-order'],
    to_fix: counts['to-fix'],
    not_checked: counts['not-checked'],
    exempt: counts.exempt,
  })
  expect(again.series.map(({ values }) => values.at(-1))).toEqual([
    last.states!.in_order,
    last.states!.to_fix,
    last.states!.not_checked,
  ])
  expect(again.end).toBe(today())
  // Repositories archived today are in no report the Overview reads, so it never names one.
  expect(
    vi
      .mocked(report)
      .mock.calls.some(([, query]) =>
        new URLSearchParams(query).has('include_archived'),
      ),
  ).toBe(false)
  const archived = (
    respond(`${fixtureTargets.repositoryOverview}?include_archived=true`)!
      .body as RepositoryOverview
  ).repositories.find((entry) => entry.archived)!.repository
  const view = document.body.lastElementChild as OverviewView
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('#changes')).not.toBeNull(),
  )
  expect(
    view.shadowRoot!.querySelector(`a[aria-label="${CSS.escape(archived)}"]`),
  ).toBeNull()
  expect(view.shadowRoot!.textContent).not.toContain(
    archived.split('/').slice(1).join('/'),
  )
})

// @verifies REQ-0019.
test('says that the states are not available and draws nothing for a report without them', async () => {
  vi.mocked(report).mockImplementation(async (kind, query) => {
    if (kind !== 'compliance') {
      return otherReport(kind, query)
    }
    const data = fixtureReport(query)
    return {
      ...data,
      days: data.days.map(({ states: _states, ...day }) => day),
    } as never
  })
  const view = await mount('/overview?mine=0&trend=repositories')
  await vi.waitFor(() =>
    expect(text(trendOf(view))).toContain(
      'The states of the repositories are not available for this period.',
    ),
  )
  expect(trendOf(view).querySelector('pb-time-series')).toBeNull()
  expect(trendOf(view).querySelector('pb-error-state')).toBeNull()
})

function stubReport(since: string | null) {
  vi.mocked(report).mockImplementation(async (kind, query) => {
    if (kind !== 'compliance') {
      return otherReport(kind, query)
    }
    const data = fixtureReport(query)
    return { ...data, recorded_since: since } as never
  })
}

// @verifies REQ-0019.
test('starts the chart at the start of the period or of the history and states the day', async () => {
  stubReport(daysBefore(200))
  const before = await mount('/overview?mine=0')
  const fromPeriod = await chartOf(before)
  expect(fromPeriod.start).toBe(periodRange(30, today()).from)
  expect(text(trendOf(before))).toContain('History starts')
  document.body.replaceChildren()

  stubReport(daysBefore(20))
  const inside = await mount('/overview?mine=0')
  const fromHistory = await chartOf(inside)
  expect(fromHistory.start).toBe(daysBefore(20))
  expect(fromHistory.series[0]!.values).toHaveLength(21)
})

// @verifies REQ-0019.
test('lists the numbers of today instead of a history younger than seven days', async () => {
  stubReport(daysBefore(5))
  const view = await mount('/overview?mine=0')
  await vi.waitFor(() =>
    expect(trendOf(view).querySelector('.rows')).not.toBeNull(),
  )
  const data = fixtureReport(readQuery())
  const last = data.days.at(-1)!
  expect(trendOf(view).querySelector('pb-time-series')).toBeNull()
  expect(
    [...trendOf(view).querySelectorAll('.rows > li')].map((item) => text(item)),
  ).toEqual(
    (
      [
        'met',
        'waived',
        'outdated',
        'failing',
        'missing',
        'no_evidence',
      ] as const
    ).map(
      (outcome) => `${outcomeLabels[outcome][0]}: ${last.outcomes[outcome]}`,
    ),
  )
  expect(text(trendOf(view))).toMatch(
    /History starts .*The trend appears from .*; until then today's numbers:/u,
  )
  document.body.replaceChildren()

  const states = await mount('/overview?mine=0&trend=repositories')
  await vi.waitFor(() =>
    expect(trendOf(states).querySelector('.rows')).not.toBeNull(),
  )
  expect(
    [...trendOf(states).querySelectorAll('.rows > li')].map((item) =>
      text(item),
    ),
  ).toEqual([
    `In order: ${last.states!.in_order}`,
    `To fix: ${last.states!.to_fix}`,
    `Not checked: ${last.states!.not_checked}`,
  ])
})

// @verifies REQ-0019.
test('says that no policy requires a Rule Set instead of listing zeros for a young history', async () => {
  const view = await mount(`/overview?org=${youngOwner.owner}&mine=0`)
  await vi.waitFor(() =>
    expect(text(trendOf(view))).toContain(
      'No policy requires a Rule Set in this scope today.',
    ),
  )
  expect(text(trendOf(view))).toMatch(/The trend appears from \./u)
  expect(trendOf(view).querySelector('.rows')).toBeNull()
})

// @verifies REQ-0019.
test.each([
  [null, 'Nothing is recorded for this scope yet.'],
  ['2999-01-01', "until then today's numbers"],
])(
  'states a history recorded since %s without drawing it',
  async (since, statement) => {
    stubReport(since)
    const view = await mount('/overview?mine=0')
    await vi.waitFor(() => expect(text(trendOf(view))).toContain(statement))
    expect(trendOf(view).querySelector('pb-time-series')).toBeNull()
  },
)

// @verifies REQ-0019.
test('shows a failed read inside the block and keeps the rest of the overview', async () => {
  vi.mocked(report).mockRejectedValue(new Error('unavailable'))
  const view = await mount('/overview?mine=0')
  await vi.waitFor(() =>
    expect(trendOf(view).querySelector('pb-error-state')).not.toBeNull(),
  )
  expect(view.shadowRoot!.querySelector('.verdict')).not.toBeNull()
  expect(view.shadowRoot!.querySelector('pb-state-counts')).not.toBeNull()
  expect(
    view.shadowRoot!.querySelectorAll('#trend pb-error-state'),
  ).toHaveLength(1)
})

// @verifies REQ-0019.
test('shows the empty state of the scope when the report counts no repository', async () => {
  vi.mocked(report).mockImplementation(async (kind, query) => {
    if (kind !== 'compliance') {
      return otherReport(kind, query)
    }
    const data = fixtureReport(query)
    return { ...data, repositories: 0 } as never
  })
  const view = await mount('/overview?mine=0')
  await vi.waitFor(() =>
    expect(trendOf(view).querySelector('pb-empty-state')).not.toBeNull(),
  )
})

const movementOf = (view: OverviewView) =>
  text(trendOf(view).querySelector('.movement'))

// @verifies REQ-0019.
test.each([
  [
    'requirements',
    [
      [
        'Not met',
        ({ outcomes }: ComplianceReport['days'][number]) =>
          outcomes.outdated + outcomes.failing + outcomes.missing,
      ],
      [
        'No CI run',
        ({ outcomes }: ComplianceReport['days'][number]) =>
          outcomes.no_evidence,
      ],
      [
        'Waived',
        ({ outcomes }: ComplianceReport['days'][number]) => outcomes.waived,
      ],
      ['Met', ({ outcomes }: ComplianceReport['days'][number]) => outcomes.met],
    ],
  ],
  [
    'repositories',
    [
      [
        'To fix',
        ({ states }: ComplianceReport['days'][number]) => states!.to_fix,
      ],
      [
        'Not checked',
        ({ states }: ComplianceReport['days'][number]) => states!.not_checked,
      ],
      [
        'In order',
        ({ states }: ComplianceReport['days'][number]) => states!.in_order,
      ],
    ],
  ],
] as const)(
  'states above the chart how the numbers of the %s view moved over the drawn days, leaving out what is zero on both',
  async (name, parts) => {
    const view = await mount(`/overview?mine=0&trend=${name}`)
    const chart = await chartOf(view)
    const { days } = fixtureReport(readQuery())
    const first = days.find((day) => day.date === chart.start)!
    const last = days.at(-1)!
    const stated = parts.filter(
      ([, value]) => value(first) !== 0 || value(last) !== 0,
    )
    const visible = stated.map(
      ([label, value]) => `${label} ${value(first)} → ${value(last)}`,
    )
    const spoken = stated.map(
      ([, value]) => `from ${value(first)} to ${value(last)}`,
    )
    const line = trendOf(view).querySelector('.movement')!
    expect(
      [...line.querySelectorAll('.nowrap')].map((part) => {
        const copy = part.cloneNode(true) as HTMLElement
        copy.querySelector('.visually-hidden')!.remove()
        return text(copy)
      }),
    ).toEqual(visible)
    expect([...line.querySelectorAll('.visually-hidden')].map(text)).toEqual(
      spoken,
    )
    expect([...line.querySelectorAll('pb-date')]).toHaveLength(2)
    expect(line.compareDocumentPosition(chart)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  },
)

// @verifies REQ-0019.
test('states no movement for a history younger than seven days', async () => {
  stubReport(daysBefore(5))
  const view = await mount('/overview?mine=0')
  await vi.waitFor(() =>
    expect(trendOf(view).querySelector('.rows')).not.toBeNull(),
  )
  expect(movementOf(view)).toBeUndefined()
})
