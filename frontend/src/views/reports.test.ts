// @verifies REQ-0020, REQ-0066, REQ-0052, REQ-0053, REQ-0054, REQ-0055, REQ-0056, REQ-0057, REQ-0058, REQ-0059, REQ-0060, REQ-0061.
import { afterEach, expect, test, vi } from 'vitest'
import {
  historyDaysAgo,
  invisibleOwner,
  reportFixtureCounts,
  reportOwner,
  reportRepository,
  reportRuleSet,
  reportTargets,
  reportedRule,
  respond,
} from '../../../tools/preview/fixtures.mjs'
import type {
  ComplianceReport,
  ExemptionReport,
  HookCoverageReport,
  HookFrictionReport,
  PointInTimeReport,
  RuleEffectivenessReport,
  ViolationReport,
} from '../api/client'
import { CockpitAppShell } from '../components/app-shell'
import { CockpitApp } from '../components/app'
import type { DataTable } from '../components/pb-data-table'
import { RankedBars } from '../components/pb-ranked-bars'
import { TimeSeries } from '../components/pb-time-series'
import { IntervalTimeline } from '../components/pb-interval-timeline'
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
    ['Rule effectiveness', '/reports/rule-effectiveness', true],
    ['Hook friction', '/reports/hook-friction', true],
    ['Hook coverage', '/reports/hook-coverage', true],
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

const plain = (value: string) => value.replaceAll('\u00a0', ' ')
const rankedLabels = (bars: RankedBars) =>
  bars.items.map((item) => plain(item.label))

test('ranks rules by failures, lists those that failed and never failed and offers the daily series of one', async () => {
  const { root } = await reportView(reportTargets.ruleEffectiveness)
  const data = body<RuleEffectivenessReport>(reportTargets.ruleEffectiveness)
  await vi.waitFor(() =>
    expect(root.querySelector('pb-ranked-bars')).not.toBeNull(),
  )
  const bars = await chart<RankedBars>(root, 'pb-ranked-bars')
  expect(bars.items.map((item) => item.value)).toEqual(
    data.failed.entries.map((entry) => entry.failures),
  )
  expect(rankedLabels(bars)[1]).toMatch(/^format-check · 1\.0 \(pre-commit\)$/u)
  expect(bars.items.find((item) => !item.href)?.label).toContain(
    data.failed.entries.find((entry) => !entry.rule.source)!.rule.id,
  )
  expect(root.querySelector('pb-time-series')).toBeNull()
  expect(text(root.querySelector('.statement.muted'))).toContain('Show days')

  const failed = await rowsOf(
    root.querySelector('pb-data-table[name="report-rules-failed"]'),
  )
  expect(failed).toHaveLength(data.failed.entries.length)
  const first = data.failed.entries[0]!
  expect(failed[0]!.slice(1, 5)).toEqual([
    first.execution_point,
    String(first.runs),
    String(first.failures),
    `${Math.round(first.failure_rate * 1000) / 10}%`,
  ])
  const dates = [
    ...root
      .querySelector<DataTable>('pb-data-table[name="report-rules-failed"]')!
      .shadowRoot!.querySelectorAll<HTMLElement & { value: string }>('pb-date'),
  ].map((date) => date.value)
  expect(dates[0]).toBe(first.last_failure)
  expect(failed.map((row) => row[0]).join()).toContain(markup)
  expect(root.querySelector('img')).toBeNull()
  expect(
    await rowsOf(
      root.querySelector('pb-data-table[name="report-rules-never-failed"]'),
    ),
  ).toHaveLength(data.never_failed.entries.length)

  const table = root.querySelector<DataTable>(
    'pb-data-table[name="report-rules-failed"]',
  )!
  const link = [...table.shadowRoot!.querySelectorAll('a')].find(
    (anchor) => anchor.textContent === 'Show days',
  )!
  const selected = new URLSearchParams(link.getAttribute('href')!.split('?')[1])
  expect(selected.get('rule_id')).toBe(first.rule.id)
  expect(selected.get('execution_point')).toBe(first.execution_point)
  expect(selected.get('owner')).toBe(reportOwner.owner)
  expect(selected.get('from')).toBe(
    new URLSearchParams(reportTargets.ruleEffectiveness.split('?')[1]).get(
      'from',
    ),
  )
})

test('draws the runs and failures per day of the rule selected in the address', async () => {
  const { root } = await reportView(reportTargets.ruleEffectivenessSelected)
  const data = body<RuleEffectivenessReport>(
    reportTargets.ruleEffectivenessSelected,
  )
  await vi.waitFor(() =>
    expect(root.querySelector('pb-time-series')).not.toBeNull(),
  )
  const series = await chart<TimeSeries>(root, 'pb-time-series')
  expect(plain(series.heading)).toBe(
    `How often did ${reportedRule.rule_id} · ${reportedRule.rule_version} (${reportedRule.execution_point}) run and fail per day?`,
  )
  expect(series.series.map((entry) => [entry.label, entry.values])).toEqual([
    ['Runs', data.series!.days.map((day) => day.runs)],
    ['Failures', data.series!.days.map((day) => day.failures)],
  ])
  expect(data.series!.days.some((day) => day.runs === 0)).toBe(true)
  const shown = await rowsOf(
    root.querySelector('pb-data-table[name="report-rules-failed"]'),
  )
  expect(shown.filter((row) => row[6] === 'Shown')).toHaveLength(1)
})

test('rejects a partial rule selection and states an empty report and the limits of a ranking', async () => {
  const partial = `${reportTargets.ruleEffectiveness}&rule_id=format-check`
  const { root } = await reportView(partial)
  await vi.waitFor(() =>
    expect(text(root.querySelector('[role="alert"]'))).toContain(
      'The ledger rejected',
    ),
  )
  document.body.replaceChildren()

  const empty = await reportView(reportTargets.ruleEffectivenessEmpty)
  await vi.waitFor(() =>
    expect(text(empty.root.querySelector('.statement'))).toContain(
      'You can see no repository',
    ),
  )
  expect(text(empty.root.querySelector('.entries'))).toContain(
    'No rule failed in this period.',
  )
  expect(empty.root.textContent).toContain('No rule ran in this period.')
  document.body.replaceChildren()

  const capped = await reportView(reportTargets.ruleEffectivenessCapped)
  const all = body<RuleEffectivenessReport>(
    reportTargets.ruleEffectivenessCapped,
  )
  await vi.waitFor(() =>
    expect(capped.root.querySelector('.limit')).not.toBeNull(),
  )
  expect(all.failed.entries).toHaveLength(100)
  expect(text(capped.root.querySelector('.limit'))).toBe(
    `The ledger ranks ${all.failed.total} rule versions with failures and returns the first 100. The chart shows the first 25. The table and the JSON export hold all returned entries.`,
  )
  expect(
    (await chart<RankedBars>(capped.root, 'pb-ranked-bars')).items,
  ).toHaveLength(25)
})

test('shows the runs per pushed commit with gaps, the rules that held commits up and the runs per execution point', async () => {
  const { root } = await reportView(reportTargets.hookFriction)
  const data = body<HookFrictionReport>(reportTargets.hookFriction)
  await vi.waitFor(() =>
    expect(root.querySelector('pb-time-series')).not.toBeNull(),
  )
  expect(text(root.querySelector('.statement'))).toContain(
    `${data.commits} commits were first pushed in this period.`,
  )
  const series = await chart<TimeSeries>(root, 'pb-time-series')
  expect(series.series).toHaveLength(1)
  const values = series.series[0]!.values
  expect(values).toHaveLength(data.days.length)
  expect(values.some((value) => value === null)).toBe(true)
  data.days.forEach((day, index) => {
    const withRuns = day.points.reduce(
      (sum, point) => sum + point.commits_with_runs,
      0,
    )
    expect(values[index] === null).toBe(withRuns === 0)
  })
  expect(
    values.filter((value) => value !== null).every((value) => value! >= 1),
  ).toBe(true)

  const bars = await chart<RankedBars>(root, 'pb-ranked-bars')
  expect(bars.items.map((item) => item.value)).toEqual(
    data.rules.entries.map((entry) => entry.runs_not_passed),
  )
  expect(rankedLabels(bars).join()).toContain(markup)
  const points = await rowsOf(
    root.querySelector('pb-data-table[name="report-friction-points"]'),
  )
  expect(points.map((row) => row[0])).toEqual(
    data.points.map((point) => point.execution_point),
  )
  expect(points[0]!.slice(1, 6)).toEqual([
    String(data.points[0]!.commits_with_runs),
    String(data.points[0]!.commits_with_repeats),
    `${Math.round(data.points[0]!.repeat_share * 1000) / 10}%`,
    String(data.points[0]!.runs),
    String(data.points[0]!.runs_not_passed),
  ])
  expect(root.querySelector('.limit')).toBeNull()
  document.body.replaceChildren()

  const empty = await reportView(reportTargets.hookFrictionEmpty)
  await vi.waitFor(() =>
    expect(text(empty.root.querySelector('section'))).toContain(
      'No commit was first pushed in this period',
    ),
  )
  expect(empty.root.querySelector('pb-time-series')).toBeNull()
  document.body.replaceChildren()

  const capped = await reportView(reportTargets.hookFrictionCapped)
  await vi.waitFor(() =>
    expect(capped.root.querySelector('.limit')).not.toBeNull(),
  )
  expect(text(capped.root.querySelector('.limit'))).toContain(
    'The chart shows the first 25.',
  )
})

test('shows the share of checked commits with linked runs without ever calling a gap a bypass', async () => {
  const { root } = await reportView(reportTargets.hookCoverage)
  const data = body<HookCoverageReport>(reportTargets.hookCoverage)
  await vi.waitFor(() =>
    expect(root.querySelector('pb-time-series')).not.toBeNull(),
  )
  expect(text(root.querySelector('.statement'))).toMatch(
    new RegExp(
      `^${data.covered} of ${data.commits} commits first checked in this period have linked local runs \\(\\d+(\\.\\d)?%\\)\\.$`,
      'u',
    ),
  )
  const series = await chart<TimeSeries>(root, 'pb-time-series')
  expect(series.series[0]!.values).toEqual(
    data.days.map((day) =>
      day.share === null ? null : Math.round(day.share * 1000) / 10,
    ),
  )
  expect(series.series[0]!.values).toContain(null)

  const bars = await chart<RankedBars>(root, 'pb-ranked-bars')
  const lowest = data.by_repository.entries[0]!
  expect(bars.items[0]!.label).toBe(lowest.repository)
  expect(bars.items[0]!.value).toBe(Math.round((1 - lowest.share) * 1000) / 10)
  const rows = await rowsOf(
    root.querySelector('pb-data-table[name="report-coverage-senders"]'),
  )
  expect(rows).toHaveLength(data.by_sender.entries.length)
  expect(rows.map((row) => row[2])).toContain('None named')
  expect(rows.map((row) => row[2]).join()).toContain(markup)
  expect(root.querySelector('img')).toBeNull()
  const causes = [...root.querySelectorAll('.entries li')].map((item) =>
    text(item),
  )
  expect(causes).toHaveLength(5)
  expect(causes[3]).toContain('squash or merge commit')
  expect(root.textContent).not.toMatch(/bypass/iu)
  document.body.replaceChildren()

  const empty = await reportView(reportTargets.hookCoverageEmpty)
  await vi.waitFor(() =>
    expect(text(empty.root.querySelector('.statement'))).toContain(
      'No commit was first checked in this period',
    ),
  )
  expect(empty.root.querySelector('pb-time-series')).toBeNull()
  expect(empty.root.querySelectorAll('.entries li')).toHaveLength(5)
  document.body.replaceChildren()

  const capped = await reportView(reportTargets.hookCoverageCapped)
  await vi.waitFor(() =>
    expect(capped.root.querySelector('.limit')).not.toBeNull(),
  )
  const notes = [...capped.root.querySelectorAll('.limit')].map((note) =>
    text(note),
  )
  expect(notes[0]).toContain('The chart shows the first 25.')
  expect(notes[1]).toMatch(/returns the first 100\./u)
})

test('exports the rule selection and the rules and repositories that the new reports name', () => {
  const now = new Date('2026-12-17T12:00:00Z')
  const query = new URL(
    reportTargets.ruleEffectivenessSelected,
    'http://preview.invalid',
  ).searchParams
  const data = body<RuleEffectivenessReport>(
    reportTargets.ruleEffectivenessSelected,
  )
  const exported = reportExport(
    'Rule effectiveness',
    { report: 'rule-effectiveness', data },
    query,
    now,
  )
  expect(exported.scope).toEqual(reportOwner)
  expect(exported.selection).toEqual(reportedRule)
  expect(exported.references.rules.map((rule) => rule.id)).toContain(
    'format-check',
  )
  expect(exported.references.rules).toHaveLength(
    new Set(exported.references.rules.map((rule) => JSON.stringify(rule))).size,
  )
  expect(exported.data).toBe(data)

  const coverage = body<HookCoverageReport>(reportTargets.hookCoverage)
  const coverageQuery = new URL(
    reportTargets.hookCoverage,
    'http://preview.invalid',
  ).searchParams
  const coverageExport = reportExport(
    'Hook coverage',
    { report: 'hook-coverage', data: coverage },
    coverageQuery,
    now,
  )
  expect(coverageExport.selection).toBeUndefined()
  expect(coverageExport.references.repositories).toEqual(
    [
      ...new Set(coverage.by_sender.entries.map((entry) => entry.repository)),
    ].sort(),
  )
  const friction = body<HookFrictionReport>(reportTargets.hookFriction)
  const frictionExport = reportExport(
    'Hook friction',
    { report: 'hook-friction', data: friction },
    coverageQuery,
    now,
  )
  expect(frictionExport.references.rules).toHaveLength(
    new Set(friction.rules.entries.map((entry) => JSON.stringify(entry.rule)))
      .size,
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

test('prints the report without navigation, toolbar, footer, form and buttons, and every chart table in full', () => {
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
  for (const component of [TimeSeries, RankedBars, IntervalTimeline]) {
    const rules = styles(component.styles)
    expect(rules).toMatch(/\.print-only \{\s*display: none;\s*\}/u)
    expect(rules).toMatch(
      /@media print \{\s*summary, \.sampled, \.screen-only \{\s*display: none;\s*\}\s*\.print-only \{\s*display: block;\s*\}\s*details::details-content \{\s*content-visibility: visible;\s*\}/u,
    )
  }
})

test('shows on a report page when the server read the data and refreshes it past the cache on demand', async () => {
  const fetch = vi.fn(async (target: string, init?: RequestInit) => {
    const result = respond(target)!
    const fresh = new Headers(init?.headers).get('Cache-Control') === 'no-cache'
    return Response.json(result.body, {
      status: result.status,
      headers: { Age: fresh ? '0' : '600' },
    })
  })
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', reportTargets.exemptions)
  const app = new CockpitApp()
  document.body.append(app)
  const status = () =>
    app.shadowRoot
      ?.querySelector<CockpitAppShell>('pb-app-shell')
      ?.shadowRoot?.querySelector('pb-refresh-status')?.shadowRoot
  await vi.waitFor(() =>
    expect(text(status()?.querySelector('time'))).toBe(
      'Updated 10 minutes ago',
    ),
  )
  expect(status()!.querySelector('select')).toBeNull()

  status()!.querySelector('button')!.click()
  await vi.waitFor(() =>
    expect(text(status()?.querySelector('time'))).toBe(
      'Updated a few seconds ago',
    ),
  )
  const fresh = fetch.mock.calls
    .filter(([, init]) => new Headers(init?.headers).has('Cache-Control'))
    .map(([target]) => new URL(target, 'http://cockpit.test').pathname)
  expect(fresh.sort()).toEqual([
    '/v1/reports/exemptions',
    '/v1/repositories/overview',
  ])
})
