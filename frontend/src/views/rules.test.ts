import { afterEach, expect, test, vi } from 'vitest'
import {
  fixtureTargets,
  respond,
  reviewTargets,
} from '../../../tools/preview/fixtures.mjs'
import type {
  PolicySummary,
  RegisteredRule,
  RegisteredRuleSet,
  RuleEffectivenessReport,
  RuleSetCompliance,
} from '../api/client'
import { CockpitApp } from '../components/app'
import type { FilterChange } from '../components/filter-state'
import type { DataTable } from '../components/pb-data-table'
import type { FilterBar } from '../components/pb-filter-bar'
import type { RuleSetChip } from '../components/pb-rule-set-chip'
import { controlStyles } from '../styles/controls'
import { ruleSetPath } from './router'
import { rulesVerdict } from './rule-set-adoption'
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
const baselineLabel = `${baseline.name}\u00a0·\u00a02.0`
const releaseLabel = 'Release\u00a0·\u00a02.0'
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
const setMembers = [check, review]

const rulePageSize = 100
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

/** The reads of the page besides the registry: no repository, no policy and no run. */
function pageRead(url: URL): unknown {
  switch (url.pathname) {
    case '/v1/repositories/overview':
      return {
        heartbeat: { completed_at: null, stale: false },
        repositories: [],
      }
    case '/v1/reports/rule-effectiveness':
      return {
        repositories: 0,
        failed: { total: 0, entries: [] },
        never_failed: { total: 0, entries: [] },
        series: null,
      }
    case '/v1/policy-bindings/summary':
      return { policies: [] }
    default:
      return undefined
  }
}

function respondWithRegistry(url: URL): unknown {
  const page = pageRead(url)
  if (page !== undefined) {
    return page
  }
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

function mount(answer: (url: URL) => unknown = respondWithRegistry) {
  const fetch = vi.fn(async (path: string) => {
    const url = new URL(path, window.location.origin)
    const response = pageRead(url) ?? answer(url)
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
        return Response.json(pageRead(new URL(path, window.location.origin)))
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
  const registry = requests.filter(
    (path) => path.startsWith('/v1/rule') && !path.includes('&q='),
  )
  expect(registry).toEqual([
    ...registry.slice(0, 3),
    ...registry.slice(0, 3),
    ...registry.slice(0, 3),
  ])
  expect(requests.filter((path) => path.endsWith('&q=check'))).toHaveLength(2)
})

// @verifies REQ-0004, REQ-0015, REQ-0025, REQ-0026.
test('shows adoption first and each Rule Set member once, without local rules', async () => {
  const { view, fetch } = mount()
  const root = await loaded(view)
  expect(
    [...root.querySelectorAll<DataTable>('pb-data-table')].map(
      (dataTable) => dataTable.label,
    ),
  ).toEqual(['Rule Sets', 'Rules'])
  expect(root.querySelector('details, button')).toBeNull()
  expect(await labels(root)).toEqual([baselineLabel, releaseLabel])
  const table = rulesTable(root)!
  const rows = await displayedRows(table)
  expect(ids(root)).toEqual(setMembers.map((rule) => rule.id))
  expect(rows).toHaveLength(setMembers.length)
  expect(rows[1]!.querySelector('pb-badge')?.textContent).toBe('review')
  expect(
    [...rows[1]!.querySelectorAll<RuleSetChip>('pb-rule-set-chip')].map(
      (chip) => chip.label,
    ),
  ).toEqual([baselineLabel, releaseLabel])
  expect(rows[0]!.querySelector('td[part="rule-owner"]')?.textContent).toBe(
    markup,
  )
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
      [...row.cells].slice(4, 6).map((cell) => Number(cell.textContent)),
    ),
  ).toEqual(expected.map(({ using, meeting }) => [using, meeting]))
  expect(await labels(root)).toEqual(
    expected.map(({ set }) => `${set.name}\u00a0·\u00a0${set.version}`),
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

  view.search = '?q=needs-work&kind=review'
  await view.updateComplete
  expect(await labels(root)).toEqual([baselineLabel])
  expect(ids(root)).toEqual(['shared-id'])

  view.search = '?q=SYNTAX+gateway&kind=review&kind=check'
  await view.updateComplete
  expect(root.querySelector('[role=status]')?.textContent).toBe(
    '0 matching Rule Sets, 0 matching rules',
  )
  expect(
    fetch.mock.calls.filter(([path]) => String(path).startsWith('/v1/rule')),
  ).toHaveLength(4)
})

// @verifies REQ-0025, REQ-0026.
test('continues both registries independently and searches across page and render boundaries', async () => {
  const pageOneRules = Array.from({ length: rulePageSize }, (_, index) => ({
    ...local[0],
    rule_sets: [{ ...release, id: 'set-0', name: 'Set 0' }],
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
  const laterRule = { ...local[0], name: 'Zebra', rule_sets: [release] }
  const laterSet = { ...release, name: 'Zebra set' }
  const { view, fetch } = mount((url) => {
    if (url.pathname.endsWith('/compliance')) {
      return []
    }
    const isRules = url.pathname === '/v1/rules'
    if (url.searchParams.has('before')) {
      return [isRules ? laterRule : laterSet]
    }
    return isRules ? pageOneRules : pageOneSets
  })
  const root = await loaded(view)
  expect(setsTable(root)!.rows).toHaveLength(pageOneSets.length + 1)
  expect(rulesTable(root)!.rows).toHaveLength(pageOneRules.length + 1)
  await edit(view, filterRoot(root)!.querySelector('input')!, 'zebra')
  expect(await labels(root)).toEqual([
    `Zebra set\u00a0·\u00a0${laterSet.version}`,
  ])
  expect(ids(root)).toEqual([laterRule.id])
  const calls = fetch.mock.calls.map(
    ([path]) => new URL(path, window.location.origin),
  )
  for (const [path, page] of [
    ['/v1/rules', pageOneRules],
    ['/v1/rule-sets', pageOneSets],
  ] as const) {
    const last = page.at(-1)!
    const cursor = calls
      .find((url) => url.pathname === path && url.searchParams.has('before'))!
      .searchParams.get('before')!
    expect(JSON.parse(cursor)).toEqual({
      source: last.source,
      path: last.path,
      id: last.id,
      version: last.version,
      scan: last.scan,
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
const archivedMember: RegisteredRule = {
  ...check,
  id: 'retired',
  archived: true,
  rule_sets: [release],
}
const currentMember: RegisteredRule = { ...check, id: 'current' }

// @verifies REQ-0026.
test('hides archived Rule Sets and rules by default and marks them once the archived filter is off', async () => {
  const { view, fetch } = mount((url) => {
    switch (url.pathname) {
      case '/v1/rules':
        return [check, review, archivedMember, currentMember]
      case '/v1/rule-sets':
        return [baseline, archivedRelease]
      default:
        return []
    }
  })
  const root = await loaded(view)
  expect(await labels(root)).toEqual([baselineLabel])
  expect(ids(root)).toEqual([check.id, review.id, currentMember.id])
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
  expect(ids(root)).toEqual([archivedMember.id])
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
    expect(ids(root)).toEqual(setMembers.map((rule) => rule.id)),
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

const effectiveness = (
  failed: { rule: string; errors: number }[],
  passed: string[],
  totals?: { failed: number; never: number },
): RuleEffectivenessReport => {
  const rule = (id: string) => ({
    rule: { source: 'github.com/acme/rules', path: '.', id, version: '1.0' },
    execution_point: 'ci',
    runs: 3,
  })
  return {
    repositories: 2,
    failed: {
      total: totals?.failed ?? failed.length,
      entries: failed.map(({ rule: id, errors }) => ({
        ...rule(id),
        failures: 1,
        errors,
        failure_rate: 1 / 3,
        last_failure: '2026-12-01',
      })),
    },
    never_failed: {
      total: totals?.never ?? passed.length,
      entries: passed.map(rule),
    },
    series: null,
  }
}

const verdict = (input: Parameters<typeof rulesVerdict>[0]) =>
  rulesVerdict(input).replaceAll('\u00a0', ' ')

// @verifies REQ-0026.
test('states the registered rules and how they fared in the period, in every form of the verdict', () => {
  expect(verdict({ rules: 0, sets: 0, period: 30, report: undefined })).toBe(
    'No rule is registered yet.',
  )
  expect(verdict({ rules: 1, sets: 1, period: 90, report: undefined })).toBe(
    '1 rule in 1 Rule Set.',
  )
  expect(
    verdict({ rules: 5, sets: 2, period: 30, report: effectiveness([], []) }),
  ).toBe(
    '5 rules in 2 Rule Sets. No rule ran in the last 30 days in this scope.',
  )
  // The same rule failing at one point and passing at another counts as failed only.
  expect(
    verdict({
      rules: 5,
      sets: 2,
      period: 90,
      report: effectiveness(
        [
          { rule: 'a', errors: 1 },
          { rule: 'b', errors: 0 },
        ],
        ['b', 'c'],
      ),
    }),
  ).toBe(
    '5 rules in 2 Rule Sets. 2 failed at least once in the last 90 days, 1 never did, 1 could not run at least once.',
  )
  expect(
    verdict({
      rules: 5,
      sets: 2,
      period: 400,
      report: effectiveness([{ rule: 'a', errors: 0 }], ['c'], {
        failed: 120,
        never: 1,
      }),
    }),
  ).toBe(
    '5 rules in 2 Rule Sets. 1 failed at least once in the last 400 days, 1 never did, 0 could not run at least once. These three numbers count only the rules the report names; it holds more.',
  )
})

/** The rules page in the app, answered by the preview fixtures. */
async function fixturePage(path: string) {
  const fetch = vi.fn(async (target: string) => {
    const result = respond(target)!
    return Response.json(result.body, { status: result.status })
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const view = app.shadowRoot!.querySelector<RulesView>('pb-rules')!
  const root = await loaded(view)
  return { app, view, root, fetch }
}

const body = <T>(target: string) => respond(target)!.body as T

const cellText = (cell: HTMLTableCellElement) =>
  cell.textContent!.trim().replace(/\s+/gu, ' ')

// @verifies REQ-0026, REQ-0066.
test('measures each Rule Set in the scope of one organization and keeps the scope in every link', async () => {
  const { root, fetch } = await fixturePage('/rules?org=acme&mine=0')
  const sets = body<RegisteredRuleSet[]>(
    `${fixtureTargets.ruleSets}?include_archived=true`,
  ).filter((set) => !set.archived)
  const summary = body<PolicySummary>(
    '/v1/policy-bindings/summary?platform=github&host=github.com&owner=acme',
  )
  await vi.waitFor(() =>
    expect(root.querySelector('#verdict')?.textContent).toMatch(
      /failed at least once/u,
    ),
  )
  const table = setsTable(root)!
  await vi.waitFor(async () =>
    expect(
      (await displayedRows(table)).every(
        (row) => cellText(row.cells[2]!) !== 'Loading…',
      ),
    ).toBe(true),
  )
  const rows = await displayedRows(table)
  expect(rows).toHaveLength(sets.length)
  for (const row of rows) {
    const set = sets.find((candidate) =>
      cellText(row.cells[0]!).startsWith(candidate.name),
    )!
    expect(cellText(row.cells[1]!)).toBe(set.source.split('/')[1])
    const entries = body<RuleSetCompliance[]>(
      `/v1/rule-sets/compliance?${new URLSearchParams({ source: set.source, path: set.path, id: set.id })}`,
    ).filter((entry) => entry.repository.split('/')[1] === 'acme')
    expect(Number(cellText(row.cells[4]!))).toBe(
      new Set(entries.map((entry) => entry.repository)).size,
    )
    expect(Number(cellText(row.cells[5]!))).toBe(
      new Set(
        entries
          .filter((entry) => entry.complete)
          .map((entry) => entry.repository),
      ).size,
    )
    const requiring = summary.policies.flatMap((policy) =>
      policy.assignments.filter(
        (assignment) =>
          assignment.set.source === set.source &&
          assignment.set.path === set.path &&
          assignment.set.id === set.id,
      ),
    )
    if (requiring.length === 0) {
      expect(cellText(row.cells[2]!)).toBe('Not required')
      expect(cellText(row.cells[3]!)).toBe('Not required')
    } else {
      const policyLink = row.cells[3]!.querySelector('a')!
      expect(new URL(policyLink.href).pathname).toBe('/policies/acme')
      expect(new URL(policyLink.href).searchParams.get('org')).toBe('acme')
      expect(cellText(row.cells[2]!)).toMatch(/^\d+ repositor/u)
    }
    const blocker = row.cells[6]!.querySelector('a')
    if (blocker) {
      expect(new URL(blocker.href).pathname).toBe('/rules/detail')
      expect(new URL(blocker.href).searchParams.get('org')).toBe('acme')
    }
  }
  expect(rows.some((row) => cellText(row.cells[2]!) === 'Not required')).toBe(
    true,
  )
  expect(rows.some((row) => cellText(row.cells[2]!) !== 'Not required')).toBe(
    true,
  )
  expect(rows.some((row) => row.cells[6]!.querySelector('a') !== null)).toBe(
    true,
  )
  const reads = fetch.mock.calls.map(
    ([target]) => new URL(target, location.origin),
  )
  expect(
    reads
      .find((url) => url.pathname === '/v1/reports/rule-effectiveness')
      ?.searchParams.get('owner'),
  ).toBe('acme')
  expect(
    reads
      .filter((url) => url.pathname === '/v1/policy-bindings/summary')
      .map((url) => url.searchParams.get('owner')),
  ).toEqual(['acme'])
  expect(root.querySelector('pb-breadcrumb')).not.toBeNull()
  expect(root.querySelector('pb-period-control')).not.toBeNull()
  expect(root.querySelector('pb-scope-switch')).not.toBeNull()
  expect(root.textContent!.replace(/\s+/gu, ' ')).toContain(
    'Used by counts the repositories',
  )
})

// @verifies REQ-0018, REQ-0026.
test('orders the Rule Sets by Used by first and keeps a chosen order in the address', async () => {
  const { root } = await fixturePage('/rules?mine=0')
  const table = setsTable(root)!
  const used = async () =>
    (await displayedRows(table)).map((row) => Number(cellText(row.cells[4]!)))
  const initial = await used()
  expect(initial).toEqual([...initial].sort((a, b) => b - a))
  const header = [...table.shadowRoot!.querySelectorAll('th button')].find(
    (button) => button.textContent?.includes('Met by'),
  ) as HTMLButtonElement
  header.click()
  await vi.waitFor(() => {
    const params = new URLSearchParams(window.location.search)
    expect([params.get('sort'), params.get('dir')]).toEqual(['met-by', 'asc'])
  })
  await vi.waitFor(async () => {
    const met = (await displayedRows(table)).map((row) =>
      Number(cellText(row.cells[5]!)),
    )
    expect(met).toEqual([...met].sort((a, b) => a - b))
  })
  expect(new URLSearchParams(window.location.search).get('mine')).toBe('0')
})
