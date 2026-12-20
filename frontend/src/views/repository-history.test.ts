// @verifies REQ-0042, REQ-0070, REQ-0071, REQ-0072.
import { afterEach, expect, test, vi } from 'vitest'
import {
  historyDays,
  historyRepository,
  respond,
  youngHistoryRepository,
} from '../../../tools/preview/fixtures.mjs'
import type {
  ComplianceReport,
  PointInTimeReport,
  ViolationReport,
} from '../api/client'
import { CockpitApp } from '../components/app'
import type { AsOf } from '../components/pb-as-of'
import type { DataTable } from '../components/pb-data-table'
import type { IntervalTimeline } from '../components/pb-interval-timeline'
import type { PeriodControl } from '../components/pb-period-control'
import { periods } from '../period'
import { todayUtc } from './calendar-period'
import { runPath } from './evidence-address'
import type { RepositoryView } from './repository'
import { repositoryPath } from './router'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Fail = (target: string) => boolean

async function open(path: string, fail: Fail = () => false) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const fetch = vi.fn(async (target: string) => {
    if (fail(target)) {
      return Response.json({ error: 'ledger_unavailable' }, { status: 503 })
    }
    const fixture = respond(target)!
    return Response.json(fixture.body, { status: fixture.status })
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const view = () =>
    app.shadowRoot!.querySelector<RepositoryView>('pb-repository')!
  await vi.waitFor(() =>
    expect(view().shadowRoot!.querySelector('#verdict')).not.toBeNull(),
  )
  return { app, view, fetch }
}

const text = (element: Element | ShadowRoot | null | undefined) =>
  element?.textContent?.replace(/\s+/gu, ' ').trim() ?? ''

async function timeline(root: ShadowRoot) {
  await vi.waitFor(() =>
    expect(root.querySelector('pb-interval-timeline')).not.toBeNull(),
  )
  return root.querySelector<IntervalTimeline>('pb-interval-timeline')!
}

function readOf<T>(
  fetch: ReturnType<typeof vi.fn>,
  report: string,
): { query: URLSearchParams; body: T } {
  const target = fetch.mock.calls
    .map(([called]) => String(called))
    .findLast((called) => called.startsWith(`/v1/reports/${report}?`))!
  return {
    query: new URL(target, 'http://preview.invalid').searchParams,
    body: respond(target)!.body as T,
  }
}

const page = repositoryPath(historyRepository)

test('draws checking, each requirement and monitoring of the period from three reads', async () => {
  const { view, fetch } = await open(page)
  const root = view().shadowRoot!
  const chart = await timeline(root)
  const violations = readOf<ViolationReport>(fetch, 'violations')
  const compliance = readOf<ComplianceReport>(fetch, 'compliance')
  expect(violations.query.get('outcomes')).toBe('all')
  expect(violations.query.get('repository')).toBe(historyRepository)
  expect(compliance.query.get('to')).toBe(todayUtc())
  expect(chart.end).toBe(todayUtc())

  const labels = chart.rows.map((row) => row.label)
  const sets = [
    ...new Set(violations.body.violations.map((entry) => entry.set.id)),
  ]
  expect(labels[0]).toBe('Checking')
  expect(labels.at(-1)).toBe('Monitoring')
  expect(labels.slice(1, -1).toSorted()).toEqual(sets.toSorted())

  const checking = chart.rows[0]!.intervals
  expect(checking.length).toBeGreaterThan(0)
  expect(checking.at(-1)!.end).toBeUndefined()
  checking.slice(1).forEach((entry, index) => {
    expect(entry.state).not.toBe(checking[index]!.state)
  })
  expect(
    chart.rows.slice(1, -1).flatMap((row) => row.intervals.map((i) => i.state)),
  ).toEqual(
    expect.arrayContaining([
      'Met',
      'Waived',
      'Not passed in full',
      'Version too old',
      'Not adopted',
      'No CI run',
    ]),
  )
  expect(text(root.querySelector('#history'))).toContain(
    `History starts ${compliance.body.recorded_since}`.slice(0, 15),
  )
})

test('marks intervals that may have begun earlier and requirements no longer required', async () => {
  const { view, fetch } = await open(`${page}?period=400`)
  const chart = await timeline(view().shadowRoot!)
  const { body } = readOf<ViolationReport>(fetch, 'violations')
  const earlier = body.violations.filter((entry) => entry.history_start)
  const ended = body.violations.filter(
    (entry) => entry.next_outcome === 'not_required',
  )
  expect(earlier.length).toBeGreaterThan(0)
  expect(ended.length).toBeGreaterThan(0)
  const intervals = chart.rows.flatMap((row) =>
    row.intervals.map((interval) => ({ row: row.label, ...interval })),
  )
  expect(
    intervals.filter((interval) => interval.startNote === 'or earlier'),
  ).toHaveLength(earlier.length)
  expect(
    intervals
      .filter((interval) => interval.endNote === 'no longer required')
      .map((interval) => interval.row),
  ).toEqual(ended.map((entry) => entry.set.id))
  const monitoring = chart.rows.at(-1)!.intervals.map((i) => i.state)
  expect(monitoring).toEqual(['Lenient', 'Ignored'])
})

test.each(periods)(
  'reads %i days ending today and keeps the rest of the page',
  async (period) => {
    const { view, fetch, app } = await open(page)
    const first = view()
    const control =
      first.shadowRoot!.querySelector<PeriodControl>('pb-period-control')!
    await control.updateComplete
    const button = [
      ...control
        .shadowRoot!.querySelector('pb-option-group')!
        .shadowRoot!.querySelectorAll('button'),
    ].find((candidate) => candidate.textContent === `${period} days`)!
    button.click()
    await app.updateComplete
    await vi.waitFor(() =>
      expect(
        readOf<ComplianceReport>(fetch, 'compliance').query.get('from'),
      ).toBe(
        new Date(Date.parse(todayUtc()) - (period - 1) * 86_400_000)
          .toISOString()
          .slice(0, 10),
      ),
    )
    expect(view()).toBe(first)
    expect(new URLSearchParams(window.location.search).get('period')).toBe(
      period === 30 ? null : String(period),
    )
    await vi.waitFor(() =>
      expect(button.getAttribute('aria-pressed')).toBe('true'),
    )
  },
)

test('lists the current outcomes of a history younger than a week', async () => {
  const { view, fetch } = await open(repositoryPath(youngHistoryRepository))
  const root = view().shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('#history ul.current')).not.toBeNull(),
  )
  expect(root.querySelector('pb-interval-timeline')).toBeNull()
  const { body } = readOf<ViolationReport>(fetch, 'violations')
  const items = [...root.querySelectorAll('#history ul.current li')].map(text)
  expect(items[0]).toMatch(/^Checking: /u)
  expect(items).toHaveLength(
    1 + body.violations.filter((entry) => entry.end === null).length,
  )
  expect(text(root.querySelector('#history'))).toContain('The timeline appears')
})

test('shows a failed history read in the section and reads it again on retry', async () => {
  let failing = true
  const { view } = await open(
    page,
    (target) => failing && target.startsWith('/v1/reports/violations'),
  )
  const root = view().shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('#history pb-error-state')).not.toBeNull(),
  )
  expect(root.querySelector('#requirements')).not.toBeNull()
  failing = false
  root
    .querySelector('#history pb-error-state')!
    .dispatchEvent(new CustomEvent('retry'))
  await timeline(root)
  expect(root.querySelector('#history pb-error-state')).toBeNull()
})

test('moves the monitoring changes into History', async () => {
  const { view } = await open(page)
  const root = view().shadowRoot!
  expect(root.querySelector('#history #monitoring-history h3')).not.toBeNull()
})

test('shows a past day: bar, verdict, policies, Rule Sets, monitoring and the marked day', async () => {
  const day = historyDays.recorded
  const { view } = await open(`${page}?on=${day}`)
  const root = view().shadowRoot!
  const report = respond(
    `/v1/reports/point-in-time?${new URLSearchParams({ repository: historyRepository, date: day })}`,
  )!.body as PointInTimeReport

  const bar = root.querySelector<AsOf>('pb-as-of')!
  await bar.updateComplete
  expect(bar.day).toBe(day)
  expect(bar.shadowRoot!.querySelector('a')!.getAttribute('href')).toBe(page)

  expect(text(root.querySelector('#verdict'))).toMatch(
    new RegExp(`^On that day: .*; ${report.sets.length} requirements: `, 'u'),
  )
  expect(text(root.querySelector('#facts'))).toBe(
    `Monitoring: Lenient: ${report.monitoring!.note}`,
  )
  expect(text(root.querySelector('.verdict'))).toContain(
    'The version in use on that day is not recorded.',
  )
  expect(report.check).toBeNull()
  expect(text(root.querySelector('#requirements .deciding-run'))).toBe(
    'No CI run had been recorded by the end of that day.',
  )
  expect(text(root.querySelector('.classification'))).toContain(
    `version ${report.policies[0]!.version}`,
  )
  const table = root.querySelector<DataTable>(
    'pb-data-table[name="repository-day-requirements"]',
  )!
  expect(table.rows).toHaveLength(report.sets.length)
  expect(text(root.querySelector('#today-only'))).toBe(
    'Checks and delivery are shown for today only.',
  )
  expect(root.querySelector('#checks, #delivery')).toBeNull()
  expect(root.querySelector('.edit, pb-badge')).toBeNull()
  const chart = await timeline(root)
  expect(chart.marked).toBe(day)
  expect(chart.start <= day).toBe(true)
})

test('names the CI run in force at the end of a past day, linked to its run and commit', async () => {
  const day = historyDays.withRun
  const report = respond(
    `/v1/reports/point-in-time?${new URLSearchParams({ repository: historyRepository, date: day })}`,
  )!.body as PointInTimeReport
  const check = report.check!
  expect(check.received_at.slice(0, 10) < day).toBe(true)
  const { view } = await open(`${page}?on=${day}`)
  const root = view().shadowRoot!
  const run = root.querySelector('#requirements .deciding-run')!
  // The time and the commit render in their own shadow roots.
  expect(text(run)).toBe(
    'The CI run in force at the end of that day: of commit .',
  )
  const time = run.querySelector<HTMLElement & { href: string; value: string }>(
    'pb-time',
  )!
  expect([time.href, time.value]).toEqual([
    runPath(check.id),
    check.received_at,
  ])
  const commit = run.querySelector<
    HTMLElement & { commit: string; repository: string }
  >('pb-commit-link')!
  expect([commit.repository, commit.commit]).toEqual([
    historyRepository,
    check.commit,
  ])
})

test('says when a past day recorded no outcome for a Rule Set', async () => {
  const day = new Date(Date.parse(todayUtc()) - 115 * 86_400_000)
    .toISOString()
    .slice(0, 10)
  const { view } = await open(`${page}?on=${day}`)
  const root = view().shadowRoot!
  expect(text(root.querySelector('#verdict'))).toContain(
    '1 not recorded for this day',
  )
  const table = root.querySelector<DataTable>(
    'pb-data-table[name="repository-day-requirements"]',
  )!
  await table.updateComplete
  expect(text(table.shadowRoot)).toContain('Not recorded for this day')
})

test('says that the history starts later on a day before it', async () => {
  const { view } = await open(`${page}?on=${historyDays.beforeHistory}`)
  const root = view().shadowRoot!
  expect(text(root.querySelector('#verdict'))).toBe(
    'The history of this repository starts later.',
  )
  expect(root.querySelector('#requirements')).toBeNull()
  expect(root.querySelector('#history')).not.toBeNull()
})

test('writes a valid past day into the address and rejects one outside the history', async () => {
  const { view } = await open(page)
  const root = view().shadowRoot!
  await timeline(root)
  const form = root.querySelector<HTMLFormElement>('form.as-of-form')!
  const field = form.querySelector<HTMLInputElement>('input[name="on"]')!
  field.value = '2000-01-01'
  form.requestSubmit()
  await view().updateComplete
  expect(text(root.querySelector('#day-problem'))).toBe(
    'Choose a day from the start of the history to yesterday.',
  )
  expect(field.getAttribute('aria-invalid')).toBe('true')

  field.value = historyDays.recorded
  form.requestSubmit()
  await vi.waitFor(() =>
    expect(new URLSearchParams(window.location.search).get('on')).toBe(
      historyDays.recorded,
    ),
  )
})
