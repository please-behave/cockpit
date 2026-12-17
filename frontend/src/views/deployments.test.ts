// @verifies REQ-0004, REQ-0015, REQ-0016, REQ-0034.
import { afterEach, expect, test, vi } from 'vitest'
import { respond, fixtureCounts } from '../../../tools/preview/fixtures.mjs'
import type { Deployment } from '../api/client'
import { CockpitApp } from '../components/app'
import type { CommitLink } from '../components/pb-commit-link'
import type { DataTable } from '../components/pb-data-table'
import type { FilterBar } from '../components/pb-filter-bar'
import type { RelativeTime } from '../components/pb-relative-time'
import type { Tooltip } from '../components/pb-tooltip'
import type { RuleSetChip } from '../components/pb-rule-set-chip'
import type { RuleSetSummary } from '../components/pb-rule-set-summary'
import type { StatusPill } from '../components/pb-status-pill'
import type { DeploymentsView } from './deployments'
import { releasePath, repositoryPath, ruleSetPath } from './router'

const repository = 'github.com/acme/return-navigation'
const owner = 'github.com/acme/infrastructure'
const production = JSON.stringify([owner, 'production'])

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mockPreview() {
  const fetch = vi.fn(async (path: string) => {
    const { body, status } = respond(path)!
    return Response.json(body, { status })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

async function open(search = '') {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', `/deployments${search}`)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const view = app.shadowRoot!.querySelector<DeploymentsView>('pb-deployments')!
  await view.updateComplete
  return { app, view, root: view.shadowRoot! }
}

function table(root: ParentNode) {
  return root.querySelector<DataTable>('pb-data-table')
}

function rows(root: ParentNode) {
  return [
    ...(table(root)?.shadowRoot?.querySelectorAll<HTMLTableRowElement>(
      'tbody tr:has(td)',
    ) ?? []),
  ]
}

function statuses(root: ParentNode) {
  return rows(root).map(
    (row) => row.querySelector<StatusPill>('pb-status-pill')!.status,
  )
}

test('shows all pages grouped by target with the worst evidence first', async () => {
  const fetch = mockPreview()
  const { root } = await open()
  await vi.waitFor(() =>
    expect(rows(root)).toHaveLength(fixtureCounts.deployments),
  )
  expect(root.activeElement).toBe(root.querySelector('h1.assistive'))
  expect(root.querySelector('h1')?.textContent).toBe('Deployments')
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    '/v1/deployments?limit=100',
    `/v1/deployments?limit=100&before=${fixtureCounts.deployments - 99}`,
  ])
  const grid = table(root)!.shadowRoot!
  expect(grid.querySelector('caption.assistive')?.textContent).toBe(
    'Deployments',
  )
  expect(
    [...grid.querySelectorAll('thead th')].map((cell) =>
      cell.textContent?.trim(),
    ),
  ).toEqual([
    'Repository',
    'Evidence',
    'Sender',
    'Version or commit',
    'Reported',
    'Completed Rule Sets',
  ])
  const groups = [...grid.querySelectorAll('tbody')]
  expect(groups.length).toBeGreaterThan(100)
  const [group] = groups
  const heading = group!.querySelector('th[scope="rowgroup"]')!
  expect(heading.textContent).toContain(`${owner} · production`)
  expect(heading.querySelector('pb-status-pill')).toHaveProperty(
    'status',
    'ERROR',
  )
  expect(heading.textContent).toContain('1\u00a0of 4 deployments')
  expect(
    [...group!.querySelectorAll('td pb-status-pill')].map(
      (pill) => (pill as StatusPill).status,
    ),
  ).toEqual(['ERROR', 'FAIL', 'No evidence', 'PASS'])
  expect(
    groups.some((candidate) =>
      candidate
        .querySelector('th')
        ?.textContent?.includes(
          'github.com/acme/other-infrastructure · production',
        ),
    ),
  ).toBe(true)

  expect(
    rows(root).some(
      (row) =>
        row.querySelector('th .repository-reference')!.textContent!.trim()
          .length > 100,
    ),
  ).toBe(true)
  expect(
    rows(root).some((row) => row.cells[3]!.textContent!.includes('<img')),
  ).toBe(true)
  expect(grid.querySelector('img')).toBeNull()
  const pass = group!.rows[group!.rows.length - 1]
  expect(pass!.cells[0]!.querySelector('a')?.getAttribute('href')).toBe(
    repositoryPath(repository),
  )
  expect(pass!.cells[3]!.querySelector('a')?.getAttribute('href')).toBe(
    releasePath(repository, '2.0'),
  )
  const summary = pass!.querySelector<RuleSetSummary>('pb-rule-set-summary')!
  await summary.updateComplete
  expect(summary.shadowRoot?.querySelector('button')?.textContent).toBe(
    '2 Rule Sets',
  )
  const chips = [
    ...summary.shadowRoot!.querySelectorAll<RuleSetChip>('pb-rule-set-chip'),
  ]
  expect(chips.map((chip) => chip.label)).toEqual([
    expect.stringContaining('Repository baseline'),
    expect.stringContaining('Security and release readiness'),
  ])
  expect(chips.map((chip) => chip.href)).toEqual(
    summary.sets.map((set) => ruleSetPath(set, set.version)),
  )
  const time = pass!.querySelector<RelativeTime>('pb-relative-time')!
  await time.updateComplete
  expect(time.shadowRoot?.querySelector('time')?.dateTime).toBe(time.value)

  const commit = grid.querySelector<CommitLink>('pb-commit-link')!
  await commit.updateComplete
  expect(commit.shadowRoot?.querySelector('code')?.textContent).toBe(
    commit.commit.slice(0, 7),
  )
  const missing = rows(root).find(
    (row) => row.cells[3]!.textContent?.trim() === 'v3.0',
  )!
  expect(missing.querySelector('pb-status-pill')).toHaveProperty(
    'status',
    'release not recorded',
  )
  expect(missing.cells[3]!.querySelector('a')).toBeNull()
  expect(missing.querySelector('pb-rule-set-summary')).toHaveProperty(
    'sets',
    [],
  )
  for (const [status, icon, label] of [
    ['ERROR', 'error', 'Error'],
    ['FAIL', 'cross', 'Fail'],
    ['release not recorded', 'circle', 'Release not recorded'],
    ['No evidence', 'dash', 'No evidence'],
    ['PASS', 'check', 'Pass'],
  ]) {
    const pill = [
      ...grid.querySelectorAll<StatusPill>('td pb-status-pill'),
    ].find((candidate) => candidate.status === status)!
    await pill.updateComplete
    expect(pill.shadowRoot?.textContent).toContain(label)
    expect(
      pill.shadowRoot?.querySelector('pb-icon')?.getAttribute('name'),
    ).toBe(icon)
  }
})

test('shows the sender with its authentication method and explains an API key', async () => {
  mockPreview()
  const { root } = await open()
  await vi.waitFor(() =>
    expect(rows(root)).toHaveLength(fixtureCounts.deployments),
  )
  const senders = rows(root).map((row) => row.cells[2]!)
  const oidc = senders.find((cell) =>
    cell.textContent!.includes('GitHub OIDC'),
  )!
  expect(oidc.querySelector('pb-status-pill')).toBeNull()
  const apiKey = senders.find((cell) => cell.querySelector('pb-tooltip'))!
  expect(apiKey.querySelector('pb-status-pill')).toHaveProperty(
    'status',
    'API key',
  )
  const tooltip = apiKey.querySelector<Tooltip>('pb-tooltip')!
  await tooltip.updateComplete
  expect(
    tooltip.shadowRoot!.querySelector('[role="tooltip"]')?.textContent?.trim(),
  ).toBe(
    'The sender is self-asserted: an API key is not bound to the repository.',
  )
  expect(senders.every((cell) => cell.textContent!.trim() !== '')).toBe(true)
})

test('filters deployments by authentication method', async () => {
  mockPreview()
  const { root } = await open('?authentication=api_key')
  await vi.waitFor(() => expect(rows(root).length).toBeGreaterThan(0))
  expect(
    rows(root).every(
      (row) =>
        row.cells[2]!.querySelector<StatusPill>('pb-status-pill')?.status ===
        'API key',
    ),
  ).toBe(true)
  expect(rows(root).length).toBeLessThan(fixtureCounts.deployments)
})

// @verifies REQ-0036.
test('opens shared deployment filters and keeps grouping independent', async () => {
  const fetch = mockPreview()
  const params = new URLSearchParams({ target: production, repository })
  const { view, root } = await open(`?${params}`)
  await vi.waitFor(() => expect(statuses(root)).toEqual(['PASS']))
  expect(root.querySelector('[role="status"]')?.textContent).toBe(
    '1 matching deployment',
  )
  const bar = root.querySelector<FilterBar>('pb-filter-bar')!.shadowRoot!
  expect(bar.querySelector('label')?.textContent).toBe(
    'Search and filter deployments',
  )
  const grouping = root.querySelector('select')!
  expect(root.querySelectorAll('select')).toHaveLength(1)
  expect(grouping.labels?.[0]?.firstChild?.textContent?.trim()).toBe('Group by')
  expect(grouping.value).toBe('target')

  grouping.focus()
  grouping.value = 'repository'
  grouping.dispatchEvent(new Event('change'))
  await view.updateComplete
  await table(root)?.updateComplete
  const grid = table(root)!.shadowRoot!
  expect(grid.querySelector('thead th')?.textContent?.trim()).toBe('Target')
  expect(root.activeElement).toBe(grouping)
  expect(window.location.search).toBe(`?${params}`)
  expect(grid.querySelector('th[scope="rowgroup"] a')?.textContent).toBe(
    'return-navigation',
  )

  const input = bar.querySelector('input')!
  input.value = 'evidence:"No evidence"'
  input.dispatchEvent(new Event('input'))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  await vi.waitFor(() =>
    expect(root.querySelector('pb-empty-state')?.getAttribute('heading')).toBe(
      'No matching deployments',
    ),
  )
  expect(root.querySelector('[role="status"]')?.textContent).toBe(
    '0 matching deployments',
  )
  expect(new URLSearchParams(location.search).get('evidence')).toBe(
    'No evidence',
  )

  bar
    .querySelector<HTMLButtonElement>(
      'button[aria-label^="Remove repository"]',
    )!
    .click()
  await vi.waitFor(() => expect(statuses(root)).toEqual(['No evidence']))
  expect(bar.activeElement).toBe(input)

  bar
    .querySelector<HTMLButtonElement>('button[aria-label^="Remove evidence"]')!
    .click()
  await vi.waitFor(() =>
    expect(statuses(root)).toEqual(['ERROR', 'FAIL', 'No evidence', 'PASS']),
  )
  input.value = 'PRODUCTION return-navigation'
  input.dispatchEvent(new Event('input'))
  await vi.waitFor(() => expect(statuses(root)).toEqual(['PASS']))
  expect(grouping.value).toBe('repository')
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('adds a chip from a cell button and keeps the cell links', async () => {
  mockPreview()
  const { root } = await open()
  await vi.waitFor(() => expect(rows(root).length).toBeGreaterThan(0))
  const grid = () => table(root)!.shadowRoot!
  const button = grid().querySelector<HTMLButtonElement>(
    `button[aria-label="Filter by repository: ${repository}"]`,
  )!
  expect(button.closest('td, th')?.querySelector('a')).not.toBeNull()
  expect(button.type).toBe('button')
  button.click()
  await vi.waitFor(() =>
    expect(new URLSearchParams(location.search).getAll('repository')).toEqual([
      repository,
    ]),
  )
  const bar = root.querySelector<FilterBar>('pb-filter-bar')!.shadowRoot!
  await vi.waitFor(() => expect(bar.querySelectorAll('.chip')).toHaveLength(1))
  await vi.waitFor(() =>
    expect(statuses(root).length).toBeLessThan(fixtureCounts.deployments),
  )

  grid()
    .querySelector<HTMLButtonElement>(
      'button[aria-label^="Filter by evidence"]',
    )!
    .click()
  await vi.waitFor(() =>
    expect(
      new URLSearchParams(location.search).getAll('evidence'),
    ).toHaveLength(1),
  )
  await vi.waitFor(() => expect(bar.querySelectorAll('.chip')).toHaveLength(2))
})

test('follows a recorded version link to its release detail', async () => {
  mockPreview()
  const { app, root } = await open()
  await vi.waitFor(() => expect(rows(root).length).toBeGreaterThan(0))
  const path = releasePath(repository, '2.0')
  table(root)!
    .shadowRoot!.querySelector<HTMLAnchorElement>(`a[href="${path}"]`)!
    .click()
  await app.updateComplete
  expect(window.location.pathname + window.location.search).toBe(path)
  expect(app.shadowRoot!.querySelector('pb-release')).not.toBeNull()
})

// @verifies REQ-0020.
test('refreshes every deployment page while keeping grouping, filters and evidence order', async () => {
  let version = '2.0'
  let fail = false
  const fetch = vi.fn(async (path: string) => {
    const { body, status } = respond(path)!
    const query = new URL(path, window.location.origin).searchParams
    if (fail && query.has('before')) {
      return Response.json({}, { status: 503 })
    }
    const entries = (body as Deployment[]).map((entry) =>
      entry.repository === repository && entry.version === '2.0'
        ? { ...entry, version }
        : entry,
    )
    return Response.json(entries, { status })
  })
  vi.stubGlobal('fetch', fetch)
  const { app, view, root } = await open(
    `?${new URLSearchParams({ target: production })}`,
  )
  await vi.waitFor(() => expect(rows(root)).toHaveLength(4))
  const grouping = root.querySelector('select')
  grouping!.value = 'repository'
  grouping!.dispatchEvent(new Event('change'))
  await view.updateComplete
  await table(root)!.updateComplete
  const grid = table(root)!.shadowRoot!
  const order = statuses(root)
  expect(order).toEqual(['ERROR', 'FAIL', 'No evidence', 'PASS'])

  version = '2.1'
  const refresh = app
    .shadowRoot!.querySelector('pb-app-shell')!
    .shadowRoot!.querySelector('pb-refresh-status')!
    .shadowRoot!.querySelector('button')!
  refresh.click()
  await vi.waitFor(() =>
    expect(
      grid.querySelector(`a[href="${releasePath(repository, version)}"]`),
    ).not.toBeNull(),
  )
  expect(grid.querySelector('thead th')?.textContent?.trim()).toBe('Target')
  expect(grouping!.value).toBe('repository')
  expect(new URLSearchParams(location.search).get('target')).toBe(production)
  expect(statuses(root)).toEqual(order)

  version = '2.2'
  fail = true
  refresh.click()
  await vi.waitFor(() =>
    expect(root.textContent).toContain('Showing the last data received'),
  )
  expect(
    grid.querySelector(`a[href="${releasePath(repository, '2.1')}"]`),
  ).not.toBeNull()
  expect(statuses(root)).toEqual(order)
  const requests = fetch.mock.calls.map(([path]) => path)
  expect(requests).toEqual([
    ...requests.slice(0, 2),
    ...requests.slice(0, 2),
    ...requests.slice(0, 2),
  ])
})

test('explains an empty overview and allows retry after a failed read', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json([]))
  vi.stubGlobal('fetch', fetch)
  const { root } = await open()
  await vi.waitFor(() =>
    expect(root.querySelector('pb-error-state')).not.toBeNull(),
  )
  root.querySelector('pb-error-state')!.dispatchEvent(new Event('retry'))
  await vi.waitFor(() =>
    expect(root.querySelector('pb-empty-state')?.getAttribute('heading')).toBe(
      'No deployments',
    ),
  )
  expect(root.querySelector('select')).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(2)
})
