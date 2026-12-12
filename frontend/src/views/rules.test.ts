import { afterEach, expect, test, vi } from 'vitest'
import {
  fixtureTargets,
  respond,
  reviewTargets,
} from '../../../tools/preview/fixtures.mjs'
import {
  type RegisteredRule,
  type RegisteredRuleSet,
  type RuleSetCompliance,
  rulePageSize,
} from '../api/client'
import { CockpitApp } from '../components/app'
import type { FilterChange } from '../components/filter-state'
import type { DataTable } from '../components/pb-data-table'
import type { FilterBar } from '../components/pb-filter-bar'
import type { RuleSetChip } from '../components/pb-rule-set-chip'
import { controlStyles } from '../styles/controls'
import { ruleSetPath } from './router'
import { RulesView } from './rules'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

// @verifies REQ-0015, REQ-0026.
test('keeps control labels regular and inherits that weight for native control values', () => {
  expect(controlStyles.cssText).toMatch(/label\s*\{\s*font-weight: normal/u)
  expect(controlStyles.cssText).toMatch(
    /input, select, button, textarea\s*\{[^}]*font: inherit/u,
  )
})

const scan = { through: 1_795_334_400_123_456, registrations: 300 }
const source = 'github.com/team/catalog+more'
const markup = '<img src=x onerror=alert(1)>'
const setIdentity = {
  source,
  path: 'sets/quality&security',
  id: 'baseline-id',
  name: `Baseline ${markup}`,
  version: '2.0',
  member_count: 3,
  archived: false,
  scan,
}
const baseline = { ...setIdentity, description: markup }
const release = {
  ...setIdentity,
  id: 'release',
  name: 'Release',
  member_count: 1,
}
const baselineLabel = `${baseline.name} · 2.0`
const releaseLabel = 'Release · 2.0'
const review: RegisteredRule = {
  source,
  path: 'rules/review',
  id: 'shared-id',
  name: 'Shared review',
  version: '3.0',
  kind: 'review',
  archived: false,
  rule_sets: [baseline, release],
  owner: markup,
  description: markup,
  scan,
}
const check: RegisteredRule = {
  ...review,
  id: 'safety',
  name: 'Safety check',
  kind: 'check',
  rule_sets: [baseline],
}
const local: RegisteredRule[] = ['cli', 'gateway'].map((repo) => ({
  path: check.path,
  version: check.version,
  kind: check.kind,
  archived: false,
  scan: check.scan,
  source: `github.com/team/${repo}`,
  id: 'lint-id',
  name: 'Syntax',
  rule_sets: [],
  owner: markup,
}))
const rules = [check, review, ...local]

const success: RuleSetCompliance = {
  repository: 'github.com/team/approved',
  version: '2.0',
  complete: true,
  registered: true,
  non_passing_members: [],
}
const failure: RuleSetCompliance = {
  ...success,
  repository: 'github.com/team/needs-work',
  version: '1.0',
  complete: false,
  non_passing_members: [
    {
      source,
      path: review.path,
      id: review.id,
      version: review.version,
      status: 'WARN',
    },
  ],
}

function respondWithRegistry(url: URL): unknown {
  switch (url.pathname) {
    case '/v1/rules':
      return rules
    case '/v1/rule-sets':
      return [baseline, release]
    case '/v1/rule-sets/compliance':
      return url.searchParams.get('id') === baseline.id
        ? [success, failure, { ...failure, version: '2.0' }]
        : []
    default:
      throw new Error(`Unexpected request ${url.pathname}`)
  }
}

function mount(respond: (url: URL) => unknown = respondWithRegistry) {
  const fetch = vi.fn(async (path: string) => {
    const response = respond(new URL(path, window.location.origin))
    return response instanceof Response ? response : Response.json(response)
  })
  vi.stubGlobal('fetch', fetch)
  const view = new RulesView()
  view.addEventListener('filter-change', (event) => {
    view.search = (event as CustomEvent<FilterChange>).detail.search
  })
  document.body.append(view)
  return { view, fetch }
}

async function loaded(view: RulesView) {
  await vi.waitFor(() =>
    expect(filterRoot(view.shadowRoot!)?.querySelector('input')).toBeTruthy(),
  )
  return view.shadowRoot!
}

function rulesTable(root: ShadowRoot) {
  return root.querySelector<DataTable>('pb-data-table[name="registered-rules"]')
}

function setsTable(root: ShadowRoot) {
  return root.querySelector<DataTable>('pb-data-table[name="rule-sets"]')
}

function ids(root: ShadowRoot) {
  return (rulesTable(root)?.rows ?? []).map((row) =>
    new URL(row.key, window.location.origin).searchParams.get('id'),
  )
}

async function displayedRows(table: DataTable) {
  await table.updateComplete
  return [
    ...table.shadowRoot!.querySelectorAll<HTMLTableRowElement>('tbody tr'),
  ]
}

async function labels(root: ShadowRoot) {
  const table = setsTable(root)
  return table
    ? (await displayedRows(table)).map(
        (row) => row.querySelector('a')?.textContent,
      )
    : []
}

function filterRoot(root: ShadowRoot) {
  return root.querySelector<FilterBar>('pb-filter-bar')?.shadowRoot
}

async function edit(view: RulesView, input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input'))
  await vi.waitFor(() =>
    expect(new URLSearchParams(view.search).get('q') ?? '').toBe(value.trim()),
  )
  await view.updateComplete
}

// @verifies REQ-0020.
test('refreshes the registry and compliance together while preserving order and the full result', async () => {
  const members = Array.from({ length: 25 }, (_, index) => ({
    ...check,
    id: `rule-${index}`,
    name: `Check ${index}`,
    description: 'Initial description',
  }))
  let description = 'Initial description'
  let fail = false
  const fetch = vi.fn(async (path: string) => {
    switch (new URL(path, window.location.origin).pathname) {
      case '/v1/rules':
        return Response.json(members.map((rule) => ({ ...rule, description })))
      case '/v1/rule-sets':
        return Response.json([baseline])
      case '/v1/rule-sets/compliance':
        return fail
          ? Response.json({}, { status: 503 })
          : Response.json([success])
      default:
        throw new Error(`Unexpected request ${path}`)
    }
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', '/rules')
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const view = app.shadowRoot!.querySelector<RulesView>('pb-rules')!
  const root = await loaded(view)
  const search = filterRoot(root)!.querySelector('input')!
  await edit(view, search, 'Check')
  const order = members.map((rule) => rule.id)
  expect(ids(root)).toEqual(order)
  const table = rulesTable(root)!
  const refresh = app
    .shadowRoot!.querySelector('pb-app-shell')!
    .shadowRoot!.querySelector('pb-refresh-status')!
    .shadowRoot!.querySelector('button')!

  description = 'Updated description'
  refresh.click()
  await vi.waitFor(() => expect(table.rows[0]!.cells[3]).toBe(description))
  expect(ids(root)).toEqual(order)
  expect(rulesTable(root)).toBe(table)
  expect(search.value).toBe('Check')

  description = 'Unconfirmed description'
  fail = true
  refresh.click()
  await vi.waitFor(() =>
    expect(root.textContent).toContain('Showing the last data received'),
  )
  expect(table.rows[0]!.cells[3]).toBe('Updated description')
  expect(ids(root)).toEqual(order)
  const requests = fetch.mock.calls.map(([path]) => path)
  const registry = requests.filter((path) => !path.includes('&q='))
  expect(registry).toEqual([
    ...registry.slice(0, 3),
    ...registry.slice(0, 3),
    ...registry.slice(0, 3),
  ])
  expect(requests.filter((path) => path.endsWith('&q=check'))).toHaveLength(2)
})

// @verifies REQ-0004, REQ-0015, REQ-0025, REQ-0026.
test('shows adoption first and each registered rule once, including local rules', async () => {
  const { view, fetch } = mount()
  const root = await loaded(view)
  expect(
    [...root.querySelectorAll<DataTable>('pb-data-table')].map(
      (table) => table.label,
    ),
  ).toEqual(['Rule Sets', 'Rules'])
  expect(root.querySelector('details, button')).toBeNull()
  expect(await labels(root)).toEqual([baselineLabel, releaseLabel])
  const table = rulesTable(root)!
  const rows = await displayedRows(table)
  expect(ids(root)).toEqual(rules.map((rule) => rule.id))
  expect(rows[1]!.querySelector('pb-badge')?.textContent).toBe('review')
  expect(
    [...rows[1]!.querySelectorAll<RuleSetChip>('pb-rule-set-chip')].map(
      (chip) => chip.label,
    ),
  ).toEqual([baselineLabel, releaseLabel])
  for (const [index, rule] of local.entries()) {
    const row = rows[index + 2]!
    const link = row.querySelector<HTMLAnchorElement>('a')!
    expect(link.textContent).toBe(`Syntax · ${rule.version}`)
    expect(new URL(link.href).searchParams.get('source')).toBe(rule.source)
    expect(row.lastElementChild?.textContent).toBe('')
    expect(row.querySelector('td[part="rule-owner"]')?.textContent).toBe(markup)
  }
  expect(table.shadowRoot!.querySelector('img, [onerror]')).toBeNull()
  expect(
    setsTable(root)!.shadowRoot!.querySelector('img, [onerror]'),
  ).toBeNull()
  expect(fetch.mock.calls.map(([path]) => path)).toContain(
    '/v1/rule-sets/compliance?source=github.com%2Fteam%2Fcatalog%2Bmore&path=sets%2Fquality%26security&id=baseline-id',
  )
})

function adoptionResponse(path: string) {
  const url = new URL(path, window.location.origin)
  url.searchParams.set('preview', 'rules-adoption')
  return respond(url.pathname + url.search)!
}

// @verifies REQ-0026.
test('counts distinct using and meeting repositories from the preview fixture', async () => {
  const { view } = mount((url) => adoptionResponse(url.href).body)
  view.search = new URL(
    reviewTargets.rulesAdoption,
    window.location.origin,
  ).search
  const root = await loaded(view)
  const sets = adoptionResponse(
    `${fixtureTargets.ruleSets}?include_archived=true`,
  ).body as RegisteredRuleSet[]
  const expected = sets
    .map((set) => {
      const query = new URLSearchParams({
        source: set.source,
        path: set.path,
        id: set.id,
      })
      const entries = adoptionResponse(`/v1/rule-sets/compliance?${query}`)
        .body as RuleSetCompliance[]
      return {
        set,
        using: new Set(entries.map(({ repository }) => repository)).size,
        meeting: new Set(
          entries
            .filter(({ complete }) => complete)
            .map(({ repository }) => repository),
        ).size,
      }
    })
    .sort((a, b) => b.using - a.using || a.set.name.localeCompare(b.set.name))
  const rows = await displayedRows(setsTable(root)!)
  expect(
    rows.map((row) =>
      [...row.cells].slice(1, 4).map((cell) => Number(cell.textContent)),
    ),
  ).toEqual(
    expected.map(({ set, using, meeting }) => [
      using,
      meeting,
      set.member_count,
    ]),
  )
  expect(await labels(root)).toEqual(
    expected.map(({ set }) => `${set.name} · ${set.version}`),
  )
  expect(
    expected.some(({ using, meeting }) => using > meeting && meeting > 0),
  ).toBe(true)
  expect(expected.some(({ set, using }) => !set.archived && using === 0)).toBe(
    true,
  )
  expect(
    rows.some(
      (row) => row.querySelector('pb-badge')?.textContent === 'Archived',
    ),
  ).toBe(true)
})

// @verifies REQ-0026, REQ-0036.
test('ANDs search terms and different filter keys, and ORs values for one key', async () => {
  const { view, fetch } = mount()
  const root = await loaded(view)
  const bar = filterRoot(root)!
  const search = bar.querySelector('input')!
  expect(search.labels?.[0]?.textContent).toBe('Search and filter rules')
  expect(root.querySelector('select')).toBeNull()
  search.focus()
  await edit(view, search, ' bAsELine SHARED-ID ')
  expect(await labels(root)).toEqual([baselineLabel])
  expect(ids(root)).toEqual(['shared-id'])
  expect(bar.activeElement).toBe(search)

  view.search = '?q=needs-work&kind=review&scope=set'
  await view.updateComplete
  expect(await labels(root)).toEqual([baselineLabel])
  expect(ids(root)).toEqual(['shared-id'])

  view.search = '?q=needs-work&kind=review&scope=local'
  await view.updateComplete
  expect(root.querySelector('[role=status]')?.textContent).toBe(
    '0 matching Rule Sets, 0 matching rules',
  )

  view.search = '?q=SYNTAX+gateway&kind=review&kind=check&scope=local&scope=set'
  await view.updateComplete
  expect(await labels(root)).toEqual([])
  expect(ids(root)).toEqual([local[1]!.id])
  expect(fetch).toHaveBeenCalledTimes(4)
})

// @verifies REQ-0025, REQ-0026.
test('continues both registries independently and searches across page and render boundaries', async () => {
  const pageOneRules = Array.from({ length: rulePageSize }, (_, index) => ({
    ...local[0],
    source: `github.com/team/repository-${String(index).padStart(3, '0')}`,
    id: String(index),
    version: '1.0',
    name: `Audit ${index}`,
  }))
  const pageOneSets: RegisteredRuleSet[] = Array.from(
    { length: rulePageSize },
    (_, index) => ({
      ...release,
      id: `set-${index}`,
      name: `Set ${index}`,
      scan: { through: 1234, registrations: 101 },
    }),
  )
  const laterRule = { ...local[0], name: 'Zebra' }
  const laterSet = { ...release, name: 'Zebra set' }
  const { view, fetch } = mount((url) => {
    if (url.pathname.endsWith('/compliance')) {
      return []
    }
    const isRules = url.pathname === '/v1/rules'
    return url.searchParams.has('before')
      ? [isRules ? laterRule : laterSet]
      : isRules
        ? pageOneRules
        : pageOneSets
  })
  const root = await loaded(view)
  expect(setsTable(root)!.rows).toHaveLength(pageOneSets.length + 1)
  expect(rulesTable(root)!.rows).toHaveLength(pageOneRules.length + 1)
  await edit(view, filterRoot(root)!.querySelector('input')!, 'zebra')
  expect(await labels(root)).toEqual([`Zebra set · ${laterSet.version}`])
  expect(ids(root)).toEqual([laterRule.id])
  const calls = fetch.mock.calls.map(
    ([path]) => new URL(path, window.location.origin),
  )
  for (const [path, page] of [
    ['/v1/rules', pageOneRules],
    ['/v1/rule-sets', pageOneSets],
  ] as const) {
    const { source, path: rulePath, id, version, scan } = page.at(-1)!
    const cursor = calls
      .find((url) => url.pathname === path && url.searchParams.has('before'))!
      .searchParams.get('before')!
    expect(JSON.parse(cursor)).toEqual({
      source,
      path: rulePath,
      id,
      version,
      scan,
    })
  }
})

test('can retry after a ledger cursor is invalidated', async () => {
  const { view } = mount((url) =>
    url.pathname === '/v1/rules'
      ? Response.json({ code: 'invalid_query' }, { status: 400 })
      : [],
  )
  await vi.waitFor(() =>
    expect(
      view.shadowRoot?.querySelector('pb-error-state')?.getAttribute('heading'),
    ).toBe('Ledger unavailable'),
  )
  expect(
    view.shadowRoot?.querySelector('pb-error-state')?.hasAttribute('retryable'),
  ).toBe(true)
})

const archivedRelease: RegisteredRuleSet = { ...release, archived: true }
const archivedLocal: RegisteredRule = { ...local[0]!, archived: true }

// @verifies REQ-0026.
test('hides archived Rule Sets and rules by default and marks them once the archived filter is off', async () => {
  const { view, fetch } = mount((url) => {
    switch (url.pathname) {
      case '/v1/rules':
        return [check, review, archivedLocal, local[1]]
      case '/v1/rule-sets':
        return [baseline, archivedRelease]
      default:
        return []
    }
  })
  const root = await loaded(view)
  expect(await labels(root)).toEqual([baselineLabel])
  expect(ids(root)).toEqual([check.id, review.id, local[1]!.id])
  expect(root.textContent).not.toContain('Archived')
  expect(
    fetch.mock.calls.every(
      ([path]) =>
        !/\/v1\/rule(?:s|-sets)\?/u.test(path) ||
        path.includes('include_archived=true'),
    ),
  ).toBe(true)

  view.search = '?archived='
  await view.updateComplete
  expect(await labels(root)).toEqual([baselineLabel, releaseLabel])
  const [, archivedSetRow] = await displayedRows(setsTable(root)!)
  expect(archivedSetRow!.querySelector('pb-badge')?.textContent).toBe(
    'Archived',
  )
  expect(
    archivedSetRow!.querySelector('pb-tooltip[value-chip]'),
  ).toHaveProperty('description', 'No repository binds this Rule Set any more.')
  const [, , archivedRuleRow, currentRuleRow] = await displayedRows(
    rulesTable(root)!,
  )
  expect(archivedRuleRow!.textContent).toContain('Archived')
  expect(currentRuleRow!.textContent).not.toContain('Archived')

  view.search = '?archived=true'
  await view.updateComplete
  expect(await labels(root)).toEqual([releaseLabel])
  expect(ids(root)).toEqual([archivedLocal.id])
})

// @verifies REQ-0026.
test('finds a rule by a term only an older version contains and links that version', async () => {
  const found: RegisteredRule = {
    ...check,
    version: '1.1',
    latest_version: check.version,
    name: 'Safety check (older)',
    description: 'Rejects tabulator characters.',
  }
  const { view, fetch } = mount((url) => {
    if (url.pathname === '/v1/rules' && url.searchParams.has('q')) {
      return url.searchParams.get('q') === 'tabulator' ? [found] : []
    }
    return respondWithRegistry(url)
  })
  const root = await loaded(view)
  expect(fetch.mock.calls.some(([path]) => String(path).includes('&q='))).toBe(
    false,
  )
  await edit(view, filterRoot(root)!.querySelector('input')!, 'tabulator')
  await vi.waitFor(async () =>
    expect(await labels(root)).toEqual([baselineLabel]),
  )
  const [row] = await displayedRows(rulesTable(root)!)
  const href = new URL(row!.querySelector('a')!.href)
  expect(href.searchParams.get('id')).toBe('safety')
  expect(href.searchParams.get('version')).toBe('1.1')
  expect(row!.textContent?.replace(/\s+/gu, ' ')).toContain(
    `Safety check (older) · 1.1 Not the newest version. The newest is ${check.version}.`,
  )
  const request = fetch.mock.calls
    .map(([path]) => new URL(path, window.location.origin))
    .find((url) => url.searchParams.has('q'))!
  expect(request.searchParams.get('include_archived')).toBe('true')

  await edit(view, filterRoot(root)!.querySelector('input')!, 'safety')
  await vi.waitFor(() =>
    expect(
      new URL(
        rulesTable(root)!.rows[0]!.key,
        window.location.origin,
      ).searchParams.has('version'),
    ).toBe(false),
  )
})

// @verifies REQ-0026, REQ-0036.
test('adds the set chip from a cell and restores the filtered tables from the URL and history', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) =>
      Response.json(respondWithRegistry(new URL(path, window.location.origin))),
    ),
  )
  const app = new CockpitApp()
  window.history.replaceState(null, '', '/rules')
  document.body.append(app)
  await app.updateComplete
  const view = app.shadowRoot!.querySelector<RulesView>('pb-rules')!
  const root = await loaded(view)
  const [, row] = await displayedRows(rulesTable(root)!)
  row!
    .querySelector<HTMLButtonElement>(
      `[aria-label="Filter by set: ${releaseLabel}"]`,
    )!
    .click()
  const filtered = window.location.search
  expect(new URLSearchParams(filtered).get('set')).toBe(ruleSetPath(release))
  await vi.waitFor(() => expect(ids(root)).toEqual([review.id]))
  expect(await labels(root)).toEqual([releaseLabel])

  window.history.back()
  await vi.waitFor(() =>
    expect(ids(root)).toEqual(rules.map((rule) => rule.id)),
  )
  window.history.forward()
  await vi.waitFor(() => expect(ids(root)).toEqual([review.id]))

  app.remove()
  const reloaded = new CockpitApp()
  document.body.append(reloaded)
  await reloaded.updateComplete
  const reloadedRoot = await loaded(
    reloaded.shadowRoot!.querySelector<RulesView>('pb-rules')!,
  )
  expect(ids(reloadedRoot)).toEqual([review.id])
  expect(await labels(reloadedRoot)).toEqual([releaseLabel])
})
