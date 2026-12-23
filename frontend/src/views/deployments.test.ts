// @verifies REQ-0004, REQ-0015, REQ-0016, REQ-0034.
import { afterEach, expect, test, vi } from 'vitest'
import { respond } from '../../../tools/preview/fixtures.mjs'
import type { Deployment, ReleaseSummary } from '../api/client'
import { CockpitApp } from '../components/app'
import type { DataTable } from '../components/pb-data-table'
import type { Presets } from '../components/pb-presets'
import type { StatusPill } from '../components/pb-status-pill'
import type { DeploymentsView } from './deployments'
import { releasePath } from './evidence-address'

const owner = 'github.com/acme/infrastructure'
const production = JSON.stringify([owner, 'production'])

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Serves the preview fixtures; an override answers the paths it returns a body for. */
function mockPreview(override: (path: URL) => unknown = () => undefined) {
  const fetch = vi.fn(async (path: string) => {
    const replaced = override(new URL(path, window.location.origin))
    if (replaced instanceof Error) {
      return Response.json({ code: 'ledger_unavailable' }, { status: 503 })
    }
    if (replaced !== undefined) {
      return Response.json(replaced)
    }
    const { body, status } = respond(path)!
    return Response.json(body, { status })
  })
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  return fetch
}

/** Every page of a fixture list, as the client reads it. */
function allPages<T>(
  path: string,
  cursor: (entry: T) => string,
  extra: Record<string, string> = {},
): T[] {
  const entries: T[] = []
  let page: T[] = []
  do {
    const query = new URLSearchParams({ limit: '100', ...extra })
    if (page.length > 0) {
      query.set('before', cursor(page.at(-1)!))
    }
    page = respond(`${path}?${query}`)!.body as T[]
    entries.push(...page)
  } while (page.length === 100)
  return entries
}

const current = () =>
  allPages<Deployment>('/v1/deployments', (entry) => entry.id)
const checkOf = (entry: Deployment) => entry.evidence?.overall ?? 'none'
const countOf = (entries: Deployment[], check: string) =>
  entries.filter((entry) => checkOf(entry) === check).length

async function open(path: string) {
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const view = app.shadowRoot!.querySelector<DeploymentsView>('pb-deployments')!
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector('pb-data-table, pb-empty-state'),
    ).not.toBeNull(),
  )
  return { app, view, root: view.shadowRoot! }
}

const text = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/gu, ' ').replaceAll('\u00a0', ' ').trim()

async function rowsOf(root: ShadowRoot) {
  const table = root.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  return [
    ...table.shadowRoot!.querySelectorAll<HTMLTableRowElement>(
      'tbody tr:has(td)',
    ),
  ]
}

function groupHeadings(root: ShadowRoot) {
  return [
    ...root
      .querySelector<DataTable>('pb-data-table')!
      .shadowRoot!.querySelectorAll('th[scope="rowgroup"]'),
  ].map((heading) => text(heading))
}

test('lists every current deployment grouped by target with the worst check first', async () => {
  const fetch = mockPreview()
  const { root } = await open('/evidence?tab=deployments')
  expect(root.querySelector('h1.assistive')?.textContent).toBe('Deployments')
  const table = root.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  expect(
    [...table.shadowRoot!.querySelectorAll('thead th')].map((cell) =>
      text(cell),
    ),
  ).toEqual([
    'Target',
    'Repository',
    'Release',
    'Check',
    'Evidenced',
    'Deployed',
    'Reported by',
    'State',
  ])
  const entries = current()
  const rows = await rowsOf(root)
  expect(rows).toHaveLength(entries.length)
  expect(groupHeadings(root).length).toBeGreaterThan(1)

  const productionRows = rows.slice(0, 4)
  expect(
    productionRows.map(
      (row) =>
        row.querySelector<StatusPill>('pb-status-pill')?.status ??
        text(row.cells[3]),
    ),
  ).toEqual(['ERROR', 'FAIL', 'Not recorded', 'PASS'])
  const release = rows
    .find((row) => row.querySelector('a[aria-label$="return-navigation"]'))!
    .querySelector<HTMLAnchorElement>('td a[href^="/releases/"]')!
  expect(release.getAttribute('href')).toBe(
    `${releasePath('github.com/acme/return-navigation', '2.0')}?mine=0`,
  )
  const states = new Set(rows.map((row) => text(row.cells[7])))
  expect(states).toEqual(
    new Set(['Release recorded', 'Commit only', 'Release not recorded']),
  )
  const unknown = rows.find(
    (row) => text(row.cells[7]) === 'Release not recorded',
  )!
  expect(text(unknown.cells[3])).toBe('Commit unknown')
  expect(text(unknown.cells[4])).toBe('No release')

  const paths = fetch.mock.calls.map(
    ([path]) => new URL(path, window.location.origin).pathname,
  )
  expect(paths).toEqual(
    expect.arrayContaining(['/v1/deployments', '/v1/repositories/overview']),
  )
})

// @verifies REQ-0034.
test('states the verdict of the release a deployment runs where the latest releases give it', async () => {
  mockPreview()
  const { root } = await open('/evidence?tab=deployments&group=none')
  const rows = await rowsOf(root)
  const latest = allPages<Required<ReleaseSummary>>(
    '/v1/releases/latest',
    (entry) =>
      JSON.stringify({ repository: entry.repository, version: entry.version }),
    { verdict: 'true' },
  )
  const verdictOf = (deployment: Deployment) =>
    latest.find(
      (entry) =>
        entry.repository === deployment.repository &&
        entry.version === deployment.version,
    )?.verdict.state
  const words = {
    full: 'Evidenced in full',
    not_full: 'Not in full',
    not_knowable: 'Not knowable',
  }
  const expected = current().map((deployment) => {
    if (
      deployment.version === null ||
      deployment.state === 'release_not_recorded'
    ) {
      return 'No release'
    }
    const state = verdictOf(deployment)
    return state ? words[state] : 'Not the latest release'
  })
  const cells = rows.map((row) => text(row.cells[4])!)
  expect([...cells].sort()).toEqual([...expected].sort())
  expect(cells).toContain('No release')
  expect(cells.some((cell) => Object.values(words).includes(cell))).toBe(true)
})

// @verifies REQ-0034.
test('shows the deployments without the column Evidenced when the verdicts cannot be read', async () => {
  mockPreview((path) =>
    path.searchParams.get('verdict') === 'true'
      ? new Error('unavailable')
      : undefined,
  )
  const { root } = await open('/evidence?tab=deployments')
  const table = root.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  expect(
    [...table.shadowRoot!.querySelectorAll('thead th')].map((cell) =>
      text(cell),
    ),
  ).not.toContain('Evidenced')
})

// @verifies REQ-0034, REQ-0067.
test('answers how many deployments run something unchecked, linking to their list', async () => {
  mockPreview()
  const { root } = await open('/evidence?tab=deployments')
  const entries = current()
  const unchecked = entries.filter((entry) => checkOf(entry) !== 'PASS')
  const verdict = root.querySelector('#verdict')!
  expect(text(verdict)).toBe(
    `${unchecked.length} deployments run something whose CI run did not pass or is not recorded.`,
  )
  const open_ = verdict.querySelector('a')
  expect(open_!.getAttribute('href')).toBe(
    '/evidence?tab=deployments&check=FAIL&check=ERROR&check=none&mine=0',
  )
  open_!.click()
  await vi.waitFor(async () =>
    expect(await rowsOf(root)).toHaveLength(unchecked.length),
  )
})

// @verifies REQ-0034.
test('folds how the list is counted into one closed disclosure at the end', async () => {
  mockPreview()
  const { root } = await open('/evidence?tab=deployments')
  const notes = root.querySelector<HTMLDetailsElement>('#counting')!
  expect(notes.open).toBe(false)
  expect(text(notes.querySelector('summary'))).toBe('How is this counted?')
  expect(text(notes)).toContain('Check is the CI run of the deployed commit')
  expect(notes.querySelector('a')?.getAttribute('href')).toMatch(
    /^\/glossary.*#evidenced-in-full$/u,
  )
})

// @verifies REQ-0034.
test('names the authentication only where it is not GitHub OIDC', async () => {
  mockPreview()
  const { root } = await open('/evidence?tab=deployments')
  const table = root.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  expect(table.shadowRoot!.textContent).not.toContain('GitHub OIDC')
  expect(
    table.shadowRoot!.querySelectorAll('pb-status-pill[status="API key"]'),
  ).toHaveLength(
    current().filter(({ auth_method }) => auth_method === 'api_key').length,
  )
})

// @verifies REQ-0034.
test('says in one sentence that every deployment runs a passed commit', async () => {
  const [passed] = current().filter((entry) => checkOf(entry) === 'PASS')
  mockPreview((path) =>
    path.pathname === '/v1/deployments' ? [passed] : undefined,
  )
  const { root } = await open('/evidence?tab=deployments')
  expect(text(root.querySelector('#verdict'))).toBe(
    'Every deployment runs something whose CI run passed.',
  )
})

// @verifies REQ-0034, REQ-0036.
test('offers the presets All, CI run failed and No CI run recorded with counts and filters without a read', async () => {
  const fetch = mockPreview()
  const { app, root } = await open('/evidence?tab=deployments&check=FAIL')
  const entries = current()
  const presets = root.querySelector<Presets>('pb-presets')!
  expect(
    presets.items.map(({ label, href, count, current: selected }) => [
      label,
      href,
      count,
      selected,
    ]),
  ).toEqual([
    ['All', '/evidence?tab=deployments', entries.length, false],
    [
      'CI run failed',
      '/evidence?tab=deployments&check=FAIL',
      countOf(entries, 'FAIL'),
      true,
    ],
    [
      'No CI run recorded',
      '/evidence?tab=deployments&check=none',
      countOf(entries, 'none'),
      false,
    ],
  ])
  expect(await rowsOf(root)).toHaveLength(countOf(entries, 'FAIL'))
  const reads = fetch.mock.calls.length
  await presets.updateComplete
  presets.shadowRoot!.querySelectorAll<HTMLAnchorElement>('a')[2]!.click()
  await app.updateComplete
  await vi.waitFor(async () =>
    expect(await rowsOf(root)).toHaveLength(countOf(entries, 'none')),
  )
  expect(fetch.mock.calls).toHaveLength(reads)
})

// @verifies REQ-0034, REQ-0036.
test.each([
  ['target', `target=${encodeURIComponent(production)}`],
  ['repository', 'repository=github.com%2Facme%2Ffailing-evidence'],
  ['reported-by', `reported-by=${encodeURIComponent(owner)}`],
  ['authentication', 'authentication=api_key'],
  ['search', 'q=evidence-error'],
])('filters by %s from the address', async (_, filter) => {
  mockPreview()
  const { root } = await open(`/evidence?tab=deployments&${filter}`)
  const rows = await rowsOf(root)
  const entries = current()
  expect(rows.length).toBeGreaterThan(0)
  expect(rows.length).toBeLessThan(entries.length)
  expect(text(root.querySelector('[role="status"]'))).toBe(
    `${rows.length} matching ${rows.length === 1 ? 'deployment' : 'deployments'}`,
  )
})

// @verifies REQ-0034, REQ-0018.
test('keeps the grouping and the order in the address', async () => {
  mockPreview()
  const { app, root } = await open(
    '/evidence?tab=deployments&group=repository&sort=deployed&dir=desc',
  )
  const entries = current()
  const sizes = new Map<string, number>()
  for (const { repository } of entries) {
    sizes.set(repository, (sizes.get(repository) ?? 0) + 1)
  }
  const headed = [...sizes.values()].filter((size) => size > 1)
  expect(headed.length).toBeGreaterThan(0)
  expect(headed.length).toBeLessThan(sizes.size)
  // A repository with one deployment has no heading, its row stands alone.
  expect(groupHeadings(root)).toHaveLength(headed.length)
  expect(await rowsOf(root)).toHaveLength(entries.length)
  const table = root.querySelector<DataTable>('pb-data-table')!
  expect(
    table.shadowRoot!.querySelector('th[aria-sort="descending"]')?.textContent,
  ).toContain('Deployed')

  const select = root.querySelector('select')!
  expect(select.value).toBe('repository')
  select.value = 'none'
  select.dispatchEvent(new Event('change'))
  await app.updateComplete
  await vi.waitFor(() =>
    expect(new URLSearchParams(location.search).get('group')).toBe('none'),
  )
  await vi.waitFor(() => expect(groupHeadings(root)).toEqual([]))
  expect(await rowsOf(root)).toHaveLength(entries.length)
  expect(location.search).toContain('sort=deployed&dir=desc')

  select.value = 'target'
  select.dispatchEvent(new Event('change'))
  await vi.waitFor(() =>
    expect(new URLSearchParams(location.search).has('group')).toBe(false),
  )
})

// @verifies REQ-0034.
test('tells a filter without matches apart from an empty ledger', async () => {
  mockPreview()
  const { root } = await open('/evidence?tab=deployments&q=unrecorded-target')
  expect(root.querySelector('pb-empty-state')).toHaveProperty(
    'heading',
    'No matching deployments',
  )
  expect(root.querySelector('#verdict')).toBeNull()

  document.body.replaceChildren()
  mockPreview((path) => (path.pathname === '/v1/deployments' ? [] : undefined))
  const empty = await open('/evidence?tab=deployments')
  expect(empty.root.querySelector('pb-empty-state')).toHaveProperty(
    'message',
    'No deployment has been recorded yet.',
  )
})

// @verifies REQ-0063.
test('leads the former deployment list to the tab with its filters', async () => {
  mockPreview()
  await open('/deployments?evidence=No+evidence&evidence=FAIL&repository=a')
  expect(location.pathname).toBe('/evidence')
  const params = new URLSearchParams(location.search)
  expect(params.get('tab')).toBe('deployments')
  expect(params.getAll('check')).toEqual(['none', 'FAIL'])
  expect(params.get('repository')).toBe('a')
})

// @verifies REQ-0077.
test('labels the tabs Releases and Deployments with their counts in the scope', async () => {
  mockPreview()
  const { app } = await open('/evidence?tab=deployments&org=acme')
  const inAcme = (repository: string) => repository.split('/').at(-2) === 'acme'
  const releases = allPages<ReleaseSummary>('/v1/releases/latest', (entry) =>
    JSON.stringify({ repository: entry.repository, version: entry.version }),
  ).filter(({ repository }) => inAcme(repository)).length
  const deployments = current().filter(({ repository }) =>
    inAcme(repository),
  ).length
  const shell = app.shadowRoot!.querySelector('pb-app-shell')!
  await vi.waitFor(() =>
    expect(
      [
        ...shell
          .querySelector('pb-deployments')!
          .shadowRoot!.querySelector('pb-evidence-tabs')!
          .shadowRoot!.querySelectorAll('nav[aria-label="Evidence"] a'),
      ].map((link) => text(link)),
    ).toEqual(['Runs', `Releases ${releases}`, `Deployments ${deployments}`]),
  )
})

// @verifies REQ-0020.
test('keeps the last data when a refresh fails', async () => {
  mockPreview()
  const { view, root } = await open('/evidence?tab=deployments')
  const before = (await rowsOf(root)).length
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({}, { status: 503 })),
  )
  root
    .querySelector('.headline > pb-refresh-status')!
    .shadowRoot!.querySelector('button')!
    .click()
  await vi.waitFor(() =>
    expect(view.shadowRoot!.textContent).toContain(
      'Showing the last data received',
    ),
  )
  expect(await rowsOf(root)).toHaveLength(before)
})
