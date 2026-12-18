// @verifies REQ-0039 and REQ-0036.
import { afterEach, expect, test, vi } from 'vitest'
import {
  fixtureTargets,
  respond,
  reviewTargets,
} from '../../../tools/preview/fixtures.mjs'
import type { RepositoryOverview, RepositoryOverviewEntry } from '../api/client'
import type { DataTable } from '../components/pb-data-table'
import type { FilterBar } from '../components/pb-filter-bar'
import type { ScopeSwitch } from '../components/pb-scope-switch'
import type { RelativeTime } from '../components/pb-relative-time'
import { NeedsAttention } from '../components/pb-needs-attention'
import { RepositoryMap } from '../components/pb-repository-map'
import { ownerName } from '../components/pb-short-name'
import type { StatusPill } from '../components/pb-status-pill'
import { dashboardHealth } from '../repository-health'
import { withoutScope } from '../scope'
import { RepositoriesView } from './repositories'
import { releasePath, repositoryPath } from './router'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

test('lists all overview entries in name order and sorts within the same data', async () => {
  const overview = respond(
    `${fixtureTargets.repositoryOverview}?include_archived=true`,
  )!.body as RepositoryOverview
  const active = overview.repositories.filter((entry) => !entry.archived)
  const fetch = vi.fn(async () => Response.json(overview))
  vi.stubGlobal('fetch', fetch)
  const view = new RepositoriesView()
  document.body.append(view)
  const table = () =>
    view.shadowRoot!.querySelector<DataTable>('pb-data-table')!
  await vi.waitFor(() =>
    expect(table()?.shadowRoot?.querySelector('tbody tr')).toBeTruthy(),
  )
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    '/v1/repositories/overview?include_archived=true',
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  )

  const root = table().shadowRoot!
  const rows = () => [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')]
  const names = () =>
    rows().map((row) => row.querySelector('th a')!.textContent!)
  const statuses = () =>
    rows().map((row) => row.querySelector<StatusPill>('pb-status-pill')!.status)
  const initialNames = names()
  expect(initialNames).toEqual(
    initialNames.toSorted((a, b) => a.localeCompare(b)),
  )
  expect(rows()).toHaveLength(active.length)
  expect(active.some((entry) => entry.last_evidence_at)).toBe(true)
  expect(active.some((entry) => !entry.last_evidence_at)).toBe(true)
  for (const entry of active) {
    const row = rows().find(
      (candidate) =>
        candidate.querySelector('th a')?.getAttribute('aria-label') ===
        entry.repository,
    )!
    expect(row.querySelector('th a')?.getAttribute('href')).toBe(
      repositoryPath(entry.repository),
    )
    expect(row.querySelector('.repository-prefix')).toBeNull()
    const evidence = row.cells[2]!
    const evidenceTime =
      evidence.querySelector<RelativeTime>('pb-relative-time')
    expect(
      entry.last_evidence_at ? evidenceTime?.value : evidence.textContent,
    ).toBe(entry.last_evidence_at ?? '—')
    const releaseCell = row.cells[3]!
    expect(
      entry.latest_release
        ? releaseCell.querySelector('a')?.getAttribute('href')
        : releaseCell.textContent,
    ).toBe(
      entry.latest_release
        ? releasePath(entry.repository, entry.latest_release.version)
        : '—',
    )
    expect(
      (
        row.cells[4]!.querySelector('.stamp-value') ?? row.cells[4]!
      ).textContent?.trim(),
    ).toBe(entry.latest_deployment?.name ?? '—')
    expect(
      entry.latest_deployment ? row.cells[4]!.querySelector('br') : null,
    ).toBeNull()
  }

  const buttons = [...root.querySelectorAll<HTMLButtonElement>('thead button')]
  expect(buttons.map((button) => button.textContent?.trim())).toEqual([
    'Repository',
    'Status',
    'Last evidence reported',
    'Latest release',
    'Latest deployment',
  ])
  expect(
    root.querySelector('[aria-sort="ascending"]')?.textContent?.trim(),
  ).toBe('Repository')
  buttons[0]!.click()
  await table().updateComplete
  expect(names()).toEqual(initialNames.toReversed())
  buttons[1]!.click()
  await table().updateComplete
  expect(root.querySelectorAll('[aria-sort]')).toHaveLength(1)
  expect(buttons[1]!.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
  expect([...new Set(statuses())]).toEqual(['FAIL', 'WARN', 'NOT_RUN', 'PASS'])

  for (const [index, fact] of [
    [2, 'last_evidence_at'],
    [3, 'latest_release'],
    [4, 'latest_deployment'],
  ] as const) {
    buttons[index]!.click()
    await table().updateComplete
    const received = rows().map((row) => {
      const repository = row.querySelector('th a')?.getAttribute('aria-label')
      const entry = overview.repositories.find(
        (candidate) => candidate.repository === repository,
      )!
      const value = entry[fact]
      const date = typeof value === 'string' ? value : value?.received_at
      return date ? Date.parse(date) : Number.MIN_SAFE_INTEGER
    })
    expect(received).toEqual(received.toSorted((a, b) => a - b))
  }
  expect(fetch).toHaveBeenCalledTimes(1)
})

test.each([
  ['dashboard-empty', 'pb-empty-state', 'No repositories'],
  ['repositories-error', 'pb-error-state', 'Ledger unavailable'],
])('renders the %s overview state', async (preview, selector, heading) => {
  const fixture = respond(
    `${fixtureTargets.repositoryOverview}?preview=${preview}`,
  )!
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(fixture.body, { status: fixture.status })),
  )
  const view = new RepositoriesView()
  document.body.append(view)
  await vi.waitFor(() =>
    expect(
      view.shadowRoot?.querySelector(selector)?.getAttribute('heading'),
    ).toBe(heading),
  )
})

async function listed(
  search: string,
  overview = respond(
    `${fixtureTargets.repositoryOverview}?include_archived=true`,
  )!.body as RepositoryOverview,
) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(overview)),
  )
  window.history.replaceState(null, '', `/repositories${search}`)
  const view = new RepositoriesView()
  view.search = withoutScope(search)
  document.body.append(view)
  await vi.waitFor(() =>
    expect(view.shadowRoot?.querySelector('pb-filter-bar')).toBeTruthy(),
  )
  const names = () =>
    [
      ...(view.shadowRoot
        ?.querySelector('pb-data-table')
        ?.shadowRoot?.querySelectorAll('tbody th a') ?? []),
    ].map((link) => link.getAttribute('aria-label')!)
  return { view, names, overview }
}

const cappedOverview = respond(
  `${fixtureTargets.repositoryOverview}?preview=dashboard-capped&include_archived=true`,
)!.body as RepositoryOverview
const monitored = cappedOverview.repositories.filter(
  ({ archived, monitoring }) => !archived && monitoring !== 'ignored',
)

// @verifies REQ-0019 and REQ-0039.
test('lists exactly the exceptions of the dashboard under the exception health filter', async () => {
  const { names } = await listed('?health=exception', cappedOverview)
  expect(names().toSorted()).toEqual(
    monitored
      .filter((entry) => dashboardHealth(entry) === 'exception')
      .map(({ repository }) => repository)
      .toSorted(),
  )
  expect(names()).toContain('github.com/acme/lenient-overdue')
  expect(names()).not.toContain('github.com/acme/lenient-pending')
  expect(names()).not.toContain('github.com/acme/lenient-fail')
})

test('opens the full attention set from the overflow link', async () => {
  const widget = new NeedsAttention()
  widget.repositories = monitored
  document.body.append(widget)
  await widget.updateComplete
  const link = widget.shadowRoot!.querySelector<HTMLAnchorElement>('p > a')!
  const { names } = await listed(new URL(link.href).search, cappedOverview)
  expect(names().toSorted()).toEqual(
    monitored
      .filter(
        (entry) => !['passed', 'exception'].includes(dashboardHealth(entry)),
      )
      .map(({ repository }) => repository)
      .toSorted(),
  )
  for (const suffix of ['lenient-fail', 'lenient-error', 'lenient-never']) {
    expect(names()).toContain(`github.com/acme/${suffix}`)
  }
})

test.each([undefined, 'passed'] as const)(
  'opens the full map sets with health selection %s',
  async (health) => {
    const map = new RepositoryMap()
    map.repositories = monitored
    if (health) {
      map.filter = health
    }
    document.body.append(map)
    await map.updateComplete
    const fullSet = monitored.filter(
      (entry) => !health || dashboardHealth(entry) === health,
    )
    const root = map.shadowRoot!
    const mapLink = root.querySelector<HTMLAnchorElement>('pb-widget > p > a')!
    const section = [...root.querySelectorAll('section')].find(
      (element) => element.querySelector('h3')?.textContent === 'acme',
    )!
    const sectionLink = section.querySelector<HTMLAnchorElement>('p > a')!
    for (const [link, entries] of [
      [mapLink, fullSet],
      [
        sectionLink,
        fullSet.filter(({ repository }) => ownerName(repository) === 'acme'),
      ],
    ] as const) {
      const { view, names } = await listed(
        new URL(link.href).search,
        cappedOverview,
      )
      expect(names().toSorted()).toEqual(
        entries.map(({ repository }) => repository).toSorted(),
      )
      expect(names()).toContain('github.com/acme/lenient-pending')
      expect(names().includes('github.com/acme/lenient-overdue')).toBe(
        health === undefined,
      )
      const scope =
        view.shadowRoot!.querySelector<ScopeSwitch>('pb-scope-switch')!
      expect(scope.organizations).toEqual(
        [
          ...new Set(
            cappedOverview.repositories.map(({ repository }) =>
              ownerName(repository),
            ),
          ),
        ].toSorted(),
      )
      expect(new URL(link.href).searchParams.get('org')).toBe(
        link === sectionLink ? 'acme' : null,
      )
      view.remove()
    }
  },
)

test('hides archived repositories by default and shows them without the preset', async () => {
  const { view, names, overview } = await listed('')
  const archived = overview.repositories
    .filter((entry) => entry.archived)
    .map((entry) => entry.repository)
  expect(archived).not.toHaveLength(0)
  expect(names()).toHaveLength(overview.repositories.length - archived.length)
  expect(names()).not.toContain(archived[0])
  expect(
    view.shadowRoot?.querySelector('pb-filter-bar')?.getAttribute('label'),
  ).toBe('Search and filter repositories')

  view.search = '?archived='
  await view.updateComplete
  expect(names()).toHaveLength(overview.repositories.length)
  expect(names()).toContain(archived[0])

  view.search = '?archived=true'
  await view.updateComplete
  expect(names()).toEqual(archived)
})

test.each([
  [
    '?status=overdue',
    (entry: RepositoryOverviewEntry) => entry.state === 'overdue',
  ],
  [
    '?status=overdue&status=pending',
    (entry: RepositoryOverviewEntry) =>
      ['overdue', 'pending'].includes(entry.state),
  ],
  [
    '?monitoring=ignored',
    (entry: RepositoryOverviewEntry) =>
      entry.monitoring === 'ignored' && !entry.archived,
  ],
  [
    '?monitoring=lenient',
    (entry: RepositoryOverviewEntry) => entry.monitoring === 'lenient',
  ],
  [
    '?monitoring=ignored&archived=',
    (entry: RepositoryOverviewEntry) => entry.monitoring === 'ignored',
  ],
  [
    '?policy=violates',
    (entry: RepositoryOverviewEntry) =>
      entry.monitoring !== 'ignored' &&
      !entry.archived &&
      entry.policy?.reasons.some(({ outcome }) => outcome !== 'waived') ===
        true,
  ],
  [
    '?policy=meets',
    (entry: RepositoryOverviewEntry) =>
      entry.monitoring !== 'ignored' &&
      !entry.archived &&
      entry.policy?.reasons.length === 0,
  ],
  [
    '?policy=waived',
    (entry: RepositoryOverviewEntry) => entry.policy?.outcome === 'waived',
  ],
  [
    '?policy=violates&policy=meets',
    (entry: RepositoryOverviewEntry) =>
      entry.monitoring !== 'ignored' &&
      !entry.archived &&
      entry.policy !== undefined &&
      entry.policy !== null &&
      entry.policy.outcome !== 'waived',
  ],
  [
    '?q=WIDGET',
    (entry: RepositoryOverviewEntry) =>
      entry.repository.includes('widget') && !entry.archived,
  ],
])('filters the loaded overview by %s', async (search, predicate) => {
  const { names, overview } = await listed(search)
  const expected = overview.repositories
    .filter(predicate)
    .map((entry) => entry.repository)
  expect(expected).not.toHaveLength(0)
  expect(names().toSorted()).toEqual(expected.toSorted())
})

// @verifies REQ-0039. A repository with no Rule Set in force and an ignored one match no policy state.
test('lists the policy fixtures under their policy state', async () => {
  const names = async (search: string) =>
    (await listed(search)).names().toSorted()
  const named = (...ids: string[]) =>
    ids.map((id) => `github.com/acme/policy-${id}`).toSorted()
  expect(await names('?policy=violates')).toEqual(
    [
      ...named(
        'missing',
        'outdated',
        'failing',
        'no-evidence',
        'lenient',
        'waiver-expired',
      ),
      'github.com/acme/return-navigation',
    ].toSorted(),
  )
  expect(await names('?policy=meets')).toEqual(named('met'))
  expect(await names('?policy=waived')).toEqual(named('waived', 'waiver-soon'))
})

// @verifies REQ-0039, REQ-0049.
test('reads the overview of one assignment and outcome from the ledger and reloads without it', async () => {
  const fetch = vi.fn(async (target: string) =>
    Response.json(respond(target)!.body),
  )
  vi.stubGlobal('fetch', fetch)
  const { search } = new URL(
    reviewTargets.repositoryAssignment,
    location.origin,
  )
  const filter = new URLSearchParams(search)
  const [source, path, ref, position] = JSON.parse(filter.get('assignment')!)
  const view = new RepositoriesView()
  view.search = search
  document.body.append(view)
  const names = () =>
    [
      ...(view.shadowRoot
        ?.querySelector('pb-data-table')
        ?.shadowRoot?.querySelectorAll('tbody th a') ?? []),
    ].map((link) => link.getAttribute('aria-label')!)
  const query = new URLSearchParams({
    include_archived: 'true',
    policy_source: source,
    policy_path: path,
    policy_ref: ref,
    assignment: String(position),
    outcome: filter.get('outcome')!,
  })
  const scoped = (
    respond(`/v1/repositories/overview?${query}`)!.body as RepositoryOverview
  ).repositories.map((entry) => entry.repository)
  expect(scoped.length).toBeGreaterThan(0)
  await vi.waitFor(() => expect(names().toSorted()).toEqual(scoped.toSorted()))
  expect(fetch).toHaveBeenCalledWith(
    `/v1/repositories/overview?${query}`,
    expect.anything(),
  )
  const bar = view.shadowRoot!.querySelector<FilterBar>('pb-filter-bar')!
  await bar.updateComplete
  const chips = bar.shadowRoot!.textContent!.replace(/\s+/gu, ' ')
  expect(chips).toContain(`assignment: ${position + 1} of ${source}/`)
  expect(chips).toContain('outcome: Outdated')

  view.search = '?assignment=not-json&outcome=met'
  await vi.waitFor(() =>
    expect(fetch).toHaveBeenLastCalledWith(
      '/v1/repositories/overview?include_archived=true',
      expect.anything(),
    ),
  )
  await vi.waitFor(() => expect(names().length).toBeGreaterThan(scoped.length))
})

// @verifies REQ-0039. Waived is an outcome of the assignment filter and is forwarded to the ledger.
test('forwards the waived outcome of an assignment to the ledger', async () => {
  const fetch = vi.fn(async (target: string) =>
    Response.json(respond(target)!.body),
  )
  vi.stubGlobal('fetch', fetch)
  const { search } = new URL(
    reviewTargets.repositoryAssignment,
    location.origin,
  )
  const filter = new URLSearchParams(search)
  filter.set('outcome', 'waived')
  const [source, path, ref, position] = JSON.parse(filter.get('assignment')!)
  const view = new RepositoriesView()
  view.search = `?${filter}`
  document.body.append(view)
  await vi.waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      `/v1/repositories/overview?${new URLSearchParams({
        include_archived: 'true',
        policy_source: source,
        policy_path: path,
        policy_ref: ref,
        assignment: String(position),
        outcome: 'waived',
      })}`,
      expect.anything(),
    ),
  )
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('pb-filter-bar')).not.toBeNull(),
  )
  const bar = view.shadowRoot!.querySelector<FilterBar>('pb-filter-bar')!
  await bar.updateComplete
  expect(bar.shadowRoot!.textContent!.replace(/\s+/gu, ' ')).toContain(
    'outcome: Waived',
  )
})

test('explains an empty filtered result and offers status filters from cells', async () => {
  const { view, names } = await listed('?q=no-such-repository')
  expect(names()).toEqual([])
  expect(
    view.shadowRoot?.querySelector('pb-empty-state')?.getAttribute('heading'),
  ).toBe('No matching repositories')

  view.search = ''
  await view.updateComplete
  const table = view.shadowRoot!.querySelector<DataTable>('pb-data-table')!
  const button = table.shadowRoot!.querySelector<HTMLButtonElement>(
    'tbody tr:first-child button[aria-label^="Filter by status"]',
  )
  expect(button).toBeTruthy()
  const changes: unknown[] = []
  view.addEventListener('filter-change', (event) =>
    changes.push((event as CustomEvent).detail),
  )
  button!.click()
  expect(changes).toHaveLength(1)
  expect(
    new URLSearchParams((changes[0] as { search: string }).search).get(
      'status',
    ),
  ).toBeTruthy()
})
