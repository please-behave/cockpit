import { afterEach, expect, test, vi } from 'vitest'
import {
  fixtureTargets,
  reportOwner,
  respond,
} from '../../../tools/preview/fixtures.mjs'
import type {
  ComplianceReport,
  RepositoryOverview,
  StateChangesReport,
} from '../api/client'
import type { AsOf } from '../components/pb-as-of'
import type { DataTable } from '../components/pb-data-table'
import type { Presets } from '../components/pb-presets'
import { repositoryState, repositoryStateLabels } from '../repository-state'
import { currentDay } from '../time-zone'
import { RepositoriesDayView } from './repositories-day'
import { repositoriesOnDay, routeFor } from './router'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

const dayBefore = (days: number) =>
  new Date(Date.parse(currentDay()) - days * 86_400_000)
    .toISOString()
    .slice(0, 10)

async function mounted(address: string, changes?: StateChangesReport | null) {
  window.history.replaceState(null, '', address)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (target: string) => {
      if (
        target.startsWith('/v1/reports/state-changes') &&
        changes !== undefined
      ) {
        return changes === null
          ? new Response(null, { status: 500 })
          : Response.json(changes)
      }
      const answer = respond(target)!
      return Response.json(answer.body, { status: answer.status })
    }),
  )
  const route = routeFor(address)
  if (route.view !== 'repositories' || route.on === undefined) {
    throw new Error('not a past day')
  }
  const view = new RepositoriesDayView()
  view.search = route.search
  view.on = route.on
  document.body.append(view)
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector(
        'pb-data-table, pb-empty-state, pb-error-state, .older',
      ),
    ).not.toBeNull(),
  )
  const root = view.shadowRoot!
  return {
    root,
    table: () => root.querySelector<DataTable>('pb-data-table')!,
    counts: () =>
      Object.fromEntries(
        root
          .querySelector<Presets>('pb-presets')!
          .items.map(({ label, count }) => [label, count]),
      ),
  }
}

// @verifies REQ-0085. The numbers of the list are the numbers of the chart for the same day.
test.each([
  ['every repository', 'mine=0', { all: 'true' }],
  ['the own ones', 'mine=1', { mine: 'true' }],
  ['one organization', `mine=0&org=${reportOwner.owner}`, reportOwner],
])('counts %s as the chart does', async (_, scope, selection) => {
  for (const days of [1, 9, 30]) {
    const on = dayBefore(days)
    const { days: charted } = respond(
      `/v1/reports/compliance?${new URLSearchParams({ ...selection, from: on, to: on })}`,
    )!.body as ComplianceReport
    const states = charted[0]!.states!
    const { counts, table } = await mounted(`/repositories?on=${on}&${scope}`)
    expect(counts()).toMatchObject({
      [repositoryStateLabels['to-fix']]: states.to_fix,
      [repositoryStateLabels['in-order']]: states.in_order,
      [repositoryStateLabels['not-checked']]: states.not_checked,
      [repositoryStateLabels.exempt]: states.exempt,
    })
    expect(table().rows).toHaveLength(counts().All!)
    document.body.replaceChildren()
  }
})

// @verifies REQ-0085.
test('names the day, leads back to today and links each repository as of the day', async () => {
  const on = dayBefore(9)
  const { root, table, counts } = await mounted(
    `/repositories?s=to-fix&on=${on}&mine=0`,
  )
  const banner = root.querySelector<AsOf>('pb-as-of')!
  expect([banner.day, banner.today]).toEqual([on, '/repositories?s=to-fix'])
  expect(table().columns.map(({ label }) => label)).toEqual([
    'Repository',
    'State on that day',
    'State today',
  ])
  expect(table().rows).toHaveLength(counts()['To fix']!)
  await table().updateComplete
  const link = table().shadowRoot!.querySelector('tbody th a')!
  expect(
    new URL(link.getAttribute('href')!, location.origin).searchParams.get('on'),
  ).toBe(on)
  expect(root.querySelector('#archived')).not.toBeNull()
})

// @verifies REQ-0085. A state is never guessed: only a repository in a state whose changes are all named keeps it.
test('says which states are not known when the ledger does not name every change', async () => {
  const { repositories } = respond(fixtureTargets.repositoryOverview)!
    .body as RepositoryOverview
  const inOrder = repositories
    .filter((entry) => repositoryState(entry)?.state === 'in-order')
    .map(({ repository }) => repository)
  const [changed = '', begun = '', other = ''] = inOrder
  const { root, counts, table } = await mounted(
    `/repositories?on=${dayBefore(9)}&mine=0`,
    {
      repositories: repositories.length,
      total: 502,
      transitions: [
        { from: 'to_fix', to: 'in_order', repositories: 501 },
        { from: null, to: 'in_order', repositories: 1 },
      ],
      entries: [
        { repository: changed, from: 'to_fix', to: 'in_order' },
        { repository: begun, from: null, to: 'in_order' },
      ],
    },
  )
  const past = (repository: string) =>
    [table().rows.find(({ key }) => key === repository)!.filters!.s!].flat()[0]!
      .value
  expect([changed, begun, other].map(past)).toEqual([
    'to-fix',
    'none',
    'unknown',
  ])
  expect(counts()['Not known']).toBe(inOrder.length - 2)
  expect(root.querySelector('#unknown-states')?.textContent).toContain('502')
  const toFix = repositories.find(
    (entry) => repositoryState(entry)?.state === 'to-fix',
  )!
  expect(past(toFix.repository)).toBe('to-fix')
})

// @verifies REQ-0085.
test('keeps a failed read apart from an empty day', async () => {
  const failed = await mounted(`/repositories?on=${dayBefore(9)}&mine=0`, null)
  expect(failed.root.querySelector('pb-error-state')).not.toBeNull()
  document.body.replaceChildren()
  const older = await mounted(`/repositories?on=${dayBefore(500)}&mine=0`)
  expect(older.root.querySelector('.older')).not.toBeNull()
  expect(older.root.querySelector('pb-data-table')).toBeNull()
})

// @verifies REQ-0085.
test('addresses today as the list of today and ignores a day that has not ended', () => {
  expect(repositoriesOnDay(currentDay(), 'to-fix')).toBe(
    '/repositories?s=to-fix',
  )
  expect(repositoriesOnDay(dayBefore(1), 'to-fix')).toBe(
    `/repositories?s=to-fix&on=${dayBefore(1)}`,
  )
  for (const on of [currentDay(), dayBefore(-1), 'yesterday']) {
    expect(routeFor(`/repositories?on=${on}`)).not.toHaveProperty('on')
  }
})
