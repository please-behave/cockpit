import { afterEach, expect, test, vi } from 'vitest'
import type {
  RegisteredRuleSet,
  RegisteredRuleSetVersion,
  RuleSetCompliance,
} from '../api/client'
import { CockpitApp } from '../components/app'
import type { StatusPill } from '../components/pb-status-pill'
import { verificationExplanations } from '../components/value-explanations'
import { rulePath, ruleSetPath } from './router'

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

function open(path: string) {
  const summary: RegisteredRuleSet = {
    ...identity,
    version: '1.10',
    name: markup,
    member_count: 1,
    archived: false,
    scan: { through: 10, registrations: 2 },
  }
  const fetch = vi.fn(async (url: string) => {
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
test('opens a Rule Set from Rules, escapes registered text, and leads with adoption by version', async () => {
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
    [...view.querySelectorAll('h2')].map((heading) => heading.textContent),
  ).toEqual(['Adoption by version', 'Repositories at check'])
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
    expect(cells.slice(1, 3)).toEqual([String(using), String(meeting)])
    expect(cells[4]).toBe(blockers > 0 ? String(blockers) : '—')
  }
  expect(
    adoption.map(
      ({ row }) =>
        row.querySelector('a')?.getAttribute('href')?.replace(unscope, '') ??
        null,
    ),
  ).toEqual([null, ruleSetPath(identity, '1.10'), ruleSetPath(identity, '1.2')])
  expect(adoption[0]!.cells[0]).toContain('Unregistered')
  expect(adoption[1]!.cells[0]).toContain('Selected')
  expect(adoption[2]!.cells[0]).not.toContain('Selected')
  expect(adoption[2]!.cells[3]).toBe('syntax · 1.1')
  expect(
    adoption[2]!.row
      .querySelectorAll('a')[1]!
      .getAttribute('href')!
      .replace(unscope, ''),
  ).toBe(rulePath(member, '1.1'))

  const repositories = rows(view, 'rule-set-repositories')
  expect(
    repositories.map(
      ({ row }) =>
        (row.querySelector('pb-status-pill') as unknown as { status: string })
          .status,
    ),
  ).toEqual(['Incomplete', 'Incomplete', 'Incomplete', 'Complete'])
  expect(repositories.map(({ cells }) => cells[1])).toEqual([
    '1.2',
    '1.2',
    '2.0 Unregistered',
    '1.10',
  ])
  const unverified = [
    ...repositories[0]!.row.querySelectorAll<HTMLElement>('td:last-child div'),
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
    repositories[1]!.row.querySelector('td:last-child pb-tooltip'),
  ).toBeNull()
  expect(repositories[1]!.cells[0]).toContain(failing.split('/').at(-1))
  expect(repositories[1]!.cells[3]).toContain('syntax · 1.1')
  expect(
    repositories[1]!.row.querySelector('td:last-child pb-status-pill'),
  ).toHaveProperty('status', 'WARN')
  expect(repositories[1]!.row.querySelector('img')).toBeNull()

  const members = view.querySelector('article pb-data-table')!.shadowRoot!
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

  const select = view.querySelector('select')!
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
  expect(historical.querySelector('select')!.value).toBe('1.2')
  expect(historical.querySelector('dl.knowledge')!.textContent).toContain(
    'Original purpose',
  )

  app.remove()
  const { app: fallback } = open(ruleSetPath(identity, '9.0'))
  const latest = await detail(fallback)
  expect(latest.querySelector('select')!.value).toBe('1.10')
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
