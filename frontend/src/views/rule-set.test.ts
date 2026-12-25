import type { DataTable } from '../components/pb-data-table'
import type { RelativeTime } from '../components/pb-relative-time'
import type { Widget } from '../components/pb-widget'
import { afterEach, expect, test, vi } from 'vitest'
import type { TimeSeries } from '../components/pb-time-series'
import type {
  RegisteredRuleSet,
  RegisteredRuleSetVersion,
  RuleSetCompliance,
} from '../api/client'
import { CockpitApp } from '../components/app'
import type { StatusPill } from '../components/pb-status-pill'
import { verificationExplanations } from '../components/value-explanations'
import { rulePath, ruleSetPath } from './router'
import { changesPath } from './rule-set-changes'

const identity = {
  source: 'github.com/team/catalog+more',
  path: 'sets/shell&tools',
  id: 'shell',
}
const member = {
  ...identity,
  id: 'syntax',
  path: 'checks/shell',
  version: '1.3',
  digest: 'member',
  enabled: true,
}
const markup = '<img src=x onerror=alert(1)>'
const query = new URLSearchParams(identity)
const versions: RegisteredRuleSetVersion[] = [
  {
    ...identity,
    version: '1.2',
    description: 'Original set',
    commit: 'a',
    digest: 'old',
    members: [],
    registered_at: '2026-11-20T09:00:00Z',
    knowledge: {
      purpose: 'Original purpose',
      rules: 'future form',
      unknown: markup,
    },
  },
  {
    ...identity,
    version: '1.10',
    name: markup,
    description: `Description ${markup}`,
    commit: 'b',
    digest: 'new',
    registered_at: '2026-11-22T09:00:00Z',
    members: [member],
    knowledge: {
      purpose: `Purpose ${markup}`,
      audience: 'Build repositories',
      commonality: 'Shell checks',
      rules: [null, { rule: member.id, role: `Role ${markup}` }],
      admission: [false, 'Protect the build'],
      execution_points: 'Run in CI',
    },
  },
]
const failing = `github.com/team/failing-${markup}`
const compliance: RuleSetCompliance[] = [
  {
    repository: 'github.com/team/passing',
    version: '1.10',
    registered: true,
    complete: true,
    non_passing_members: [],
  },
  {
    repository: failing,
    version: '1.2',
    registered: true,
    complete: false,
    non_passing_members: [{ ...member, version: '1.1', status: 'WARN' }],
  },
  {
    repository: 'github.com/team/also-failing',
    version: '1.2',
    registered: true,
    complete: false,
    non_passing_members: [
      { ...member, version: '1.1', status: 'FAIL' },
      {
        ...member,
        id: 'unpinned',
        version: '1.4',
        status: 'PASS',
        verification: 'mismatch',
      },
    ],
  },
  {
    repository: 'github.com/team/unknown',
    version: '2.0',
    registered: false,
    complete: false,
    non_passing_members: [],
  },
]
const memberRule = {
  ...member,
  name: 'Shell syntax',
  kind: 'check',
  owner: `Owner ${markup}`,
  description: `Rule ${markup}`,
  commit: 'c',
  registered_at: '2026-11-20T09:00:00Z',
}

/** Version, using, meeting and the most common blocker, as the compliance entries give them. */
function expectedAdoption() {
  const bound = [...new Set(compliance.map(({ version }) => version))]
  bound.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  return bound.map((version) => {
    const entries = compliance.filter((entry) => entry.version === version)
    const held = new Map<string, number>()
    for (const rule of entries.flatMap((entry) => entry.non_passing_members)) {
      const key = `${rule.id} ${rule.version}`
      held.set(key, (held.get(key) ?? 0) + 1)
    }
    const blockers = [...held.values()]
    return {
      version,
      using: entries.length,
      meeting: entries.filter((entry) => entry.complete).length,
      blockers: Math.max(0, ...blockers),
    }
  })
}

function open(
  path: string,
  answer: (url: string) => unknown = () => undefined,
) {
  const summary: RegisteredRuleSet = {
    ...identity,
    version: '1.10',
    name: markup,
    member_count: 1,
    archived: false,
    scan: { through: 10, registrations: 2 },
  }
  const fetch = vi.fn(async (url: string) => {
    const given = answer(url)
    if (given !== undefined) {
      return given instanceof Response ? given : Response.json(given)
    }
    if (url === `/v1/rule-sets/detail?${query}`) {
      return Response.json(versions)
    }
    if (url === `/v1/rule-sets/compliance?${query}`) {
      return Response.json(compliance)
    }
    if (
      url ===
      `/v1/rules/detail?${new URLSearchParams({ source: member.source, path: member.path, id: member.id })}`
    ) {
      return Response.json([memberRule])
    }
    if (url === '/v1/rule-sets?limit=100&include_archived=true') {
      return Response.json([summary])
    }
    if (url === '/v1/rules?limit=100&include_archived=true') {
      return Response.json([])
    }
    if (url === '/v1/repositories/overview') {
      return Response.json({
        heartbeat: { completed_at: null, stale: false },
        repositories: [],
      })
    }
    return Response.json({}, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  return { app, fetch }
}

/** The scope that the Rules page sets by default and its links carry on. */
const unscope = /&mine=0$/u

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function detail(app: CockpitApp) {
  await vi.waitFor(() =>
    expect(
      app.shadowRoot
        ?.querySelector('pb-rule-set')
        ?.shadowRoot?.querySelector('article'),
    ).toBeTruthy(),
  )
  return app.shadowRoot!.querySelector('pb-rule-set')!.shadowRoot!
}

function rows(view: ParentNode, name: string) {
  const table = view.querySelector(`pb-data-table[name="${name}"]`)!.shadowRoot!
  return [...table.querySelectorAll('tbody tr')].map((row) => ({
    row,
    cells: [...row.querySelectorAll('th, td')].map((cell) =>
      cell.textContent!.replace(/\s+/gu, ' ').trim(),
    ),
  }))
}

// @verifies REQ-0004, REQ-0015, REQ-0025, REQ-0029.
test('opens a Rule Set from Rules, escapes registered text, and leads with its repositories and versions', async () => {
  const { app, fetch } = open('/rules')
  const link = () =>
    app.shadowRoot
      ?.querySelector('pb-rules')
      ?.shadowRoot?.querySelector('pb-data-table[name="rule-sets"]')
      ?.shadowRoot?.querySelector<HTMLAnchorElement>('tbody a')
  await vi.waitFor(() =>
    expect(link()?.textContent).toBe(`${markup}\u00a0·\u00a01.10`),
  )
  expect(link()!.getAttribute('href')!.replace(unscope, '')).toBe(
    ruleSetPath(identity, '1.10'),
  )
  link()!.click()
  const view = await detail(app)
  expect(
    app
      .shadowRoot!.querySelector('pb-app-shell')!
      .shadowRoot!.querySelector('pb-nav-tab[href="/rules"]')!
      .shadowRoot!.querySelector('a')!
      .getAttribute('aria-current'),
  ).toBe('page')
  expect(view.querySelector('h1')?.textContent).toBe(
    `${markup}\u00a0·\u00a01.10`,
  )
  expect(view.querySelector('img')).toBeNull()
  expect(view.textContent).toContain(`Description ${markup}`)
  expect(
    [...view.querySelectorAll<Widget>('pb-widget[id]')].map(
      (block) => block.heading,
    ),
  ).toEqual([
    'Repositories',
    'Adoption by version',
    'Required by',
    'Rules in version 1.10',
    'Changes since an earlier version',
    'Met over time',
    'Versions in use',
  ])
  expect(view.querySelector('pb-key-value')).toBeNull()
  expect(view.querySelector('pb-widget .binding, .repositories')).toBeNull()

  const adoption = rows(view, 'rule-set-adoption')
  const expected = expectedAdoption()
  expect(adoption).toHaveLength(expected.length)
  for (const [
    index,
    { version, using, meeting, blockers },
  ] of expected.entries()) {
    const { cells } = adoption[index]!
    expect(cells[0]).toContain(`· ${version}`)
    expect(cells[1]).toMatch(new RegExp(`^${using} · `, 'u'))
    expect([cells[2], cells[3]]).toEqual([String(meeting), 'Not required'])
    expect(cells[4]).toMatch(
      blockers > 0 ? new RegExp(`· ${blockers}$`, 'u') : /^None$/u,
    )
  }
  expect(
    adoption.map(
      ({ row }) =>
        row.querySelector('th a')?.getAttribute('href')?.replace(unscope, '') ??
        null,
    ),
  ).toEqual([null, ruleSetPath(identity, '1.10'), ruleSetPath(identity, '1.2')])
  expect(adoption[0]!.cells[0]).toContain('Unregistered')
  expect(adoption[1]!.cells[0]).toContain('Selected')
  expect(adoption[2]!.cells[0]).not.toContain('Selected')
  expect(adoption[2]!.cells[4]).toBe('syntax · 1.1 · 2')
  expect(
    adoption[2]!.row
      .querySelector('td:last-child a')!
      .getAttribute('href')!
      .replace(unscope, ''),
  ).toBe(rulePath(member, '1.1'))

  const repositories = rows(view, 'rule-set-repositories')
  expect(
    repositories.map(({ cells }) => cells[2]?.split(' ').slice(0, 4).join(' ')),
  ).toEqual([
    'Not passed in full',
    'Not passed in full',
    'Not passed in full',
    'Passed in full',
  ])
  expect(repositories.map(({ cells }) => cells[1])).toEqual([
    '1.2',
    '1.2',
    '2.0 Unregistered',
    '1.10',
  ])
  const unverified = [
    ...repositories[0]!.row.querySelectorAll<HTMLElement>(
      'td:nth-child(3) div',
    ),
  ]
  expect(
    [...unverified[0]!.querySelectorAll<StatusPill>('pb-status-pill')].map(
      ({ status }) => status,
    ),
  ).toEqual(['FAIL'])
  expect(
    [...unverified[1]!.querySelectorAll<StatusPill>('pb-status-pill')].map(
      ({ status }) => status,
    ),
  ).toEqual(['PASS', 'Unverified'])
  expect(
    unverified[1]!.querySelector('pb-tooltip')!.getAttribute('description'),
  ).toBeNull()
  expect(
    (
      unverified[1]!.querySelector('pb-tooltip') as unknown as {
        description: string
      }
    ).description,
  ).toBe(verificationExplanations.mismatch)
  expect(
    repositories[1]!.row.querySelector('td:nth-child(3) pb-tooltip'),
  ).toBeNull()
  expect(repositories[1]!.cells[0]).toContain(failing.split('/').at(-1))
  expect(repositories[1]!.cells[2]).toContain('syntax · 1.1')
  expect(
    repositories[1]!.row.querySelector('td:nth-child(3) pb-status-pill'),
  ).toHaveProperty('status', 'WARN')
  expect(repositories[1]!.row.querySelector('img')).toBeNull()
  expect(repositories.map(({ cells }) => cells[3])).toEqual(
    compliance.map(() => 'Not in your repository list'),
  )

  const members = view.querySelector('pb-data-table[name="rule-set-members"]')!
    .shadowRoot!
  expect(members.querySelector('img')).toBeNull()
  expect(members.textContent).toContain(`Role ${markup}`)
  expect(members.textContent).toContain(`Owner ${markup}`)
  expect(
    members
      .querySelector('tbody a')!
      .getAttribute('href')!
      .replace(unscope, ''),
  ).toBe(rulePath(member, '1.3'))
  expect(members.querySelectorAll('thead button')).toHaveLength(5)
  const knowledge = view.querySelector('dl.knowledge')!
  expect(knowledge.querySelector('img')).toBeNull()
  for (const content of [
    `Purpose ${markup}`,
    'Build repositories',
    'Shell checks',
    'Protect the build',
    'Run in CI',
  ]) {
    expect(knowledge.textContent).toContain(content)
  }

  const select = view.querySelector<HTMLSelectElement>('.version-field select')!
  expect([...select.options].map((option) => option.value)).toEqual([
    '1.10',
    '1.2',
  ])
  expect(select.value).toBe('1.10')
  expect(select.options[0]!.textContent).toContain('Latest')
  const { length } = window.history
  const requests = fetch.mock.calls.length
  select.value = '1.2'
  select.dispatchEvent(new Event('change'))
  await vi.waitFor(() =>
    expect(view.querySelector('h1')?.textContent).toBe(
      `${identity.id}\u00a0·\u00a01.2`,
    ),
  )
  expect(window.location.search.replace(unscope, '')).toBe(
    `?${query}&version=1.2`,
  )
  expect(window.history.length).toBe(length)
  expect(fetch).toHaveBeenCalledTimes(requests)
  expect(view.textContent).toContain('Original set')
  expect(view.querySelector('dl.knowledge')!.textContent).toContain(
    'Original purpose',
  )
  expect(view.querySelector('dl.knowledge')!.textContent).not.toContain(
    'Admission criteria',
  )
  expect(rows(view, 'rule-set-adoption')).toHaveLength(expected.length)
  expect(rows(view, 'rule-set-adoption')[2]!.cells[0]).toContain('Selected')
  expect(rows(view, 'rule-set-repositories')).toHaveLength(compliance.length)
})

// @verifies REQ-0029.
test('filters the repositories by bound version without narrowing the adoption table', async () => {
  const { app } = open(`${ruleSetPath(identity, '1.10')}&bound=1.2&q=also`)
  const view = await detail(app)
  await vi.waitFor(() =>
    expect(rows(view, 'rule-set-repositories')).toHaveLength(1),
  )
  expect(rows(view, 'rule-set-repositories')[0]!.cells[0]).toContain(
    'also-failing',
  )
  expect(rows(view, 'rule-set-adoption')).toHaveLength(
    expectedAdoption().length,
  )
  expect(view.querySelector('h1')?.textContent).toBe(
    `${markup}\u00a0·\u00a01.10`,
  )
})

// @verifies REQ-0029.
test('supports historical deep links and falls back from an unavailable version', async () => {
  const { app } = open(ruleSetPath(identity, '1.2'))
  const historical = await detail(app)
  expect(
    historical.querySelector<HTMLSelectElement>('.version-field select')!.value,
  ).toBe('1.2')
  expect(historical.querySelector('dl.knowledge')!.textContent).toContain(
    'Original purpose',
  )

  app.remove()
  const { app: fallback } = open(ruleSetPath(identity, '9.0'))
  const latest = await detail(fallback)
  expect(
    latest.querySelector<HTMLSelectElement>('.version-field select')!.value,
  ).toBe('1.10')
  expect(latest.textContent).toContain('Version 9.0 is unavailable.')
})

// @verifies REQ-0025.
test('shows a missing set without querying current bindings', async () => {
  const { app, fetch } = open(ruleSetPath({ ...identity, id: 'missing' }))
  const error = () =>
    app.shadowRoot
      ?.querySelector('pb-rule-set')
      ?.shadowRoot?.querySelector('pb-error-state')
  await vi.waitFor(() =>
    expect(error()?.getAttribute('heading')).toBe(
      'Registered Rule Set not found',
    ),
  )
  expect(fetch).toHaveBeenCalledTimes(1)
})

const policy = {
  source: 'github.com/team/policies',
  path: 'policies/build',
  ref: 'refs/heads/main',
  version: '3',
}
const requirement = {
  position: 0,
  set: identity,
  classes: ['all'],
  stage: { date: '2026-10-01', minimum_version: '1.10' },
  repositories: 5,
  outcomes: {
    met: 1,
    outdated: 2,
    missing: 2,
    failing: 0,
    waived: 0,
    no_evidence: 0,
  },
  next: { date: '2027-02-01', minimum_version: '2.0', ready: 1, not_ready: 4 },
}
const absent = 'github.com/team/absent'

/** A ledger in which the policy of the organization team requires the Rule Set. */
function required(assignment: object = requirement) {
  return (url: string) => {
    const { pathname, searchParams } = new URL(url, 'https://cockpit.test')
    if (pathname === '/v1/policy-bindings/summary') {
      return {
        policies: [
          {
            ...policy,
            classes: [{ id: 'all', type: 'all', members: 5 }],
            assignments: [assignment],
          },
        ],
      }
    }
    if (pathname !== '/v1/repositories/overview') {
      return
    }
    const lagging = {
      outdated: [failing, 'github.com/team/also-failing'],
      missing: [absent],
    }[searchParams.get('outcome') ?? ''] ?? ['github.com/team/passing']
    return {
      heartbeat: { completed_at: null, stale: false },
      repositories: lagging.map((repository) => ({
        repository,
        platform: 'github',
      })),
    }
  }
}

const verdictOf = (view: ShadowRoot) =>
  view.querySelector('#verdict')?.textContent?.replace(/\s+/gu, ' ').trim()

async function openSet(
  answer: (url: string) => unknown = () => undefined,
  version = '',
  rest = '',
) {
  const { app, fetch } = open(
    `/rule-sets/detail?${query}${version ? `&version=${version}` : ''}${rest}`,
    answer,
  )
  const view = await detail(app)
  await vi.waitFor(() => expect(verdictOf(view)).not.toContain('Loading'))
  return { view, fetch }
}

// @verifies REQ-0029.
test('says of whom the Rule Set is required, in which version, since when, how many meet it and why the rest do not', async () => {
  const { view } = await openSet(required())
  expect(verdictOf(view)).toBe(
    '1 of 5 repositories meets the requirement: version 1.10 or newer since . 2 have not adopted it, 2 use a version that is too old.',
  )
  expect(
    (view.querySelector('#verdict pb-date') as HTMLElement & { value: string })
      .value,
  ).toBe('2026-10-01')
  const crumbs = view.querySelector('pb-breadcrumb')!.shadowRoot!
  expect(
    [...crumbs.querySelectorAll('li')].map((item) => [
      item.textContent?.replace(/\s+/gu, ' ').trim().replace(/ ›$/u, ''),
      item.querySelector('a')?.getAttribute('href')?.split('?')[0] ?? null,
    ]),
  ).toEqual([
    ['Rules', '/rules'],
    [markup, null],
  ])
  expect(view.textContent).not.toContain('Back to')
})

// @verifies REQ-0029.
test('shows each version in use against the requirement and a row for the repositories that do not use it', async () => {
  const { view } = await openSet(required())
  await vi.waitFor(() =>
    expect(rows(view, 'rule-set-adoption').at(-1)?.cells[0]).toBe('None'),
  )
  const total = compliance.length + requirement.outcomes.missing
  const share = (count: number) => `${Math.round((1000 * count) / total) / 10}%`
  expect(
    rows(view, 'rule-set-adoption').map(({ cells }) => [cells[1], cells[3]]),
  ).toEqual([
    [`1 · ${share(1)}`, 'meets 1.10 or newer'],
    [`1 · ${share(1)}`, 'meets 1.10 or newer'],
    [`2 · ${share(2)}`, 'too old'],
    [`2 · ${share(2)}`, 'Not adopted'],
  ])
})

// @verifies REQ-0029.
test('leads from the numbers of a version to exactly its repositories', async () => {
  const { view } = await openSet(required(), '', '&passed=yes&sort=repository')
  await vi.waitFor(() =>
    expect(
      rows(view, 'rule-set-adoption')[2]?.row.querySelectorAll('td a'),
    ).toHaveLength(3),
  )
  const links = rows(view, 'rule-set-adoption').map(({ row }) =>
    [...row.querySelectorAll<HTMLAnchorElement>('td a')]
      .filter((link) => link.hash === '#repositories')
      .map((link) => {
        const params = new URL(link.href).searchParams
        return [
          link.textContent,
          params.getAll('bound').join(),
          params.getAll('lags').join(),
          params.get('passed'),
          params.get('sort'),
        ]
      }),
  )
  expect(links).toEqual([
    [['1', '2.0', '', null, 'repository']],
    [['1', '1.10', '', null, 'repository']],
    [
      ['2', '1.2', '', null, 'repository'],
      ['too old', '1.2', 'outdated', null, 'repository'],
    ],
    // The summary counts two, the list holds one, so the number leads nowhere.
    [],
  ])
  const scroll = vi.fn()
  view.querySelector('#repositories')!.scrollIntoView = scroll
  rows(view, 'rule-set-adoption')[2]!
    .row.querySelector<HTMLAnchorElement>('td a')!
    .click()
  await vi.waitFor(() =>
    expect(rows(view, 'rule-set-repositories')).toHaveLength(2),
  )
  expect(new URLSearchParams(window.location.search).get('bound')).toBe('1.2')
  expect(scroll).toHaveBeenCalled()
})

// @verifies REQ-0029, REQ-0086.
test('folds only repositories that pass in full and do not lag', async () => {
  const passing = Array.from({ length: 9 }, (_, index) => ({
    ...compliance[0]!,
    repository: `github.com/team/service-${index}`,
  }))
  const answer = (bindings: RuleSetCompliance[]) => (url: string) =>
    url.startsWith('/v1/rule-sets/compliance?') ? bindings : required()(url)
  const { view } = await openSet(answer([...compliance, ...passing]))
  const button = () =>
    view.querySelector<HTMLButtonElement>('#all-repositories')
  // Four that lag or did not pass in full, filled up to five.
  await vi.waitFor(() =>
    expect(rows(view, 'rule-set-repositories')).toHaveLength(5),
  )
  expect(button()!.textContent).toContain('All 14\u00a0repositories')
  button()!.click()
  await vi.waitFor(() =>
    expect(rows(view, 'rule-set-repositories')).toHaveLength(14),
  )
  expect(button()!.textContent).toBe('First 5 repositories')
  const all = view.querySelector('#repositories')!
  expect(all.textContent).not.toContain('No matching')
})

// @verifies REQ-0029, REQ-0086.
test('keeps every repository that did not pass in full however many there are', async () => {
  const failingOnes = Array.from({ length: 8 }, (_, index) => ({
    ...compliance[1]!,
    repository: `github.com/team/broken-${index}`,
  }))
  const { view } = await openSet((url) =>
    url.startsWith('/v1/rule-sets/compliance?')
      ? [compliance[0], ...failingOnes]
      : undefined,
  )
  expect(rows(view, 'rule-set-repositories')).toHaveLength(8)
  expect(view.querySelector('#all-repositories')!.textContent).toContain(
    'All 9\u00a0repositories',
  )
})

// @verifies REQ-0029.
test('states since when each repository uses its version where the ledger names it', async () => {
  const since = '2026-11-02T08:00:00.000000Z'
  const { view } = await openSet((url) =>
    url.startsWith('/v1/rule-sets/compliance?')
      ? compliance.map((entry, index) => ({
          ...entry,
          first_seen_at: index === 0 ? since : null,
        }))
      : required()(url),
  )
  const table = await vi.waitFor(() => {
    const found = view.querySelector<DataTable>(
      'pb-data-table[name="rule-set-repositories-since"]',
    )
    expect(found?.rows.length).toBeGreaterThan(compliance.length)
    return found!
  })
  await table.updateComplete
  const cells = [...table.shadowRoot!.querySelectorAll('tbody tr')].map(
    (row) => row.children[2]!,
  )
  expect(
    cells.flatMap(
      (cell) =>
        cell.querySelector<RelativeTime>('pb-relative-time')?.value ?? [],
    ),
  ).toEqual([since])
  const words = cells.map((cell) => cell.textContent!.trim())
  expect(words.filter((word) => word === 'not known')).toHaveLength(
    compliance.length - 1,
  )
  // A repository without the Rule Set uses no version.
  expect(words).toContain('')
})

// @verifies REQ-0029.
test('names the waived repositories of a requirement and links their list', async () => {
  const { view } = await openSet(
    required({
      ...requirement,
      outcomes: { ...requirement.outcomes, outdated: 0, waived: 3 },
    }),
  )
  await vi.waitFor(() =>
    expect(
      view.querySelector('pb-data-table[name="rule-set-required-by"]'),
    ).not.toBeNull(),
  )
  const cell = rows(view, 'rule-set-required-by')[0]!
  expect(cell.cells[4]).toBe('In force, 2 not adopted, 3 waived')
  const link = [...cell.row.querySelectorAll<HTMLAnchorElement>('a')].at(-1)!
  expect(new URL(link.href).searchParams.get('outcome')).toBe('waived')
})

// @verifies REQ-0029.
test('filters the repositories to those behind a requirement in force and links the lists of each outcome', async () => {
  const { view, fetch } = await openSet(required())
  const presets = () => [
    ...view
      .querySelector('#repositories pb-presets')!
      .shadowRoot!.querySelectorAll('a'),
  ]
  await vi.waitFor(() =>
    expect(
      presets().map((link) => link.textContent?.replace(/\s+/gu, ' ').trim()),
    ).toEqual([`${compliance.length + 1} All`, '3 Lagging']),
  )
  expect(rows(view, 'rule-set-repositories')).toHaveLength(
    compliance.length + 1,
  )
  presets()[1]!.click()
  await vi.waitFor(() =>
    expect(rows(view, 'rule-set-repositories')).toHaveLength(3),
  )
  expect(
    rows(view, 'rule-set-repositories').map(({ cells }) => cells.slice(0, 2)),
  ).toEqual([
    ['team/ also-failing', '1.2, too old'],
    [`team/ ${failing.split('/').at(-1)}`, '1.2, too old'],
    ['team/ absent', 'None'],
  ])
  expect(rows(view, 'rule-set-repositories')[2]!.cells[2]).toBe('Not adopted')
  expect(new URLSearchParams(window.location.search).getAll('lags')).toEqual([
    'outdated',
    'missing',
  ])
  const links = [
    ...rows(
      view,
      'rule-set-required-by',
    )[0]!.row.querySelectorAll<HTMLAnchorElement>('td:last-child a'),
  ]
  expect(links.map((link) => link.textContent?.replace(/\s+/gu, ' '))).toEqual([
    '2 version too old',
    '2 not adopted',
  ])
  expect(
    links.map((link) => new URL(link.href).searchParams.get('outcome')),
  ).toEqual(['outdated', 'missing'])
  const outcomes = fetch.mock.calls
    .map(([url]) => new URL(url, 'https://cockpit.test').searchParams)
    .filter((params) => params.has('assignment') && params.has('outcome'))
    .map((params) => params.get('outcome'))
  expect(outcomes.sort()).toEqual(['missing', 'outdated'])
})

// @verifies REQ-0029.
test('lists every requirement with its date, the policy that makes it, its classes and the readiness of an upcoming one', async () => {
  const { view } = await openSet(required())
  await vi.waitFor(() =>
    expect(
      view.querySelector('pb-data-table[name="rule-set-required-by"]'),
    ).not.toBeNull(),
  )
  const requiredBy = rows(view, 'rule-set-required-by')
  expect(
    requiredBy.map(({ cells }) => [
      cells[0],
      cells[1]?.split(' ')[0],
      cells[4],
    ]),
  ).toEqual([
    [
      `${identity.id} Needs 1.10 or newer`,
      'required',
      'In force, 2 version too old, 2 not adopted',
    ],
    [`${identity.id} Needs 2.0 or newer`, 'required', '1 ready · 4 not ready'],
  ])
  expect(requiredBy[0]!.cells[1]).toContain('required since')
  expect(requiredBy[1]!.cells[1]).toContain('required from')
  expect(requiredBy[0]!.cells[3]).toContain('all ·')
  const policyLink = requiredBy[0]!.row.querySelector<HTMLAnchorElement>(
    'a[href^="/policies/"]',
  )!
  expect(policyLink.getAttribute('href')?.split('?')[0]).toBe('/policies/team')
  expect(policyLink.textContent).toBe('team/policies')
  expect(
    policyLink.closest('pb-tooltip')?.getAttribute('description') ??
      (policyLink.closest('pb-tooltip') as { description?: string } | null)
        ?.description,
  ).toBe('github.com/team/policies/policies/build/policy.toml on main')
})

// @verifies REQ-0029.
test.each([
  [
    'used by some',
    () => undefined,
    '',
    'Not required yet. Used by 4 repositories, 1 passes it in full.',
  ],
  [
    'used by none',
    (url: string) =>
      url.startsWith('/v1/rule-sets/compliance?') ? [] : undefined,
    '',
    'Not required yet. No repository uses it.',
  ],
  [
    'archived',
    (url: string) =>
      url === '/v1/rule-sets?limit=100&include_archived=true'
        ? [
            {
              ...identity,
              version: '1.10',
              name: markup,
              member_count: 1,
              archived: true,
              scan: { through: 10, registrations: 2 },
            },
          ]
        : undefined,
    '',
    'This Rule Set is archived and left out of every count and list. Not required yet. Used by 4 repositories, 1 passes it in full.',
  ],
  [
    'an older version',
    () => undefined,
    '1.2',
    'This is version 1.2; the newest is 1.10. Not required yet. Used by 4 repositories, 1 passes it in full.',
  ],
  [
    'unknown',
    (url: string) =>
      url.startsWith('/v1/repositories/overview')
        ? new Response(null, { status: 503 })
        : undefined,
    '',
    'Whether it is required could not be read.',
  ],
])(
  'states the verdict for a Rule Set that is %s',
  async (_, answer, version, verdict) => {
    const scrolled = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollIntoView',
    )
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    })
    try {
      const { view } = await openSet(answer, version)
      expect(verdictOf(view)).toBe(verdict)
      expect(view.querySelector('#repositories pb-presets')).toBeNull()
    } finally {
      if (scrolled) {
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrolled)
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
      }
    }
  },
)

const dayMs = 86_400_000
const daysAgo = (days: number) =>
  new Date(Date.now() - days * dayMs).toISOString().slice(0, 10)

const zeroOutcomes = {
  met: 0,
  waived: 0,
  outdated: 0,
  failing: 0,
  missing: 0,
  no_evidence: 0,
}

/** A compliance report of the Rule Set over the default period, recorded since the given day. */
function history(repositories: number, recordedSince: string | null) {
  return {
    repositories,
    recorded_since: recordedSince,
    days: Array.from({ length: 30 }, (_, index) => ({
      date: daysAgo(29 - index),
      without_history: 0,
      statuses: {
        current: 0,
        pending: 0,
        overdue: 0,
        unknown: 0,
        never_integrated: 0,
      },
      verdicts: { pass: 0, fail: 0, error: 0 },
      outcomes: { ...zeroOutcomes, met: repositories },
      monitoring: { lenient: 0, ignored: 0 },
    })),
    owners: [],
  }
}

const reportOf = (url: string) =>
  new URL(url, 'https://cockpit.test').pathname.replace('/v1/reports/', '')

/** Answers the reports of the Rule Set page, falling back to the given ledger. */
function withReports(
  reports: { effect?: unknown; compliance?: unknown; versions?: unknown },
  ledger: (url: string) => unknown = () => undefined,
) {
  return (url: string) => {
    if (url.startsWith('/v1/reports/')) {
      const name = reportOf(url)
      const params = new URL(url, 'https://cockpit.test').searchParams
      expect([
        params.get('rule_set_source'),
        params.get('rule_set_path'),
        params.get('rule_set_id'),
      ]).toEqual([identity.source, identity.path, identity.id])
      const answer = {
        compliance: reports.compliance,
        'rule-effectiveness': reports.effect,
        'rule-set-versions': reports.versions,
      }[name]
      return answer ?? new Response(null, { status: 503 })
    }
    return ledger(url)
  }
}

const reported = (version: string, failures: number) => ({
  rule: { source: member.source, path: member.path, id: member.id, version },
  execution_point: 'check',
  runs: 10,
  failures,
  failure_rate: failures / 10,
  last_failure: daysAgo(1),
})

// @verifies REQ-0029.
test('shows how often each member failed in the period and how many repositories it holds back now', async () => {
  const { view, fetch } = await openSet(
    withReports({
      effect: {
        failed: { entries: [reported('1.3', 3), reported('1.1', 2)], total: 2 },
        never_failed: { entries: [], total: 0 },
      },
    }),
  )
  await vi.waitFor(() =>
    expect(rows(view, 'rule-set-members')[0]?.cells[2]).toBe('5'),
  )
  const holding = compliance.filter(({ non_passing_members }) =>
    non_passing_members.some(({ id }) => id === member.id),
  ).length
  const [row] = rows(view, 'rule-set-members')
  expect(row!.cells[0]).toContain('check')
  expect(row!.cells[3]).toBe(String(holding))
  const header = view
    .querySelector('pb-data-table[name="rule-set-members"]')!
    .shadowRoot!.querySelector('th[aria-sort="descending"]')
  expect(header?.textContent).toContain('Holds back now')
  const periods = fetch.mock.calls
    .map(([url]) => new URL(url, 'https://cockpit.test'))
    .filter(({ pathname }) => pathname === '/v1/reports/rule-effectiveness')
    .map(({ searchParams }) => [
      searchParams.get('from'),
      searchParams.get('to'),
    ])
  expect(periods).toEqual([[daysAgo(29), daysAgo(0)]])
})

// @verifies REQ-0029.
test.each([
  [
    'a member that did not run',
    {
      failed: { entries: [], total: 0 },
      never_failed: { entries: [], total: 0 },
    },
    'No run',
  ],
  [
    'a member with only results that are not run',
    {
      failed: { entries: [], total: 0 },
      never_failed: {
        entries: [{ ...reported('1.3', 0), runs: 4, not_run: 4 }],
        total: 1,
      },
    },
    'No run',
  ],
  [
    'a member that ran and never failed',
    {
      failed: { entries: [], total: 0 },
      never_failed: { entries: [reported('1.3', 0)], total: 1 },
    },
    '0',
  ],
  ['a report that could not be read', undefined, 'Not known'],
])('states the failures of %s', async (_, effect, failed) => {
  const { view } = await openSet(withReports({ effect }))
  await vi.waitFor(() =>
    expect(rows(view, 'rule-set-members')[0]?.cells[2]).toBe(failed),
  )
})

// @verifies REQ-0018, REQ-0029.
test('sorts and filters the repositories by the address and writes a new order into it', async () => {
  const { view } = await openSet(
    withReports({}),
    '',
    '&sort=repository&dir=desc&passed=no',
  )
  const incomplete = compliance
    .filter(({ complete }) => !complete)
    .map(({ repository }) => repository)
    .sort()
    .reverse()
  await vi.waitFor(() =>
    expect(rows(view, 'rule-set-repositories')).toHaveLength(incomplete.length),
  )
  expect(
    rows(view, 'rule-set-repositories').map(({ cells }) =>
      cells[0]!.split('/ ').at(-1),
    ),
  ).toEqual(incomplete.map((repository) => repository.split('/').at(-1)))
  const table = view.querySelector(
    'pb-data-table[name="rule-set-repositories"]',
  )!
  const version = [
    ...table.shadowRoot!.querySelectorAll<HTMLButtonElement>('thead button'),
  ].find((button) => button.textContent?.includes('Version'))!
  version.click()
  await vi.waitFor(() =>
    expect(new URLSearchParams(window.location.search).get('sort')).toBe(
      'uses',
    ),
  )
  expect(new URLSearchParams(window.location.search).get('passed')).toBe('no')
})

// @verifies REQ-0029.
test('draws how the requirement was met from the first recorded day with the days on which a requirement started', async () => {
  const { view } = await openSet(
    withReports(
      { compliance: history(5, daysAgo(60)) },
      required({
        ...requirement,
        stage: { ...requirement.stage, date: daysAgo(10) },
      }),
    ),
  )
  const section = () => view.querySelector('pb-widget#met-over-time')!
  await vi.waitFor(() =>
    expect(section().querySelector('pb-time-series')).not.toBeNull(),
  )
  const chart = section().querySelector<TimeSeries>('pb-time-series')!
  expect(chart.start).toBe(daysAgo(29))
  expect(section().textContent).not.toContain('not recorded as a history')
  await vi.waitFor(() =>
    expect(chart.markers).toEqual([
      {
        date: daysAgo(10),
        label: `${identity.id}\u00a0·\u00a01.10\u00a0required`,
      },
    ]),
  )
  expect(section().querySelector('.movement')).not.toBeNull()
})

// @verifies REQ-0029.
test.each([
  [
    'never required',
    () => history(0, null),
    'It was never required of a repository you can see, so there is nothing to show of how it was met.',
  ],
  ['young', () => history(2, daysAgo(2)), 'The trend appears from'],
])(
  'states the history of a Rule Set that is %s',
  async (_, recorded, sentence) => {
    const { view } = await openSet(withReports({ compliance: recorded() }))
    const section = () => view.querySelector('pb-widget#met-over-time')!
    await vi.waitFor(() =>
      expect(section().textContent?.replace(/\s+/gu, ' ')).toContain(sentence),
    )
    expect(section().querySelector('pb-time-series')).toBeNull()
  },
)

const usedVersion = (version: string, counts: number[]) => ({
  version,
  first_seen: daysAgo(counts.length + 10),
  last_seen: daysAgo(0),
  days: counts.map((repositories, index) => ({
    date: daysAgo(counts.length - 1 - index),
    repositories,
  })),
})

const versionsSection = (view: ShadowRoot) =>
  view.querySelector('pb-widget#versions-in-use')!

// @verifies REQ-0029.
test('draws the repositories per version with the two newest apart and the older summed, and states the share of the newest', async () => {
  const report = {
    set: identity,
    versions: [
      usedVersion('1.8', [2, 1, 0]),
      usedVersion('1.9', [1, 1, 1]),
      usedVersion('1.10', [0, 1, 2]),
      usedVersion('1.2', [1, 1, 1]),
    ],
  }
  const { view } = await openSet(withReports({ versions: report }))
  await vi.waitFor(() =>
    expect(
      versionsSection(view).querySelector('pb-time-series'),
    ).not.toBeNull(),
  )
  const chart = versionsSection(view).querySelector(
    'pb-time-series',
  ) as unknown as {
    series: { label: string; values: number[] }[]
    stacked: boolean
  }
  expect(chart.stacked).toBe(false)
  expect(chart.series.map(({ label, values }) => [label, values])).toEqual([
    ['Version 1.10', [0, 1, 2]],
    ['Version 1.9', [1, 1, 1]],
    ['Older versions', [3, 2, 1]],
  ])
  // No version is an outcome, so none takes a status token; patterns tell apart what a theme may not.
  expect(
    (chart.series as unknown as { tone: string; pattern?: string }[]).map(
      ({ tone, pattern }) => [tone, pattern],
    ),
  ).toEqual([
    ['neutral', undefined],
    ['rule-set', 'hatched'],
    ['muted', 'dotted'],
  ])
  const using = new Set(compliance.map(({ repository }) => repository)).size
  const text = versionsSection(view).textContent?.replace(/\s+/gu, ' ')
  expect(text).toContain(
    `Version 1.10, the newest in use, is used by 2 of the ${using} repositories that use this Rule Set today`,
  )
  const counting = view.querySelector<HTMLDetailsElement>('#counting')!
  expect(counting.open).toBe(false)
  expect(counting.textContent?.replace(/\s+/gu, ' ')).toContain(
    'one that stopped and later resumed a version counts throughout',
  )
})

// @verifies REQ-0029.
test('states the one version in use without a chart, and says so when none was used', async () => {
  const one = { set: identity, versions: [usedVersion('1.10', [1, 1])] }
  const { view } = await openSet(withReports({ versions: one }))
  await vi.waitFor(() =>
    expect(
      versionsSection(view).querySelector('#newest-version'),
    ).not.toBeNull(),
  )
  expect(versionsSection(view).querySelector('pb-time-series')).toBeNull()
  const none = await openSet(
    withReports({ versions: { set: identity, versions: [] } }),
  )
  await vi.waitFor(() =>
    expect(versionsSection(none.view).textContent).toContain(
      'No repository you can see used this Rule Set in the period.',
    ),
  )
})

const stageRepositories = [
  'github.com/team/passing',
  failing,
  'github.com/team/also-failing',
  'github.com/team/unknown',
  absent,
]

/** Two policies, each announcing a later stage; the second summary counts an older state. */
function announcing(url: string) {
  const { pathname } = new URL(url, 'https://cockpit.test')
  if (pathname === '/v1/policy-bindings/summary') {
    return {
      policies: [
        ['policies/build', '2.0', '2027-05-01'],
        ['policies/early', '1.2', '2027-02-01'],
      ].map(([path, minimum, date]) => ({
        ...policy,
        path,
        classes: [{ id: 'all', type: 'all', members: 5 }],
        assignments: [
          {
            ...requirement,
            next: { ...requirement.next, date, minimum_version: minimum },
          },
        ],
      })),
    }
  }
  return pathname === '/v1/repositories/overview'
    ? {
        heartbeat: { completed_at: null, stale: false },
        repositories: stageRepositories.map((repository) => ({
          repository,
          platform: 'github',
        })),
      }
    : undefined
}

// @verifies REQ-0029.
test('lists per announced stage each repository that is not ready under what holds it back', async () => {
  const { view } = await openSet(announcing)
  await vi.waitFor(() =>
    expect(view.querySelectorAll('#who-is-not-ready .stage')).toHaveLength(2),
  )
  const flat = (element: Element) =>
    element.textContent!.replace(/\s+/gu, ' ').trim()
  const stages = [...view.querySelectorAll('#who-is-not-ready .stage')]
  const groups = stages.map((stage) =>
    [...stage.querySelectorAll('.hold')].map((group) => [
      flat(group.querySelector('h4')!),
      group.querySelectorAll('li').length,
    ]),
  )
  expect(groups).toEqual([
    [
      ['Held by syntax · 1.1 2 · all use 1.2', 2],
      ['Held by unpinned · 1.4 1', 1],
      ['Not adopted 1', 1],
      ['Version not registered 1', 1],
    ],
    [
      ['Version too old 3', 3],
      ['Not adopted 1', 1],
      ['Version not registered 1', 1],
    ],
  ])
  expect(flat(stages[0]!)).not.toContain('team/ passing')
  expect(flat(stages[0]!)).not.toContain('out of date')
  expect(flat(stages[1]!)).toContain('team/ passing uses 1.10')
  expect(flat(stages[1]!)).toContain('out of date')
  expect(flat(view.querySelector('#counting')!)).toContain(
    'a repository held by several rules is listed under each of them.',
  )
})

const published = (version: string, members: ReturnType<typeof listed>[]) => ({
  ...identity,
  version,
  digest: 'v1:set',
  commit: 'e'.repeat(40),
  registered_at: '2026-11-20T09:00:00Z',
  members,
})
const listed = (id: string, fields: object = {}) => ({
  ...member,
  id,
  path: `checks/${id}`,
  version: '1.0',
  digest: 'v1:one',
  ...fields,
})
const local = { execution_points: ['pre-push', 'check'] }
const compared = [
  published('1.0', []),
  published('1.1', [
    listed('dropped'),
    listed('renewed', { version: '1.1' }),
    listed('enabled', { enabled: false }),
    listed('disabled'),
    listed('moved', local),
    listed('edited'),
    listed('rehashed'),
    listed('silent'),
    listed('same', local),
  ]),
  published('2.0', [
    listed('introduced'),
    listed('renewed', { version: '2.0', digest: 'v1:two' }),
    listed('enabled'),
    listed('disabled', { enabled: false }),
    listed('moved', { execution_points: ['pre-commit', 'pre-push'] }),
    listed('edited', { digest: 'v1:two' }),
    listed('rehashed', { digest: 'v2:two' }),
    listed('silent', local),
    listed('same', local),
  ]),
]

function comparing(url: string) {
  const { pathname, searchParams } = new URL(url, 'https://cockpit.test')
  if (pathname === '/v1/rule-sets/detail') {
    return compared
  }
  const id = searchParams.get('id')!
  const listedVersions = new Set(
    compared
      .flatMap(({ members }) => members)
      .filter((found) => found.id === id)
      .map(({ version }) => version),
  )
  return pathname === '/v1/rules/detail'
    ? [...listedVersions].map((version) => ({
        ...memberRule,
        ...listed(id, { version }),
        name: id,
      }))
    : undefined
}

const changeRows = (view: ShadowRoot) =>
  rows(view, 'rule-set-changes').map(({ cells }) => cells)

// @verifies REQ-0029.
test('lists every difference to an earlier version exactly once and keeps the compared version in the address', async () => {
  const { view } = await openSet(comparing)
  await vi.waitFor(() =>
    expect(
      view.querySelector('pb-data-table[name="rule-set-changes"]'),
    ).not.toBeNull(),
  )
  const block = view.querySelector('#changes-since')!
  const select = block.querySelector('select')!
  expect([...select.options].map((option) => option.value)).toEqual([
    '1.1',
    '1.0',
  ])
  expect(block.querySelector('p')!.textContent?.replace(/\s+/gu, ' ')).toBe(
    '1 rule added, 1 removed, 1 in a new version, 4 changed.',
  )
  expect(changeRows(view)).toEqual([
    ['introduced · 1.0', 'Added', ''],
    ['dropped · 1.0', 'Removed', ''],
    ['renewed · 2.0', 'New version', '1.1 → 2.0'],
    ['disabled · 1.0', 'Changed', 'now disabled'],
    ['edited · 1.0', 'Changed', 'content differs with the same version'],
    ['enabled · 1.0', 'Changed', 'now enabled'],
    ['moved · 1.0', 'Changed', 'now also at pre-commit, no longer at CI'],
  ])

  select.value = '1.0'
  select.dispatchEvent(new Event('change'))
  await vi.waitFor(() =>
    expect(window.location.search).toContain('compare=1.0'),
  )
  await vi.waitFor(() => expect(changeRows(view)).toHaveLength(9))
})

// @verifies REQ-0029.
test.each([
  ['an unknown version', '&compare=9.9'],
  ['a newer version', '&compare=2.0'],
])('compares with the next older version for %s', async (_, rest) => {
  const { view } = await openSet(comparing, '', rest)
  await vi.waitFor(() =>
    expect(
      view.querySelector<HTMLSelectElement>('#changes-since select')?.value,
    ).toBe('1.1'),
  )
})

// @verifies REQ-0029, REQ-0048.
test('links the changes only from a version in use to a newer one needed, where both are registered', () => {
  const registered = ['1.2', '1.10']
  expect(changesPath(identity, registered, '1.2', '1.10')).toBe(
    `${ruleSetPath(identity, '1.10')}&compare=1.2#changes-since`,
  )
  expect(
    [
      ['1.1', '1.10'],
      ['1.2', '2.0'],
      ['1.10', '1.10'],
      [null, '1.10'],
    ].map(([used, needed]) => changesPath(identity, registered, used, needed!)),
  ).toEqual([undefined, undefined, undefined, undefined])
})

// @verifies REQ-0029.
test('keeps the two histories closed with a period of their own until they are opened or addressed', async () => {
  const { view } = await openSet(withReports({}))
  const fold = view.querySelector<HTMLDetailsElement>('details#history')!
  expect(fold.open).toBe(false)
  expect(
    [...fold.querySelectorAll<Widget>('pb-widget')].map(({ id }) => id),
  ).toEqual(['met-over-time', 'versions-in-use'])
  fold
    .querySelector('pb-period-control')!
    .dispatchEvent(new CustomEvent('period-select', { detail: 90 }))
  expect(new URLSearchParams(window.location.search).get('period')).toBe('90')
  document.body.replaceChildren()

  const addressed = await openSet(withReports({}), '', '#met-over-time')
  await vi.waitFor(() =>
    expect(
      addressed.view.querySelector<HTMLDetailsElement>('#history')!.open,
    ).toBe(true),
  )
})

// @verifies REQ-0029.
test('shows where the selected version was registered from and its digest', async () => {
  const { view } = await openSet(undefined, '1.2')
  const strip = view.querySelector('article pb-fact-strip')!.shadowRoot!
  expect(
    [...strip.querySelectorAll('dt')].map((term) => term.textContent),
  ).toEqual(['Repository', 'Path', 'Commit', 'Digest'])
  expect(strip.textContent).toContain(identity.path)
  expect(
    strip.querySelector('dl > div:last-child dd')?.textContent?.trim(),
  ).toBe('old')
})
