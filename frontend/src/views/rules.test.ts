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
import { type RuleReads, whatRan } from './rule-numbers'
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
    case '/v1/reports/hook-friction':
      return {
        repositories: 0,
        commits: 0,
        points: [],
        days: [{ date: '2026-12-01', commits: 0, points: [] }],
        rules: { total: 0, entries: [] },
      }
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
    owner: 'Initial owner',
  }))
  let owner = 'Initial owner'
  let fail = false
  const fetch = vi.fn(async (path: string) => {
    switch (new URL(path, window.location.origin).pathname) {
      case '/v1/rules':
        return Response.json(members.map((rule) => ({ ...rule, owner })))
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
  const refresh = root
    .querySelector('.headline > pb-refresh-status')!
    .shadowRoot!.querySelector('button')!

  owner = 'Updated owner'
  refresh.click()
  await vi.waitFor(() => expect(table.rows[0]!.cells[2]).toBe(owner))
  expect(ids(root)).toEqual(order)
  expect(rulesTable(root)).toBe(table)
  expect(search.value).toBe('Check')

  owner = 'Unconfirmed owner'
  fail = true
  refresh.click()
  await vi.waitFor(() =>
    expect(root.textContent).toContain('Showing the last data received'),
  )
  expect(table.rows[0]!.cells[2]).toBe('Updated owner')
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
  expect(root.querySelector('details:not(#counting), button')).toBeNull()
  expect(await labels(root)).toEqual([baselineLabel, releaseLabel])
  const table = rulesTable(root)!
  const rows = await displayedRows(table)
  expect(ids(root)).toEqual(setMembers.map((rule) => rule.id))
  expect(rows).toHaveLength(setMembers.length)
  expect(rows[1]!.querySelector('pb-badge')?.textContent).toBe('AI review')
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
      [...row.cells].slice(3, 5).map((cell) => Number(cell.textContent)),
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
  expect(search.getAttribute('aria-label')).toBe('Search and filter rules')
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

/** The reads of a period in which rules failed, could not run or passed; every rule ran three times. */
const ruleReads = (
  failed: { rule: string; errors: number }[],
  passed: string[],
  totals?: { failed: number; never: number },
): RuleReads => {
  const rule = (id: string, point: string) => ({
    rule: { source: 'github.com/acme/rules', path: '.', id, version: '1.0' },
    execution_point: point,
    runs: 3,
  })
  const entries = failed.map(({ rule: id, errors }) => ({
    ...rule(id, 'ci'),
    failures: 1,
    errors,
    failure_rate: 1 / 3,
    last_failure: '2026-12-01',
  }))
  const effectiveness: RuleEffectivenessReport = {
    repositories: 2,
    failed: { total: totals?.failed ?? failed.length, entries },
    never_failed: {
      total: totals?.never ?? passed.length,
      entries: passed.map((id) => rule(id, 'pre-push')),
    },
    series: null,
  }
  const erring = entries.filter(({ errors }) => errors > 0)
  return {
    effectiveness,
    errors: {
      ...effectiveness,
      failed: { total: erring.length, entries: erring },
    },
    friction: {
      repositories: 2,
      commits: 0,
      points: [],
      days: [{ date: '2026-12-01', commits: 0, points: [] }],
      rules: { total: 0, entries: [] },
    },
  }
}

const verdict = (input: Parameters<typeof rulesVerdict>[0]) =>
  rulesVerdict(input).replaceAll('\u00a0', ' ')

/** Registered rules with the IDs given, in the source of `ruleReads`; `archived` marks the archived ones. */
const registeredRules = (active: string[], archived: string[] = []) =>
  [...active, ...archived].map((id) => ({
    source: 'github.com/acme/rules',
    path: '.',
    id,
    archived: archived.includes(id),
  }))

// @verifies REQ-0026.
test('states the registered rules and how they fared in the period, in every form of the verdict', () => {
  const five = registeredRules(['a', 'b', 'c', 'd', 'e'], ['old'])
  expect(verdict({ rules: [], sets: 0, period: 30, reads: undefined })).toBe(
    'No rule is registered yet.',
  )
  expect(
    verdict({
      rules: registeredRules(['a']),
      sets: 1,
      period: 90,
      reads: undefined,
    }),
  ).toBe('1 rule in 1 Rule Set.')
  expect(
    verdict({ rules: five, sets: 2, period: 30, reads: ruleReads([], []) }),
  ).toBe('5 rules in 2 Rule Sets, none ran in the last 30 days in this scope.')
  // A rule that failed at one checkpoint and passed at another counts as failed only,
  // and a result that could not run is no failure.
  expect(
    verdict({
      rules: five,
      sets: 2,
      period: 90,
      reads: ruleReads(
        [
          { rule: 'a', errors: 1 },
          { rule: 'b', errors: 0 },
        ],
        ['b', 'c'],
      ),
    }),
  ).toBe('5 rules in 2 Rule Sets, 1 failed in the last 90 days.')
  // Identifiers without a registration, and archived rules, are not counted among the registered rules.
  expect(
    verdict({
      rules: five,
      sets: 2,
      period: 30,
      reads: ruleReads(
        [
          { rule: 'b', errors: 0 },
          { rule: 'x', errors: 0 },
          { rule: 'old', errors: 0 },
        ],
        ['y'],
      ),
    }),
  ).toBe('5 rules in 2 Rule Sets, 1 failed in the last 30 days.')
  expect(
    verdict({
      rules: five,
      sets: 2,
      period: 400,
      reads: ruleReads([{ rule: 'a', errors: 0 }], ['c'], {
        failed: 120,
        never: 1,
      }),
    }),
  ).toBe('5 rules in 2 Rule Sets, at least 1 failed in the last 400 days.')
})

// @verifies REQ-0026.
test('leaves the results that are not run out of the runs and what never ran out of the rules that never fail', () => {
  const { effectiveness } = ruleReads([{ rule: 'a', errors: 0 }], ['b', 'c'], {
    failed: 1,
    never: 102,
  })
  const counted = (entry: { runs: number; not_run?: number }, notRun: number) =>
    Object.assign(entry, { not_run: notRun })
  counted(effectiveness.failed.entries[0]!, 1)
  counted(effectiveness.never_failed.entries[0]!, 2)
  counted(effectiveness.never_failed.entries[1]!, 3)
  const ran = whatRan(effectiveness)
  expect(ran.failed.entries.map(({ runs }) => runs)).toEqual([2])
  expect(
    ran.never_failed.entries.map(({ rule, runs }) => [rule.id, runs]),
  ).toEqual([['b', 1]])
  expect(ran.never_failed.total).toBe(101)
})

// @verifies REQ-0026.
test('shows no numbers for a rule that no change triggered and does not count it as never failing', async () => {
  const { root } = await fixturePage('/rules?org=acme&mine=0')
  await vi.waitFor(async () => {
    const row = (await ruleRows(root)).find((shown) =>
      shown.querySelector('a')?.href.includes('id=markup'),
    )
    expect(row).toBeDefined()
    expect(cellText(cellIn(root, row!, 'Runs')!)).toMatch(/^No run/u)
    expect(cellText(cellIn(root, row!, 'Rate')!)).not.toMatch(/%/u)
  })
  const { root: never } = await fixturePage(
    '/rules?org=acme&mine=0&preset=never-fail',
  )
  await vi.waitFor(async () => {
    const shown = (await ruleRows(never)).map((row) =>
      new URL(row.querySelector('a')!.href).searchParams.get('id'),
    )
    expect(shown).toContain('no-secrets')
    expect(shown).not.toContain('markup')
  })
})

/** The rules page in the app, answered by the preview fixtures. */
async function fixturePage(path: string, summary = '') {
  const fetch = vi.fn(async (target: string) => {
    const result = respond(
      target.startsWith('/v1/policy-bindings/summary?')
        ? `${target}${summary}`
        : target,
    )!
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
      /failed in the last/u,
    ),
  )
  const table = setsTable(root)!
  await vi.waitFor(async () =>
    expect(
      (await displayedRows(table)).every(
        (row) => cellText(row.cells[1]!) !== 'Loading…',
      ),
    ).toBe(true),
  )
  const rows = await displayedRows(table)
  expect(rows).toHaveLength(sets.length)
  for (const row of rows) {
    const set = sets.find((candidate) =>
      cellText(row.cells[0]!).startsWith(candidate.name),
    )!
    const entries = body<RuleSetCompliance[]>(
      `/v1/rule-sets/compliance?${new URLSearchParams({ source: set.source, path: set.path, id: set.id })}`,
    ).filter((entry) => entry.repository.split('/')[1] === 'acme')
    expect(Number(cellText(row.cells[3]!))).toBe(
      new Set(entries.map((entry) => entry.repository)).size,
    )
    expect(Number(cellText(row.cells[4]!))).toBe(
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
      expect(cellText(row.cells[1]!)).toBe('Not required')
      expect(cellText(row.cells[2]!)).toBe('')
    } else {
      const policyLink = row.cells[2]!.querySelector('a')!
      expect(new URL(policyLink.href).pathname).toBe('/policies/acme')
      expect(new URL(policyLink.href).searchParams.get('org')).toBe('acme')
      expect(cellText(row.cells[1]!)).toMatch(/^\d+$/u)
    }
    const blocker = row.cells[5]!.querySelector('a')
    if (blocker) {
      expect(new URL(blocker.href).pathname).toBe('/rules/detail')
      expect(new URL(blocker.href).searchParams.get('org')).toBe('acme')
    }
  }
  expect(rows.some((row) => cellText(row.cells[1]!) === 'Not required')).toBe(
    true,
  )
  expect(rows.some((row) => cellText(row.cells[1]!) !== 'Not required')).toBe(
    true,
  )
  expect(rows.some((row) => row.cells[5]!.querySelector('a') !== null)).toBe(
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
  expect(
    cellText(
      root.querySelector('#shared-organization') as HTMLTableCellElement,
    ),
  ).toBe('All Rule Sets shown come from please-behave.')
  expect(root.querySelector('pb-breadcrumb')).toBeNull()
  expect(root.querySelector('.headline > pb-period-control')).not.toBeNull()
  expect(root.querySelector('pb-scope-switch')).not.toBeNull()
  const counting = root.querySelector<HTMLDetailsElement>('#counting')!
  expect(counting.open).toBe(false)
  expect(
    [...counting.querySelectorAll('a')].map((link) => link.hash.slice(1)),
  ).toEqual([
    'used-by',
    'met-by',
    'failed',
    'could-not-run',
    'rate',
    'last-problem',
    'local-reruns',
  ])
})

// @verifies REQ-0026.
test('names the first organizations that require a Rule Set and links the page that names all', async () => {
  const { root } = await fixturePage(
    '/rules?mine=0',
    '&preview=rules-organizations',
  )
  const table = setsTable(root)!
  await vi.waitFor(async () => {
    const [row] = await displayedRows(table)
    const links = [...row!.cells[2]!.querySelectorAll('a')]
    expect(links).toHaveLength(3)
    expect(cellText(row!.cells[2]!)).toBe(
      'acme, an-organization-with-an-unreasonably-long-name-that-has-to-wrap and 3 more',
    )
    const more = new URL(links[2]!.href)
    expect([more.pathname, more.hash]).toEqual([
      '/rule-sets/detail',
      '#required-by',
    ])
  })
})

// @verifies REQ-0018, REQ-0026.
test('orders the Rule Sets by Used by first and keeps a chosen order in the address', async () => {
  const { root } = await fixturePage('/rules?mine=0')
  const table = setsTable(root)!
  const used = async () =>
    (await displayedRows(table)).map((row) => Number(cellText(row.cells[3]!)))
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
      Number(cellText(row.cells[4]!)),
    )
    expect(met).toEqual([...met].sort((a, b) => a - b))
  })
  expect(new URLSearchParams(window.location.search).get('mine')).toBe('0')
})

/** The answers of the reads the page made, by kind, from the fixtures. */
function readsMade(fetch: ReturnType<typeof vi.fn>) {
  const urls = fetch.mock.calls.map(([target]) => String(target))
  const effectiveness = urls.filter((url) =>
    url.startsWith('/v1/reports/rule-effectiveness?'),
  )
  const pick = <T>(url: string | undefined) => body<T>(url!)
  return {
    effectiveness: pick<RuleEffectivenessReport>(
      effectiveness.find((url) => !url.includes('rank=')),
    ),
    errors: pick<RuleEffectivenessReport>(
      effectiveness.find((url) => url.includes('rank=errors')),
    ),
    friction: pick<RuleReads['friction']>(
      urls.find((url) => url.startsWith('/v1/reports/hook-friction?')),
    ),
  }
}

async function ruleRows(root: ShadowRoot) {
  const table = rulesTable(root)!
  await vi.waitFor(async () =>
    expect(
      (await displayedRows(table)).every(
        (row) => cellText(row.cells[4]!) !== 'Loading…',
      ),
    ).toBe(true),
  )
  return displayedRows(table)
}

/** The cell of a row in the column with this heading, wherever the column stands. */
function cellIn(root: ShadowRoot, row: HTMLTableRowElement, label: string) {
  const index = rulesTable(root)!.columns.findIndex(
    (column) => column.label === label,
  )
  return index < 0 ? undefined : row.cells[index]
}

const rowOf = (rows: HTMLTableRowElement[], name: string) =>
  rows.find((row) => cellText(row.cells[0]!).startsWith(name))!

async function presetCounts(root: ShadowRoot) {
  const presets = root.querySelector('pb-presets')!
  await (presets as unknown as { updateComplete: Promise<unknown> })
    .updateComplete
  return Object.fromEntries(
    [...presets.shadowRoot!.querySelectorAll('a')].map((link) => [
      cellText(link.querySelector('.label') as HTMLTableCellElement),
      {
        count: Number(link.querySelector('.count')?.textContent),
        href: link.getAttribute('href')!,
      },
    ]),
  )
}

// @verifies REQ-0026.
test('shows the numbers of each rule with failures apart from results that could not run, and lists identifiers that are not registered under their own preset', async () => {
  const { root, view, fetch } = await fixturePage('/rules?org=acme&mine=0')
  const rows = await ruleRows(root)
  const reads = readsMade(fetch)
  const entries = (path: string) => [
    ...new Map(
      [...reads.effectiveness.failed.entries, ...reads.errors.failed.entries]
        .filter((entry) => entry.rule.path === path)
        .map((entry) => [entry.execution_point + entry.rule.version, entry]),
    ).values(),
  ]
  const license = entries('checks/license')
  const failed = license.reduce(
    (sum, entry) => sum + entry.failures - (entry.errors ?? 0),
    0,
  )
  const couldNotRun = license.reduce(
    (sum, entry) => sum + (entry.errors ?? 0),
    0,
  )
  expect(couldNotRun).toBeGreaterThan(0)
  const licenseRow = rowOf(rows, 'License file present')
  expect(
    [...licenseRow.cells].slice(4, 7).map((cell) => Number(cellText(cell))),
  ).toEqual([
    license.reduce((sum, entry) => sum + entry.runs, 0),
    failed,
    couldNotRun,
  ])
  expect(cellText(licenseRow.cells[1]!)).toBe('check')
  expect(cellText(licenseRow.cells[9]!)).toBe(
    String(
      reads.friction.rules.entries
        .filter((entry) => entry.rule.path === 'checks/license')
        .reduce((sum, entry) => sum + entry.runs_not_passed, 0),
    ),
  )

  const designReview = rowOf(rows, 'Design review')
  expect(cellText(designReview.cells[1]!)).toBe('AI review')
  expect(cellText(designReview.cells[5]!)).toBe('0')
  expect(Number(cellText(designReview.cells[6]!))).toBeGreaterThan(0)
  // The ledger's last failure covers results that could not run, so a rule that only could not run shows it.
  const designDays = entries('reviews/design').map(
    (entry) => entry.last_failure,
  )
  expect(designDays.length).toBeGreaterThan(0)
  expect(
    designReview.cells[8]!.querySelector<HTMLElement & { value: string }>(
      'pb-date',
    )?.value,
  ).toBe(designDays.sort().at(-1))

  const neverFailed = rowOf(rows, 'No secrets')
  expect(
    [...neverFailed.cells].slice(5, 7).map((cell) => cellText(cell)),
  ).toEqual(['0', '0'])
  expect(cellText(rowOf(rows, 'Rule with a very long name').cells[4]!)).toBe(
    'No run',
  )

  const bare = reads.effectiveness.failed.entries.find(
    (entry) => !entry.rule.source,
  )!
  expect(rowOf(rows, bare.rule.id)).toBeUndefined()
  const text = () => root.textContent!.replace(/\s+/gu, ' ')
  expect(text()).not.toContain('Not registered ran')
  const { count: named, href } = (await presetCounts(root))['Not registered']!
  expect(named).toBeGreaterThan(0)
  view.search = new URL(href, window.location.origin).search
  await view.updateComplete
  const unregistered = await ruleRows(root)
  expect(unregistered).toHaveLength(named)
  const row = rowOf(unregistered, bare.rule.id)
  expect(cellText(row.cells[0]!).replaceAll('\u00a0', ' ')).toBe(
    bare.rule.version ? `${bare.rule.id} · ${bare.rule.version}` : bare.rule.id,
  )
  expect(row.querySelector('a')).toBeNull()
  expect(text()).not.toContain('Not registered ran')
})

// @verifies REQ-0026, REQ-0018.
test('leaves out a column whose value is the same in every shown rule and states it, unless the table is ordered by it', async () => {
  // No report names a rule, so every rule has 0 local reruns and no other number.
  const { view } = mount()
  const root = await loaded(view)
  const rows = await ruleRows(root)
  const table = rulesTable(root)!
  expect(rows.length).toBeGreaterThan(1)
  const headings = () => table.columns.map((column) => column.label)
  expect(headings()).not.toContain('Local reruns')
  expect(headings()).toContain('Could not run')
  expect(table.columns.reduce((sum, column) => sum + column.share, 0)).toBe(100)
  expect(
    root.querySelector('#shared-values')?.textContent?.replace(/\s+/gu, ' '),
  ).toBe('Local reruns: 0 for every rule shown.')
  expect(rows.every((row) => row.cells.length === table.columns.length)).toBe(
    true,
  )
  view.search = '?rule-sort=reruns&rule-dir=desc'
  await view.updateComplete
  await ruleRows(root)
  expect(headings()).toContain('Local reruns')
  expect(root.querySelector('#shared-values')).toBeNull()
})

// @verifies REQ-0026, REQ-0018.
test('answers each preset with the count it shows, in its own order, and keeps the choice in the address', async () => {
  const { root, view } = await fixturePage('/rules?org=acme&mine=0')
  await ruleRows(root)
  const counts = await presetCounts(root)
  expect(Object.keys(counts)).toEqual([
    'All',
    'Fail most',
    'Never fail',
    'Could not run',
    'Cause most local reruns',
    'Unverified',
    'Not registered',
  ])
  const columns: Record<string, string | undefined> = {
    'Fail most': 'Failed',
    'Never fail': 'Runs',
    'Could not run': 'Could not run',
    'Cause most local reruns': 'Local reruns',
  }
  for (const [label, { count, href }] of Object.entries(counts)) {
    expect(count).toBeGreaterThan(0)
    view.search = new URL(href, window.location.origin).search
    await view.updateComplete
    const rows = await ruleRows(root)
    expect(rows).toHaveLength(count)
    const column = columns[label]
    if (column !== undefined) {
      const values = rows.map((row) =>
        Number(cellText(cellIn(root, row, column)!)),
      )
      expect(values).toEqual([...values].sort((a, b) => b - a))
      expect(values.every((value) => value > 0)).toBe(true)
    }
    if (label !== 'Not registered') {
      expect(
        rows.every(
          (row) =>
            row.querySelector('a')?.hash === '#who-runs' &&
            new URL(row.querySelector('a')!.href).searchParams.get(
              'verified',
            ) === 'no',
        ),
      ).toBe(label === 'Unverified')
    }
    if (label === 'Never fail') {
      for (const heading of ['Failed', 'Could not run']) {
        expect(
          rows.every((row) => {
            const cell = cellIn(root, row, heading)
            return cell
              ? cellText(cell) === '0'
              : root
                  .querySelector('#shared-values')!
                  .textContent!.includes(`${heading}: 0 for every rule shown.`)
          }),
          heading,
        ).toBe(true)
      }
    }
  }
  expect(new URLSearchParams(view.search).get('preset')).toBe('unregistered')
  expect(new URLSearchParams(view.search).get('org')).toBe('acme')
})

// @verifies REQ-0026.
test('states how many rules a preset shows of how many the report holds when it holds more', async () => {
  const { root, view, fetch } = await fixturePage('/rules?mine=0')
  await ruleRows(root)
  const reads = readsMade(fetch)
  expect(reads.effectiveness.failed.total).toBeGreaterThan(
    reads.effectiveness.failed.entries.length,
  )
  const counts = await presetCounts(root)
  view.search = new URL(
    counts['Fail most']!.href,
    window.location.origin,
  ).search
  await view.updateComplete
  const rows = await ruleRows(root)
  expect(cellText(root.querySelector('.limit') as HTMLTableCellElement)).toBe(
    `Shows ${rows.length} ${rows.length === 1 ? 'rule' : 'rules'}: the report names ${reads.effectiveness.failed.entries.length} of ${reads.effectiveness.failed.total} rule versions at a checkpoint that failed or could not run and returns at most 100.`,
  )
  expect(rows.some((row) => cellText(row.cells[4]!) === 'Not known')).toBe(
    false,
  )
  view.search = '?mine=0'
  await view.updateComplete
  const all = await ruleRows(root)
  expect(root.querySelector('.limit')).toBeNull()
  expect(all.some((row) => cellText(row.cells[4]!) === 'Not known')).toBe(true)
})

// @verifies REQ-0026.
test('says when no rule answers a preset and when the reports behind the numbers could not be read', async () => {
  const { view } = mount()
  view.search = '?preset=fail-most'
  const root = await loaded(view)
  await vi.waitFor(() =>
    expect(root.textContent).toContain(
      'No rule in this scope and period answers this question.',
    ),
  )
  const counts = await presetCounts(root)
  expect(counts['Fail most']!.count).toBe(0)
  expect(counts.All!.count).toBe(setMembers.length)
  document.body.replaceChildren()

  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      const url = new URL(path, window.location.origin)
      return url.pathname.startsWith('/v1/reports/')
        ? Response.json({}, { status: 503 })
        : Response.json(pageRead(url) ?? respondWithRegistry(url))
    }),
  )
  const failing = new RulesView()
  document.body.append(failing)
  const failedRoot = await loaded(failing)
  await vi.waitFor(async () =>
    expect(
      (await displayedRows(rulesTable(failedRoot)!)).map((row) =>
        cellText(row.cells[4]!),
      ),
    ).toEqual(setMembers.map(() => 'Not known')),
  )
  expect(failedRoot.querySelector('#verdict')?.textContent).toContain(
    'How the rules fared in this period could not be read.',
  )
})
