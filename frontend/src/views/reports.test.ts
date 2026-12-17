// @verifies REQ-0052, REQ-0053, REQ-0054, REQ-0055, REQ-0056, REQ-0057, REQ-0058.
import { afterEach, expect, test, vi } from 'vitest'
import {
  historyDaysAgo,
  invisibleOwner,
  reportFixtureCounts,
  reportOwner,
  reportRepository,
  reportRuleSet,
  reportTargets,
  respond,
} from '../../../tools/preview/fixtures.mjs'
import type {
  ComplianceReport,
  ExemptionReport,
  PointInTimeReport,
  ViolationReport,
} from '../api/client'
import { CockpitAppShell } from '../components/app-shell'
import { CockpitApp } from '../components/app'
import type { DataTable } from '../components/pb-data-table'
import type { RankedBars } from '../components/pb-ranked-bars'
import type { TimeSeries } from '../components/pb-time-series'
import type { IntervalTimeline } from '../components/pb-interval-timeline'
import { reportExport } from './report-export'
import {
  parseReportRequest,
  periodProblem,
  reportQuery,
  todayUtc,
} from './report-request'
import { ReportView } from './report'
import type { ReportsView } from './reports'

const markup = '<img src=x onerror=alert(1)>'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function apiPath(page: string) {
  return page.replace(/^\/reports\//u, '/v1/reports/')
}

function body<T>(page: string): T {
  return respond(apiPath(page))!.body as T
}

async function open(path: string) {
  const fetch = vi.fn(async (target: string) => {
    const result = respond(target)!
    return Response.json(result.body, { status: result.status })
  })
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  return { app, fetch }
}

async function reportView(path: string) {
  const { app, fetch } = await open(path)
  const view = app.shadowRoot!.querySelector<ReportView>('pb-report')!
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('form')).not.toBeNull(),
  )
  return { app, view, root: view.shadowRoot!, fetch }
}

const text = (node: Element | null | undefined) =>
  node?.textContent?.replace(/\s+/gu, ' ').trim() ?? ''

function facts(root: ShadowRoot) {
  return Object.fromEntries(
    [...root.querySelectorAll('.summary dt')].map((term) => [
      text(term),
      text(term.nextElementSibling),
    ]),
  )
}

async function rowsOf(table: DataTable | null) {
  await table!.updateComplete
  return [...table!.shadowRoot!.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => text(cell)),
  )
}

async function chart<
  T extends HTMLElement & { updateComplete: Promise<boolean> },
>(root: ShadowRoot, selector: string) {
  const element = root.querySelector<T>(selector)!
  await element.updateComplete
  return element
}

test('opens the catalog from the Reports navigation segment with a link and question per report', async () => {
  const { app } = await open('/reports')
  const shell = app.shadowRoot!.querySelector<CockpitAppShell>('pb-app-shell')!
  await shell.updateComplete
  const tab = shell.shadowRoot!.querySelector('pb-nav-tab[href="/reports"]')!
  expect((tab as HTMLElement & { active: boolean }).active).toBe(true)
  const view = app.shadowRoot!.querySelector<ReportsView>('pb-reports')!
  await view.updateComplete
  const entries = [...view.shadowRoot!.querySelectorAll('li')].map((item) => [
    text(item.querySelector('a')),
    item.querySelector('a')?.getAttribute('href'),
    text(item.querySelector('p')).endsWith('?'),
  ])
  expect(entries).toEqual([
    ['Compliance over time', '/reports/compliance', true],
    ['Violation duration', '/reports/violations', true],
    ['Exemptions', '/reports/exemptions', true],
    ['Point in time', '/reports/point-in-time', true],
  ])
})

test('names exactly one complete scope and rejects periods the ledger would refuse', () => {
  const today = '2026-12-17'
  const now = new Date(`${today}T15:00:00Z`)
  const owner = new URLSearchParams(reportOwner)
  expect(parseReportRequest(`?${owner}`, now)).toEqual({
    scope: { kind: 'owner', ...reportOwner },
    period: { from: '2026-09-19', to: today },
    valid: false,
  })
  owner.set('from', '2026-12-01')
  owner.set('to', today)
  expect(parseReportRequest(`?${owner}`, now).valid).toBe(true)
  expect(
    reportQuery(parseReportRequest(`?${owner}`, now).scope!, {
      from: '2026-12-01',
      to: today,
    }).toString(),
  ).toBe(owner.toString())
  owner.set('repository', reportRepository)
  expect(parseReportRequest(`?${owner}`, now)).toMatchObject({
    scope: undefined,
    valid: false,
  })
  const partial = new URLSearchParams({
    rule_set_source: reportRuleSet.source,
    rule_set_path: reportRuleSet.path,
  })
  expect(parseReportRequest(`?${partial}`, now).scope).toBeUndefined()

  expect(
    periodProblem({ from: '2026-12-01', to: today }, today),
  ).toBeUndefined()
  expect(
    periodProblem({ from: '2026-12-01', to: '2026-12-18' }, today)?.field,
  ).toBe('to')
  expect(
    periodProblem({ from: '2026-12-10', to: '2026-12-01' }, today)?.field,
  ).toBe('from')
  expect(periodProblem({ from: '2026-02-30', to: today }, today)?.field).toBe(
    'from',
  )
  expect(
    periodProblem({ from: '2025-11-13', to: today }, today),
  ).toBeUndefined()
  expect(periodProblem({ from: '2025-11-12', to: today }, today)?.message).toBe(
    'The period can have at most 400 days.',
  )
})

test('validates the form before contacting the cockpit and writes a valid request into the address', async () => {
  const { root, fetch } = await reportView('/reports/violations')
  expect(text(root.querySelector('p.muted:not(.question)'))).toBe(
    'Choose a scope and a period, then show the report.',
  )
  expect(fetch.mock.calls.map(([target]) => target)).toEqual([
    '/v1/repositories/overview?include_archived=true',
  ])

  const scope = root.querySelector<HTMLSelectElement>('select[name="scope"]')!
  scope.value = 'repository'
  scope.dispatchEvent(new Event('change'))
  await (root.host as ReportView).updateComplete
  const form = root.querySelector('form')!
  form.requestSubmit()
  await (root.host as ReportView).updateComplete
  expect(text(root.querySelector('[role="alert"]'))).toBe('Enter a repository.')
  const repository = root.querySelector<HTMLInputElement>(
    'input[name="repository"]',
  )!
  expect(repository.getAttribute('aria-invalid')).toBe('true')
  await vi.waitFor(() => expect(root.activeElement).toBe(repository))
  expect(
    [...root.querySelectorAll('#report-repositories option')].map((option) =>
      option.getAttribute('value'),
    ),
  ).toContain(reportRepository)

  repository.value = reportRepository
  const to = root.querySelector<HTMLInputElement>('input[name="to"]')!
  to.value = '2999-01-01'
  form.requestSubmit()
  await (root.host as ReportView).updateComplete
  expect(text(root.querySelector('[role="alert"]'))).toBe(
    'The period cannot end after today.',
  )
  expect(fetch).toHaveBeenCalledTimes(1)

  const end = todayUtc()
  const start =
    root.querySelector<HTMLInputElement>('input[name="from"]')!.value
  expect((Date.parse(end) - Date.parse(start)) / 86_400_000 + 1).toBe(90)
  to.value = end
  root.querySelector<HTMLInputElement>('input[name="from"]')!.value = start
  form.requestSubmit()
  await vi.waitFor(() =>
    expect(window.location.pathname + window.location.search).toBe(
      `/reports/violations?${new URLSearchParams({ repository: reportRepository, from: start, to: end })}`,
    ),
  )
  await vi.waitFor(() =>
    expect(fetch.mock.calls.map(([target]) => target)).toContain(
      `/v1/reports/violations?${new URLSearchParams({ repository: reportRepository, from: start, to: end })}`,
    ),
  )
})

test('shows the compliance over time with the outcome and status series, the owner ranking and the days without history', async () => {
  const { root } = await reportView(reportTargets.compliance)
  const data = body<ComplianceReport>(reportTargets.compliance)
  await vi.waitFor(() =>
    expect(root.querySelector('pb-time-series')).not.toBeNull(),
  )
  expect(facts(root).Visible).toBe(
    `${reportFixtureCounts.acmeRepositories} repositories in scope`,
  )
  expect(facts(root).Scope).toBe(
    `Owner ${reportOwner.host}/${reportOwner.owner}`,
  )

  const [outcomes, statuses] = [
    ...root.querySelectorAll<TimeSeries>('pb-time-series'),
  ]
  expect(outcomes!.stacked).toBe(true)
  expect(outcomes!.series.map((entry) => entry.label)).toEqual([
    'Met',
    'Waived',
    'No evidence',
    'Outdated',
    'Missing',
    'Failing',
  ])
  expect(
    outcomes!.series.find((entry) => entry.key === 'failing')!.values,
  ).toEqual(data.days.map((day) => day.outcomes.failing))
  const withoutHistory = statuses!.series.find(
    (entry) => entry.label === 'No history',
  )!
  expect(withoutHistory.values).toEqual(
    data.days.map((day) => day.without_history),
  )
  for (const [index, day] of data.days.entries()) {
    const total = statuses!.series.reduce(
      (sum, entry) => sum + (entry.values[index] ?? 0),
      0,
    )
    expect(total, day.date).toBe(data.repositories)
  }

  const empty = data.days.filter(
    (day) => day.without_history === data.repositories,
  )
  const statement = text(root.querySelector('.history'))
  expect(statement).toContain('No repository in scope has history from')
  expect(statement).toContain(`(${empty.length} days of the period)`)
  expect(empty.at(-1)!.date).toBe(data.days.at(-(historyDaysAgo + 2))!.date)
  expect(statement).toContain('some repositories have no history yet')

  const ranking = await chart<RankedBars>(root, 'pb-ranked-bars')
  expect(ranking.items).toEqual(
    data.owners.map((owner) =>
      expect.objectContaining({
        label: `${owner.host}/${owner.owner}`,
        value: owner.days.at(-1)!.outcomes.failing,
        href: `/organizations/policies?${new URLSearchParams({ platform: owner.platform, host: owner.host, owner: owner.owner })}`,
      }),
    ),
  )
  const table = ranking.shadowRoot!.querySelector<DataTable>('pb-data-table')
  expect(await rowsOf(table)).toHaveLength(data.owners.length)
})

test('marks a period before the history and states an empty scope the viewer cannot see', async () => {
  const before = await reportView(reportTargets.complianceBeforeHistory)
  await vi.waitFor(() =>
    expect(before.root.querySelector('.history')).not.toBeNull(),
  )
  expect(text(before.root.querySelector('.history'))).toBe(
    'The history of the repositories in scope begins after this period: every day is without history.',
  )
  document.body.replaceChildren()

  const invisible = await reportView(reportTargets.complianceInvisible)
  await vi.waitFor(() =>
    expect(invisible.root.querySelector('.summary')).not.toBeNull(),
  )
  expect(facts(invisible.root).Visible).toBe('0 repositories in scope')
  expect(text(invisible.root.querySelector('.statement'))).toBe(
    'You can see no repository in this scope, so the report is empty.',
  )
  expect(invisible.root.querySelector('.history')).toBeNull()
  expect(
    [...invisible.root.querySelectorAll('select[name="owner"] option')].map(
      (option) => option.textContent,
    ),
  ).not.toContain(`${invisibleOwner.host}/${invisibleOwner.owner}`)
})

test('lists violations by duration with open ones, the history start and the limits of timeline and table', async () => {
  const { root } = await reportView(reportTargets.violations)
  const data = body<ViolationReport>(reportTargets.violations)
  await vi.waitFor(() =>
    expect(
      root.querySelector('pb-data-table[name="report-violations"]'),
    ).not.toBeNull(),
  )
  const rows = await rowsOf(
    root.querySelector('pb-data-table[name="report-violations"]'),
  )
  const now = Date.now()
  const length = ({ start, end }: { start: string; end: string | null }) =>
    (end === null ? now : Date.parse(end)) - Date.parse(start)
  const sorted = [...data.violations].sort(
    (left, right) => length(right) - length(left),
  )
  expect(rows.map(([repository, set]) => [repository, set])).toEqual(
    sorted.map((violation) => [violation.repository, violation.set.id]),
  )
  const openCount = sorted.filter((violation) => violation.end === null).length
  expect(rows.filter((row) => row[3] === 'Open')).toHaveLength(openCount)
  const fromHistory = sorted.findIndex((violation) => violation.history_start)
  expect(rows[fromHistory]![2]).toMatch(/or earlier$/u)
  expect(rows.map((row) => row[4])).toContain('4 hours')
  expect(root.querySelector('.limit')).toBeNull()
  const timeline = await chart<IntervalTimeline>(root, 'pb-interval-timeline')
  expect(timeline.rows.map((row) => row.label)).toEqual([
    ...new Set(sorted.map((violation) => violation.repository)),
  ])
  document.body.replaceChildren()

  const capped = await reportView(reportTargets.violationsCapped)
  const all = body<ViolationReport>(reportTargets.violationsCapped)
  await vi.waitFor(() =>
    expect(capped.root.querySelector('.limit')).not.toBeNull(),
  )
  const repositories = new Set(
    all.violations.map((violation) => violation.repository),
  ).size
  expect(text(capped.root.querySelector('.limit'))).toBe(
    `The timeline shows 25 repositories of ${repositories} repositories. The table shows 200 of ${all.violations.length} violations. The JSON export holds all of them.`,
  )
  expect(
    await rowsOf(
      capped.root.querySelector('pb-data-table[name="report-violations"]'),
    ),
  ).toHaveLength(200)
  expect(
    (await chart<IntervalTimeline>(capped.root, 'pb-interval-timeline')).rows,
  ).toHaveLength(25)
})

test('lists exemptions with escaped notes, reasons and names and a waived interval without a stored waiver', async () => {
  const { root } = await reportView(reportTargets.exemptions)
  const data = body<ExemptionReport>(reportTargets.exemptions)
  await vi.waitFor(() =>
    expect(
      root.querySelector('pb-data-table[name="report-exemptions"]'),
    ).not.toBeNull(),
  )
  const table = root.querySelector<DataTable>(
    'pb-data-table[name="report-exemptions"]',
  )!
  const rows = await rowsOf(table)
  expect(rows.map(([repository, kind]) => [repository, kind])).toEqual(
    data.exemptions.map((exemption) => [
      exemption.repository,
      { lenient: 'Lenient', ignored: 'Ignored', waived: 'Waived' }[
        exemption.kind
      ],
    ]),
  )
  const ignored = data.exemptions.findIndex(
    (exemption) => exemption.kind === 'ignored',
  )
  expect(rows[ignored]!.slice(5)).toEqual([
    `Retired in favour of another service ${markup}`,
    `Grace ${markup}`,
  ])
  expect(rows[ignored]![2]).toBe('All')
  expect(table.shadowRoot!.querySelector('img')).toBeNull()
  const unstored = data.exemptions.findIndex(
    (exemption) => exemption.kind === 'waived' && exemption.waiver === null,
  )
  expect(rows[unstored]![5]).toBe('No waiver stored')
  const timeline = await chart<IntervalTimeline>(root, 'pb-interval-timeline')
  expect(
    timeline.rows.flatMap((row) =>
      row.intervals.map((interval) => interval.state),
    ),
  ).toEqual(expect.arrayContaining(['Lenient', 'Ignored', 'Waived']))
})

test('states what applied to a repository at the end of a day, a day before its history and an invisible repository', async () => {
  const { root } = await reportView(reportTargets.pointInTime)
  const data = body<PointInTimeReport>(reportTargets.pointInTime)
  await vi.waitFor(() =>
    expect(root.querySelector('.statement')).not.toBeNull(),
  )
  const statement = text(root.querySelector('.statement'))
  expect(statement).toContain(
    `${reportRepository} was Overdue at step 2 with a Fail check, under full monitoring.`,
  )
  expect(statement).toContain(
    `${data.sets.length} Rule Sets were required: 1 Met, 1 Waived, 1 Failing, 1 Not recorded.`,
  )
  const sets = await rowsOf(
    root.querySelector('pb-data-table[name="report-point-sets"]'),
  )
  expect(sets.map((row) => row[0])).toEqual(
    data.sets.map((entry) => entry.set.id),
  )
  expect(sets.map((row) => row.at(-1))).toEqual([
    'Met',
    'Waived',
    'Failing',
    'Not recorded',
  ])
  const policies = await rowsOf(
    root.querySelector('pb-data-table[name="report-point-policies"]'),
  )
  expect(policies[0]![2]).toBe(`services, class ${markup}`)
  document.body.replaceChildren()

  const before = await reportView(reportTargets.pointInTimeBeforeHistory)
  await vi.waitFor(() =>
    expect(before.root.querySelector('.statement')).not.toBeNull(),
  )
  expect(text(before.root.querySelector('.statement'))).toMatch(
    new RegExp(
      `^The history of ${reportRepository} had not begun by the end of `,
      'u',
    ),
  )
  document.body.replaceChildren()

  const unknown = `/reports/point-in-time?${new URLSearchParams({ repository: 'github.com/else/where', date: todayUtc() })}`
  const invisible = await reportView(unknown)
  await vi.waitFor(() =>
    expect(invisible.root.querySelector('.statement')).not.toBeNull(),
  )
  expect(text(invisible.root.querySelector('.statement'))).toBe(
    'No repository named github.com/else/where is visible to you.',
  )
})

test('exports the complete ledger answer with scope, period, generation time, visible count and references', async () => {
  const data = body<ExemptionReport>(reportTargets.exemptions)
  const query = new URL(reportTargets.exemptions, 'http://preview.invalid')
    .searchParams
  const now = new Date('2026-12-17T12:00:00Z')
  const exported = reportExport(
    'Exemptions',
    { report: 'exemptions', data },
    query,
    now,
  )
  expect(exported).toEqual({
    report: 'exemptions',
    title: 'Exemptions',
    scope: reportOwner,
    period: { from: query.get('from'), to: query.get('to') },
    generated_at: '2026-12-17T12:00:00.000Z',
    repositories: data.repositories,
    references: expect.objectContaining({
      owners: [],
      repositories: [
        ...new Set(data.exemptions.map((exemption) => exemption.repository)),
      ].sort(),
    }),
    data,
  })
  expect(exported.references.rule_sets).toEqual(
    expect.arrayContaining(
      data.exemptions.flatMap((exemption) =>
        exemption.kind === 'waived' ? [exemption.set] : [],
      ),
    ),
  )
  expect(exported.references.actors).toHaveLength(2)
  expect(exported.references.actors).toEqual(
    expect.arrayContaining([
      { id: '1001', name: 'Ada Lovelace' },
      { id: '1002', name: `Grace ${markup}` },
    ]),
  )
  expect(exported.references.policies).toHaveLength(1)

  const point = body<PointInTimeReport>(reportTargets.pointInTime)
  const pointQuery = new URL(
    reportTargets.pointInTime,
    'http://preview.invalid',
  ).searchParams
  const pointExport = reportExport(
    'Point in time',
    { report: 'point-in-time', data: point },
    pointQuery,
    now,
  )
  expect(pointExport.scope).toEqual({ repository: reportRepository })
  expect(pointExport.period).toEqual({ date: pointQuery.get('date') })
  expect(pointExport.references.repositories).toEqual([reportRepository])
  expect(pointExport.references.rule_sets).toEqual(
    point.sets.map((entry) => entry.set),
  )

  const { root } = await reportView(reportTargets.compliance)
  await vi.waitFor(() => expect(root.querySelector('.actions')).not.toBeNull())
  const saved: Blob[] = []
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: vi.fn((blob: Blob) => {
        saved.push(blob)
        return 'blob:report'
      }),
      revokeObjectURL: vi.fn(),
    }),
  )
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toMatch(
        /^report-compliance-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.json$/u,
      )
    })
  const [exportButton, printButton] =
    root.querySelectorAll<HTMLButtonElement>('.actions button')
  exportButton!.click()
  expect(click).toHaveBeenCalledTimes(1)
  const file = JSON.parse(await saved[0]!.text())
  expect(file.data).toEqual(body(reportTargets.compliance))
  expect(file.references.owners).toEqual([reportOwner])

  const print = vi.spyOn(window, 'print').mockImplementation(() => {})
  printButton!.click()
  expect(print).toHaveBeenCalledTimes(1)
})

test('prints the report without navigation, toolbar, footer, form and buttons', () => {
  const styles = (sheet: unknown) =>
    [sheet]
      .flat(Number.POSITIVE_INFINITY)
      .map((part) => String((part as { cssText: string }).cssText))
      .join('\n')
  const view = styles(ReportView.styles)
  expect(view).toMatch(
    /@media print\s*\{\s*form, \.actions \{ display: none; \}/u,
  )
  const shell = styles(CockpitAppShell.styles)
  expect(shell).toMatch(
    /@media print\s*\{\s*header, \.toolbar, footer, \.back-to-top \{ display: none; \}/u,
  )
})
