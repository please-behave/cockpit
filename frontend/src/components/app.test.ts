import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  attestationPage,
  deployments,
  getAttestation,
  repositoryOverview,
  type RepositoryOverview,
} from '../api/client'
import { fixtureTargets, respond } from '../../../tools/preview/fixtures.mjs'
import { CockpitApp } from './app'
import type { DetailView } from '../views/detail'
import type { OverviewView } from '../views/overview'
import type { HistoryView } from '../views/history'
import type { DataTable } from './pb-data-table'
import { CockpitAppShell } from './app-shell'
import { setupGuideUrl } from './pb-next-steps'
import type { NavTab } from './pb-nav-tab'

vi.mock(import('../api/client'), async (original) => ({
  ...(await original()),
  repositoryOverview: vi.fn(async () => ({
    heartbeat: { completed_at: null, stale: true },
    repositories: [],
  })),
  completedRuleSets: vi.fn(async () => []),
  registeredRuleSets: vi.fn(async () => []),
  registeredRules: vi.fn(async () => []),
  releases: vi.fn(async () => []),
  deployments: vi.fn(async () => []),
  getAttestation: vi.fn(),
  attestationCount: vi.fn(async () => ({ total: 0 })),
  attestationPage: vi.fn(async () => []),
}))

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  localStorage.clear()
  vi.unstubAllGlobals()
})

// @verifies REQ-0058.
test('names the address and the time of retrieval for a print of any page', async () => {
  window.history.replaceState(null, '', '/overview?mine=0')
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector('pb-app-shell')!.shadowRoot!
  expect(root.querySelector('.printed')).toBeNull()
  const view = app.shadowRoot!.querySelector<OverviewView>('pb-overview')!
  await vi.waitFor(() => expect(view.retrievedAt).toBeDefined())
  window.dispatchEvent(new Event('beforeprint'))
  expect(root.querySelector('main .printed')?.textContent).toMatch(
    /^http.*\/overview\?mine=0 · Retrieved .*\d{4}/u,
  )

  document.body.replaceChildren()
  window.history.replaceState(null, '', '/glossary')
  const glossary = new CockpitApp()
  document.body.append(glossary)
  await glossary.updateComplete
  window.dispatchEvent(new Event('beforeprint'))
  expect(
    glossary
      .shadowRoot!.querySelector('pb-app-shell')!
      .shadowRoot!.querySelector('.printed')?.textContent,
  ).toBe(`${window.location.origin}/glossary`)
})

// @verifies REQ-0015.
test('pb-app renders its content in the application shell', async () => {
  const app = document.createElement('pb-app')
  expect(app).toBeInstanceOf(CockpitApp)
  document.body.append(app)
  await (app as CockpitApp).updateComplete

  const dashboard = app.shadowRoot!.querySelector<OverviewView>('pb-overview')!
  await dashboard.updateComplete
  expect(dashboard.shadowRoot?.querySelector('h1')?.textContent).toBe(
    'Overview',
  )
  expect(
    dashboard.shadowRoot?.querySelector('h1')?.classList.contains('assistive'),
  ).toBe(false)
  const shell = app.shadowRoot?.querySelector('pb-app-shell') as CockpitAppShell
  expect(shell).toBeInstanceOf(CockpitAppShell)
  await shell.updateComplete

  const root = shell.shadowRoot!
  expect(
    root.querySelector('header .logo-light')?.getAttribute('src'),
  ).toContain('logo.svg')
  expect(
    root.querySelector('header .logo-dark')?.getAttribute('src'),
  ).toContain('logo-dark.svg')
  const nav = root.querySelector('header nav[aria-label="Main"]')!
  const tabs = [...nav.querySelectorAll<NavTab>('pb-nav-tab')]
  expect(
    tabs.map((tab) => [
      tab.shadowRoot?.querySelector('a')?.getAttribute('aria-label'),
      tab.getAttribute('href'),
      tab.querySelector('pb-icon')?.getAttribute('name'),
    ]),
  ).toEqual([
    ['Overview', '/overview', 'overview'],
    ['Repositories', '/repositories', 'repositories'],
    ['Policies', '/policies', 'policies'],
    ['Rules', '/rules', 'rules'],
    ['Evidence', '/evidence', 'evidence'],
  ])
  expect(
    root
      .querySelector('header .actions pb-theme-toggle + a.sign-out')
      ?.getAttribute('href'),
  ).toBe('/sign-out')
  const brand = root.querySelector('header .brand')!
  expect(brand.textContent?.trim()).toBe('Please Behave')
  expect(brand.closest('a, pb-nav-tab, [tabindex]:not(header)')).toBeNull()
  expect(
    tabs.filter((tab) => tab.getAttribute('href') === '/overview'),
  ).toHaveLength(1)
  expect(root.querySelector('main slot')).not.toBeNull()
  const footer = root.querySelector('main + footer[role="contentinfo"]')!
  expect(footer.querySelector('span')?.textContent).toBe(
    '© 2026 Christian Pflugradt',
  )
  const [glossaryLink, guide, project] = footer.querySelectorAll('a')
  expect(guide!.textContent).toBe('Setup guide')
  expect(guide!.getAttribute('href')).toBe(setupGuideUrl)
  expect(guide!.getAttribute('target')).toBe('_blank')
  expect([...guide!.relList]).toEqual(['noopener', 'noreferrer'])
  expect(guide!.getAttribute('aria-label')).toContain('opens in a new tab')
  expect(glossaryLink!.textContent).toBe('Glossary')
  expect(
    new URL(glossaryLink!.getAttribute('href')!, location.origin).pathname,
  ).toBe('/glossary')
  expect(glossaryLink!.hasAttribute('data-route')).toBe(true)
  expect(project!.textContent).toBe('Please Behave')
  expect(project!.getAttribute('href')).toBe('https://github.com/please-behave')
  expect(project!.getAttribute('target')).toBe('_blank')
  expect([...project!.relList]).toEqual(['noopener', 'noreferrer'])

  root.querySelector<HTMLAnchorElement>('.skip-link')!.click()
  expect(root.activeElement).toBe(root.querySelector('main'))
})

// @verifies REQ-0015.
test.each([false, true])(
  'returns focus and scroll to the top with reduced motion %s',
  async (reducedMotion) => {
    const height = window.innerHeight
    const scrollY = vi
      .spyOn(window, 'scrollY', 'get')
      .mockReturnValue(height - 1)
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const matchMedia = vi.fn((query: string) => ({
      matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    vi.stubGlobal('matchMedia', matchMedia)
    const shell = new CockpitAppShell()
    document.body.append(shell)
    await shell.updateComplete
    const root = shell.shadowRoot!
    const button = () => root.querySelector<HTMLButtonElement>('.back-to-top')
    expect(button()).toBeNull()

    scrollY.mockReturnValue(height)
    window.dispatchEvent(new Event('scroll'))
    await shell.updateComplete
    expect(button()?.textContent).toBe('Back to top')
    button()!.focus()
    button()!.click()
    expect(root.activeElement).toBe(root.querySelector('header'))
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
    expect(scrollTo).toHaveBeenCalledWith({
      top: 0,
      behavior: reducedMotion ? 'instant' : 'smooth',
    })

    scrollY.mockReturnValue(0)
    window.dispatchEvent(new Event('scroll'))
    await shell.updateComplete
    expect(button()).toBeNull()
  },
)

// @verifies REQ-0015, REQ-0039.
test('updates the header links for direct routes, link clicks, and history traversal', async () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.mocked(getAttestation).mockReturnValue(new Promise(() => {}))
  window.history.replaceState(null, '', '/runs/example')
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const shell = app.shadowRoot!.querySelector<CockpitAppShell>('pb-app-shell')!
  await shell.updateComplete
  const tabs = [...shell.shadowRoot!.querySelectorAll<NavTab>('pb-nav-tab')]
  const links = tabs.map((tab) => tab.shadowRoot!.querySelector('a')!)
  const current = () =>
    links
      .filter((link) => link.getAttribute('aria-current') === 'page')
      .map((link) => new URL(link.href).pathname)
  expect(current()).toEqual(['/evidence'])
  expect(
    shell.shadowRoot!.querySelector('nav[aria-label="Evidence"]'),
  ).toBeNull()

  links.find((link) => link.getAttribute('href') === '/repositories')!.click()
  await vi.waitFor(() =>
    expect(new URLSearchParams(window.location.search).get('mine')).toBe('0'),
  )
  await app.updateComplete
  await shell.updateComplete
  await Promise.all(tabs.map((tab) => tab.updateComplete))
  expect(window.location.pathname).toBe('/repositories')
  expect(current()).toEqual(['/repositories'])

  for (const [path, expected] of [
    ['/repositories/org/repo', ['/repositories']],
    ['/repositories/detail?repository=org%2Frepo', ['/repositories']],
    ['/releases/repository?repository=org%2Frepo', ['/evidence']],
    ['/policies', ['/policies']],
    ['/policies/org', ['/policies']],
    ['/rules', ['/rules']],
    ['/rules/detail', ['/rules']],
    ['/rule-sets/detail', ['/rules']],
    ['/evidence', ['/evidence']],
    ['/evidence?tab=releases', ['/evidence']],
    ['/evidence?tab=deployments', ['/evidence']],
    ['/attestations', ['/evidence']],
    ['/releases', ['/evidence']],
    ['/releases/detail?repository=org%2Frepo&version=1.0', ['/evidence']],
    ['/deployments', ['/evidence']],
    ['/commits/detail?repository=org%2Frepo&commit=abc', ['/evidence']],
    ['/moved', []],
    ['/overview?org=acme', ['/overview']],
    ['/glossary', []],
    ['/future/view', []],
  ] as const) {
    window.history.pushState(null, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
    await app.updateComplete
    await shell.updateComplete
    await Promise.all(tabs.map((tab) => tab.updateComplete))
    expect(current()).toEqual(expected)
  }

  links[0]!.click()
  expect(window.location.pathname).toBe('/overview')
})

// @verifies REQ-0007.
test('mounts a deep link, disposes it on history navigation and focuses the next view', async () => {
  window.history.replaceState(null, '', '/runs/example')
  vi.mocked(getAttestation).mockReturnValue(new Promise(() => {}))
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const detail = app.shadowRoot!.querySelector<DetailView>('pb-attestation')!
  await detail.updateComplete
  expect(getAttestation).toHaveBeenCalledWith(
    'example',
    expect.any(AbortSignal),
  )
  expect(detail.shadowRoot!.activeElement?.textContent).toBe('Run')
  expect(document.title).toBe('Run | Please Behave')

  window.history.pushState(null, '', '/future/view')
  window.dispatchEvent(new PopStateEvent('popstate'))
  await app.updateComplete
  expect(vi.mocked(getAttestation).mock.calls.at(-1)?.[1].aborted).toBe(true)
  const missing = app.shadowRoot!.querySelector('pb-not-found')!
  await vi.waitFor(() => {
    expect(missing.shadowRoot!.activeElement?.textContent).toBe(
      'Page not found',
    )
    expect(document.title).toBe('Page not found | Please Behave')
  })

  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  missing.shadowRoot!.querySelector('a')!.click()
  await app.updateComplete
  const dashboard = app.shadowRoot!.querySelector<OverviewView>('pb-overview')!
  await dashboard.updateComplete
  expect(window.location.pathname).toBe('/overview')
  expect(repositoryOverview).toHaveBeenCalled()
  expect(dashboard.shadowRoot!.activeElement?.textContent).toBe('Overview')
})

// @verifies REQ-0021.
test('mounts the history at its route', async () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  window.history.replaceState(null, '', '/evidence')
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const history = app.shadowRoot!.querySelector<HistoryView>('pb-history')!
  await history.updateComplete
  expect(history.shadowRoot!.querySelector('h1')?.textContent).toBe('Runs')
  expect(
    history.shadowRoot!.querySelector('h1')?.classList.contains('assistive'),
  ).toBe(true)
  await vi.waitFor(() =>
    expect(attestationPage).toHaveBeenCalledWith(
      { from: expect.any(String), to: expect.any(String), limit: 100 },
      expect.any(AbortSignal),
    ),
  )
})

// @verifies REQ-0022.
describe('the run list after a run page', () => {
  const summaries = (count: number, first = 0) =>
    Array.from({ length: count }, (_, index) => ({
      id: `id-${first + index}`,
      overall: 'PASS' as const,
      repository: 'github.com/acme/widget',
      execution_points: ['check'],
      received_at: '2026-11-22T11:18:19Z',
      sender: 'sender',
      commit: '0123456789abcdef',
      warn_count: 0,
      not_run_count: 0,
      result_count: 1,
    }))

  async function openHistory() {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    vi.mocked(attestationPage).mockResolvedValue(summaries(100))
    vi.mocked(getAttestation).mockReturnValue(new Promise(() => {}))
    window.history.replaceState(null, '', '/evidence')
    const app = new CockpitApp()
    document.body.append(app)
    await app.updateComplete
    const history = app.shadowRoot!.querySelector<HistoryView>('pb-history')!
    await vi.waitFor(() =>
      expect(history.shadowRoot!.querySelector('pb-data-table')).not.toBeNull(),
    )
    return { app, history }
  }

  const open = async (app: CockpitApp, url: string) => {
    window.history.pushState(null, '', url)
    window.dispatchEvent(new PopStateEvent('popstate'))
    await app.updateComplete
  }

  const goBack = async (app: CockpitApp) => {
    const popped = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true }),
    )
    window.history.back()
    await popped
    await app.updateComplete
  }

  const follow = async (app: CockpitApp, href: string) => {
    const link = document.createElement('a')
    link.href = href
    link.setAttribute('data-route', '')
    app.append(link)
    link.click()
    link.remove()
    await app.updateComplete
  }

  const goForward = async (app: CockpitApp) => {
    const popped = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true }),
    )
    window.history.forward()
    await popped
    await app.updateComplete
  }

  const loadedRows = (history: HistoryView) =>
    history.shadowRoot!.querySelector<DataTable>('pb-data-table')!.rows.length

  // @verifies REQ-0022.
  test('restores the list with its loaded pages and scroll position on Back and Forward without a request', async () => {
    const { app, history } = await openHistory()
    vi.mocked(attestationPage).mockResolvedValueOnce(summaries(100, 100))
    void (history as unknown as { loadMore: () => Promise<void> }).loadMore()
    await vi.waitFor(() => expect(loadedRows(history)).toBe(200))
    vi.mocked(attestationPage).mockClear()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(4200)

    await follow(app, '/runs/id-150')
    expect(app.shadowRoot!.querySelector('pb-history')).toBeNull()
    const run = app.shadowRoot!.querySelector('pb-attestation')
    await goBack(app)
    expect(app.shadowRoot!.querySelector('pb-history')).toBe(history)
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 4200)
    expect(loadedRows(history)).toBe(200)

    await goForward(app)
    expect(app.shadowRoot!.querySelector('pb-attestation')).toBe(run)
    await goBack(app)
    expect(app.shadowRoot!.querySelector('pb-history')).toBe(history)
    expect(attestationPage).not.toHaveBeenCalled()
  })

  // @verifies REQ-0022.
  test('aborts the reads of a kept list while it is not shown', async () => {
    const { app, history } = await openHistory()
    const signals: AbortSignal[] = []
    vi.mocked(attestationPage).mockImplementation((_, signal) => {
      signals.push(signal!)
      return new Promise(() => {})
    })
    void (history as unknown as { loadMore: () => Promise<void> }).loadMore()
    await vi.waitFor(() => expect(signals).toHaveLength(1))

    await follow(app, '/runs/id-3')
    expect(signals[0]!.aborted).toBe(true)
  })

  // @verifies REQ-0022.
  test('reads the list anew when the viewer opens its address again instead of going back', async () => {
    const { app, history } = await openHistory()
    await follow(app, '/runs/id-3')
    vi.mocked(attestationPage).mockClear()
    await follow(app, '/evidence')
    expect(app.shadowRoot!.querySelector('pb-history')).not.toBe(history)
    await vi.waitFor(() => expect(attestationPage).toHaveBeenCalledTimes(1))
  })

  // @verifies REQ-0021.
  test('reads the first page again for a changed filter', async () => {
    const { app, history } = await openHistory()
    await open(app, '/evidence?reported-by=ci&result=PASS&result=FAIL')
    expect(app.shadowRoot!.querySelector('pb-history')).toBe(history)
    await vi.waitFor(() =>
      expect(attestationPage).toHaveBeenLastCalledWith(
        {
          sender: ['ci'],
          overall: ['PASS', 'FAIL'],
          from: expect.any(String),
          to: expect.any(String),
          limit: 100,
        },
        expect.any(AbortSignal),
      ),
    )
  })
})

async function mountAt(path: string) {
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
  const shell = app.shadowRoot!.querySelector<CockpitAppShell>('pb-app-shell')!
  return { app, shell }
}

/** The headline row of the view shown. */
const headline = (shell: CockpitAppShell) =>
  (shell.getRootNode() as ShadowRoot)
    .querySelector('main > *, pb-app-shell > *')
    ?.shadowRoot?.querySelector<HTMLElement>('.headline') ??
  [...shell.children]
    .map((view) => view.shadowRoot?.querySelector<HTMLElement>('.headline'))
    .find(Boolean) ??
  null

/** The refresh status of the shell's toolbar, or of a view's headline row. */
const status = (shell: CockpitAppShell) =>
  shell.shadowRoot!.querySelector('pb-refresh-status') ??
  headline(shell)?.querySelector('pb-refresh-status') ??
  null

// @verifies REQ-0015, REQ-0020.
test.each(['/overview', '/releases', '/deployments', '/rules'])(
  'shows the refresh status of %s in its headline row, without a toolbar',
  async (path) => {
    const { shell } = await mountAt(path)
    await vi.waitFor(() =>
      expect(status(shell)?.parentElement?.className).toBe('headline'),
    )
    await shell.updateComplete
    expect(shell.shadowRoot!.querySelector('.toolbar')).toBeNull()
    expect(shell.shadowRoot!.querySelector('pb-refresh-status')).toBeNull()
    expect(
      status(shell)!
        .shadowRoot!.querySelector('button')
        ?.getAttribute('aria-label'),
    ).toBe('Refresh')
  },
)

// @verifies REQ-0020.
test.each([
  fixtureTargets.details[0]!.slice(3),
  fixtureTargets.releaseDetails[0]!.slice(3),
  '/repositories/detail' +
    fixtureTargets.releaseHistory.slice('/v1/releases'.length),
  fixtureTargets.ruleDetails[0]!.slice(3),
  fixtureTargets.ruleSetDetails[0]!.slice(3),
  '/missing',
])('reserves a toolbar without refresh status on %s', async (path) => {
  vi.mocked(getAttestation).mockReturnValue(new Promise(() => {}))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (target: string) => {
      const fixture = respond(target)!
      return Response.json(fixture.body, { status: fixture.status })
    }),
  )
  const { shell } = await mountAt(path)
  await shell.updateComplete
  const root = shell.shadowRoot!
  expect(root.querySelector('header + .toolbar')?.nextElementSibling).toBe(
    root.querySelector('main'),
  )
  expect(status(shell)).toBeNull()
})

/** Every anchor below the root, through open shadow roots. */
function deepLinks(root: ParentNode): HTMLAnchorElement[] {
  return [...root.querySelectorAll('*')].flatMap((element) => [
    ...(element instanceof HTMLAnchorElement ? [element] : []),
    ...(element.shadowRoot ? deepLinks(element.shadowRoot) : []),
  ])
}

// @verifies REQ-0062.
test.each(['/', '/repositories'])(
  'every internal link on %s names the current scope',
  async (path) => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const overview = respond(fixtureTargets.repositoryOverview)!
      .body as RepositoryOverview
    vi.mocked(repositoryOverview).mockResolvedValue(overview)
    const { app } = await mountAt(`${path}?org=acme&mine=1`)
    await vi.waitFor(() =>
      expect(
        deepLinks(app.shadowRoot!).filter((link) =>
          link.getAttribute('href')?.startsWith('/repositories/acme/'),
        ).length,
      ).toBeGreaterThan(0),
    )
    const internal = deepLinks(app.shadowRoot!).filter((link) => {
      const href = link.getAttribute('href') ?? ''
      return href.startsWith('/') && href !== '/sign-out'
    })
    expect(internal.length).toBeGreaterThan(10)
    for (const link of internal) {
      const params = new URL(link.href).searchParams
      expect([link.getAttribute('href'), params.get('mine')]).toEqual([
        link.getAttribute('href'),
        '1',
      ])
      expect(params.get('org')).toBe('acme')
    }
    const external = deepLinks(app.shadowRoot!).filter(
      (link) =>
        !link.getAttribute('href')?.startsWith('/') ||
        link.getAttribute('href') === '/sign-out',
    )
    for (const link of external) {
      expect(link.getAttribute('href')).not.toMatch(/[?&](org|mine)=/u)
    }
  },
)

// @verifies REQ-0015.
test('places view controls in the toolbar', async () => {
  const { shell } = await mountAt('/glossary')
  const control = document.createElement('button')
  control.slot = 'toolbar'
  shell.append(control)
  await shell.updateComplete

  const slot = shell.shadowRoot!.querySelector<HTMLSlotElement>(
    '.toolbar slot[name="toolbar"]',
  )
  expect(slot?.assignedElements()).toEqual([control])
})

// @verifies REQ-0015.
test.each([
  ['/evidence', '/evidence'],
  ['/evidence?tab=releases', '/evidence?tab=releases'],
  ['/evidence?tab=deployments', '/evidence?tab=deployments'],
  ['/releases', '/evidence?tab=releases'],
])(
  'shows the Evidence navigation at the start of the headline row on %s',
  async (path, current) => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const { app, shell } = await mountAt(path)
    await shell.updateComplete
    let tabs!: ShadowRoot
    await vi.waitFor(() => {
      tabs = headline(shell)!.querySelector('h1 + pb-evidence-tabs')!
        .shadowRoot!
    })
    const nav = tabs.querySelector('nav[aria-label="Evidence"]')!
    const links = [...nav.querySelectorAll('a')]
    // The Releases tab writes the default scope once it has read the overview.
    const unscoped = (href: string | null) => href?.replace(/[?&]mine=0$/u, '')
    expect(
      links.map((link) => [
        link.textContent?.trim().split(/\s+/u)[0],
        unscoped(link.getAttribute('href')),
      ]),
    ).toEqual([
      ['Runs', '/evidence'],
      ['Releases', '/evidence?tab=releases'],
      ['Deployments', '/evidence?tab=deployments'],
    ])
    expect(
      links
        .filter((link) => link.getAttribute('aria-current') === 'page')
        .map((link) => unscoped(link.getAttribute('href'))),
    ).toEqual([current])

    const next = links.find(
      (link) => unscoped(link.getAttribute('href')) !== current,
    )!
    next.focus()
    expect(tabs.activeElement).toBe(next)
    next.click()
    await app.updateComplete
    await shell.updateComplete
    expect(window.location.pathname + window.location.search).toBe(
      next.getAttribute('href'),
    )
  },
)

// @verifies REQ-0015.
test.each([
  '/',
  '/repositories',
  '/policies',
  '/rules',
  '/moved',
  '/releases/detail?repository=org%2Frepo&version=1.0',
  '/commits/detail?repository=org%2Frepo&commit=abc',
])('shows no Evidence navigation on %s', async (path) => {
  const { shell } = await mountAt(path)
  await shell.updateComplete
  expect(
    shell.shadowRoot!.querySelector('nav[aria-label="Evidence"]'),
  ).toBeNull()
})

// @verifies REQ-0020.
test('ages the text between the reads of the interval', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  const { shell } = await mountAt('/')
  await vi.waitFor(() => expect(status(shell)).not.toBeNull())
  const text = () =>
    status(shell)!.shadowRoot!.querySelector('time')!.textContent
  expect(text()).toBe('Updated a few seconds ago')
  expect(repositoryOverview).toHaveBeenCalledTimes(1)

  await vi.advanceTimersByTimeAsync(60_000)
  await vi.waitFor(() => expect(text()).toBe('Updated 1\u00a0minute\u00a0ago'))
  await vi.advanceTimersByTimeAsync(240_000)
  expect(repositoryOverview).toHaveBeenCalledTimes(2)
  await vi.waitFor(() => expect(text()).toBe('Updated a few seconds ago'))
})

// @verifies REQ-0020.
test('applies a chosen interval to the next view and to a reloaded page', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  const { shell } = await mountAt('/')
  await vi.waitFor(() => expect(status(shell)).not.toBeNull())
  const select = (of: CockpitAppShell) =>
    status(of)!.shadowRoot!.querySelector('select')!
  select(shell).value = '10000'
  select(shell).dispatchEvent(new Event('change'))
  await vi.advanceTimersByTimeAsync(10_000)
  expect(repositoryOverview).toHaveBeenCalledTimes(2)

  document.body.replaceChildren()
  vi.mocked(deployments).mockClear()
  const reloaded = await mountAt('/deployments')
  await vi.waitFor(() => expect(status(reloaded.shell)).not.toBeNull())
  await vi.waitFor(() => expect(select(reloaded.shell).value).toBe('10000'))
  const reads = vi.mocked(deployments).mock.calls.length
  await vi.advanceTimersByTimeAsync(10_000)
  // The view, its verdicts and the counts of the Evidence tabs each read the deployments again.
  await vi.waitFor(() => expect(deployments).toHaveBeenCalledTimes(reads + 3))
})

// @verifies REQ-0020.
test('the button reads at once and is busy meanwhile', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  const { shell } = await mountAt('/')
  await vi.waitFor(() => expect(status(shell)).not.toBeNull())
  await vi.advanceTimersByTimeAsync(200_000)

  let complete!: (value: RepositoryOverview) => void
  vi.mocked(repositoryOverview).mockReturnValueOnce(
    new Promise((resolve) => {
      complete = resolve
    }),
  )
  const button = status(shell)!.shadowRoot!.querySelector('button')!
  button.focus()
  button.click()
  expect(repositoryOverview).toHaveBeenCalledTimes(2)
  await vi.waitFor(() =>
    expect(button.getAttribute('aria-disabled')).toBe('true'),
  )
  button.click()
  expect(repositoryOverview).toHaveBeenCalledTimes(2)

  complete({ heartbeat: { completed_at: null, stale: true }, repositories: [] })
  await vi.waitFor(() =>
    expect(button.getAttribute('aria-disabled')).toBe('false'),
  )
  expect(status(shell)!.shadowRoot!.activeElement).toBe(button)
  expect(status(shell)!.shadowRoot!.querySelector('time')!.textContent).toBe(
    'Updated a few seconds ago',
  )

  await vi.advanceTimersByTimeAsync(299_000)
  expect(repositoryOverview).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1000)
  expect(repositoryOverview).toHaveBeenCalledTimes(3)
})
