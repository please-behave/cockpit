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
import type { StateCounts } from '../components/pb-state-counts'
import type { TimeSeries } from '../components/pb-time-series'
import type { DayState, StateChangesReport } from '../api/report-types'
import type { ReadState } from '../keyed-read'
import { repositoryState, stateCounts } from '../repository-state'
import { organizationOf } from '../scope'
import { changesSection, verdictChange } from './overview-blocks'
import { OverviewView } from './overview'
import type { TrendRead } from './overview-trend'
import { classValue, repositoryListPath, routeFor } from './router'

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
    changesSection(state, () => {}, names, exemptions),
    container,
  )
  return container
}

// @verifies REQ-0019.
test('words each change against the day a week ago and leaves out a count that did not change', () => {
  const container = changes(
    loaded(
      { notMet: 11, waived: 4, overdue: 3 },
      { notMet: 14, waived: 2, overdue: 3 },
    ),
  )
  const lines = [...container.querySelectorAll('.changes > li')].map(text)
  expect(lines).toHaveLength(1)
  expect(lines[0]).toMatch(/^14 requirements not met, 3 more than on/u)
  expect(text(container)).not.toContain('not named')
  expect(container.querySelector('.changed-names')).toBeNull()

  const unchanged = changes(loaded({ notMet: 1 }, { notMet: 1 }))
  expect(unchanged.querySelector('.changes')).toBeNull()
  expect(text(unchanged)).toMatch(/No count changed since \.$/u)
  expect(unchanged.querySelector<CalendarDate>('pb-date')).toMatchObject({
    value: daysBefore(7),
    plain: true,
  })
})

// @verifies REQ-0019.
test('puts the repositories to fix and not checked first, and has no line for exempt or lenient ones', () => {
  const lines = (
    before: Parameters<typeof day>[1],
    now: Parameters<typeof day>[1],
  ) =>
    [...changes(loaded(before, now)).querySelectorAll('.changes > li')].map(
      text,
    )
  expect(
    lines(
      { lenient: 5, states: { toFix: 4, notChecked: 3, exempt: 1 } },
      { lenient: 5, states: { toFix: 6, notChecked: 1, exempt: 2 } },
    ),
  ).toEqual([
    expect.stringMatching(/^6 repositories to fix, 2 more than on/u),
    expect.stringMatching(/^1 repository not checked, 2 fewer than on/u),
  ])
  document.body.replaceChildren()

  // Without states on either day the two lines are left out.
  expect(
    lines(
      { lenient: 1, states: { toFix: 4, notChecked: 3, exempt: 9 } },
      { lenient: 3, ignored: 2 },
    ),
  ).toEqual([])
})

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

// @verifies REQ-0019.
test('names under a state line the repositories that entered and left it, at most five each, linked to their page', () => {
  const container = changes(statesMoving, {
    kind: 'loaded',
    value: moved(
      ['in_order', 'to_fix', 4],
      ['not_checked', 'to_fix', 3],
      ['to_fix', 'in_order', 4],
      ['in_order', 'not_checked', 4],
      ['not_checked', 'in_order', 4],
    ),
  })
  const [toFix, notChecked] = [...container.querySelectorAll('.changes > li')]
  const toFixNames = [...toFix!.querySelectorAll('.changed-names > li')].map(
    text,
  )
  expect(toFixNames).toEqual([
    expect.stringMatching(
      /^Newly to fix: .*and 2 more\. All repositories to fix today; the list shows today's state, not the change\.$/u,
    ),
    expect.stringMatching(
      /^No longer to fix: (acme\/[^,]+, ){3}acme\/[^,]+\.$/u,
    ),
  ])
  const links = toFix!.querySelectorAll<HTMLAnchorElement>('.changed-names a')
  expect(links[0]?.getAttribute('href')).toBe(
    '/repositories/acme/to_fix-from-in_order-0',
  )
  expect(links[5]?.getAttribute('href')).toBe(
    repositoryListPath({ s: ['to-fix'] }),
  )
  expect(
    [...notChecked!.querySelectorAll('.changed-names > li')].map(text),
  ).toEqual([
    expect.stringMatching(/^Newly not checked: /u),
    expect.stringMatching(/^No longer not checked: /u),
  ])
})

// @verifies REQ-0019.
test('shows no list for a scope with no change and keeps the counts with one sentence when the names cannot be read', () => {
  const unchanged = changes(statesMoving)
  expect(unchanged.querySelector('.changed-names')).toBeNull()
  expect(text(unchanged)).not.toContain('could not be read')
  document.body.replaceChildren()

  const failed = changes(statesMoving, { kind: 'failed' })
  expect(failed.querySelectorAll('.changes > li')).toHaveLength(2)
  expect(failed.querySelector('.changed-names')).toBeNull()
  expect(text(failed)).toContain(
    'The repositories behind the changes could not be read.',
  )
})

const decisions = (container: Element) =>
  [...container.querySelectorAll('.decisions > li')].map(text)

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
test('names after the counts what was decided: repositories ignored or not any more, waivers added and ended', () => {
  const container = changes(
    statesMoving,
    {
      kind: 'loaded',
      value: moved(['in_order', 'exempt', 7], ['exempt', 'to_fix', 1]),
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
  expect(decisions(container)).toEqual([
    expect.stringMatching(
      /^Newly ignored: (acme\/[^,]+, ){4}acme\/\S+ and 2 more\.$/u,
    ),
    'No longer ignored: acme/to_fix-from-exempt-0.',
    'Waiver added: acme/new (security), acme/short (security).',
    'Waiver ended: acme/short (security), acme/old (security).',
  ])
  expect(
    container
      .querySelector('.decisions > li:nth-child(3) a')!
      .getAttribute('href'),
  ).toBe('/repositories/acme/new')
})

// @verifies REQ-0019.
test('names at most five waivers and says how many more there are', () => {
  const exemptions = Array.from({ length: 6 }, (_, index) =>
    waived(`w-${index}`, 1, null),
  )
  const container = changes(statesMoving, undefined, {
    kind: 'loaded',
    value: { repositories: 20, exemptions },
  })
  expect(container.querySelectorAll('.decisions a')).toHaveLength(5)
  expect(decisions(container)[0]).toMatch(/and 1 more\.$/u)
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
  expect(container.querySelectorAll('.changes > li')).toHaveLength(3)
  expect(decisions(container)).toHaveLength(1)
})

// @verifies REQ-0019.
test('names the day changes appear from while the history has fewer than eight days', () => {
  const container = changes(loaded({ notMet: 1 }, { notMet: 2 }, daysBefore(6)))
  expect(container.querySelector('.changes')).toBeNull()
  expect(text(container)).toMatch(/^What changed Changes appear from/u)
})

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
  view.shadowRoot!.querySelector(`section[aria-labelledby="${id}"]`)

// @verifies REQ-0019.
test('equals each change line to the difference of the two days in the table of the trend', async () => {
  const view = await mount('/overview?mine=0')
  await vi.waitFor(() =>
    expect(section(view, 'changes')!.querySelector('.changes')).not.toBeNull(),
  )
  const query = new URLSearchParams(
    vi.mocked(report).mock.calls.find(([kind]) => kind === 'compliance')![1],
  )
  const data = fixtureReport('compliance', query) as ComplianceReport
  const now = data.days.at(-1)!
  const before = data.days.at(-8)!
  const toFix = (entry: typeof now) => entry.states!.to_fix
  const difference = toFix(now) - toFix(before)
  expect(difference).not.toBe(0)
  expect(
    text(section(view, 'changes')!.querySelector('.changes > li')),
  ).toMatch(
    new RegExp(
      `^${toFix(now)} repositor(y|ies) to fix, ${Math.abs(difference)} ${difference > 0 ? 'more' : 'fewer'} than on`,
      'u',
    ),
  )
})

// @verifies REQ-0019.
test('names the newly ignored repositories and the waivers of the week from the reads of the scope', async () => {
  const view = await mount('/overview?mine=0')
  await vi.waitFor(() =>
    expect(decisions(section(view, 'changes')!)).toHaveLength(3),
  )
  const [ignored, added, ended] = decisions(section(view, 'changes')!)
  for (const { repository } of overview.repositories.filter(
    (entry) => entry.monitoring === 'ignored' && !entry.archived,
  )) {
    expect(ignored).toContain(repository.split('/').slice(1).join('/'))
  }
  expect(added).toMatch(/^Waiver added: /u)
  expect(ended).toMatch(/^Waiver ended: /u)
  const [, query] = vi
    .mocked(report)
    .mock.calls.find(([kind]) => kind === 'exemptions')!
  expect(Object.fromEntries(query)).toEqual({
    all: 'true',
    from: daysBefore(7),
    to: today(),
  })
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
    const [last, before] = [days.at(-1)!, days.at(-8)!]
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
      text(view.shadowRoot!.querySelector('.numbers a.muted')) ?? '0',
    ).toMatch(new RegExp(`^${ignored}`, 'u'))
    const lines = [
      ...section(view, 'changes')!.querySelectorAll('.changes > li'),
    ].map(text)
    for (const [index, phrase] of [
      [1, 'to fix'],
      [2, 'not checked'],
    ] as const) {
      const line = lines.find((item) =>
        new RegExp(`^\\d+ repositor(y|ies) ${phrase}, `, 'u').test(item!),
      )
      expect(line === undefined).toBe(
        numbers[index] === threeStates(before)[index],
      )
      expect(line ?? `${numbers[index]}`).toMatch(
        new RegExp(`^${numbers[index]}`, 'u'),
      )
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
  const links = [...acme.querySelectorAll('td a')].map((link) =>
    link.getAttribute('href'),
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
    expect(text(acme.querySelector('td:last-child'))).toMatch(
      /^\d+, (unchanged since|\d+ (more|fewer) than) a week ago$/u,
    ),
  )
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
    'Classes Classes belong to an organization: choose one to see its classes.',
  )
  document.body.replaceChildren()

  vi.mocked(policySummary).mockResolvedValue({ policies: [] })
  const unbound = await mount('/overview?org=acme&mine=0')
  await vi.waitFor(() =>
    expect(text(section(unbound, 'classes'))).toBe(
      'Classes This organization binds no policy.',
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
  const link = section(view, 'local-checks')!.querySelector('a')!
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
