// @verifies REQ-0004, REQ-0015, REQ-0016, REQ-0030, REQ-0031, REQ-0036.
import { afterEach, expect, test, vi } from 'vitest'
import { CockpitApp } from '../components/app'
import type { Deployment, ReleaseSummary } from '../api/client'
import type { DataTable } from '../components/pb-data-table'
import type { Presets } from '../components/pb-presets'
import type { StatusPill } from '../components/pb-status-pill'
import { respond } from '../../../tools/preview/fixtures.mjs'
import type { ReleasesView } from './releases'
import { releasePath } from './evidence-address'

const repository = 'github.com/acme/return-navigation'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Override = (path: URL) => unknown

/** Serves the preview fixtures; an override answers the paths it returns a body for. */
function mockPreview(override: Override = () => undefined) {
  const fetch = vi.fn(async (path: string) => {
    const replaced = override(new URL(path, window.location.origin))
    if (replaced !== undefined) {
      return Response.json(replaced)
    }
    const fixture = respond(path)!
    return Response.json(fixture.body, { status: fixture.status })
  })
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  return fetch
}

/** Every page of a fixture list, as the client reads it. */
function allPages<T>(path: string, cursor: (entry: T) => string): T[] {
  const entries: T[] = []
  let page: T[] = []
  do {
    const query = new URLSearchParams({ limit: '100' })
    if (page.length > 0) {
      query.set('before', cursor(page.at(-1)!))
    }
    page = respond(`${path}?${query}`)!.body as T[]
    entries.push(...page)
  } while (page.length === 100)
  return entries
}

const latest = () =>
  allPages<ReleaseSummary>('/v1/releases/latest', (entry) =>
    JSON.stringify({ repository: entry.repository, version: entry.version }),
  )

const checkCount = (entries: ReleaseSummary[], check: string) =>
  entries.filter((entry) => (entry.evidence?.overall ?? 'none') === check)
    .length

async function open(path: string) {
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const view = app.shadowRoot!.querySelector<ReleasesView>('pb-releases')!
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector('pb-data-table, pb-empty-state'),
    ).not.toBeNull(),
  )
  return { app, view, root: view.shadowRoot! }
}

const text = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/gu, ' ').trim()

async function rowsOf(root: ShadowRoot) {
  const table = root.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  return [
    ...table.shadowRoot!.querySelectorAll<HTMLTableRowElement>('tbody tr'),
  ]
}

test('lists the latest release of each repository with its check, commit, reporter and where it runs', async () => {
  const fetch = mockPreview()
  const { root } = await open('/evidence?tab=releases')
  expect(root.querySelector('h1.assistive')?.textContent).toBe('Releases')
  const table = root.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  expect(
    [...table.shadowRoot!.querySelectorAll('thead th')].map((cell) =>
      text(cell),
    ),
  ).toEqual([
    'Release',
    'Repository',
    'Released',
    'Check',
    'Commit',
    'Reported by',
    'Where it runs',
  ])
  const entries = latest()
  const rows = await rowsOf(root)
  expect(rows).toHaveLength(entries.length)

  const attention = entries.length - checkCount(entries, 'PASS')
  const checks = rows.map(
    (row) => row.querySelector<StatusPill>('pb-status-pill')?.status ?? 'none',
  )
  expect(checks.slice(0, attention).every((check) => check !== 'PASS')).toBe(
    true,
  )
  expect(checks.slice(attention).every((check) => check === 'PASS')).toBe(true)
  const missing = rows.find(
    (row) => row.querySelector('pb-status-pill') === null,
  )!
  expect(text(missing.cells[3])).toBe('Not recorded')

  const navigation = rows.find((row) =>
    row.querySelector(`a[aria-label="${repository}"]`),
  )!
  const release = navigation.querySelector<HTMLAnchorElement>('th a')!
  expect(release.textContent).toBe('2.0')
  expect(release.getAttribute('href')).toBe(
    `${releasePath(repository, '2.0')}?mine=0`,
  )
  expect(navigation.querySelector('pb-commit-link')).not.toBeNull()
  const deployed = (
    respond('/v1/deployments?limit=100')!.body as Deployment[]
  ).filter(
    (deployment) =>
      deployment.repository === repository && deployment.version === '2.0',
  )
  expect(deployed.length).toBeGreaterThan(0)
  for (const { target } of deployed) {
    expect(text(navigation.cells[6])).toContain(target.name)
  }
  const reporter = text(navigation.cells[5])!
  const entry = entries.find(
    (candidate) => candidate.repository === repository,
  )!
  expect(reporter).toContain(entry.sender)
  expect(reporter).toMatch(/GitHub OIDC|API key/u)

  const undeployed = rows.find((row) => text(row.cells[6]) === 'Not deployed')
  expect(undeployed).toBeDefined()

  const markup = rows.find((row) =>
    row.querySelector('th a')?.textContent?.startsWith('release-<'),
  )!
  expect(markup.querySelector('img')).toBeNull()

  const paths = fetch.mock.calls.map(
    ([path]) => new URL(path, window.location.origin).pathname,
  )
  expect(paths).toEqual(
    expect.arrayContaining([
      '/v1/releases/latest',
      '/v1/deployments',
      '/v1/repositories/overview',
    ]),
  )
})

// @verifies REQ-0030, REQ-0067.
test('answers how the CI runs of the release commits ended, each number linking to its list', async () => {
  mockPreview()
  const { root } = await open('/evidence?tab=releases')
  const entries = latest()
  const [failed, errors, none] = ['FAIL', 'ERROR', 'none'].map((check) =>
    checkCount(entries, check),
  )
  expect(failed! * errors! * none!).toBeGreaterThan(0)
  const verdict = root.querySelector('#verdict')!
  expect(text(verdict)?.replaceAll('\u00a0', ' ')).toBe(
    `${entries.length} repositories have a release. The CI run of ${failed} release ${failed === 1 ? 'commit' : 'commits'} failed, ${errors} could not run and ${none} ${none === 1 ? 'has' : 'have'} none recorded.`,
  )
  expect(
    [...verdict.querySelectorAll('a')].map((link) => [
      link.textContent?.replaceAll('\u00a0', ' '),
      link.getAttribute('href'),
    ]),
  ).toEqual([
    [`${entries.length} repositories`, '/evidence?tab=releases&mine=0'],
    [
      `${failed} release ${failed === 1 ? 'commit' : 'commits'}`,
      '/evidence?tab=releases&check=FAIL&mine=0',
    ],
    [`${errors}`, '/evidence?tab=releases&check=ERROR&mine=0'],
    [`${none}`, '/evidence?tab=releases&check=none&mine=0'],
  ])
})

// @verifies REQ-0030.
test.each([
  [
    'every commit passed',
    [{ evidence: { overall: 'PASS' } }, { evidence: { overall: 'PASS' } }],
    '2 repositories have a release. The CI run of every release commit passed.',
  ],
  [
    'only failures',
    [{ evidence: { overall: 'FAIL' } }, { evidence: { overall: 'PASS' } }],
    '2 repositories have a release. The CI run of 1 release commit failed.',
  ],
  [
    'none recorded and none failed',
    [{ evidence: null }],
    '1 repository has a release. The CI run of 0 release commits failed and 1 has none recorded.',
  ],
] as const)('words the verdict when %s', async (_, checks, sentence) => {
  const base = latest()[0]!
  const entries = checks.map((check, index) => ({
    ...base,
    repository: `github.com/acme/r${index}`,
    evidence: check.evidence && {
      overall: check.evidence.overall,
      completed_rule_sets: [],
    },
  }))
  mockPreview((path) =>
    path.pathname === '/v1/releases/latest' ? entries : undefined,
  )
  const { root } = await open('/evidence?tab=releases')
  await vi.waitFor(() =>
    expect(
      text(root.querySelector('#verdict'))?.replaceAll('\u00a0', ' '),
    ).toBe(sentence),
  )
})

// @verifies REQ-0030, REQ-0036.
test('offers the presets All, Failed and No CI run recorded with their counts and filters without a read', async () => {
  const fetch = mockPreview()
  const { app, root } = await open('/evidence?tab=releases&check=FAIL')
  const entries = latest()
  const presets = root.querySelector<Presets>('pb-presets')!
  expect(
    presets.items.map(({ label, href, count, current }) => [
      label,
      href,
      count,
      current,
    ]),
  ).toEqual([
    ['All', '/evidence?tab=releases', entries.length, false],
    [
      'Failed',
      '/evidence?tab=releases&check=FAIL',
      checkCount(entries, 'FAIL'),
      true,
    ],
    [
      'No CI run recorded',
      '/evidence?tab=releases&check=none',
      checkCount(entries, 'none'),
      false,
    ],
  ])
  const rows = await rowsOf(root)
  expect(rows).toHaveLength(checkCount(entries, 'FAIL'))
  const reads = fetch.mock.calls.length
  await presets.updateComplete
  presets.shadowRoot!.querySelectorAll<HTMLAnchorElement>('a')[2]!.click()
  await app.updateComplete
  await vi.waitFor(async () =>
    expect(await rowsOf(root)).toHaveLength(checkCount(entries, 'none')),
  )
  expect(new URLSearchParams(location.search).get('check')).toBe('none')
  expect(fetch.mock.calls).toHaveLength(reads)
})

// @verifies REQ-0030, REQ-0036.
test('sends reported by, repositories and search to the ledger and keeps them for later pages', async () => {
  const fetch = mockPreview()
  await open(
    '/evidence?tab=releases&q=PROJECT+1.0&reported-by=ci%40example.com&reported-by=release+bot',
  )
  const reads = fetch.mock.calls
    .map(([path]) => new URL(path, window.location.origin))
    // The Evidence navigation reads the unfiltered list for the count on the tab.
    .filter(
      (url) =>
        url.pathname === '/v1/releases/latest' && url.searchParams.has('q'),
    )
  expect(reads.length).toBeGreaterThan(0)
  for (const { searchParams } of reads) {
    expect(searchParams.get('q')).toBe('PROJECT 1.0')
    expect(searchParams.getAll('sender')).toEqual([
      'ci@example.com',
      'release bot',
    ])
    expect(searchParams.has('evidence')).toBe(false)
  }
})

// @verifies REQ-0030.
test('shows a filter without matches apart from an empty ledger', async () => {
  mockPreview()
  const { root } = await open('/evidence?tab=releases&q=unrecorded')
  expect(root.querySelector('pb-empty-state')).toHaveProperty(
    'heading',
    'No matching releases',
  )
  expect(root.querySelector('pb-filter-bar')).not.toBeNull()

  document.body.replaceChildren()
  mockPreview((path) =>
    path.pathname === '/v1/releases/latest' ? [] : undefined,
  )
  const empty = await open('/evidence?tab=releases')
  expect(empty.root.querySelector('pb-empty-state')).toHaveProperty(
    'message',
    'No release has been recorded yet.',
  )
  expect(empty.root.querySelector('#verdict')).toBeNull()
})

// @verifies REQ-0030, REQ-0062.
test('lists only the releases of the organization in the scope', async () => {
  mockPreview()
  const { root } = await open('/evidence?tab=releases&org=acme')
  const inOrganization = latest().filter(
    (entry) => entry.repository.split('/').at(-2) === 'acme',
  )
  await vi.waitFor(async () =>
    expect(await rowsOf(root)).toHaveLength(inOrganization.length),
  )
  expect(root.querySelector('pb-scope-switch')).not.toBeNull()
})

// @verifies REQ-0030.
test('lists every release of one repository with a sentence that links back to all', async () => {
  const fetch = mockPreview()
  const longHistory = 'github.com/acme/long-history'
  const { root } = await open(
    `/evidence?tab=releases&repository=${encodeURIComponent(longHistory)}`,
  )
  const rows = await rowsOf(root)
  const versions = rows.map((row) => row.querySelector('th a')?.textContent)
  expect(versions).toHaveLength(12)
  expect(
    fetch.mock.calls
      .map(([target]) => target)
      .find((target) => target.startsWith('/v1/releases')),
  ).toBe(`/v1/releases?limit=100&repository=${encodeURIComponent(longHistory)}`)
  expect(
    text(root.querySelector('#verdict'))?.replaceAll('\u00a0', ' '),
  ).toMatch(
    new RegExp(`^${longHistory} has 12 releases\\. The CI run of `, 'u'),
  )
  const back = [...root.querySelectorAll('p a')].find(
    (link) => link.textContent === 'All repositories',
  )!
  expect(back.closest('p')?.textContent).toContain(
    `Every release of ${longHistory}, newest first.`,
  )
  expect(back.getAttribute('href')).toBe('/evidence?tab=releases')
  expect(root.querySelector('pb-scope-switch')).toBeNull()
})

// @verifies REQ-0030, REQ-0069.
test('states what Check means and that the list holds the latest release of each repository', async () => {
  mockPreview()
  const { root } = await open('/evidence?tab=releases')
  const definition = text(root.querySelector('p.muted:last-of-type'))
  expect(definition).toContain('Check is the CI run of the release commit')
  expect(definition).toContain('evidenced in full is on its page')
  expect(definition).toContain(
    'The list holds the latest release of each repository; older releases are listed per repository.',
  )
})

// @verifies REQ-0020.
test('reads every list again on refresh and keeps the last data when a read fails', async () => {
  let version = '2.0'
  mockPreview((path) => {
    if (path.pathname !== '/v1/releases/latest') {
      return
    }
    return (
      respond(`${path.pathname}${path.search}`)!.body as ReleaseSummary[]
    ).map((entry) =>
      entry.repository === repository ? { ...entry, version } : entry,
    )
  })
  const { app, view, root } = await open('/evidence?tab=releases')
  const shown = async () =>
    (await rowsOf(root))
      .find((row) => row.querySelector(`a[aria-label="${repository}"]`))
      ?.querySelector('th a')?.textContent
  await vi.waitFor(async () => expect(await shown()).toBe('2.0'))
  const refresh = app
    .shadowRoot!.querySelector('pb-app-shell')!
    .shadowRoot!.querySelector('pb-refresh-status')!
    .shadowRoot!.querySelector('button')!
  version = '3.0'
  refresh.click()
  await vi.waitFor(async () => expect(await shown()).toBe('3.0'))

  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({}, { status: 503 })),
  )
  refresh.click()
  await vi.waitFor(() =>
    expect(view.shadowRoot!.textContent).toContain(
      'Showing the last data received',
    ),
  )
  expect(await shown()).toBe('3.0')
})
