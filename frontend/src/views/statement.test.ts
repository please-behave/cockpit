import type { Widget } from '../components/pb-widget'
// @verifies REQ-0079.
import { afterEach, expect, test, vi } from 'vitest'
import {
  fixtureTargets,
  policyDays,
  policySource,
  propertyFixture,
  reportOwner,
  respond,
} from '../../../tools/preview/fixtures.mjs'
import type { CommitLink } from '../components/pb-commit-link'
import type {
  ComplianceReport,
  DeploymentsReport,
  PoliciesAsOf,
  PointInTimeReport,
  ReleasesReport,
  RepositoryOverview,
  RepositoryOverviewEntry,
  Violation,
  ViolationReport,
} from '../api/client'
import { CockpitApp } from '../components/app'
import type { DataTable } from '../components/pb-data-table'
import type { TimeSeries } from '../components/pb-time-series'
import {
  repositoryState,
  repositoryStateLabels,
  stateCounts,
} from '../repository-state'
import { inScope } from '../scope'
import { runPath } from './evidence-address'
import { unmetItems } from './overview-unmet'
import { requiredOn } from './release-requirements'
import { outcomeLabels } from './repository-history'
import { routeFor } from './router'
import type { StatementView } from './statement'
import { syncOf } from './statement-population'
import {
  statementPeriod,
  statementScope,
  statementSelection,
} from './statement-scope'

const overview = respond(fixtureTargets.repositoryOverview)!
  .body as RepositoryOverview
const today = () => new Date().toISOString().slice(0, 10)
const daysBefore = (days: number) =>
  new Date(Date.parse(today()) - days * 86_400_000).toISOString().slice(0, 10)
const repository = 'github.com/acme/return-navigation'
const ownerQuery = () =>
  new URLSearchParams({ ...reportOwner, from: daysBefore(89), to: today() })

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Answers each read from the fixtures, or from a replacement for the reads whose path starts with its key. */
async function open(path: string, replacements: Record<string, unknown> = {}) {
  const fetch = vi.fn(async (target: string) => {
    const replaced = Object.entries(replacements).find(([prefix]) =>
      target.startsWith(prefix),
    )
    if (replaced) {
      return replaced[1] instanceof Error
        ? Response.json({ code: 'ledger_unavailable' }, { status: 503 })
        : Response.json(replaced[1])
    }
    const fixture = respond(target)!
    return Response.json(fixture.body, { status: fixture.status })
  })
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const root =
    app.shadowRoot!.querySelector<StatementView>('pb-statement')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('#verdict, #choose')).not.toBeNull(),
  )
  return { root, fetch }
}

/** Waits until no section of the statement is loading any more. */
async function settled(root: ShadowRoot) {
  await vi.waitFor(() =>
    expect(root.querySelector('section [role="status"]')).toBeNull(),
  )
}

const textOf = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/gu, ' ').trim()

const statedCommit = (root: ShadowRoot) =>
  root.querySelector<CommitLink>('#required h4 pb-commit-link')?.commit

const tableIn = (root: ShadowRoot, selector: string) =>
  root.querySelector<DataTable>(`${selector} pb-data-table`)!

const reads = (fetch: ReturnType<typeof vi.fn>, path: string) =>
  fetch.mock.calls
    .map(([target]) => new URL(String(target), location.origin))
    .filter((url) => url.pathname === path)

const fixtureCompliance = (query: URLSearchParams) =>
  respond(`/v1/reports/compliance?${query}`)!.body as ComplianceReport

test('asks for a scope without one: a set through the scope control or one repository', async () => {
  const { root } = await open('/statement')
  expect(textOf(root.querySelector('#choose'))).toBe('Choose the repositories')
  expect(root.querySelector('pb-scope-switch')).not.toBeNull()
  expect(root.querySelector('section[id]')).toBeNull()
  const input = root.querySelector<HTMLInputElement>(
    'input[name="repository"]',
  )!
  input.value = repository
  root.querySelector('form')!.requestSubmit()
  await vi.waitFor(() =>
    expect(window.location.pathname + window.location.search).toBe(
      `/statement?${new URLSearchParams({ repository })}`,
    ),
  )
})

// @verifies REQ-0079.
test('names scope, period, the time it was produced and the repositories it covers, the last 90 days by default', async () => {
  const { root, fetch } = await open('/statement?org=acme&mine=0')
  await settled(root)
  const covered = fixtureCompliance(ownerQuery()).repositories
  expect(textOf(root.querySelector('#verdict'))).toBe(
    `This statement covers every repository you can see in acme from to , ${covered} repositories. Produced with days counted in the time zone UTC.`,
  )
  expect(root.querySelector('#verdict pb-time')?.getAttribute('value')).toMatch(
    /^\d{4}-\d{2}-\d{2}T/u,
  )
  const [from, to] = [
    ...root.querySelectorAll<HTMLInputElement>('form input'),
  ].map((input) => input.value)
  expect([from, to]).toEqual([daysBefore(89), today()])
  const [compliance] = reads(fetch, '/v1/reports/compliance')
  expect(Object.fromEntries(compliance!.searchParams)).toEqual({
    ...reportOwner,
    from,
    to,
  })
})

// @verifies REQ-0079.
test('reads exactly the scope and the period the address names, so the address reproduces the statement', async () => {
  const address = `/statement?org=acme&mine=1&from=${daysBefore(30)}&to=${daysBefore(2)}`
  const { root, fetch } = await open(address)
  await settled(root)
  for (const [path, extra] of [
    ['/v1/reports/compliance', {}],
    ['/v1/reports/violations', { outcomes: 'unmet' }],
  ] as const) {
    expect(Object.fromEntries(reads(fetch, path)[0]!.searchParams)).toEqual({
      ...reportOwner,
      mine: 'true',
      from: daysBefore(30),
      to: daysBefore(2),
      ...extra,
    })
  }
  expect(textOf(root.querySelector('#verdict'))).toContain(
    'your repositories in acme',
  )
})

test('changes the period through the form and keeps the scope', async () => {
  const { root } = await open('/statement?org=acme&mine=0')
  const [from, to] = root.querySelectorAll<HTMLInputElement>('form input')
  from!.value = daysBefore(10)
  to!.value = daysBefore(1)
  root.querySelector('form')!.requestSubmit()
  await vi.waitFor(() =>
    expect(
      Object.fromEntries(new URLSearchParams(window.location.search)),
    ).toEqual({
      org: 'acme',
      mine: '0',
      from: daysBefore(10),
      to: daysBefore(1),
    }),
  )
})

test.each([
  [
    `from=${daysBefore(2)}&to=${daysBefore(5)}`,
    'The period cannot start after its last day.',
  ],
  [
    `from=${daysBefore(500)}&to=${today()}`,
    'The period can have at most 400 days.',
  ],
  [`from=${daysBefore(5)}`, 'Enter the last day of the period.'],
])(
  'says why the period %s cannot be shown and reads no section',
  async (period, message) => {
    const { root, fetch } = await open(`/statement?org=acme&mine=0&${period}`)
    expect(textOf(root.querySelector('[role="alert"]'))).toBe(message)
    expect(root.querySelector('#summary')).toBeNull()
    expect(reads(fetch, '/v1/reports/compliance')).toHaveLength(0)
  },
)

test('numbers its ten sections in the fixed order of the target, each with its definition line', async () => {
  const { root } = await open('/statement?org=acme&mine=0')
  await settled(root)
  const sections = [...root.querySelectorAll('section[id]')]
  expect(sections.map((section) => section.id)).toEqual([
    'summary',
    'required',
    'development',
    'not-met',
    'not-judged',
    'exemptions',
    'releases',
    'deployments',
    'rules',
    'left-out',
  ])
  expect(
    sections.map((section) => textOf(section.querySelector('h2'))),
  ).toEqual([
    '1. Summary',
    '2. What was required',
    '3. How it developed',
    '4. What was not met, and for how long',
    '5. What could not be judged',
    '6. Exemptions',
    '7. Releases',
    '8. Deployments',
    '9. The rules that ran',
    '10. What this statement does not contain',
  ])
  for (const section of sections) {
    expect(section.querySelector('.definition')?.textContent).toBeTruthy()
  }
})

// @verifies REQ-0079, REQ-0019.
test('ends the summary of a period ending today on the states of the Overview', async () => {
  const { root } = await open('/statement?org=acme&mine=0')
  await settled(root)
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
  const rows = tableIn(root, '#summary').rows
  expect(rows.slice(0, 4).map(({ cells }) => [cells[0], cells[2]])).toEqual(
    (['in-order', 'to-fix', 'not-checked', 'exempt'] as const).map((state) => [
      repositoryStateLabels[state],
      `${counts[state]}`,
    ]),
  )
})

function withStates(
  start: { in_order: number; to_fix: number },
  end: { in_order: number; to_fix: number },
): ComplianceReport {
  const data = fixtureCompliance(ownerQuery())
  const days = data.days.map((day, index) => ({
    ...day,
    without_history: 0,
    states: {
      not_checked: 0,
      exempt: 0,
      ...(index === 0 ? start : end),
    },
  }))
  return { ...data, days }
}

// @verifies REQ-0079.
test.each([
  [
    { in_order: 2, to_fix: 5 },
    { in_order: 4, to_fix: 3 },
    'To fix fell from 5 to 3 and In order rose from 2 to 4.',
  ],
  [
    { in_order: 4, to_fix: 1 },
    { in_order: 1, to_fix: 4 },
    'To fix rose from 1 to 4 and In order fell from 4 to 1.',
  ],
  [
    { in_order: 3, to_fix: 2 },
    { in_order: 3, to_fix: 2 },
    'To fix stayed at 2 and In order stayed at 3.',
  ],
])('states the direction from %o to %o', async (start, end, sentence) => {
  const { root } = await open('/statement?org=acme&mine=0', {
    '/v1/reports/compliance': withStates(start, end),
  })
  await settled(root)
  expect(textOf(root.querySelector('#direction'))).toBe(`From to , ${sentence}`)
})

test.each([
  [
    'no repository',
    (data: ComplianceReport) => ({ ...data, repositories: 0 }),
    'No repository you can see belongs to this scope.',
  ],
  [
    'no recorded day',
    (data: ComplianceReport) => ({
      ...data,
      days: data.days.map(({ states: _states, ...day }) => day),
    }),
    'Nothing is recorded for this scope in this period.',
  ],
])('says so in the summary for %s', async (_, change, sentence) => {
  const { root } = await open('/statement?org=acme&mine=0', {
    '/v1/reports/compliance': change(fixtureCompliance(ownerQuery())),
  })
  await settled(root)
  expect(textOf(root.querySelector('#summary > p:not(.definition)'))).toBe(
    sentence,
  )
})

// @verifies REQ-0079.
test.each([
  ['/v1/reports/violations', ['not-met']],
  ['/v1/policy-bindings/as-of', []],
  ['/v1/reports/compliance', ['summary', 'development']],
])('keeps the other sections when %s fails', async (read, failed) => {
  const { root } = await open('/statement?org=acme&mine=0', {
    [read]: new Error('ledger unavailable'),
  })
  await settled(root)
  const broken = [...root.querySelectorAll('section[id]')]
    .filter((section) => section.querySelector('pb-error-state'))
    .map((section) => section.id)
  expect(broken).toEqual(failed)
  if (read.includes('as-of')) {
    expect(textOf(root.querySelector('#required > p:not(.definition)'))).toBe(
      `The requirements of ${reportOwner.host}/${reportOwner.owner} could not be read.`,
    )
  }
})

// @verifies REQ-0079.
test('lists the policies of an organization with their states and the requirements in force with their dates, and marks them in the chart', async () => {
  const { root } = await open('/statement?org=acme&mine=0')
  await settled(root)
  const asOf = respond(
    `/v1/policy-bindings/as-of?${new URLSearchParams({ ...reportOwner, date: today() })}`,
  )!.body as PoliciesAsOf
  const [policy] = asOf.policies
  const inForce = policy!.assignments.filter((assignment) => assignment.stage)
  expect(policy!.version).toBeNull()
  expect(statedCommit(root)).toBe(policy!.commit)
  expect(textOf(root.querySelector('#required h4'))).not.toMatch(
    /version|null/u,
  )
  expect(root.querySelector('#required h3')).toBeNull()
  expect(tableIn(root, '#required').rows).toHaveLength(inForce.length)
  const chart = root.querySelector<TimeSeries>('#development pb-time-series')!
  const since = fixtureCompliance(ownerQuery()).recorded_since!
  expect(root.querySelector('#development .movement')).not.toBeNull()
  expect(chart.markers.map(({ date }) => date)).toEqual(
    inForce
      .map(({ stage }) => stage!.date)
      .filter((date) => date >= since && date <= today()),
  )
})

// @verifies REQ-0079.
test('lists the policies of an organization as they stood on the last day of a past period', async () => {
  const to = policyDays.replaced
  const { root, fetch } = await open(
    `/statement?${new URLSearchParams({ org: 'acme', mine: '0', from: daysBefore(400), to })}`,
  )
  await settled(root)
  const asOf = respond(
    `/v1/policy-bindings/as-of?${new URLSearchParams({ ...reportOwner, date: to })}`,
  )!.body as PoliciesAsOf
  const [policy] = asOf.policies
  expect(
    reads(fetch, '/v1/policy-bindings/as-of').map((url) =>
      url.searchParams.get('date'),
    ),
  ).toEqual([to])
  expect(statedCommit(root)).toBe(policy!.commit)
  expect(textOf(root.querySelector('#required h4'))).not.toContain(
    policy!.version!,
  )
  expect(tableIn(root, '#required').rows).toHaveLength(
    policy!.assignments.filter((assignment) => assignment.stage).length,
  )
  expect(textOf(root.querySelector('#required'))).not.toContain('today')
  const link = root.querySelector<HTMLAnchorElement>(
    '#required a[href^="/policies/"]',
  )!
  const target = new URL(link.href)
  expect(target.pathname).toBe(`/policies/${reportOwner.owner}`)
  expect(
    ['platform', 'host', 'on'].map((key) => target.searchParams.get(key)),
  ).toEqual([reportOwner.platform, reportOwner.host, to])
  expect(routeFor(`${target.pathname}${target.search}`)).toMatchObject({
    view: 'policies',
    on: to,
  })
})

test('gives one part per organization for a set across organizations', async () => {
  const { root } = await open(
    `/statement?mine=0&from=${daysBefore(20)}&to=${daysBefore(1)}`,
  )
  await settled(root)
  const owners = new Set(
    overview.repositories
      .filter((entry) => entry.platform)
      .map((entry) => entry.repository.split('/').slice(0, 2).join('/')),
  )
  expect(
    [...root.querySelectorAll('#required h3')].map(
      (heading) => heading.textContent,
    ),
  ).toEqual([...owners].toSorted())
  expect(root.querySelectorAll('#required a[href^="/policies/"]')).toHaveLength(
    owners.size,
  )
  expect(root.querySelector('#required img')).toBeNull()
})

// @verifies REQ-0079.
test('lists what was required of one repository at the end of the period and every stretch of an outcome other than met', async () => {
  const to = daysBefore(1)
  const { root, fetch } = await open(
    `/statement?${new URLSearchParams({ repository, from: daysBefore(80), to })}`,
  )
  await settled(root)
  const pointInTime = respond(
    `/v1/reports/point-in-time?${new URLSearchParams({ repository, date: to })}`,
  )!.body as PointInTimeReport
  expect(tableIn(root, '#required').rows).toHaveLength(
    requiredOn(pointInTime).length,
  )
  const run = root.querySelector('#required .deciding-run')!
  if (pointInTime.check) {
    expect(
      run.querySelector<HTMLElement & { href: string }>('pb-time')?.href,
    ).toBe(runPath(pointInTime.check.id))
  } else {
    expect(textOf(run)).toMatch(/^No CI run had been recorded by the end of/u)
  }
  const [violations] = reads(fetch, '/v1/reports/violations')
  expect(violations!.searchParams.get('outcomes')).toBe('all')
  const data = respond(`/v1/reports/violations?${violations!.searchParams}`)!
    .body as ViolationReport
  const rows = tableIn(root, '#not-met').rows
  expect(rows).toHaveLength(
    data.violations.filter(({ outcome }) => outcome !== 'met').length,
  )
  expect(textOf(root.querySelector('#not-met'))).not.toContain(
    'For a set of repositories',
  )
})

function stretch(days: number, end: string | null): Violation {
  return {
    repository,
    set: {
      source: 'github.com/acme/rules',
      path: 'sets/baseline',
      id: 'baseline',
    },
    start: `${daysBefore(days)}T00:00:00Z`,
    end,
    history_start: false,
    outcome: 'outdated',
    next_outcome: end === null ? null : 'not_required',
  }
}

const withoutNextOutcome = ({
  next_outcome: _next,
  ...violation
}: Violation): Violation => violation

test('lists the stretches longest first, says how many are shown of how many and what followed', async () => {
  const ended = `${daysBefore(1)}T00:00:00Z`
  const report: ViolationReport = {
    repositories: 1,
    recorded_since: daysBefore(200),
    violations: [
      stretch(3, ended),
      ...Array.from({ length: 103 }, () => stretch(2, ended)),
      withoutNextOutcome(stretch(4, ended)),
      stretch(60, null),
    ],
  }
  const { root } = await open(
    `/statement?${new URLSearchParams({ repository })}`,
    { '/v1/reports/violations': report },
  )
  await settled(root)
  expect(textOf(root.querySelector('#not-met [role="note"]'))).toBe(
    'The 100 longest of 106 stretches are shown.',
  )
  const rows = tableIn(root, '#not-met').rows
  expect(rows).toHaveLength(100)
  expect(rows[0]!.cells[2]).toBe('Version too old')
  const table = tableIn(root, '#not-met')
  await table.updateComplete
  const followedCells = [
    ...table.shadowRoot!.querySelectorAll('tbody tr td:last-child'),
  ].map(textOf)
  expect(followedCells.slice(0, 3)).toEqual([
    'Nothing yet',
    'Ended; the ledger does not state what followed',
    'No longer required',
  ])
})

test('lists every unmet outcome for an organization and counts the stretches by outcome', async () => {
  const { root, fetch } = await open('/statement?org=acme&mine=0')
  await settled(root)
  const [read] = reads(fetch, '/v1/reports/violations')
  expect(read!.searchParams.get('outcomes')).toBe('unmet')
  const data = respond(`/v1/reports/violations?${read!.searchParams}`)!
    .body as ViolationReport
  const outcomes = data.violations.map(({ outcome }) => outcome!)
  expect(new Set(outcomes).size).toBeGreaterThanOrEqual(3)
  const rows = tableIn(root, '#not-met').rows
  expect(rows).toHaveLength(data.violations.length)
  expect(new Set(rows.map(({ cells }) => cells[2]))).toEqual(
    new Set(outcomes.map((outcome) => outcomeLabels[outcome][0])),
  )
  const count = textOf(root.querySelector('#not-met > p:not(.definition)'))
  expect(count).toMatch(
    new RegExp(`^${data.violations.length} stretches: `, 'u'),
  )
  for (const outcome of new Set(outcomes)) {
    const many = outcomes.filter((entry) => entry === outcome).length
    expect(count).toContain(
      `${many} ${outcomeLabels[outcome][0].replace(/^./u, (first) => first.toLowerCase())}`,
    )
  }
  expect(textOf(root.querySelector('#not-met'))).not.toContain(
    'the ledger returns only',
  )
})

// @verifies REQ-0079.
test('says for a selection without an organization that the ledger returns only the stretches that failed', async () => {
  const { root, fetch } = await open(
    `/statement?${new URLSearchParams({ mine: '0', prop: `${propertyFixture.name}:${propertyFixture.value}` })}`,
  )
  await settled(root)
  const [read] = reads(fetch, '/v1/reports/violations')
  expect(read!.searchParams.has('outcomes')).toBe(false)
  expect(textOf(root.querySelector('#not-met > p:not(.definition)'))).toBe(
    'For this selection the ledger returns only the stretches in which a required Rule Set was not passed in full; every unmet outcome is on the statement of an organization or of a repository.',
  )
})

// @verifies REQ-0079.
test('reads a class and a custom property as filters of the set and names them in the head', async () => {
  const policyClass = JSON.stringify([
    policySource.source,
    policySource.path,
    policySource.ref,
    'critical',
  ])
  const prop = `${propertyFixture.name}:${propertyFixture.value}`
  const { root, fetch } = await open(
    `/statement?${new URLSearchParams({ mine: '0', class: policyClass, prop })}`,
  )
  await settled(root)
  const params = Object.fromEntries(
    reads(fetch, '/v1/reports/compliance')[0]!.searchParams,
  )
  expect(params).toEqual({
    class_source: policySource.source,
    class_path: policySource.path,
    class_ref: policySource.ref,
    class_id: 'critical',
    property: propertyFixture.name,
    value: propertyFixture.value,
    from: daysBefore(89),
    to: today(),
  })
  expect(textOf(root.querySelector('#verdict'))).toContain(
    `every repository you can see of the class critical whose ${propertyFixture.name} is ${propertyFixture.value}`,
  )
})

test('names no person anywhere on the page', async () => {
  const { root } = await open(
    `/statement?${new URLSearchParams({ repository })}`,
  )
  await settled(root)
  const text = [
    root,
    ...[...root.querySelectorAll('pb-data-table')].map(
      (table) => table.shadowRoot!,
    ),
  ]
    .map((part) => part.textContent)
    .join(' ')
  expect(text).not.toMatch(/@|actor|Set by|Reported by/u)
})

test('reads the scope and period of an address', () => {
  expect(routeFor('/statement?org=acme')).toEqual({ view: 'statement' })
  expect(statementScope('')).toBeUndefined()
  expect(statementScope('?policy=x')).toBeUndefined()
  expect(statementScope(`?repository=${repository}&org=acme`)).toEqual({
    kind: 'repository',
    repository,
  })
  expect(statementScope('?prop=team')).toBeUndefined()
  expect(statementScope('?prop=team:core')).toMatchObject({
    kind: 'set',
    property: { name: 'team', value: 'core' },
  })
  expect(statementPeriod('', '2026-12-20')).toEqual({
    from: '2026-09-22',
    to: '2026-12-20',
  })
  expect(
    statementSelection({ kind: 'set', mine: false }, overview.repositories),
  ).toEqual({ query: 'all=true' })
  expect(
    statementSelection({ kind: 'set', mine: true }, overview.repositories),
  ).toEqual({ query: 'mine=true' })
})

/** The text of the page with the text of its tables. */
function pageText(root: ShadowRoot) {
  return [
    root,
    ...[...root.querySelectorAll('pb-data-table')].map(
      (table) => table.shadowRoot!,
    ),
  ]
    .map((part) => part.textContent)
    .join(' ')
    .replace(/\s+/gu, ' ')
}

const exemptionNames = () =>
  (
    respond(`/v1/reports/exemptions?${ownerQuery()}`)!.body as {
      exemptions: {
        actor_name?: string
        waiver?: { sender: string } | null
      }[]
    }
  ).exemptions.flatMap(({ actor_name, waiver }) =>
    [actor_name, waiver?.sender].filter((name): name is string => !!name),
  )

// @verifies REQ-0079.
test('names who set an exemption only with names=1, and then says so in the head', async () => {
  const names = exemptionNames()
  expect(names.length).toBeGreaterThan(0)
  const without = await open('/statement?org=acme&mine=0')
  await settled(without.root)
  for (const name of names) {
    expect(pageText(without.root)).not.toContain(name)
  }
  expect(textOf(without.root.querySelector('#verdict'))).not.toContain('names')
  const toggle = without.root.querySelector<HTMLInputElement>('.option input')!
  expect(toggle.checked).toBe(false)
  toggle.click()
  await vi.waitFor(() =>
    expect(new URLSearchParams(window.location.search).get('names')).toBe('1'),
  )
  document.body.replaceChildren()
  const named = await open('/statement?org=acme&mine=0&names=1')
  await settled(named.root)
  expect(textOf(named.root.querySelector('#verdict'))).toContain(
    'This statement contains names of people.',
  )
  expect(pageText(named.root)).toContain(names[0]!.replace(/\s+/gu, ' '))
  expect(named.root.querySelector('#exemptions img')).toBeNull()
})

// @verifies REQ-0079.
test('leaves repositories archived today out by default and includes them with archived=1, saying which', async () => {
  const archived = (
    respond('/v1/repositories/overview?include_archived=true')!
      .body as RepositoryOverview
  ).repositories.find((entry) => entry.archived)!.repository
  const without = await open('/statement?org=acme&mine=0')
  await settled(without.root)
  expect(textOf(without.root.querySelector('#archived-note'))).toContain(
    'Repositories archived today are left out.',
  )
  for (const path of ['/v1/reports/compliance', '/v1/reports/violations']) {
    expect(
      reads(without.fetch, path)[0]!.searchParams.has('include_archived'),
    ).toBe(false)
  }
  expect(await namedInTables(without.root, archived)).toBe(false)
  const [, toggle] =
    without.root.querySelectorAll<HTMLInputElement>('.option input')
  expect(textOf(toggle!.closest('label'))).toBe('Include archived repositories')
  expect(toggle!.checked).toBe(false)
  toggle!.click()
  await vi.waitFor(() =>
    expect(new URLSearchParams(window.location.search).get('archived')).toBe(
      '1',
    ),
  )
  document.body.replaceChildren()
  const included = await open('/statement?org=acme&mine=0&archived=1')
  await settled(included.root)
  expect(textOf(included.root.querySelector('#archived-note'))).toContain(
    'Repositories archived today are included.',
  )
  for (const path of [
    '/v1/reports/compliance',
    '/v1/reports/violations',
    '/v1/reports/exemptions',
    '/v1/reports/rule-effectiveness',
    '/v1/reports/releases',
  ]) {
    expect(
      reads(included.fetch, path)[0]!.searchParams.get('include_archived'),
      path,
    ).toBe('true')
  }
  expect(await namedInTables(included.root, archived)).toBe(true)
})

/** Whether a table of the page links the repository. */
async function namedInTables(root: ShadowRoot, name: string) {
  const tables = [...root.querySelectorAll<DataTable>('pb-data-table')]
  await Promise.all(tables.map((table) => table.updateComplete))
  return tables.some(
    (table) =>
      table.shadowRoot!.querySelector(`a[aria-label="${CSS.escape(name)}"]`) !==
      null,
  )
}

test('lists the repositories that could not be judged by reason today, and only their number for an earlier day', async () => {
  const current = await open('/statement?org=acme&mine=0')
  await settled(current.root)
  const counts = stateCounts(
    overview.repositories.filter((entry) =>
      inScope(entry, { org: 'acme', mine: false }),
    ),
  )
  const listed = current.root.querySelectorAll(
    '#not-judged .reasons > li > ul > li',
  )
  expect(listed).toHaveLength(counts['not-checked'])
  document.body.replaceChildren()
  const earlier = await open(
    `/statement?org=acme&mine=0&from=${daysBefore(30)}&to=${daysBefore(3)}`,
  )
  await settled(earlier.root)
  expect(textOf(earlier.root.querySelector('#not-judged'))).toContain(
    'The repositories behind this number and their reasons are named only for today.',
  )
  expect(earlier.root.querySelector('#not-judged .reasons')).toBeNull()
})

// @verifies REQ-0079.
test('names the repositories of a custom property as the overview with the same filter holds them today', async () => {
  const blobs: Blob[] = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    blobs.push(blob as Blob)
    return 'blob:statement'
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const property = new URLSearchParams({
    property: propertyFixture.name,
    value: propertyFixture.value,
  })
  const { fetch, root } = await open(
    `/statement?${new URLSearchParams({ mine: '0', prop: `${propertyFixture.name}:${propertyFixture.value}` })}`,
  )
  await settled(root)
  const [read] = reads(fetch, '/v1/repositories/overview').filter((url) =>
    url.searchParams.has('property'),
  )
  expect(read!.searchParams.get('property')).toBe(propertyFixture.name)
  expect(read!.searchParams.get('value')).toBe(propertyFixture.value)
  const holders = (
    respond(`/v1/repositories/overview?${property}`)!.body as RepositoryOverview
  ).repositories
  const notChecked = holders
    .filter((entry) => repositoryState(entry)?.state === 'not-checked')
    .map((entry) => entry.repository)
  expect(notChecked.length).toBeGreaterThan(0)
  expect(
    [...root.querySelectorAll('#not-judged .reasons > li > ul > li')].map(
      textOf,
    ),
  ).toEqual(notChecked)
  const section = textOf(root.querySelector('#not-judged'))
  expect(section).toContain(
    `The repositories whose ${propertyFixture.name} is ${propertyFixture.value} are taken as they are today`,
  )
  expect(section).not.toContain('No read names')

  root.querySelectorAll<HTMLButtonElement>('.actions button')[1]!.click()
  const exported = JSON.parse(await blobs[0]!.text()) as {
    sections: { what_could_not_be_judged: { repositories: string[] }[] }
  }
  expect(
    exported.sections.what_could_not_be_judged.flatMap(
      ({ repositories }) => repositories,
    ),
  ).toEqual(notChecked)
})

// @verifies REQ-0079.
test('keeps the other sections when the overview read with a property filter fails', async () => {
  const { root } = await open(
    `/statement?${new URLSearchParams({ mine: '0', prop: `${propertyFixture.name}:${propertyFixture.value}` })}`,
    { '/v1/repositories/overview?property': new Error('ledger unavailable') },
  )
  await settled(root)
  const broken = [...root.querySelectorAll('section[id]')]
    .filter((section) => section.querySelector('pb-error-state'))
    .map((section) => section.id)
  expect(broken).toEqual(['not-judged'])
})

// @verifies REQ-0079.
test('lists every release of the scope in the period with its verdict and the count by verdict', async () => {
  const single = await open(`/statement?${new URLSearchParams({ repository })}`)
  await settled(single.root)
  const report = respond(
    `/v1/reports/releases?${new URLSearchParams({ repository, from: daysBefore(89), to: today() })}`,
  )!.body as ReleasesReport
  expect(report.entries.length).toBeGreaterThan(1)
  const table = tableIn(single.root, '#releases')
  expect(table.rows).toHaveLength(report.entries.length)
  await table.updateComplete
  expect(
    [...table.shadowRoot!.querySelectorAll('thead th')].map((cell) =>
      textOf(cell),
    ),
  ).toEqual(['Release', 'Released', 'Evidenced'])
  const count = (state: string) =>
    report.entries.filter(({ verdict }) => verdict.state === state).length
  expect(
    textOf(single.root.querySelector('#releases p:not(.definition)')),
  ).toBe(
    `${report.total} releases were received in this period: ${count('full')} evidenced in full, ${count('not_full')} not in full and ${count('not_knowable')} not knowable.`,
  )
  expect(textOf(single.root.querySelector('#releases'))).not.toMatch(
    /Only the latest release|Each release page states/u,
  )

  document.body.replaceChildren()
  const set = await open('/statement?org=acme&mine=0', {
    '/v1/reports/releases': {
      ...(respond(`/v1/reports/releases?${ownerQuery()}`)!
        .body as ReleasesReport),
      total: 900,
    },
  })
  await settled(set.root)
  expect(textOf(set.root.querySelector('#releases [role="note"]'))).toMatch(
    /^The ledger returns the newest \d+ of 900 releases; the counts and the list hold only those\.$/u,
  )
})

// @verifies REQ-0079.
test('lists every deployment of the period with its verdict and links the number without complete evidence to its list', async () => {
  const period = { from: daysBefore(89), to: today() }
  const report = respond(
    `/v1/reports/deployments?${new URLSearchParams({ repository, ...period })}`,
  )!.body as DeploymentsReport
  const { root } = await open(
    `/statement?${new URLSearchParams({ repository })}`,
  )
  await settled(root)
  expect(tableIn(root, '#deployments').rows).toHaveLength(report.entries.length)
  const count = (state: string) =>
    report.entries.filter(({ verdict }) => verdict.state === state).length
  const without = count('not_full') + count('not_knowable')
  expect(without).toBeGreaterThan(0)
  const sentence = root.querySelector('#deployments p:not(.definition)')!
  expect(textOf(sentence)).toBe(
    `${report.total} deployments were received in this period: ${count('full')} evidenced in full and ${without} without complete evidence, ${count('not_full')} not in full and ${count('not_knowable')} not knowable.`,
  )
  const list = new URL(
    sentence.querySelector('a')!.getAttribute('href')!,
    location.origin,
  )
  expect(list.pathname).toBe('/evidence')
  expect([...list.searchParams]).toEqual([
    ['tab', 'deployments'],
    ['from', period.from],
    ['to', period.to],
    ['verdict', 'not_full'],
    ['verdict', 'not_knowable'],
    ['repository', repository],
    ['mine', '0'],
  ])
})

// @verifies REQ-0079.
test.each(['prop=team%3Acore', 'archived=1'])(
  'links no list of deployments the Evidence page cannot select, with %s',
  async (extra) => {
    const { root } = await open(`/statement?mine=0&org=acme&${extra}`, {
      '/v1/reports/deployments': respond(
        `/v1/reports/deployments?${ownerQuery()}`,
      )!.body,
    })
    await settled(root)
    const sentence = root.querySelector('#deployments p:not(.definition)')!
    expect(textOf(sentence)).toContain('without complete evidence')
    expect(sentence.querySelector('a')).toBeNull()
  },
)

// @verifies REQ-0079.
test('counts the rules that ran, failed and could not run', async () => {
  const { root } = await open('/statement?org=acme&mine=0')
  await settled(root)
  const data = respond(`/v1/reports/rule-effectiveness?${ownerQuery()}`)!
    .body as {
    failed: { total: number; entries: { errors?: number }[] }
    never_failed: {
      total: number
      entries: { runs: number; not_run?: number }[]
    }
  }
  const neverRan = data.never_failed.entries.filter(
    ({ runs, not_run }) => runs === not_run,
  ).length
  expect(neverRan).toBeGreaterThan(0)
  const couldNotRun = data.failed.entries.filter(
    ({ errors }) => (errors ?? 0) > 0,
  ).length
  expect(textOf(root.querySelector('#rules > p:not(.definition)'))).toBe(
    `${data.failed.total + data.never_failed.total - neverRan} rule versions ran, ${data.failed.total} failed at least once and ${couldNotRun} could not run at least once.`,
  )
  expect(root.querySelectorAll('#left-out li')).toHaveLength(6)
})

// @verifies REQ-0057, REQ-0058, REQ-0079.
test('prints the page and exports every section with its daily values, without names unless asked for', async () => {
  const print = vi.spyOn(window, 'print').mockImplementation(() => {})
  const blobs: Blob[] = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    blobs.push(blob as Blob)
    return 'blob:statement'
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const downloads: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download)
  })
  const { root } = await open('/statement?org=acme&mine=0')
  await settled(root)
  const [printButton, exportButton] =
    root.querySelectorAll<HTMLButtonElement>('.actions button')
  printButton!.click()
  expect(print).toHaveBeenCalledOnce()
  const styles = (
    customElements.get('pb-statement') as unknown as {
      elementStyles: { cssText: string }[]
    }
  ).elementStyles
    .map(({ cssText }) => cssText)
    .join(' ')
  expect(styles).toMatch(
    /@media print \{\s*form, \.actions \{ display: none; \}/u,
  )
  exportButton!.click()
  expect(downloads).toEqual([`statement-${daysBefore(89)}-to-${today()}.json`])
  const document = JSON.parse(await blobs[0]!.text()) as {
    repositories: number
    repositories_covered: string[]
    repository_list_synced_at: string
    scope: Record<string, string>
    period: { from: string; to: string }
    time_zone: string
    generated_at: string
    contains_names: boolean
    sections: Record<string, unknown>
  }
  expect(document.scope).toEqual({ ...reportOwner })
  expect(document.period).toEqual({ from: daysBefore(89), to: today() })
  expect(document.time_zone).toBe('UTC')
  expect(document.repositories_covered).toHaveLength(document.repositories)
  expect(document.repository_list_synced_at).toBe(acmeSync())
  expect(document.contains_names).toBe(false)
  expect(Object.keys(document.sections)).toEqual([
    'summary',
    'what_was_required',
    'how_it_developed',
    'what_was_not_met',
    'what_could_not_be_judged',
    'exemptions',
    'releases',
    'deployments',
    'rules_that_ran',
  ])
  expect(document.sections.how_it_developed).toHaveLength(
    fixtureCompliance(ownerQuery()).days.length,
  )
  const stretches = (document.sections.what_was_not_met as ViolationReport)
    .violations
  expect(stretches.length).toBeGreaterThan(0)
  expect(stretches.every(({ outcome }) => outcome !== undefined)).toBe(true)
  const deployments = document.sections.deployments as DeploymentsReport
  expect(deployments.entries.length).toBeGreaterThan(0)
  expect(deployments.entries.every((entry) => !('sender' in entry))).toBe(true)
  const text = JSON.stringify(document)
  for (const name of exemptionNames()) {
    expect(text).not.toContain(JSON.stringify(name).slice(1, -1))
  }
})

// @verifies REQ-0079.
test('leads from a statement to the page that chooses its repositories, keeping the period', async () => {
  const { root } = await open(
    '/statement?org=acme&mine=0&from=2026-10-01&to=2026-10-31',
  )
  const link = root.querySelector<HTMLAnchorElement>('#other-scope')!
  expect(link.getAttribute('href')).toBe(
    '/statement?from=2026-10-01&to=2026-10-31',
  )
})

const acme = overview.repositories.filter(
  (entry) => inScope(entry, { org: 'acme' }) && !entry.archived,
)

const acmeSync = () =>
  acme
    .flatMap(({ heartbeat_completed_at: at }) => at ?? [])
    .toSorted()
    .at(-1)

// @verifies REQ-0079.
test('writes the days of a default period into the address, so that a copied link keeps them', async () => {
  const { root, fetch } = await open('/statement?org=acme&mine=0#rules')
  const entries = window.history.length
  await settled(root)
  expect(
    Object.fromEntries(new URLSearchParams(window.location.search)),
  ).toEqual({ org: 'acme', mine: '0', from: daysBefore(89), to: today() })
  expect(window.location.hash).toBe('#rules')
  expect(window.history.length).toBe(entries)
  expect(reads(fetch, '/v1/reports/compliance')).toHaveLength(1)
  expect(reads(fetch, '/v1/repositories/overview')).toHaveLength(1)
})

// @verifies REQ-0079.
test('counts the repositories without history at the start and the end of the period', async () => {
  const data = fixtureCompliance(ownerQuery())
  const { root } = await open('/statement?org=acme&mine=0')
  await settled(root)
  const stated = data.days.filter(
    (day) => day.states && day.without_history < data.repositories,
  )
  expect(stated[0]!.without_history).toBeGreaterThan(0)
  expect(tableIn(root, '#summary').rows[4]!.cells).toEqual([
    'No history yet',
    `${stated[0]!.without_history}`,
    `${stated.at(-1)!.without_history}`,
  ])
  document.body.replaceChildren()
  const known = await open('/statement?org=acme&mine=0', {
    '/v1/reports/compliance': withStates(
      { in_order: 1, to_fix: 1 },
      { in_order: 2, to_fix: 0 },
    ),
  })
  await settled(known.root)
  expect(tableIn(known.root, '#summary').rows).toHaveLength(4)
})

// @verifies REQ-0079.
test('lists the repositories it covers in a fold and says when their list was synced', async () => {
  const { root } = await open('/statement?org=acme&mine=0')
  await settled(root)
  const fold = root.querySelector<HTMLDetailsElement>('#covered')!
  expect(fold.open).toBe(false)
  expect(textOf(fold.querySelector('summary'))).toBe('Repositories covered')
  expect(fold.querySelectorAll('li')).toHaveLength(acme.length)
  const note = root.querySelector('#archived-note')!
  expect(textOf(note)).toContain('The repository list was synced')
  expect(textOf(note)).not.toContain('or later')
  expect(
    note.querySelector<HTMLElement & { value: string }>('pb-time')!.value,
  ).toBe(acmeSync())
})

const synced = (name: string, at: string | null): RepositoryOverviewEntry => ({
  ...overview.repositories[0]!,
  repository: name,
  heartbeat_completed_at: at,
})

// @verifies REQ-0079.
test('names the oldest sync of several organizations and those without one', () => {
  expect(
    syncOf([
      synced('github.com/a/x', '2026-12-20T10:00:00Z'),
      synced('github.com/a/y', '2026-12-20T09:00:00Z'),
      synced('github.com/b/x', '2026-12-19T10:00:00Z'),
      synced('github.com/c/x', null),
    ]),
  ).toEqual({ at: '2026-12-19T10:00:00Z', organizations: 3, unknown: 1 })
})

// @verifies REQ-0079.
test('names the Rule Sets most often not met only for a period that reaches today', async () => {
  const { root } = await open('/statement?org=acme&mine=0')
  await settled(root)
  const [first] = unmetItems(acme).toSorted(
    (left, right) => right.value - left.value,
  )
  const line = root.querySelector('#most-not-met')!
  expect(textOf(line)).toMatch(/^Most often not met today: /u)
  expect(textOf(line.querySelectorAll('a')[1])).toBe(
    `${first!.value} repositories`,
  )
  expect(line.querySelector('a')!.hash).toBe('#not-met')
  document.body.replaceChildren()
  const past = await open(
    `/statement?org=acme&mine=0&from=${daysBefore(30)}&to=${daysBefore(1)}`,
  )
  await settled(past.root)
  expect(past.root.querySelector('#most-not-met')).toBeNull()
})

// @verifies REQ-0079.
test('states the days of each stretch, how many ended after which median and who has several', async () => {
  const other = 'github.com/acme/widget'
  const report: ViolationReport = {
    repositories: 2,
    recorded_since: daysBefore(200),
    violations: [
      stretch(9, `${daysBefore(1)}T00:00:00Z`),
      stretch(5, `${daysBefore(1)}T00:00:00Z`),
      { ...stretch(80, `${daysBefore(1)}T00:00:00Z`), history_start: true },
      stretch(20, null),
      { ...stretch(1, `${daysBefore(1)}T09:00:00Z`), repository: other },
    ],
  }
  const { root } = await open('/statement?org=acme&mine=0', {
    '/v1/reports/violations': report,
  })
  await settled(root)
  expect(tableIn(root, '#not-met').rows.map(({ cells }) => cells[5])).toEqual([
    '79',
    '20',
    '8',
    '4',
    '<1',
  ])
  expect(textOf(root.querySelector('#stretch-days'))).toBe(
    '4 ended; the 3 with a recorded start took a median of 4 days. Several stretches: acme/return-navigation 4.',
  )
})

// @verifies REQ-0079.
test('offers the classes of the organization and narrows the statement to the chosen one', async () => {
  const { root } = await open('/statement?org=acme&mine=0')
  await settled(root)
  const choice = () =>
    root.querySelector<HTMLSelectElement>('select[name="class"]')!
  await vi.waitFor(() => expect(choice()).not.toBeNull())
  const critical = [...choice().options].find((option) =>
    option.label.startsWith('critical'),
  )!
  choice().value = critical.value
  choice().dispatchEvent(new Event('change'))
  await vi.waitFor(() =>
    expect(textOf(root.querySelector('#verdict'))).toContain(
      'in acme of the class critical',
    ),
  )
  expect(new URLSearchParams(window.location.search).get('class')).toBe(
    critical.value,
  )
  expect(choice().value).toBe(critical.value)
})

// @verifies REQ-0019, REQ-0033, REQ-0046, REQ-0077.
/** The export link of a view: its own, or the one in the heading row of a block. */
const exportHref = (view: Element) =>
  view.shadowRoot!.querySelector('a.export')?.getAttribute('href') ??
  view.shadowRoot!.querySelector<Widget>(
    '#history pb-widget, pb-widget#history',
  )?.link?.href

test.each([
  [
    '/overview?org=acme&mine=0',
    'pb-overview',
    '/statement?org=acme&mine=0',
    'Statement for a period',
  ],
  [
    '/evidence?org=acme&mine=0',
    'pb-history',
    '/statement?org=acme&mine=0',
    'Statement for a period',
  ],
  [
    '/evidence?tab=releases&org=acme&mine=0',
    'pb-releases',
    '/statement?org=acme&mine=0',
    'Statement for a period',
  ],
  [
    '/evidence?tab=deployments&org=acme&mine=0',
    'pb-deployments',
    '/statement?org=acme&mine=0',
    'Statement for a period',
  ],
  ['/evidence', 'pb-history', '/statement', 'Statement for a period'],
  [
    '/repositories/acme/return-navigation',
    'pb-repository',
    `/statement?${new URLSearchParams({ repository })}`,
    'Statement for a period',
  ],
  [
    '/policies/acme',
    'pb-policies',
    '/statement?org=acme&mine=0',
    'Statement for a period',
  ],
])(
  'offers the statement for the scope of %s',
  async (path, tag, target, label) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const fixture = respond(url)!
        return Response.json(fixture.body, { status: fixture.status })
      }),
    )
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    window.history.replaceState(null, '', path)
    const app = new CockpitApp()
    document.body.append(app)
    await app.updateComplete
    const view = app.shadowRoot!.querySelector(tag)!
    await vi.waitFor(() => expect(exportHref(view)).toBeDefined())
    const link = new URL(exportHref(view)!, location.origin)
    const expected = new URL(target, location.origin)
    expect(link.pathname).toBe(expected.pathname)
    expect(link.searchParams.size).toBe(expected.searchParams.size)
    for (const [key, value] of expected.searchParams) {
      expect(link.searchParams.get(key)).toBe(value)
    }
    expect(
      view.shadowRoot!.querySelector('a.export')?.textContent ??
        view.shadowRoot!.querySelector<Widget>(
          '#history pb-widget, pb-widget#history',
        )?.link?.label,
    ).toBe(label)
  },
)

// @verifies REQ-0063.
test('scrolls to the section that the fragment of a former report address names', async () => {
  const scrolled: Element[] = []
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this)
  }
  try {
    await open('/reports/violations?all=true')
    expect(window.location.pathname + window.location.hash).toBe(
      '/statement#not-met',
    )
    await vi.waitFor(() =>
      expect(scrolled.map((element) => element.id)).toContain('not-met'),
    )
  } finally {
    Element.prototype.scrollIntoView = original
  }
})
