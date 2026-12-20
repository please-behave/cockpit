import { afterEach, expect, test, vi } from 'vitest'
import { evidencePath, ruleRunsPath } from './evidence-address'
import {
  followHistoryBack,
  policiesPath,
  repositoryListPath,
  repositoryPath,
  Router,
  routeFor,
} from './router'
import { todayUtc } from './report-request'

const dayLength = 86_400_000
const daysBefore = (days: number) =>
  new Date(Date.parse(todayUtc()) - days * dayLength).toISOString().slice(0, 10)

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

test('recognizes the overview, history, detail, malformed identifier and unknown pages', () => {
  expect(routeFor('/overview')).toEqual({ view: 'overview', search: '' })
  expect(routeFor('/evidence')).toEqual({ view: 'history', search: '' })
  expect(routeFor('/evidence?tab=releases&q=x')).toEqual({
    view: 'releases',
    search: '?q=x',
  })
  expect(routeFor('/evidence?tab=deployments')).toEqual({
    view: 'deployments',
    search: '',
  })
  expect(routeFor('/evidence?tab=runs')).toEqual({ view: 'not-found' })
  expect(routeFor('/evidence?tab=releases&tab=releases')).toEqual({
    view: 'not-found',
  })
  expect(routeFor('/evidence/')).toEqual({ view: 'not-found' })
  expect(routeFor('/attestations/')).toEqual({ view: 'not-found' })
  expect(routeFor('/attestations/%7B123%7D')).toEqual({
    view: 'detail',
    id: '{123}',
  })
  expect(routeFor('/attestations/%FF')).toEqual({ view: 'detail', id: '' })
  expect(routeFor('/attestations/id/nested')).toEqual({ view: 'not-found' })
  expect(routeFor('/future')).toEqual({ view: 'not-found' })
})

test('uses a real anchor in Shadow DOM and follows back and forward navigation', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const host = document.createElement('div')
  document.body.append(host)
  const root = host.attachShadow({ mode: 'open' })
  const link = document.createElement('a')
  const path = '/attestations/id'
  link.href = path
  link.setAttribute('data-route', '')
  root.append(link)
  const navigate = vi.fn()
  const router = new Router(host, navigate)
  router.connect()

  try {
    expect(navigate).toHaveBeenLastCalledWith('/overview', undefined, false)
    link.click()
    expect(window.location.pathname).toBe(path)
    expect(navigate).toHaveBeenLastCalledWith(path, undefined, false)

    const back = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true }),
    )
    window.history.back()
    await back
    expect(navigate).toHaveBeenLastCalledWith('/overview', undefined, true)

    const forward = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true }),
    )
    window.history.forward()
    await forward
    expect(navigate).toHaveBeenLastCalledWith(path, undefined, true)
  } finally {
    router.disconnect()
  }

  navigate.mockClear()
  window.dispatchEvent(new PopStateEvent('popstate'))
  expect(navigate).not.toHaveBeenCalled()
})

test('preserves native behavior for modified clicks, new tabs and regular links', () => {
  const host = document.createElement('div')
  const link = document.createElement('a')
  link.href = '/attestations/id'
  host.append(link)
  const navigate = vi.fn()
  const router = new Router(host, navigate)
  router.connect()

  try {
    const intercepted = (init: MouseEventInit = {}) => {
      const event = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        ...init,
      })
      let prevented = false
      host.addEventListener(
        'click',
        (received) => {
          prevented = received.defaultPrevented
          received.preventDefault()
        },
        { once: true },
      )
      link.dispatchEvent(event)
      return prevented
    }

    expect(intercepted()).toBe(false)
    link.setAttribute('data-route', '')
    expect(intercepted({ ctrlKey: true })).toBe(false)
    expect(intercepted({ button: 1 })).toBe(false)
    link.target = '_blank'
    expect(intercepted()).toBe(false)
    expect(navigate).toHaveBeenCalledTimes(1)
  } finally {
    router.disconnect()
  }
})

const rule =
  '/rules/detail?source=example&path=checks%2Fexample&id=example&version=1.0'

const commit = '/commits/detail?repository=github.com%2Fteam%2Fapp&commit=abc'
const repository = '/repositories/team/app'

test('requires a single repository and commit in the commit route', () => {
  expect(routeFor(commit)).toEqual({
    view: 'commit',
    repository: 'github.com/team/app',
    commit: 'abc',
  })
  for (const path of [
    `${commit}&commit=def`,
    '/commits/detail?repository=example',
    '/commits/detail?commit=abc&repository=',
  ]) {
    expect(routeFor(path)).toEqual({ view: 'not-found' })
  }
})

// @verifies REQ-0064.
test('recognizes the glossary at /glossary', () => {
  expect(routeFor('/glossary')).toEqual({ view: 'glossary' })
  expect(routeFor('/glossary?org=github.com%2Forg&mine=1')).toEqual({
    view: 'glossary',
  })
})

// @verifies REQ-0046.
test('recognizes the organizations list at /policies', () => {
  expect(routeFor('/policies')).toEqual({ view: 'organizations' })
  expect(routeFor('/policies?preview=organizations-one')).toEqual({
    view: 'organizations',
  })
  expect(routeFor('/policies/a/b')).toEqual({ view: 'not-found' })
  expect(routeFor('/organizations/policies')).toEqual({ view: 'not-found' })
})

// @verifies REQ-0046.
test('recognizes the policies page of an organization, with host and platform only together', () => {
  expect(routeFor('/policies/acme')).toEqual({
    view: 'policies',
    organization: 'acme',
  })
  expect(routeFor('/policies/acme?org=acme')).toEqual({
    view: 'policies',
    organization: 'acme',
  })
  expect(routeFor('/policies/acme?platform=github&host=h')).toEqual({
    view: 'policies',
    organization: 'acme',
    platform: 'github',
    host: 'h',
  })
  expect(routeFor('/policies/acme?host=h')).toEqual({ view: 'not-found' })
  expect(routeFor('/policies/%E0')).toEqual({ view: 'not-found' })
  expect(policiesPath({ platform: 'github', host: 'h', owner: 'a b' })).toBe(
    '/policies/a%20b',
  )
})

// @verifies REQ-0046.
test('replaces the current history entry', () => {
  const navigate = vi.fn()
  const router = new Router(document.body, navigate)
  window.history.replaceState(null, '', '/start')
  window.history.pushState(null, '', '/policies')
  const length = window.history.length
  router.replace('/policies/o?platform=github&host=h')
  expect(window.history.length).toBe(length)
  expect(window.location.pathname).toBe('/policies/o')
  expect(navigate).toHaveBeenCalledWith(
    '/policies/o?platform=github&host=h',
    undefined,
    false,
  )
})

// @verifies REQ-0063.
test('keeps the commit and rule pages as stable link targets', () => {
  const identity =
    'source=github.com%2Fa%2Fb&path=rules.toml&id=r&version=1.0.0'
  expect(
    routeFor(
      '/commits/detail?repository=github.com%2Fa%2Fb&commit=0123456789abcdef',
    ),
  ).toEqual({
    view: 'commit',
    repository: 'github.com/a/b',
    commit: '0123456789abcdef',
  })
  expect(routeFor(`/rules/detail?${identity}&period=90`)).toEqual({
    view: 'rule',
    search: 'source=github.com%2Fa%2Fb&path=rules.toml&id=r',
    version: '1.0.0',
    query: `?${identity}&period=90`,
  })
})

// @verifies REQ-0010, REQ-0037.
test.each([
  ['/evidence', commit, { commitFrom: '/evidence' }],
  ['/attestations/id', commit, { commitFrom: '/attestations/id' }],
  [repository, commit, { commitFrom: repository }],
  ['/evidence', '/attestations/id', 'history'],
] as const)(
  'records the origin when going from %s to %s and keeps it across a reload',
  (start, target, origin) => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    window.history.replaceState(null, '', start)
    const host = document.createElement('div')
    document.body.append(host)
    const link = document.createElement('a')
    link.href = target
    link.setAttribute('data-route', '')
    host.append(link)
    const navigate = vi.fn()
    const router = new Router(host, navigate)
    router.connect()

    try {
      link.click()
      expect(navigate).toHaveBeenLastCalledWith(target, origin, false)
      expect(window.history.state).toEqual({ origin })
      router.disconnect()
      navigate.mockClear()
      router.connect()
      expect(navigate).toHaveBeenLastCalledWith(target, origin, false)
    } finally {
      router.disconnect()
    }
  },
)

// @verifies REQ-0076.
test('replaces the rule version in history and records no origin from an attestation', async () => {
  const from = '/attestations/id'
  window.history.replaceState(null, '', from)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const host = document.createElement('div')
  const link = document.createElement('a')
  link.href = rule
  link.setAttribute('data-route', '')
  host.append(link)
  const navigate = vi.fn()
  const router = new Router(host, navigate)
  router.connect()

  try {
    link.click()
    const { length } = window.history
    router.selectVersion('2.0')
    const selected = rule.replace('version=1.0', 'version=2.0')
    expect(window.history.length).toBe(length)
    expect(navigate).toHaveBeenLastCalledWith(selected, undefined, false)
    expect(routeFor(selected)).toEqual({
      view: 'rule',
      search: 'source=example&path=checks%2Fexample&id=example',
      version: '2.0',
      query: '?source=example&path=checks%2Fexample&id=example&version=2.0',
    })

    const back = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true }),
    )
    window.history.back()
    await back
    expect(navigate).toHaveBeenLastCalledWith(from, undefined, true)
  } finally {
    router.disconnect()
  }
})

test.each([
  ['/attestations/first', '/attestations/second'],
  [rule, '/rules'],
  ['/rules', rule],
])(
  'records no origin for a direct open of %s or navigation to %s',
  (start, target) => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    window.history.replaceState(null, '', start)
    const host = document.createElement('div')
    document.body.append(host)
    const link = document.createElement('a')
    link.href = target
    link.setAttribute('data-route', '')
    host.append(link)
    const navigate = vi.fn()
    const router = new Router(host, navigate)
    router.connect()

    try {
      expect(navigate).toHaveBeenLastCalledWith(start, undefined, false)
      link.click()
      expect(navigate).toHaveBeenLastCalledWith(target, undefined, false)
      expect(window.history.state).toBeNull()
    } finally {
      router.disconnect()
    }
  },
)

test.each([
  ['history', 'history'],
  ['dashboard', undefined],
  [{ attestationPath: '/attestations/id' }, undefined],
  ['elsewhere', undefined],
])(
  'accepts only known origins from the navigation state: %j',
  (origin, expected) => {
    window.history.replaceState({ origin }, '', '/')
    const navigate = vi.fn()
    const router = new Router(document.createElement('div'), navigate)
    router.connect()
    router.disconnect()
    expect(navigate).toHaveBeenLastCalledWith('/overview', expected, false)
  },
)

test('accepts no origin without navigation state', () => {
  window.history.replaceState(null, '', '/')
  const navigate = vi.fn()
  const router = new Router(document.createElement('div'), navigate)
  router.connect()
  router.disconnect()
  expect(navigate).toHaveBeenLastCalledWith('/overview', undefined, false)
})

// @verifies REQ-0037.
test('the back link follows history for an ordinary activation and preserves modified clicks', () => {
  const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
  for (const modifier of [
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { shiftKey: true },
    { button: 1 },
  ]) {
    const event = new MouseEvent('click', { cancelable: true, ...modifier })
    followHistoryBack(event)
    expect(event.defaultPrevented).toBe(false)
  }
  expect(back).not.toHaveBeenCalled()

  const event = new MouseEvent('click', { cancelable: true })
  followHistoryBack(event)
  expect(event.defaultPrevented).toBe(true)
  expect(back).toHaveBeenCalledOnce()
})

// @verifies REQ-0062.
test('reads every view without the scope parameters', () => {
  expect(routeFor('/repositories/a/b?org=a&mine=1')).toEqual({
    view: 'repository',
    organization: 'a',
    name: 'b',
  })
  expect(routeFor('/commits/detail?repository=r&commit=abc&mine=0')).toEqual({
    view: 'commit',
    repository: 'r',
    commit: 'abc',
  })
  expect(routeFor('/rules/detail?source=s&path=p&id=r&org=a')).toEqual({
    view: 'rule',
    search: 'source=s&path=p&id=r',
    version: null,
    query: '?source=s&path=p&id=r',
  })
  expect(routeFor('/evidence?reported-by=x&org=a&mine=1')).toEqual({
    view: 'history',
    search: '?reported-by=x',
  })
  expect(routeFor('/overview?org=a&mine=1')).toEqual({
    view: 'overview',
    search: '',
  })
})

// @verifies REQ-0063.
test.each([
  ['/', '/overview'],
  ['/?org=acme', '/overview?org=acme'],
  ['/?status=failed&org=acme&mine=1', '/overview?org=acme&mine=1'],
])('replaces %s by %s without a history entry', (from, to) => {
  window.history.replaceState(null, '', from)
  const navigate = vi.fn()
  const length = window.history.length
  const router = new Router(document.createElement('div'), navigate)
  router.connect()
  router.disconnect()
  expect(window.location.pathname + window.location.search).toBe(to)
  expect(navigate).toHaveBeenLastCalledWith(to, undefined, false)
  expect(window.history.length).toBe(length)
})

// @verifies REQ-0062.
test('keeps the scope when a view changes its filters and writes it on request', () => {
  const navigate = vi.fn()
  const router = new Router(document.body, navigate)
  window.history.replaceState(null, '', '/evidence?org=acme&mine=1')
  const length = window.history.length
  router.changeFilters({ search: '?reported-by=x', history: 'replace' })
  expect(window.location.search).toBe('?reported-by=x&org=acme&mine=1')
  expect(window.history.length).toBe(length)
  router.changeScope({ scope: { mine: false }, history: 'push' })
  expect(window.location.search).toBe('?reported-by=x&mine=0')
  expect(window.history.length).toBe(length + 1)
})

// @verifies REQ-0062.
test('the repository list path names its organization with org', () => {
  expect(
    new URL(
      repositoryListPath({ s: ['to-fix'] }, 'acme'),
      location.origin,
    ).searchParams.get('org'),
  ).toBe('acme')
  expect(
    new URL(
      repositoryListPath({ s: ['to-fix'] }, ''),
      location.origin,
    ).searchParams.get('org'),
  ).toBe('/')
  expect(repositoryListPath({ s: ['to-fix'] })).not.toMatch(
    /organization|org=/u,
  )
})

// @verifies REQ-0033, REQ-0063.
test('names a repository by organization and name, with the host only where asked for', () => {
  const name = 'github.com/org +?&#%<b>é/repo +?&#'
  expect(repositoryPath('github.com/acme/api')).toBe('/repositories/acme/api')
  expect(repositoryPath('gitlab.com/acme/api', true)).toBe(
    '/repositories/acme/api?host=gitlab.com',
  )
  expect(routeFor(repositoryPath(name))).toEqual({
    view: 'repository',
    organization: 'org +?&#%<b>é',
    name: 'repo +?&#',
  })
  expect(routeFor(repositoryPath('gitlab.com/acme/api', true))).toEqual({
    view: 'repository',
    organization: 'acme',
    name: 'api',
    host: 'gitlab.com',
  })
  for (const path of [
    '/repositories/acme/api?host=a&host=b',
    '/repositories/acme/api?host=',
    '/repositories/acme/api?other=1',
    '/repositories/acme/api/more',
    '/repositories/acme/%E0%A4%A',
    '/repositories/detail',
  ]) {
    expect(routeFor(path).view, path).toBe('not-found')
  }
})

// @verifies REQ-0070, REQ-0071, REQ-0072.
test('reads the period and the past day of a repository page and drops invalid values', () => {
  const page = { view: 'repository', organization: 'acme', name: 'api' }
  expect(routeFor('/repositories/acme/api?period=90')).toEqual({
    ...page,
    period: 90,
  })
  expect(routeFor('/repositories/acme/api?period=400&host=github.com')).toEqual(
    { ...page, host: 'github.com', period: 400 },
  )
  for (const period of ['30', '7', 'all', '']) {
    expect(routeFor(`/repositories/acme/api?period=${period}`), period).toEqual(
      page,
    )
  }
  const yesterday = daysBefore(1)
  expect(routeFor(`/repositories/acme/api?on=${yesterday}`)).toEqual({
    ...page,
    on: yesterday,
  })
  // Without a chosen period the history of a past day reaches back to it.
  expect(routeFor(`/repositories/acme/api?on=${daysBefore(45)}`)).toEqual({
    ...page,
    on: daysBefore(45),
    period: 90,
  })
  expect(
    routeFor(`/repositories/acme/api?on=${daysBefore(45)}&period=30`),
  ).toEqual({ ...page, on: daysBefore(45) })
  for (const on of [todayUtc(), '2026-02-30', 'yesterday', '']) {
    expect(routeFor(`/repositories/acme/api?on=${on}`), on).toEqual(page)
  }
  expect(routeFor('/repositories/acme/api?period=90&period=400').view).toBe(
    'not-found',
  )
  expect(
    repositoryPath('github.com/acme/api', false, { period: 90, on: yesterday }),
  ).toBe(`/repositories/acme/api?period=90&on=${yesterday}`)
  expect(repositoryPath('github.com/acme/api', false, { period: 30 })).toBe(
    '/repositories/acme/api',
  )
})

// @verifies REQ-0063, REQ-0070, REQ-0071, REQ-0074.
test.each([
  [
    `/reports/point-in-time?repository=github.com%2Facme%2Fapi&date=${daysBefore(3)}&org=acme`,
    `/repositories/acme/api?host=github.com&on=${daysBefore(3)}&org=acme`,
  ],
  [
    `/reports/point-in-time?repository=github.com%2Facme%2Fapi&date=${todayUtc()}`,
    '/repositories/acme/api?host=github.com',
  ],
  [
    '/reports/point-in-time?date=2026-01-01',
    '/reports/point-in-time?date=2026-01-01',
  ],
  [
    `/reports/compliance?repository=github.com%2Facme%2Fapi&from=${daysBefore(60)}&to=${todayUtc()}`,
    '/repositories/acme/api?host=github.com&period=90',
  ],
  [
    `/reports/compliance?repository=github.com%2Facme%2Fapi&from=${daysBefore(10)}&to=${daysBefore(2)}`,
    '/repositories/acme/api?host=github.com',
  ],
  [
    '/reports/compliance?repository=github.com%2Facme%2Fapi',
    '/reports/compliance?repository=github.com%2Facme%2Fapi',
  ],
  [
    `/reports/compliance?platform=github&host=github.com&owner=acme&from=${daysBefore(60)}&to=${todayUtc()}`,
    '/overview?org=acme&period=90',
  ],
  [
    `/reports/compliance?platform=github&host=github.com&owner=acme&from=${daysBefore(29)}&to=${todayUtc()}`,
    '/overview?org=acme',
  ],
  [
    `/reports/compliance?platform=github&host=github.com&owner=acme&from=${daysBefore(200)}&to=${daysBefore(100)}`,
    '/overview?org=acme&period=400',
  ],
  [
    '/reports/compliance?platform=github&host=github.com&owner=acme',
    '/reports/compliance?platform=github&host=github.com&owner=acme',
  ],
  [
    `/reports/hook-coverage?platform=github&host=github.com&owner=acme&from=${daysBefore(60)}&to=${todayUtc()}`,
    '/local-checks?org=acme&period=90',
  ],
  [
    `/reports/hook-friction?platform=github&host=github.com&owner=acme&from=${daysBefore(20)}&to=${todayUtc()}`,
    '/local-checks?org=acme',
  ],
  [
    `/reports/hook-coverage?repository=github.com%2Facme%2Fapi&from=${daysBefore(200)}&to=${daysBefore(100)}`,
    '/local-checks?repository=github.com%2Facme%2Fapi&period=400',
  ],
  ['/reports/hook-friction', '/local-checks'],
  [
    `/reports/hook-coverage?policy_source=github.com%2Facme%2Fpolicies&policy_path=policy.toml&policy_ref=main&from=${daysBefore(10)}&to=${todayUtc()}`,
    `/reports/hook-coverage?policy_source=github.com%2Facme%2Fpolicies&policy_path=policy.toml&policy_ref=main&from=${daysBefore(10)}&to=${todayUtc()}`,
  ],
  [
    '/reports/hook-coverage?platform=github&host=github.com&owner=acme',
    '/reports/hook-coverage?platform=github&host=github.com&owner=acme',
  ],
  ['/reports/rule-effectiveness', '/rules'],
  [
    `/reports/rule-effectiveness?platform=github&host=github.com&owner=acme&from=${daysBefore(60)}&to=${todayUtc()}`,
    '/rules?org=acme&period=90',
  ],
  [
    `/reports/rule-effectiveness?all=true&from=${daysBefore(20)}&to=${todayUtc()}`,
    '/rules?mine=0',
  ],
  [
    `/reports/rule-effectiveness?mine=true&from=${daysBefore(200)}&to=${daysBefore(100)}`,
    '/rules?mine=1&period=400',
  ],
  [
    `/reports/rule-effectiveness?class_source=s&class_path=p&class_ref=r&class_id=c&from=${daysBefore(10)}&to=${todayUtc()}`,
    `/reports/rule-effectiveness?class_source=s&class_path=p&class_ref=r&class_id=c&from=${daysBefore(10)}&to=${todayUtc()}`,
  ],
  [
    `/reports/rule-effectiveness?property=team&value=core&from=${daysBefore(10)}&to=${todayUtc()}`,
    `/reports/rule-effectiveness?property=team&value=core&from=${daysBefore(10)}&to=${todayUtc()}`,
  ],
  [
    `/reports/rule-effectiveness?repository=github.com%2Facme%2Fapi&from=${daysBefore(10)}&to=${todayUtc()}`,
    `/reports/rule-effectiveness?repository=github.com%2Facme%2Fapi&from=${daysBefore(10)}&to=${todayUtc()}`,
  ],
  [
    `/reports/rule-effectiveness?all=true&from=${daysBefore(10)}&to=${todayUtc()}&rule_source=s&rule_path=p&rule_id=i&rule_version=1.0&execution_point=ci`,
    `/reports/rule-effectiveness?all=true&from=${daysBefore(10)}&to=${todayUtc()}&rule_source=s&rule_path=p&rule_id=i&rule_version=1.0&execution_point=ci`,
  ],
  [
    `/reports/compliance?rule_set_source=s&rule_set_path=p&rule_set_id=i&from=${daysBefore(60)}&to=${todayUtc()}`,
    '/rule-sets/detail?source=s&path=p&id=i&period=90#met-over-time',
  ],
  [
    `/reports/rule-effectiveness?rule_set_source=s&rule_set_path=p&rule_set_id=i&from=${daysBefore(20)}&to=${todayUtc()}`,
    '/rule-sets/detail?source=s&path=p&id=i#rules-in-version',
  ],
  [
    `/reports/rule-effectiveness?rule_set_source=s&rule_set_path=p&rule_set_id=i&from=${daysBefore(10)}&to=${todayUtc()}&rank=errors`,
    `/reports/rule-effectiveness?rule_set_source=s&rule_set_path=p&rule_set_id=i&from=${daysBefore(10)}&to=${todayUtc()}&rank=errors`,
  ],
  [
    '/reports/compliance?rule_set_source=s&rule_set_path=p&rule_set_id=i',
    '/reports/compliance?rule_set_source=s&rule_set_path=p&rule_set_id=i',
  ],
  [
    `/reports/compliance?policy_source=s&policy_path=p&policy_ref=r&from=${daysBefore(10)}&to=${todayUtc()}`,
    `/reports/compliance?policy_source=s&policy_path=p&policy_ref=r&from=${daysBefore(10)}&to=${todayUtc()}`,
  ],
  [
    `/reports/violations?platform=github&host=github.com&owner=acme&from=${daysBefore(10)}&to=${todayUtc()}`,
    `/reports/violations?platform=github&host=github.com&owner=acme&from=${daysBefore(10)}&to=${todayUtc()}`,
  ],
])('replaces the report address %s by %s', (start, replaced) => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', start)
  const router = new Router(document.createElement('div'), vi.fn())
  router.connect()
  router.disconnect()
  expect(
    window.location.pathname + window.location.search + window.location.hash,
  ).toBe(replaced)
})

// @verifies REQ-0063.
test.each([
  [
    '/repositories/detail?repository=github.com%2Facme%2Fapi&org=acme',
    '/repositories/acme/api?host=github.com&org=acme',
  ],
  ['/repositories/detail', '/repositories/detail'],
  [
    '/organizations/policies?platform=github&host=h&owner=o&org=o',
    '/policies/o?platform=github&host=h&org=o',
  ],
  [
    '/organizations/policies?platform=github&host=h',
    '/organizations/policies?platform=github&host=h',
  ],
  [
    '/reports/exemptions?platform=github&host=h&owner=o&from=2026-01-01&to=2026-01-31',
    '/policies/o?platform=github&host=h#exemptions',
  ],
  [
    '/reports/exemptions?policy_source=s&policy_path=p&policy_ref=r&from=2026-01-01&to=2026-01-31',
    '/reports/exemptions?policy_source=s&policy_path=p&policy_ref=r&from=2026-01-01&to=2026-01-31',
  ],
  [
    '/reports/compliance?policy_source=s&policy_path=p&policy_ref=r&from=2026-01-01&to=2026-01-31',
    '/reports/compliance?policy_source=s&policy_path=p&policy_ref=r&from=2026-01-01&to=2026-01-31',
  ],
])('replaces the address %s by %s', (start, replaced) => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', start)
  const navigate = vi.fn()
  const router = new Router(document.createElement('div'), navigate)
  router.connect()
  router.disconnect()
  expect(
    window.location.pathname + window.location.search + window.location.hash,
  ).toBe(replaced)
})

// @verifies REQ-0077.
test('keeps the tab of the Evidence page when a list changes its filters', () => {
  const router = new Router(document.body, vi.fn())
  window.history.replaceState(null, '', '/evidence?tab=releases&org=acme')
  router.changeFilters({ search: '?q=x', history: 'replace' })
  expect(window.location.search).toBe('?tab=releases&q=x&org=acme')
  expect(routeFor(window.location.pathname + window.location.search)).toEqual({
    view: 'releases',
    search: '?q=x',
  })
})

// @verifies REQ-0063, REQ-0077.
test.each([
  ['/attestations', '/evidence'],
  ['/releases?org=acme', '/evidence?tab=releases&org=acme'],
  [
    '/releases?repository=a&repository=b&sender=ci&evidence=none&q=x',
    '/evidence?tab=releases&repository=a&repository=b&reported-by=ci&check=none&q=x',
  ],
  [
    '/releases/repository?repository=gitlab.com%2Facme%2Fapi&mine=0',
    '/evidence?tab=releases&repository=gitlab.com%2Facme%2Fapi&mine=0',
  ],
  [
    '/attestations?overall=FAIL&overall=ERROR&point=pre-push&context=JDK+21&sender=ci&repository=a&q=w&org=acme',
    '/evidence?result=FAIL&result=ERROR&checkpoint=pre-push&variant=JDK+21&reported-by=ci&repository=a&q=w&org=acme',
  ],
])(
  'replaces the former run list %s by %s without a history entry',
  (from, to) => {
    window.history.replaceState(null, '', from)
    const navigate = vi.fn()
    const length = window.history.length
    const router = new Router(document.createElement('div'), navigate)
    router.connect()
    router.disconnect()
    expect(window.location.pathname + window.location.search).toBe(to)
    expect(navigate).toHaveBeenLastCalledWith(to, undefined, false)
    expect(window.history.length).toBe(length)
  },
)

// @verifies REQ-0076, REQ-0077.
test('addresses the runs of a rule, its version, result and repository', () => {
  const version = { source: 's', path: 'p', id: 'r', version: '1.0' }
  expect(ruleRunsPath({ source: '', path: '', id: 'local' })).toBe(
    '/evidence?rule_source=&rule_path=&rule_id=local',
  )
  expect(ruleRunsPath(version, { status: 'FAIL', repository: 'a/b' })).toBe(
    '/evidence?rule_source=s&rule_path=p&rule_id=r&rule_version=1.0&rule_status=FAIL&repository=a%2Fb',
  )
  expect(evidencePath('deployments')).toBe('/evidence?tab=deployments')
})
