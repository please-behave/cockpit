import { afterEach, expect, test, vi } from 'vitest'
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
import { controlStyles } from '../styles/controls'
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

function groups(root: ShadowRoot) {
  return [...root.querySelectorAll('details')]
}

function labels(root: ShadowRoot) {
  return groups(root).map(
    (group) => group.querySelector('summary > .strong')?.textContent,
  )
}

function ruleNames(group: HTMLDetailsElement) {
  return (group.querySelector<DataTable>('pb-data-table')?.rows ?? []).map(
    (row) =>
      row.key &&
      new URL(row.key, window.location.origin).searchParams.get('id'),
  )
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
test('refreshes the registry and compliance together while preserving order and expanded rule batches', async () => {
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
  const group = groups(root)[0]!
  expect(group.open).toBe(true)
  expect(ruleNames(group)).toHaveLength(20)
  group.querySelector('button.more')!.dispatchEvent(new Event('click'))
  await view.updateComplete
  const order = members.map((rule) => rule.id)
  expect(ruleNames(group)).toEqual(order)
  const table = group.querySelector<DataTable>('pb-data-table')!
  const refresh = app
    .shadowRoot!.querySelector('pb-app-shell')!
    .shadowRoot!.querySelector('pb-refresh-status')!
    .shadowRoot!.querySelector('button')!

  description = 'Updated description'
  refresh.click()
  await vi.waitFor(() => expect(table.rows[0]!.cells[1]).toBe(description))
  expect(ruleNames(group)).toEqual(order)
  expect(groups(root)[0]).toBe(group)
  expect(group.open).toBe(true)
  expect(search.value).toBe('Check')

  description = 'Unconfirmed description'
  fail = true
  refresh.click()
  await vi.waitFor(() =>
    expect(root.textContent).toContain('Showing the last data received'),
  )
  expect(table.rows[0]!.cells[1]).toBe('Updated description')
  expect(ruleNames(group)).toEqual(order)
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
test('shows set facts and keeps same-name local rules in distinct collapsed groups', async () => {
  const { view, fetch } = mount()
  const root = await loaded(view)
  expect(labels(root)).toEqual([
    baselineLabel,
    releaseLabel,
    local[0]!.source,
    local[1]!.source,
  ])
  const [baselineGroup, releaseGroup, cli, gateway] = groups(root)
  expect(baselineGroup!.className).toBe('disclosure set')
  expect(baselineGroup!.querySelector('summary')?.textContent).toMatch(
    /· 2\.0\s+3 rules\s+2 repositories/u,
  )
  expect(releaseGroup!.querySelector('summary')?.textContent).toMatch(
    /1 rule\s+0 repositories/u,
  )
  expect(baselineGroup!.querySelector('summary pb-status-pill')).toHaveProperty(
    'status',
    'Repository not compliant',
  )
  expect(releaseGroup!.querySelector('summary pb-status-pill')).toBeNull()
  expect(ruleNames(baselineGroup!)).toEqual(['safety', 'shared-id'])
  expect(ruleNames(releaseGroup!)).toEqual(['shared-id'])
  for (const [index, group] of [cli, gateway].entries()) {
    expect(group!.className).toBe('disclosure local')
    expect(group!.open).toBe(false)
    group!.querySelector('summary')!.click()
    expect(group!.open).toBe(true)
    const table = group!.querySelector<DataTable>('pb-data-table')!
    await table.updateComplete
    const link = table.shadowRoot!.querySelector<HTMLAnchorElement>('tbody a')!
    expect(link.textContent).toBe(`Syntax · ${local[index]!.version}`)
    expect(new URL(link.href).searchParams.get('source')).toBe(
      local[index]!.source,
    )
  }
  const table = baselineGroup!.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  expect(
    [...table.shadowRoot!.querySelectorAll('thead th')].map((cell) => [
      cell.textContent,
      cell.getAttribute('part'),
    ]),
  ).toEqual([
    ['Rule', 'rule-name'],
    ['Description', 'rule-description'],
  ])
  expect(table.shadowRoot!.querySelector('[part="rule-owner"]')).toBeNull()
  const localTable = cli!.querySelector<DataTable>('pb-data-table')!
  expect(
    [...localTable.shadowRoot!.querySelectorAll('thead th')].map((cell) =>
      cell.getAttribute('part'),
    ),
  ).toEqual(['rule-name', 'rule-owner', 'rule-description'])
  expect(
    localTable.shadowRoot!.querySelector('[part="rule-owner"]:is(td)')
      ?.textContent,
  ).toBe(markup)
  expect(table.name).not.toBe(localTable.name)
  expect(root.querySelector('img, [onerror]')).toBeNull()
  expect(table.shadowRoot!.querySelector('img, [onerror]')).toBeNull()
  expect(
    fetch.mock.calls.some(
      ([path]) =>
        path ===
        '/v1/rule-sets/compliance?source=github.com%2Fteam%2Fcatalog%2Bmore&path=sets%2Fquality%26security&id=baseline-id',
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
  expect(labels(root)).toEqual([baselineLabel])
  expect(groups(root)[0]!.open).toBe(true)
  expect(ruleNames(groups(root)[0]!)).toEqual(['shared-id'])
  expect(bar.activeElement).toBe(search)

  view.search = '?q=needs-work&kind=review&scope=set'
  await view.updateComplete
  expect(labels(root)).toEqual([baselineLabel])
  expect(ruleNames(groups(root)[0]!)).toEqual(['shared-id'])

  view.search = '?q=needs-work&kind=review&scope=local'
  await view.updateComplete
  expect(root.querySelector('[role=status]')?.textContent).toBe(
    '0 matching groups',
  )

  view.search = '?q=SYNTAX+gateway&kind=review&kind=check&scope=local&scope=set'
  await view.updateComplete
  expect(labels(root)).toEqual([local[1]!.source])
  expect(groups(root)[0]!.open).toBe(true)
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
  expect(root.querySelectorAll('.set')).toHaveLength(20)
  expect(root.querySelectorAll('.local')).toHaveLength(20)
  root.querySelector<HTMLButtonElement>('#local-heading ~ button')!.click()
  await view.updateComplete
  expect(root.querySelectorAll('.local')).toHaveLength(40)
  await edit(view, filterRoot(root)!.querySelector('input')!, 'zebra')
  expect(labels(root)).toEqual([
    `Zebra set · ${laterSet.version}`,
    laterRule.source,
  ])
  expect(groups(root).every((group) => group.open)).toBe(true)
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

async function tableText(group: HTMLDetailsElement) {
  const table = group.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  return table.shadowRoot!.textContent.replace(/\s+/gu, ' ')
}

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
  expect(labels(root)).toEqual([baselineLabel, local[1]!.source])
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
  expect(labels(root)).toEqual([
    baselineLabel,
    releaseLabel,
    local[0]!.source,
    local[1]!.source,
  ])
  const [, releaseGroup, archivedGroup, currentGroup] = groups(root)
  expect(releaseGroup!.querySelector('summary pb-badge')?.textContent).toBe(
    'Archived',
  )
  expect(releaseGroup!.textContent).toContain(
    'No repository binds this Rule Set any more.',
  )
  expect(await tableText(archivedGroup!)).toContain('Archived')
  expect(await tableText(currentGroup!)).not.toContain('Archived')

  view.search = '?archived=true'
  await view.updateComplete
  expect(labels(root)).toEqual([releaseLabel, local[0]!.source])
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
  await vi.waitFor(() => expect(labels(root)).toEqual([baselineLabel]))
  const [group] = groups(root)
  const href = new URL(
    (
      group!.querySelector<DataTable>('pb-data-table')!.rows[0] as {
        key: string
      }
    ).key,
    window.location.origin,
  )
  expect(href.searchParams.get('id')).toBe('safety')
  expect(href.searchParams.get('version')).toBe('1.1')
  expect(await tableText(group!)).toContain(
    `Safety check (older) · 1.1 Not the newest version; the newest is ${check.version}.`,
  )
  const request = fetch.mock.calls
    .map(([path]) => new URL(path, window.location.origin))
    .find((url) => url.searchParams.has('q'))!
  expect(request.searchParams.get('include_archived')).toBe('true')

  await edit(view, filterRoot(root)!.querySelector('input')!, 'safety')
  await vi.waitFor(() =>
    expect(
      new URL(
        groups(root)[0]!.querySelector<DataTable>('pb-data-table')!.rows[0]!
          .key!,
        window.location.origin,
      ).searchParams.has('version'),
    ).toBe(false),
  )
})
