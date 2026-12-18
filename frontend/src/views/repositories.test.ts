// @verifies REQ-0039 and REQ-0036.
import { afterEach, expect, test, vi } from 'vitest'
import {
  fixtureTargets,
  respond,
  reviewTargets,
} from '../../../tools/preview/fixtures.mjs'
import type { RepositoryOverview } from '../api/client'
import type { DataTable } from '../components/pb-data-table'
import type { FilterBar } from '../components/pb-filter-bar'
import type { ScopeSwitch } from '../components/pb-scope-switch'
import type { RelativeTime } from '../components/pb-relative-time'
import { NeedsAttention } from '../components/pb-needs-attention'
import { RepositoryMap } from '../components/pb-repository-map'
import { ownerName } from '../components/pb-short-name'
import type { Presets } from '../components/pb-presets'
import type { StatusPill } from '../components/pb-status-pill'
import {
  repositoryState,
  repositoryStateLabels,
  repositoryStates,
  stateCounts,
} from '../repository-state'
import { withoutScope } from '../scope'
import { RepositoriesView } from './repositories'
import {
  releasePath,
  replacedListParameters,
  repositoryPath,
  Router,
} from './router'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

// @verifies REQ-0039, REQ-0065.
test('lists all overview entries by state, then name, and sorts within the same data', async () => {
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
  const states = () =>
    rows().map((row) => row.querySelector<StatusPill>('pb-status-pill')!.status)
  const rank = (label: string) =>
    repositoryStates.findIndex(
      (state) => repositoryStateLabels[state] === label,
    )
  expect(states().map(rank)).toEqual(
    states()
      .map(rank)
      .toSorted((a, b) => a - b),
  )
  expect([...new Set(states())]).toEqual(
    repositoryStates.map((state) => repositoryStateLabels[state]),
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
    const state = repositoryState(entry)!
    expect(row.querySelector<StatusPill>('pb-status-pill')!.status).toBe(
      repositoryStateLabels[state.state],
    )
    const reason = row.cells[2]!.textContent!.replaceAll('\u00a0', ' ')
    expect(
      reason.includes(state.sentence?.replaceAll('\u00a0', ' ') ?? ''),
    ).toBe(true)
    expect(Boolean(state.sentence)).toBe(state.state !== 'in-order')
    expect(
      row.cells[2]!.querySelector<RelativeTime>('pb-relative-time')?.value,
    ).toBe(state.since)
    const evidence = row.cells[3]!
    const evidenceTime =
      evidence.querySelector<RelativeTime>('pb-relative-time')
    expect(
      entry.last_evidence_at ? evidenceTime?.value : evidence.textContent,
    ).toBe(entry.last_evidence_at ?? '—')
    const releaseCell = row.cells[4]!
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
        row.cells[5]!.querySelector('.stamp-value') ?? row.cells[5]!
      ).textContent?.trim(),
    ).toBe(entry.latest_deployment?.name ?? '—')
    expect(
      entry.latest_deployment ? row.cells[5]!.querySelector('br') : null,
    ).toBeNull()
  }

  const buttons = [...root.querySelectorAll<HTMLButtonElement>('thead button')]
  expect(buttons.map((button) => button.textContent?.trim())).toEqual([
    'Repository',
    'State',
    'Reason',
    'Last evidence reported',
    'Latest release',
    'Latest deployment',
  ])
  expect(
    root.querySelector('[aria-sort="ascending"]')?.textContent?.trim(),
  ).toBe('State')
  for (const state of repositoryStates) {
    const named = rows()
      .filter(
        (row) =>
          row.querySelector<StatusPill>('pb-status-pill')!.status ===
          repositoryStateLabels[state],
      )
      .map((row) => row.querySelector('th a')!.textContent!)
    expect(named).toEqual(named.toSorted((a, b) => a.localeCompare(b)))
  }
  buttons[0]!.click()
  await table().updateComplete
  expect(root.querySelectorAll('[aria-sort]')).toHaveLength(1)
  expect(names()).toEqual(names().toSorted((a, b) => a.localeCompare(b)))

  for (const [index, fact] of [
    [3, 'last_evidence_at'],
    [4, 'latest_release'],
    [5, 'latest_deployment'],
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

/** The names the list shows for a query of the new filter keys, derived from the states. */
function expectedNames(overview: RepositoryOverview, search: string): string[] {
  const params = new URLSearchParams(search)
  const values = (key: string) => params.getAll(key).filter(Boolean)
  const archived = params.has('archived') ? values('archived') : ['false']
  const organization = params.get('org')
  const terms = (params.get('q') ?? '')
    .toLowerCase()
    .split(/\s+/u)
    .filter(Boolean)
  const matches = (selected: string[], value: string | undefined) =>
    selected.length === 0 || selected.includes(value ?? '')
  return overview.repositories
    .filter((entry) => {
      const state = repositoryState(entry)
      return (
        matches(values('s'), state?.state) &&
        matches(values('reason'), state?.reason) &&
        matches(values('mon'), entry.monitoring) &&
        matches(archived, String(entry.archived)) &&
        (organization === null ||
          ownerName(entry.repository) === organization) &&
        terms.every((term) => entry.repository.includes(term))
      )
    })
    .map(({ repository }) => repository)
    .toSorted()
}

// @verifies REQ-0039, REQ-0065.
test('opens the full attention set from the overflow link with the states that need attention', async () => {
  const widget = new NeedsAttention()
  widget.repositories = monitored
  document.body.append(widget)
  await widget.updateComplete
  const link = widget.shadowRoot!.querySelector<HTMLAnchorElement>('p > a')!
  const { search } = new URL(link.href)
  expect(search).toBe('?s=to-fix&s=not-checked')
  const { names } = await listed(search, cappedOverview)
  expect(names().toSorted()).toEqual(expectedNames(cappedOverview, search))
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
    const root = map.shadowRoot!
    const mapLink = root.querySelector<HTMLAnchorElement>('pb-widget > p > a')!
    const section = [...root.querySelectorAll('section')].find(
      (element) => element.querySelector('h3')?.textContent === 'acme',
    )!
    const sectionLink = section.querySelector<HTMLAnchorElement>('p > a')!
    for (const link of [mapLink, sectionLink]) {
      const { search } = new URL(link.href)
      expect(search).toContain(health ? 's=in-order' : 'mon=full&mon=lenient')
      const { view, names } = await listed(search, cappedOverview)
      expect(names().toSorted()).toEqual(expectedNames(cappedOverview, search))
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

// @verifies REQ-0039.
test.each([
  ['health=failed', 's=to-fix'],
  ['health=warning', 's=not-checked&reason=unchecked'],
  ['health=not-run', 's=not-checked&reason=not-synced&reason=no-commit'],
  ['health=exception', 's=exempt&reason=lenient'],
  ['health=passed', 's=in-order'],
  ['status=never_integrated', 'reason=never'],
  ['status=overdue', 'reason=unchecked&reason=lenient'],
  ['status=unknown', 'reason=not-synced&reason=no-commit'],
  ['status=current', ''],
  ['status=pending', ''],
  ['policy=violates', 'reason=requirement'],
  ['policy=waived', ''],
  ['policy=meets', ''],
  ['monitoring=lenient&monitoring=ignored', 'mon=lenient&mon=ignored'],
  ['organization=acme', 'org=acme'],
  [
    'health=failed&health=warning&health=not-run',
    's=to-fix&s=not-checked&reason=requirement&reason=ci-failed&reason=ci-error&reason=unchecked&reason=not-synced&reason=no-commit',
  ],
  [
    'q=widget&health=warning&archived=',
    'q=widget&archived=&s=not-checked&reason=unchecked',
  ],
])('replaces the old address ?%s in place', async (old, replaced) => {
  expect(replacedListParameters(`?${old}`)?.toString()).toBe(replaced)
  window.history.replaceState(null, '', `/repositories?${old}`)
  const length = window.history.length
  const navigate = vi.fn()
  new Router(document.body, navigate).connect()
  expect(window.location.search).toBe(replaced ? `?${replaced}` : '')
  expect(window.history.length).toBe(length)
  expect(navigate).toHaveBeenCalledWith(
    `/repositories${window.location.search}`,
    undefined,
    false,
  )
  const { names, overview } = await listed(window.location.search)
  expect(names().toSorted()).toEqual(
    expectedNames(overview, window.location.search),
  )
})

test('leaves an address of the new filter keys alone', () => {
  expect(replacedListParameters('?s=to-fix&reason=never&mon=full')).toBe(
    undefined,
  )
})

// @verifies REQ-0039, REQ-0065.
test.each(['', '?preview=dashboard-clear', '?org=acme'])(
  'offers presets with counts over the scope for %s',
  async (address) => {
    const overview = respond(
      `${fixtureTargets.repositoryOverview}${address.startsWith('?preview') ? `${address}&` : '?'}include_archived=true`,
    )!.body as RepositoryOverview
    const scope = new URLSearchParams(address).get('org')
    const inScope = overview.repositories.filter(
      ({ repository }) => scope === null || ownerName(repository) === scope,
    )
    const { view } = await listed(`${address || '?'}&q=a&mon=full`, overview)
    view.search = withoutScope(`${address || '?'}&q=a&mon=full`)
    await view.updateComplete
    const presets = view.shadowRoot!.querySelector<Presets>('pb-presets')!
    await presets.updateComplete
    const counts = stateCounts(inScope)
    const unarchived = inScope.filter(({ archived }) => !archived)
    expect(presets.items.map(({ label, count }) => [label, count])).toEqual([
      ['All', unarchived.length],
      ['To fix', counts['to-fix']],
      ['Not checked', counts['not-checked']],
      [
        'Never set up',
        unarchived.filter((entry) => repositoryState(entry)?.reason === 'never')
          .length,
      ],
      ['Exempt', counts.exempt],
      ['In order', counts['in-order']],
    ])
    expect(
      counts['to-fix'] +
        counts['not-checked'] +
        counts.exempt +
        counts['in-order'],
    ).toBe(unarchived.length)
    expect(
      presets.items.filter(({ current }) => current).map(({ label }) => label),
    ).toEqual(['All'])
    const links = [...presets.shadowRoot!.querySelectorAll('a')]
    expect(links.map((link) => link.hasAttribute('aria-current'))).toEqual(
      presets.items.map(({ current }) => current),
    )
    for (const [index, item] of presets.items.entries()) {
      const link = links[index]!
      const params = new URL(link.href).searchParams
      expect(params.get('q')).toBe('a')
      expect(params.getAll('mon')).toEqual(['full'])
      expect(params.get('org')).toBe(scope)
      expect(link.querySelector('.count')!.classList.contains('zero')).toBe(
        item.count === 0,
      )
      params.delete('q')
      params.delete('mon')
      const opened = await listed(`?${params}`, overview)
      expect(opened.names()).toHaveLength(item.count)
      opened.view.remove()
    }
    if (address === '?preview=dashboard-clear') {
      expect(counts['to-fix']).toBe(0)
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

// @verifies REQ-0039, REQ-0065.
test.each([
  '?s=to-fix',
  '?s=to-fix&s=exempt',
  '?s=not-checked&reason=never',
  '?reason=requirement&reason=ci-error',
  '?reason=unchecked',
  '?mon=ignored',
  '?mon=lenient',
  '?mon=ignored&archived=',
  '?s=exempt&mon=ignored',
  '?q=WIDGET',
])('filters the loaded overview by %s', async (search) => {
  const { names, overview } = await listed(search)
  const expected = expectedNames(overview, search)
  expect(expected).not.toHaveLength(0)
  expect(names().toSorted()).toEqual(expected)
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

test('explains an empty filtered result and offers state and reason filters from cells', async () => {
  const { view, names } = await listed('?q=no-such-repository')
  expect(names()).toEqual([])
  expect(
    view.shadowRoot?.querySelector('pb-empty-state')?.getAttribute('heading'),
  ).toBe('No matching repositories')

  view.search = ''
  await view.updateComplete
  const table = view.shadowRoot!.querySelector<DataTable>('pb-data-table')!
  const button = table.shadowRoot!.querySelector<HTMLButtonElement>(
    'tbody tr:first-child button[aria-label="Filter by s: To fix"]',
  )
  expect(button).toBeTruthy()
  expect(
    table.shadowRoot!.querySelector(
      'tbody tr:first-child button[aria-label^="Filter by reason: "]',
    ),
  ).toBeTruthy()
  const changes: unknown[] = []
  view.addEventListener('filter-change', (event) =>
    changes.push((event as CustomEvent).detail),
  )
  button!.click()
  expect(changes).toHaveLength(1)
  expect(
    new URLSearchParams((changes[0] as { search: string }).search).get('s'),
  ).toBe('to-fix')
})
