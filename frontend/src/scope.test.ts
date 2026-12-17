// @verifies REQ-0062.
import { afterEach, expect, test, vi } from 'vitest'
import { fixtureTargets, respond } from '../../tools/preview/fixtures.mjs'
import type { RepositoryOverview, RepositoryOverviewEntry } from './api/client'
import { ScopeSwitch } from './components/pb-scope-switch'
import type { DataTable } from './components/pb-data-table'
import type { RepositoryMap } from './components/pb-repository-map'
import { chooseScope, currentScope, inScope } from './scope'
import { DashboardView } from './views/dashboard'
import { RepositoriesView } from './views/repositories'

const overview = respond(fixtureTargets.repositoryOverview)!
  .body as RepositoryOverview
const permissions = overview.repositories.map(
  (entry) => entry.viewer_permission,
)
const mine = overview.repositories.filter((entry) => inScope(entry, 'mine'))

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function serve() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const answer = respond(url)
      return answer
        ? Response.json(answer.body)
        : new Response('', { status: 404 })
    }),
  )
}

test('the fixtures hold every level and no stored access', () => {
  for (const level of ['pull', 'triage', 'push', 'maintain', 'admin', null]) {
    expect(permissions).toContain(level)
  }
})

test('mine keeps push, maintain and admin and drops the rest', () => {
  const kept = (permission: RepositoryOverviewEntry['viewer_permission']) =>
    inScope(
      permission === undefined ? {} : { viewer_permission: permission },
      'mine',
    )
  expect(
    (['push', 'maintain', 'admin'] as const).map((level) => kept(level)),
  ).toEqual([true, true, true])
  expect(
    ([undefined, null, 'pull', 'triage'] as const).map((level) => kept(level)),
  ).toEqual([false, false, false, false])
  expect(inScope({ viewer_permission: null }, 'all')).toBe(true)
  expect(mine.length).toBeGreaterThan(0)
  expect(mine.length).toBeLessThan(overview.repositories.length)
})

test('the choice is one plain key and its absence means all', () => {
  expect(currentScope()).toBe('all')
  chooseScope('mine')
  expect(localStorage.length).toBe(1)
  expect(localStorage.getItem(localStorage.key(0)!)).toBe('mine')
  expect(currentScope()).toBe('mine')
  chooseScope('all')
  expect(localStorage.length).toBe(0)
})

test('unavailable storage degrades to all without an error', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  expect(currentScope()).toBe('all')
  expect(() => chooseScope('mine')).not.toThrow()
  expect(currentScope()).toBe('mine')
})

test('the switch states its rule and follows the shared choice', async () => {
  const element = new ScopeSwitch()
  document.body.append(element)
  await element.updateComplete
  const root = element.shadowRoot!
  const buttons = [...root.querySelectorAll('button')]
  expect(buttons.map((button) => button.textContent)).toEqual([
    'All repositories',
    'My repositories',
  ])
  const group = root.querySelector('[role=group]')!
  expect(root.getElementById('scope-rule')!.textContent).toContain(
    'at least push',
  )
  expect(group.getAttribute('aria-describedby')).toBe('scope-rule')
  expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual([
    'true',
    'false',
  ])
  buttons[1]!.click()
  await element.updateComplete
  expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual([
    'false',
    'true',
  ])
  expect(localStorage.length).toBe(1)
})

async function mountList() {
  serve()
  const view = new RepositoriesView()
  view.search = '?archived=true&archived=false'
  document.body.append(view)
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('pb-data-table')).toBeTruthy(),
  )
  const table = () =>
    view.shadowRoot!.querySelector<DataTable>('pb-data-table')!
  const count = () => table().shadowRoot!.querySelectorAll('tbody tr').length
  return { view, count }
}

test('the list narrows to my repositories and widens again', async () => {
  const { view, count } = await mountList()
  const all = count()
  expect(all).toBeGreaterThan(mine.length)
  chooseScope('mine')
  await vi.waitFor(() => expect(count()).toBeLessThan(all))
  const keptNames = overview.repositories.filter(
    (entry) => !entry.archived && inScope(entry, 'mine'),
  ).length
  expect(count()).toBe(keptNames)
  chooseScope('all')
  await vi.waitFor(() => expect(count()).toBe(all))
  expect(view.isConnected).toBe(true)
})

test('mine without a match shows the empty state with a way back', async () => {
  serve()
  const body = {
    ...overview,
    repositories: overview.repositories.map((entry) => ({
      ...entry,
      viewer_permission:
        entry.viewer_permission === 'admin' ? 'triage' : 'pull',
      viewer_administers: false,
    })),
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(body)),
  )
  chooseScope('mine')
  const view = new RepositoriesView()
  document.body.append(view)
  const empty = () =>
    view.shadowRoot!.querySelector(
      'pb-empty-state[heading="No repositories of yours"]',
    )
  await vi.waitFor(() => expect(empty()).toBeTruthy())
  expect(empty()!.getAttribute('message')).toContain('at least push')
  empty()!.querySelector('button')!.click()
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('pb-data-table')).toBeTruthy(),
  )
  expect(currentScope()).toBe('all')
})

test('the dashboard map narrows with the scope and the request carries no choice', async () => {
  chooseScope('mine')
  serve()
  const view = new DashboardView()
  document.body.append(view)
  const map = () =>
    view.shadowRoot!.querySelector<RepositoryMap>('pb-repository-map')
  await vi.waitFor(() => expect(map()).toBeTruthy())
  const shown = new Set(map()!.repositories.map((entry) => entry.repository))
  for (const entry of map()!.repositories) {
    expect(inScope(entry, 'mine')).toBe(true)
  }
  expect(shown.size).toBeLessThan(
    overview.repositories.filter((e) => e.monitoring !== 'ignored').length,
  )
  const fetch = vi.mocked(globalThis.fetch)
  for (const [url] of fetch.mock.calls) {
    expect(String(url)).not.toMatch(/mine|scope/u)
  }
})
