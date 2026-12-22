// @verifies REQ-0062.
import { html, render } from 'lit'
import { afterEach, expect, test, vi } from 'vitest'
import {
  dashboardOverviews,
  fixtureTargets,
  reportOwner,
  respond,
} from '../../tools/preview/fixtures.mjs'
import type {
  PolicySummary,
  RepositoryOverview,
  RepositoryOverviewEntry,
} from './api/client'
import { CockpitApp } from './components/app'
import type { DataTable } from './components/pb-data-table'
import type { StateCounts } from './components/pb-state-counts'
import { stateCounts } from './repository-state'
import type { ScopeSwitch } from './components/pb-scope-switch'
import {
  classValue,
  defaultMine,
  inScope,
  isMine,
  currentScope,
  organizationOf,
  scoped,
} from './scope'

const overview = respond(fixtureTargets.repositoryOverview)!
  .body as RepositoryOverview
const permissions = overview.repositories.map(
  (entry) => entry.viewer_permission,
)
const mine = overview.repositories.filter(isMine)

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function serve(body?: RepositoryOverview) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (body && url.startsWith('/v1/repositories/overview')) {
        return Response.json(body)
      }
      const answer = respond(url)
      return answer
        ? Response.json(answer.body, { status: answer.status })
        : new Response('', { status: 404 })
    }),
  )
}

async function open(path: string, body?: RepositoryOverview) {
  serve(body)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  return app
}

const view = (app: CockpitApp, selector: string) =>
  app.shadowRoot!.querySelector(selector)!.shadowRoot!

const parameters = () => new URLSearchParams(window.location.search)

test('the fixtures hold every level and no stored access', () => {
  for (const level of ['pull', 'triage', 'push', 'maintain', 'admin', null]) {
    expect(permissions).toContain(level)
  }
})

test('mine keeps push, maintain and admin and drops the rest', () => {
  const kept = (permission: RepositoryOverviewEntry['viewer_permission']) =>
    isMine(permission === undefined ? {} : { viewer_permission: permission })
  expect(
    (['push', 'maintain', 'admin'] as const).map((level) => kept(level)),
  ).toEqual([true, true, true])
  expect(
    ([undefined, null, 'pull', 'triage'] as const).map((level) => kept(level)),
  ).toEqual([false, false, false, false])
  const pulled = { repository: 'github.com/acme/a', viewer_permission: null }
  expect(inScope(pulled, {})).toBe(true)
  expect(inScope(pulled, { mine: false, org: 'acme' })).toBe(true)
  expect(inScope(pulled, { org: 'other' })).toBe(false)
  expect(inScope(pulled, { mine: true })).toBe(false)
  expect(mine.length).toBeGreaterThan(0)
  expect(mine.length).toBeLessThan(overview.repositories.length)
})

const readScope = (search: string) => {
  window.history.replaceState(null, '', `/${search}`)
  return currentScope()
}

const scopedPath = (path: string) => {
  const host = document.createElement('div')
  render(html`<a href=${scoped(path)}></a>`, host)
  return host.querySelector('a')!.getAttribute('href')
}

test('reads org and mine and treats an invalid mine as absent', () => {
  expect(readScope('')).toEqual({})
  expect(readScope('?org=acme&mine=1')).toEqual({ org: 'acme', mine: true })
  expect(readScope('?mine=0')).toEqual({ mine: false })
  for (const invalid of ['yes', 'true', '2', '']) {
    expect(readScope(`?mine=${invalid}`)).toEqual({})
  }
  expect(readScope('?org=')).toEqual({})
})

test('an administrator starts on all, anyone else on a real subset of their own', () => {
  const entry = (
    permission: Exclude<
      RepositoryOverviewEntry['viewer_permission'],
      undefined
    >,
    administers?: boolean,
  ) => ({
    viewer_permission: permission,
    ...(administers === undefined
      ? {}
      : { viewer_administers_owner: administers }),
  })
  expect(defaultMine([entry('push', true), entry('pull')])).toBe(false)
  expect(defaultMine([entry('push', false), entry('pull')])).toBe(true)
  expect(defaultMine([entry('push'), entry('pull')])).toBe(true)
  expect(defaultMine([entry('pull'), entry(null)])).toBe(false)
  expect(defaultMine([entry('push'), entry('admin')])).toBe(false)
  expect(defaultMine([])).toBe(false)
  expect(
    defaultMine(dashboardOverviews['scope-administrator'].repositories),
  ).toBe(false)
  expect(defaultMine(dashboardOverviews['scope-developer'].repositories)).toBe(
    true,
  )
})

test('internal paths carry the scope of the address unless they name their own', () => {
  window.history.replaceState(null, '', '/?org=acme&mine=1')
  expect(scopedPath('/rules')).toBe('/rules?org=acme&mine=1')
  expect(scopedPath('/rules/detail?id=a')).toBe(
    '/rules/detail?id=a&org=acme&mine=1',
  )
  expect(scopedPath('/repositories?org=other')).toBe(
    '/repositories?org=other&mine=1',
  )
  expect(scopedPath('https://github.com/acme')).toBe('https://github.com/acme')
  expect(scopedPath('#main-content')).toBe('#main-content')
  window.history.replaceState(null, '', '/')
  expect(scopedPath('/rules')).toBe('/rules')
})

test.each([
  ['scope-administrator', '0'],
  ['scope-developer', '1'],
] as const)(
  'the overview without mine ends on the default of %s without a history entry',
  async (fixture, expected) => {
    window.history.replaceState(null, '', '/start')
    window.history.pushState(null, '', '/overview')
    const length = window.history.length
    await open('/overview', dashboardOverviews[fixture])
    await vi.waitFor(() => expect(parameters().get('mine')).toBe(expected))
    expect(window.history.length).toBe(length)
  },
)

test('a viewer whose mine is empty starts on all', async () => {
  const body = {
    ...overview,
    repositories: overview.repositories.map((entry) => ({
      ...entry,
      viewer_permission: 'pull' as const,
      viewer_administers_owner: false,
    })),
  }
  await open('/repositories', body)
  await vi.waitFor(() => expect(parameters().get('mine')).toBe('0'))
})

test('the switch states its rule, lists organizations and writes the address with a history entry', async () => {
  const app = await open(
    '/repositories?mine=0',
    dashboardOverviews['scope-developer'],
  )
  const root = () =>
    view(app, 'pb-repositories').querySelector<ScopeSwitch>('pb-scope-switch')!
      .shadowRoot!
  await vi.waitFor(() => expect(root().querySelector('select')).toBeTruthy())
  const buttons = () => [...root().querySelectorAll('button')]
  expect(buttons().map((button) => button.textContent)).toEqual([
    'All repositories',
    'My repositories',
  ])
  const rule = root().getElementById('scope-rule')!.textContent!
  expect(rule).toContain('at least push')
  expect(rule).toContain('their own')
  const organizations = [...new Set(overview.repositories.map(organizationOf))]
  const options = [...root().querySelectorAll('option')]
  expect(options[0]!.textContent).toBe('All organizations')
  expect(options.length).toBe(organizations.length + 1)

  const length = window.history.length
  buttons()[1]!.click()
  await vi.waitFor(() => expect(parameters().get('mine')).toBe('1'))
  expect(window.history.length).toBe(length + 1)
  await vi.waitFor(() =>
    expect(buttons().map((b) => b.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
    ]),
  )

  const select = root().querySelector('select')!
  select.value = 'acme'
  select.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(parameters().get('org')).toBe('acme'))
  expect(parameters().get('mine')).toBe('1')
  expect(window.history.length).toBe(length + 2)

  const back = new Promise((resolve) =>
    window.addEventListener('popstate', resolve, { once: true }),
  )
  window.history.back()
  await back
  await app.updateComplete
  expect(parameters().get('org')).toBeNull()
  expect(parameters().get('mine')).toBe('1')
})

test('the list narrows to the organization and to my repositories', async () => {
  const app = await open('/repositories?mine=0&archived=true&archived=false')
  const count = () =>
    view(app, 'pb-repositories')
      .querySelector<DataTable>('pb-data-table')
      ?.shadowRoot?.querySelectorAll('tbody tr').length
  await vi.waitFor(() => expect(count()).toBe(overview.repositories.length))
  window.history.pushState(
    null,
    '',
    '/repositories?org=acme&mine=1&archived=true&archived=false',
  )
  window.dispatchEvent(new PopStateEvent('popstate'))
  const kept = overview.repositories.filter((entry) =>
    inScope(entry, { org: 'acme', mine: true }),
  ).length
  expect(kept).toBeGreaterThan(0)
  await vi.waitFor(() => expect(count()).toBe(kept))
})

test('an unknown organization shows its empty state with a way back to all organizations', async () => {
  const app = await open('/repositories?org=no-such-organization&mine=1')
  const empty = () =>
    view(app, 'pb-repositories').querySelector(
      'pb-empty-state[heading="Organization not found"]',
    )
  await vi.waitFor(() => expect(empty()).toBeTruthy())
  expect(empty()!.getAttribute('message')).toContain('no-such-organization')
  empty()!.querySelector('button')!.click()
  await vi.waitFor(() => expect(parameters().get('org')).toBeNull())
  expect(parameters().get('mine')).toBe('1')
})

test('mine without a match shows the empty state with a way back', async () => {
  const body = {
    ...overview,
    repositories: overview.repositories.map((entry) => ({
      ...entry,
      viewer_permission:
        entry.viewer_permission === 'admin'
          ? ('triage' as const)
          : ('pull' as const),
    })),
  }
  const app = await open('/repositories?mine=1', body)
  const empty = () =>
    view(app, 'pb-repositories').querySelector(
      'pb-empty-state[heading="No repositories of yours"]',
    )
  await vi.waitFor(() => expect(empty()).toBeTruthy())
  expect(empty()!.getAttribute('message')).toContain('at least push')
  empty()!.querySelector('button')!.click()
  await vi.waitFor(() => expect(parameters().get('mine')).toBe('0'))
})

test('an address with one organization filter opens the list scoped to it under org', async () => {
  await open('/repositories?organization=acme&mine=0')
  expect(parameters().getAll('organization')).toEqual([])
  expect(parameters().get('org')).toBe('acme')
  window.history.replaceState(
    null,
    '',
    '/repositories?organization=acme&organization=other&mine=0',
  )
  window.dispatchEvent(new PopStateEvent('popstate'))
  expect(parameters().has('organization')).toBe(false)
  expect(parameters().has('org')).toBe(false)
})

test('the overview narrows with the scope, its read carries no choice and only the trend names it', async () => {
  const app = await open('/overview?mine=1')
  const counts = () =>
    view(app, 'pb-overview').querySelector<StateCounts>('pb-state-counts')
  await vi.waitFor(() => expect(counts()).toBeTruthy())
  const { exempt: _mine, ...ownCounts } = stateCounts(
    overview.repositories.filter((entry) => isMine(entry)),
  )
  const { exempt: _all, ...allCounts } = stateCounts(overview.repositories)
  expect(counts()!.counts).toEqual(ownCounts)
  const total = (values: Record<string, number>) =>
    Object.values(values).reduce((sum, count) => sum + count, 0)
  expect(total(counts()!.counts)).toBeLessThan(total(allCounts))
  const reads = () =>
    vi.mocked(globalThis.fetch).mock.calls.map(([url]) => String(url))
  await vi.waitFor(() =>
    expect(reads()).toContainEqual(
      expect.stringMatching(/^\/v1\/reports\/compliance\?mine=true&/u),
    ),
  )
  for (const url of reads().filter(
    (read) => !read.startsWith('/v1/reports/'),
  )) {
    expect(url).not.toMatch(/mine|org=/u)
  }
})

test('no stored scope remains and none is written', async () => {
  const setItem = vi.spyOn(Storage.prototype, 'setItem')
  const getItem = vi.spyOn(Storage.prototype, 'getItem')
  const app = await open('/repositories')
  await vi.waitFor(() => expect(parameters().get('mine')).not.toBeNull())
  await app.updateComplete
  for (const [key] of [...setItem.mock.calls, ...getItem.mock.calls]) {
    expect(key).not.toBe('cockpit-scope')
  }
})

/** Every anchor below the root, through open shadow roots. */
function deepLinks(root: ParentNode): HTMLAnchorElement[] {
  return [...root.querySelectorAll('*')].flatMap((element) => [
    ...(element instanceof HTMLAnchorElement ? [element] : []),
    ...(element.shadowRoot ? deepLinks(element.shadowRoot) : []),
  ])
}

async function follow(app: CockpitApp, prefix: string) {
  const link = await vi.waitFor(() => {
    const found = deepLinks(app.shadowRoot!).find((anchor) =>
      anchor.getAttribute('href')?.startsWith(prefix),
    )
    expect(found).toBeTruthy()
    return found!
  })
  link.click()
  await vi.waitFor(() =>
    expect(window.location.pathname).toBe(new URL(link.href).pathname),
  )
}

test('a walk through a repository, an attestation and a rule keeps the scope', async () => {
  const app = await open('/?org=acme&mine=0')
  // A repository with runs, chosen by name: the overview also links repositories without any.
  await follow(app, '/repositories/acme/widget')
  // The repository page also links the run its requirements rest on; follow a run it lists.
  const repository = `github.com${window.location.pathname.slice('/repositories'.length)}`
  const [recent] = respond(
    `/v1/attestations?${new URLSearchParams({ limit: '11', repository })}`,
  )!.body as { id: string }[]
  await follow(app, `/runs/${recent!.id}`)
  await follow(app, '/rules/detail')
  await follow(app, '/repositories?')
  expect(window.location.pathname).toBe('/repositories')
  expect(parameters().get('org')).toBe('acme')
  expect(parameters().get('mine')).toBe('0')
})

const summaryOwner = new URLSearchParams(reportOwner)
const [policy] = (
  respond(`/v1/policy-bindings/summary?${summaryOwner}`)!.body as PolicySummary
).policies
const chosenClass = policy!.classes.find((entry) => entry.id === 'critical')!
const chosen = classValue(policy!, chosenClass.id)

const scopedPage = (path: string, value = chosen) =>
  `${path}?${new URLSearchParams({ org: 'acme', mine: '0', class: value })}`

async function scopeControl(app: CockpitApp, page: string) {
  return await vi.waitFor(() => {
    const control = view(app, page).querySelector<ScopeSwitch>(
      'pb-scope-switch',
    )!
    expect(control.classes.length).toBeGreaterThan(0)
    return control
  })
}

const classChoice = (control: ScopeSwitch) =>
  [...control.shadowRoot!.querySelectorAll('label')]
    .find((label) => label.textContent!.trim().startsWith('Class'))
    ?.querySelector('select')

const requested = () =>
  vi
    .mocked(fetch)
    .mock.calls.map(([url]) => new URL(String(url), location.origin))

// @verifies REQ-0062.
test.each([
  `/overview?${new URLSearchParams({ mine: '0', class: chosen })}`,
  scopedPage('/overview', 'critical'),
])('drops a class that does not count from %s', async (path) => {
  await open(path)
  await vi.waitFor(() => expect(parameters().has('class')).toBe(false))
  expect(parameters().get('mine')).toBe('0')
})

// @verifies REQ-0062.
test.each(['/overview', '/repositories', '/local-checks'])(
  'drops a class that no policy of the organization defines on %s',
  async (path) => {
    const entries = window.history.length
    await open(scopedPage(path, classValue(policy!, 'unknown')))
    await vi.waitFor(() => expect(parameters().has('class')).toBe(false))
    expect(parameters().get('org')).toBe('acme')
    expect(window.history.length).toBe(entries)
  },
)

// @verifies REQ-0062.
test('offers the classes of one organization and drops the choice with it', async () => {
  const app = await open('/overview?org=acme&mine=0')
  const control = await scopeControl(app, 'pb-overview')
  await control.updateComplete
  const select = classChoice(control)!
  expect([...select.options].map((option) => option.text)).toEqual([
    'All classes',
    ...policy!.classes.map(
      (entry) => expect.stringContaining(`${entry.id} of `) as unknown,
    ),
  ])
  const entries = window.history.length
  select.value = chosen
  select.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(parameters().get('class')).toBe(chosen))
  expect(window.history.length).toBe(entries + 1)
  const organization = control.shadowRoot!.querySelector('select')!
  organization.value = ''
  organization.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(parameters().has('org')).toBe(false))
  expect(parameters().has('class')).toBe(false)
  await control.updateComplete
  expect(classChoice(control)).toBeUndefined()
})

// @verifies REQ-0019, REQ-0062.
test('reads the overview and its reports for the members of the class', async () => {
  const app = await open(scopedPage('/overview'))
  await scopeControl(app, 'pb-overview')
  const counts = await vi.waitFor(() => {
    const found = view(app, 'pb-overview').querySelector<StateCounts>(
      'pb-state-counts',
    )!
    expect(found).not.toBeNull()
    return found
  })
  const members = (
    respond(
      `${fixtureTargets.repositoryOverview}?${new URLSearchParams({
        class_source: policy!.source,
        class_path: policy!.path,
        class_ref: policy!.ref,
        class_id: chosenClass.id,
      })}`,
    )!.body as RepositoryOverview
  ).repositories
  const { exempt: _exempt, ...expected } = stateCounts(members)
  expect(members.length).toBe(chosenClass.members)
  expect(counts.counts).toEqual(expected)
  await vi.waitFor(() => {
    const reads = requested().filter((url) =>
      url.pathname.startsWith('/v1/reports/'),
    )
    expect(new Set(reads.map((url) => url.pathname.split('/').at(-1)))).toEqual(
      new Set(['compliance', 'state-changes', 'exemptions', 'hook-coverage']),
    )
    for (const url of reads) {
      expect(url.searchParams.get('class_id')).toBe(chosenClass.id)
      expect(url.searchParams.get('owner')).toBe(reportOwner.owner)
    }
  })
  await vi.waitFor(() =>
    expect(
      view(app, 'pb-overview')
        .querySelector('pb-data-table[name="overview-classes"]')
        ?.shadowRoot?.querySelector('strong')?.textContent,
    ).toBe(chosenClass.id),
  )
  expect(
    view(app, 'pb-overview').querySelector('a.export')!.getAttribute('href'),
  ).toContain(new URLSearchParams({ class: chosen }).toString())
})

// @verifies REQ-0074, REQ-0062.
test('reads both local check reports for the members of the class', async () => {
  const app = await open(scopedPage('/local-checks'))
  await scopeControl(app, 'pb-local-checks')
  await vi.waitFor(() => {
    const reads = requested().filter((url) =>
      url.pathname.startsWith('/v1/reports/'),
    )
    expect(reads.map((url) => url.pathname.split('/').at(-1)).sort()).toEqual([
      'hook-coverage',
      'hook-friction',
    ])
    for (const url of reads) {
      expect(url.searchParams.get('class_id')).toBe(chosenClass.id)
    }
  })
})

// @verifies REQ-0062.
test('keeps the class in internal links and drops it where a link names its organization', async () => {
  window.history.replaceState(null, '', scopedPage('/rules'))
  const links = document.createElement('div')
  render(
    html`<a href=${scoped('/overview')}></a><a href=${scoped('/overview?org=other')}></a>`,
    links,
  )
  const [same, other] = [...links.querySelectorAll('a')].map(
    (link) => new URL(link.getAttribute('href')!, location.origin).searchParams,
  )
  expect(same!.get('class')).toBe(chosen)
  expect(other!.has('class')).toBe(false)
})
