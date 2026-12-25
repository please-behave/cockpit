import { afterEach, expect, test, vi } from 'vitest'
import type { RegisteredRule, RegisteredVersion } from '../api/client'
import { CockpitApp } from '../components/app'
import type { DataTable } from '../components/pb-data-table'
import type { FactStrip } from '../components/pb-fact-strip'
import type { RuleSetChip } from '../components/pb-rule-set-chip'
import type { Tooltip } from '../components/pb-tooltip'
import type { RuleView } from './rule'
import type { RulesView } from './rules'
import { ruleRunsPath } from './evidence-address'

const identity = {
  source: 'github.com/team/catalog+more',
  path: '.please/checks/shell&tools',
  id: 'example',
}
const markup = '<img src=x onerror=alert(1)>'
const prompt = `Review the build.\n${markup}`
const ownerMarkup = '<b>release key</b>'
const registration = {
  ...identity,
  version: '1.10',
  kind: 'review' as const,
  name: markup,
  description: markup,
  owner: ownerMarkup,
}
const baseline = {
  source: identity.source,
  path: 'sets/baseline',
  id: 'baseline',
  name: 'Baseline',
  version: '1.0',
}
const summary: RegisteredRule = {
  ...registration,
  archived: false,
  rule_sets: [baseline],
  scan: { through: 1_795_334_400_123_456, registrations: 254 },
}
const history: RegisteredVersion[] = [
  {
    ...identity,
    version: '1.2',
    kind: 'check',
    name: 'Original check',
    description: 'First version',
    owner: 'github.com/team/registrations',
    digest: 'first',
    results: [],
    commit: 'a'.repeat(40),
    registered_at: '2026-11-20T09:00:00Z',
    knowledge: {
      purpose: 'Check the build',
      unknown: markup,
      conditions: [{ statement: 'Use locked tools' }],
    },
  },
  {
    ...registration,
    digest: 'second',
    results: [
      {
        execution_point: 'pre-push',
        runs: 12,
        failures: 3,
        last_failure_at: '2026-12-01T10:00:00Z',
        never_failed: false,
      },
      {
        execution_point: markup,
        runs: 4,
        failures: 0,
        never_failed: true,
      },
    ],
    commit: 'b'.repeat(40),
    registered_at: '2026-11-22T09:00:00Z',
    kind: 'review',
    blocking: false,
    prompt,
    knowledge: {
      purpose: 'Review the build',
      problem: 'Unstable builds',
      value: 'Predictable runs',
      conditions: [{ statement: 'Build runs once', rationale: markup }, null],
      success_criteria: ['Detect broken builds'],
      out_of_scope: [{ description: 'Deployment', owner: 'deploy' }],
      limitations: ['Static inspection'],
      placement: 'Shared catalog',
      references: [markup],
      future: { nested: markup },
    },
  },
]

function open(path: string) {
  window.history.replaceState(null, '', path)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const app = new CockpitApp()
  document.body.append(app)
  return app
}

type Answer = unknown | Response

/** A ledger for the rule page: the versions, an empty registry search and overview, and failing reports unless given. */
function ruleLedger(
  versions: unknown,
  reports: (path: string) => Answer = () => new Response(null, { status: 503 }),
) {
  return vi.fn(async (path: string) => {
    let answer: Answer = []
    if (path.startsWith('/v1/rules/detail?')) {
      answer = versions
    } else if (path === '/v1/repositories/overview') {
      answer = {
        heartbeat: { completed_at: null, stale: false },
        repositories: [],
      }
    } else if (
      path.startsWith('/v1/reports/') ||
      path.startsWith('/v1/rules/failures?')
    ) {
      answer = reports(path)
    }
    return answer instanceof Response ? answer : Response.json(answer)
  })
}

function crumbsOf(root: ShadowRoot) {
  const breadcrumb = root.querySelector('pb-breadcrumb')!
  return [...breadcrumb.shadowRoot!.querySelectorAll('li')].map((item) => [
    item.textContent?.trim().replace(/\s*›$/u, ''),
    item.querySelector('a')?.getAttribute('href')?.split('?')[0] ?? null,
  ])
}

async function tableFrom(view: RulesView) {
  await vi.waitFor(() =>
    expect(
      view.shadowRoot?.querySelector('pb-data-table[name="registered-rules"]'),
    ).not.toBeNull(),
  )
  const table = view.shadowRoot!.querySelector<DataTable>(
    'pb-data-table[name="registered-rules"]',
  )!
  await table.updateComplete
  return table.shadowRoot!
}

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// @verifies REQ-0015, REQ-0076.
test('links each Rule Set for the selected version and says when a version is used in none', async () => {
  const sets = [
    {
      source: identity.source,
      path: 'sets/base & tools',
      id: 'base',
      name: markup,
      version: '1.0',
    },
    {
      source: identity.source,
      path: 'sets/release',
      id: 'release',
      name: 'Release rules',
      version: '2.0',
    },
  ]
  const versions = [history[0], { ...history[1], rule_sets: sets }]
  vi.stubGlobal('fetch', ruleLedger(versions))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const view = app.shadowRoot!.querySelector<RuleView>('pb-rule')!
  const root = view.shadowRoot!
  await vi.waitFor(() =>
    expect(
      root.querySelector('.memberships')?.previousElementSibling?.textContent,
    ).toBe('Used in'),
  )
  const chips = [
    ...root.querySelectorAll<RuleSetChip>('.memberships pb-rule-set-chip'),
  ]
  expect(chips).toHaveLength(2)
  await Promise.all(chips.map((chip) => chip.updateComplete))
  for (const [index, chip] of chips.entries()) {
    const { source, path, id, version, name } = sets[index]!
    const link = chip.shadowRoot!.querySelector('a')!
    expect(link.textContent).toBe(`${name}\u00a0·\u00a0${version}`)
    expect(chip.shadowRoot!.querySelector('img')).toBeNull()
    const url = new URL(link.href)
    expect(url.pathname).toBe('/rule-sets/detail')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      source,
      path,
      id,
      version,
    })
  }

  const selector = root.querySelector('select')!
  selector.value = '1.2'
  selector.dispatchEvent(new Event('change', { bubbles: true }))
  await app.updateComplete
  await view.updateComplete
  expect(root.querySelector('.memberships')?.textContent?.trim()).toBe(
    'No registered Rule Set',
  )
})

// @verifies REQ-0004, REQ-0025, REQ-0026, REQ-0076.
test('opens a registered rule and shows the newest version and switches to an older version with escaped text', async () => {
  const registry = (path: string) => {
    if (path === '/v1/repositories/overview') {
      return {
        heartbeat: { completed_at: null, stale: false },
        repositories: [],
      }
    }
    if (path.startsWith('/v1/rule-sets/compliance?')) {
      return []
    }
    if (path.startsWith('/v1/rule-sets?')) {
      return [
        {
          ...baseline,
          archived: false,
          scan: summary.scan,
          member_count: 2,
        },
      ]
    }
    if (path.startsWith('/v1/rules/detail?')) {
      return history
    }
    if (path.startsWith('/v1/reports/') || path.startsWith('/v1/policy')) {
      return new Response(null, { status: 503 })
    }
    return [
      summary,
      {
        ...summary,
        id: 'unnamed',
        name: undefined,
        owner: undefined,
      },
    ]
  }
  const fetch = vi.fn(async (path: string) => {
    const answer = registry(path)
    return answer instanceof Response ? answer : Response.json(answer)
  })
  vi.stubGlobal('fetch', fetch)

  const app = open('/rules')
  await app.updateComplete
  const view = app.shadowRoot!.querySelector<RulesView>('pb-rules')!
  const table = await tableFrom(view)
  expect(
    view.shadowRoot!.querySelector('h1')?.classList.contains('assistive'),
  ).toBe(true)
  const rows = [...table.querySelectorAll('tbody tr')]
  expect(rows).toHaveLength(2)
  expect(
    rows.map((row) => row.querySelector('[part="rule-owner"]')?.textContent),
  ).toEqual([ownerMarkup, 'None'])
  expect(rows[1]!.querySelector('a')?.textContent).toBe(
    'unnamed\u00a0·\u00a01.10',
  )
  expect(rows[0]!.querySelector('a')?.textContent).toBe(
    `${markup}\u00a0·\u00a01.10`,
  )
  expect(table.querySelector('b, img, [onerror]')).toBeNull()
  rows[0]!.querySelector('a')!.click()
  await app.updateComplete

  const detail = app.shadowRoot!.querySelector<RuleView>('pb-rule')!
  const root = detail.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelectorAll('article')).toHaveLength(1),
  )
  expect(root.querySelector('h1')?.textContent).toBe(markup)
  expect(root.querySelector('h1')?.classList.contains('assistive')).toBe(false)
  expect(
    [...root.children].slice(0, 6).map((element) => element.localName),
  ).toEqual(['pb-breadcrumb', 'h1', 'p', 'pb-fact-strip', 'p', 'div'])
  expect(crumbsOf(root)).toEqual([
    ['Rules', '/rules'],
    [markup, null],
  ])
  expect(root.textContent).not.toContain('Back to')
  expect(root.querySelector('.introduction')?.textContent).toBe(markup)
  const facts = root.querySelector('pb-fact-strip')!.shadowRoot!
  expect(
    [...facts.querySelectorAll('dt')].map((term) => term.textContent),
  ).toEqual([
    'Kind',
    'Blocking',
    'Owner',
    'Registered',
    'Repository',
    'Path',
    'Definition',
    'Rule ID',
    'Commit',
    'Digest',
  ])
  expect(
    [...facts.querySelectorAll('pb-badge')].map((badge) => [
      badge.textContent,
      badge.getAttribute('tone'),
    ]),
  ).toEqual([
    ['AI review', 'review'],
    ['Non-blocking', 'neutral'],
  ])
  expect(
    facts.querySelector('pb-time')?.shadowRoot?.querySelector('time')?.dateTime,
  ).toBe('2026-11-22T09:00:00Z')
  expect(root.querySelector('.identity, dl code')).toBeNull()
  const fact = (term: string) =>
    [...facts.querySelectorAll('dt')].find((dt) => dt.textContent === term)!
      .nextElementSibling!
  expect(facts.querySelector('pb-external-link')).toBeNull()
  expect(fact('Rule ID').textContent?.trim()).toBe(identity.id)
  expect(fact('Repository').textContent).toContain('catalog+more')
  expect(fact('Digest').querySelector<Tooltip>('pb-tooltip')!.description).toBe(
    'second',
  )
  const select = root.querySelector('select')!
  expect(select.labels?.[0]?.textContent?.trim().split(/\s+/u)[0]).toBe(
    'Version',
  )
  expect(select.value).toBe('1.10')
  const optionTime = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  expect([...select.options].map((option) => option.textContent)).toEqual([
    `1.10 · ${optionTime.format(new Date(history[1]!.registered_at))} · Latest`,
    `1.2 · ${optionTime.format(new Date(history[0]!.registered_at))}`,
  ])
  const widget = root.querySelector('pb-widget.version')!
  expect(widget.shadowRoot?.querySelector('h2')?.textContent).toBe(
    'Version 1.10',
  )
  expect(widget.hasAttribute('accent')).toBe(true)
  expect(
    [...widget.querySelectorAll('pb-badge')].map((badge) => [
      badge.textContent,
      badge.getAttribute('tone'),
    ]),
  ).toEqual([['Latest', null]])
  const fields = () =>
    Object.fromEntries(
      [...root.querySelectorAll('dt')].map((term) => [
        term.textContent,
        term.nextElementSibling?.textContent?.trim(),
      ]),
    )
  const latest = fields()
  expect(latest).not.toHaveProperty('Owner')
  expect(latest).toMatchObject({
    Prompt: prompt,
    Purpose: 'Review the build',
    Problem: 'Unstable builds',
    Value: 'Predictable runs',
    Conditions: expect.stringContaining(markup),
    'Success criteria': 'Detect broken builds',
    'Out of scope': expect.stringContaining('Rule deploy'),
    Limitations: 'Static inspection',
    Placement: 'Shared catalog',
    References: markup,
  })
  expect(latest).not.toHaveProperty('future')
  for (const repeated of [
    'Name',
    'Kind',
    'Registered',
    'Description',
    'Blocking',
  ]) {
    expect(latest, repeated).not.toHaveProperty(repeated)
  }
  expect(root.querySelector('article pb-time')).toBeNull()
  expect(root.querySelector('b, img, [onerror]')).toBeNull()
  select.focus()
  select.value = '1.2'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await app.updateComplete
  await detail.updateComplete

  expect(new URLSearchParams(window.location.search).get('version')).toBe('1.2')
  expect(root.activeElement).toBe(select)
  expect(root.querySelector('h1')?.textContent).toBe(
    'Original check\u00a0·\u00a01.2',
  )
  expect(document.title).toBe('Original check\u00a0·\u00a01.2 | Please Behave')
  expect(root.querySelectorAll('article')).toHaveLength(1)
  expect(widget.shadowRoot?.querySelector('h2')?.textContent).toBe(
    'Version 1.2',
  )
  expect(widget.hasAttribute('accent')).toBe(false)
  expect(
    [...widget.querySelectorAll('pb-badge')].map((badge) => badge.textContent),
  ).toEqual([])
  expect(
    [...facts.querySelectorAll('dt')].map((term) => term.textContent),
  ).toEqual([
    'Kind',
    'Owner',
    'Registered',
    'Repository',
    'Path',
    'Definition',
    'Rule ID',
    'Commit',
    'Digest',
  ])
  const first = fields()
  expect(first).toMatchObject({
    Purpose: 'Check the build',
    Conditions: 'Use locked tools',
  })
  expect(first).not.toHaveProperty('References')
  expect(first).not.toHaveProperty('Prompt')
  expect(first).not.toHaveProperty('Blocking')
  expect(first).not.toHaveProperty('Description')
  expect(root.querySelector('.introduction')?.textContent?.trim()).toBe(
    'First version',
  )
  expect(
    fetch.mock.calls
      .map(([path]) => path)
      .filter(
        (path) =>
          path.startsWith('/v1/rule') &&
          !path.startsWith('/v1/rules/failures?') &&
          !path.startsWith('/v1/rules/usage?'),
      ),
  ).toEqual([
    '/v1/rule-sets?limit=100&include_archived=true',
    '/v1/rules?limit=100&include_archived=true',
    `/v1/rule-sets/compliance?${new URLSearchParams({ source: baseline.source, path: baseline.path, id: baseline.id })}`,
    '/v1/rules/detail?source=github.com%2Fteam%2Fcatalog%2Bmore&path=.please%2Fchecks%2Fshell%26tools&id=example',
    '/v1/rules?limit=100&include_archived=true&q=example',
  ])
})

// @verifies REQ-0076.
test('uses the local ID and omits absent optional fields for an unnamed check', async () => {
  const version = {
    ...history[0],
    name: undefined,
    description: undefined,
    owner: undefined,
  }
  vi.stubGlobal('fetch', ruleLedger([version]))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('h1')?.textContent).toBe(identity.id),
  )
  expect(root.querySelector('.introduction')).toBeNull()
  expect(root.querySelector('select')).toBeNull()
  expect(
    [...root.querySelectorAll('article dt')].map((term) => term.textContent),
  ).not.toContain('Owner')
  const facts = root.querySelector('pb-fact-strip')!.shadowRoot!
  expect(
    [...facts.querySelectorAll('dt')].map((term) => term.textContent),
  ).toEqual([
    'Kind',
    'Registered',
    'Repository',
    'Path',
    'Definition',
    'Rule ID',
    'Commit',
    'Digest',
  ])
})

// @verifies REQ-0076, REQ-0027.
test('deep links to the selected version without changing the ledger query', async () => {
  const fetch = ruleLedger(history)
  vi.stubGlobal('fetch', fetch)
  const previous = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollIntoView',
  )
  const scrollIntoView = vi.fn()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
  })
  try {
    const query = new URLSearchParams({ ...identity, version: '1.2' })
    const app = open(`/rules/detail?${query}`)
    await app.updateComplete
    const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
    await vi.waitFor(() =>
      expect(root.activeElement?.shadowRoot?.activeElement?.textContent).toBe(
        'Version 1.2',
      ),
    )
    expect(scrollIntoView).toHaveBeenCalledOnce()
    expect(root.querySelector('h1')?.textContent).toBe(
      'Original check\u00a0·\u00a01.2',
    )
    expect(root.querySelectorAll('article')).toHaveLength(1)
    expect(root.querySelector('select')?.value).toBe('1.2')
    expect(fetch.mock.calls[0]![0]).not.toContain('version=')
  } finally {
    if (previous) {
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', previous)
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    }
  }
})

// @verifies REQ-0004, REQ-0076.
test('shows an escaped notice and defaults to the newest when the requested version is unavailable', async () => {
  vi.stubGlobal('fetch', ruleLedger(history))
  const app = open(
    `/rules/detail?${new URLSearchParams({ ...identity, version: markup })}`,
  )
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('p:not(#run-locally) > code')?.textContent).toBe(
      markup,
    ),
  )
  expect(
    root.querySelector('p:not(#run-locally):has(> code)')?.textContent,
  ).toBe(`Version ${markup} is unavailable.`)
  expect(root.querySelector('select')?.value).toBe('1.10')
  expect(root.querySelectorAll('article')).toHaveLength(1)
  expect(root.querySelector('img, [onerror]')).toBeNull()
})

// @verifies REQ-0076.
test('shows plain text without links for a source outside GitHub', async () => {
  const other = { ...history[1]!, source: 'gitlab.com/team/catalog' }
  vi.stubGlobal('fetch', ruleLedger([other]))
  const app = open(
    `/rules/detail?${new URLSearchParams({ ...identity, source: other.source })}`,
  )
  await app.updateComplete
  const view = app.shadowRoot!.querySelector<RuleView>('pb-rule')!
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('pb-fact-strip')).not.toBeNull(),
  )
  const strip = view.shadowRoot!.querySelector<FactStrip>('pb-fact-strip')!
  await strip.updateComplete
  const facts = strip.shadowRoot!
  expect(facts.querySelector('pb-external-link')).toBeNull()
  expect(facts.textContent).toContain(identity.path)
  expect(facts.textContent).toContain('rule.toml')
  expect(
    facts.querySelector('pb-commit-link')!.shadowRoot!.querySelector('a'),
  ).toBeNull()
})

// @verifies REQ-0076.
test('links the repository, directory and definition at the commit of the selected version', async () => {
  const source = 'github.com/team/catalog'
  const path = 'checks/shell&tools'
  const versions = history.map((version) => ({ ...version, source, path }))
  vi.stubGlobal('fetch', ruleLedger(versions))
  const app = open(
    `/rules/detail?${new URLSearchParams({ source, path, id: identity.id })}`,
  )
  await app.updateComplete
  const view = app.shadowRoot!.querySelector<RuleView>('pb-rule')!
  const root = view.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('pb-fact-strip')).not.toBeNull(),
  )
  const strip = root.querySelector<FactStrip>('pb-fact-strip')!
  await strip.updateComplete
  const links = () =>
    [...strip.shadowRoot!.querySelectorAll('pb-external-link')].map((link) => {
      const anchor = link.shadowRoot!.querySelector('a')!
      return [anchor.href, anchor.target, anchor.getAttribute('aria-label')]
    })
  const commitLink = () =>
    strip
      .shadowRoot!.querySelector('pb-commit-link')!
      .shadowRoot!.querySelector('a')!.href
  const base = 'https://github.com/team/catalog'
  const encoded = 'checks/shell%26tools'
  const latest = 'b'.repeat(40)
  expect(links().map(([href]) => href)).toEqual([
    `${base}/issues`,
    base,
    `${base}/tree/${latest}/${encoded}`,
    `${base}/blob/${latest}/${encoded}/rule.toml`,
  ])
  for (const [, target, label] of links()) {
    expect(target).toBe('_blank')
    expect(label).toMatch(/GitHub.*new tab/u)
  }
  expect(commitLink()).toBe(`${base}/commit/${latest}`)

  const select = root.querySelector('select')!
  select.value = '1.2'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await app.updateComplete
  await view.updateComplete
  await strip.updateComplete
  const older = 'a'.repeat(40)
  expect(links().map(([href]) => href)).toEqual([
    `${base}/issues`,
    base,
    `${base}/tree/${older}/${encoded}`,
    `${base}/blob/${older}/${encoded}/rule.toml`,
  ])
  expect(commitLink()).toBe(`${base}/commit/${older}`)
  expect(
    [...strip.shadowRoot!.querySelectorAll<Tooltip>('pb-tooltip')].at(-1)!
      .description,
  ).toBe('first')
})

// @verifies REQ-0076 with the version decision of please-behave/why#96.
test('marks the highest version as Latest even when it was registered earlier, and lists versions in descending order', async () => {
  const versions = ['2.0', '1.10.1', '1.9.5', '1.10'].map((version, index) => ({
    ...history[0]!,
    version,
    registered_at: `2026-11-2${index}T09:00:00Z`,
  }))
  vi.stubGlobal('fetch', ruleLedger(versions))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('select')?.value).toBe('2.0'),
  )
  const options = [...root.querySelectorAll('option')].map(
    (option) => option.textContent ?? '',
  )
  expect(options.map((option) => option.split(' · ')[0])).toEqual([
    '2.0',
    '1.10.1',
    '1.10',
    '1.9.5',
  ])
  expect(options.filter((option) => option.endsWith('Latest'))).toHaveLength(1)
  expect(options[0]).toContain('Latest')
  expect(
    root.querySelector('pb-widget.version')?.getAttribute('heading'),
  ).toBeNull()
  expect(root.querySelector('pb-widget.version pb-badge')?.textContent).toBe(
    'Latest',
  )
})

// @verifies REQ-0076.
test('shows the registered definition and both file manifests as escaped plain text', async () => {
  const version = {
    ...history[0]!,
    version: '1.4.2',
    definition: { run: markup },
    files: { [`checks/${markup}.toml`]: 'abc' },
    shared_files: { 'shared/common.toml': 'def' },
  }
  vi.stubGlobal('fetch', ruleLedger([version]))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('.knowledge')).not.toBeNull(),
  )
  const sections = Object.fromEntries(
    [...root.querySelectorAll('.knowledge > div')].map((entry) => [
      entry.querySelector('dt')?.textContent,
      entry.querySelector('dd')?.textContent ?? '',
    ]),
  )
  expect(sections.Definition).toContain(markup)
  expect(sections.Files).toContain(`checks/${markup}.toml  abc`)
  expect(sections['Shared files']).toContain('shared/common.toml  def')
  expect(root.querySelector('article img')).toBeNull()
  expect(root.textContent).not.toContain('predates file coverage')
})

// @verifies REQ-0076.
test('shows no registered files for a version registered before they were recorded', async () => {
  vi.stubGlobal('fetch', ruleLedger([history[0]]))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('article')?.textContent).toContain('Used in'),
  )
  expect(root.querySelector('article h3')).toBeNull()
})

type Day = { runs: number; failures: number; errors?: number }

const emptyRanking = { total: 0, entries: [] }
const reported = {
  source: identity.source,
  path: identity.path,
  id: identity.id,
  version: '1.10',
}

function daysOf(url: URL, last: Day[]) {
  const from = Date.parse(`${url.searchParams.get('from')}T00:00:00Z`)
  const to = Date.parse(`${url.searchParams.get('to')}T00:00:00Z`)
  const count = Math.round((to - from) / 86_400_000) + 1
  return Array.from({ length: count }, (_, index) => ({
    date: new Date(from + index * 86_400_000).toISOString().slice(0, 10),
    ...(last[index - count + last.length] ?? {
      runs: 0,
      failures: 0,
      errors: 0,
    }),
  }))
}

interface Reported {
  /** The days that end the period at each checkpoint, the last one today. */
  points?: Record<string, Day[]>
  ranked?: object
  friction?: object
  /** The repositories in which the version failed, or a response that replaces the read. */
  failures?: object | Response
}

/** Reports of every repository for the version 1.10 of the rule. */
function reportsOf({
  points = {},
  ranked = {},
  friction = {},
  failures = {},
}: Reported) {
  return (path: string) => {
    const url = new URL(path, 'https://cockpit.test')
    const point = url.searchParams.get('execution_point')
    if (url.pathname === '/v1/rules/failures') {
      return failures instanceof Response
        ? failures
        : { repositories: 2, total: 0, entries: [], ...failures }
    }
    if (url.pathname.endsWith('/hook-friction')) {
      return {
        repositories: 2,
        commits: 0,
        points: [],
        days: [],
        rules: emptyRanking,
        ...friction,
      }
    }
    const report = {
      repositories: 2,
      recorded_since: '2026-01-05',
      failed: emptyRanking,
      never_failed: emptyRanking,
      series: null,
    }
    if (point) {
      return {
        ...report,
        series: {
          rule: reported,
          execution_point: point,
          days: daysOf(url, points[point] ?? []),
        },
      }
    }
    return { ...report, ...ranked }
  }
}

async function openRule(
  versions: RegisteredVersion[],
  reports: Reported,
  { query = '', rules = [] as RegisteredRule[] } = {},
) {
  const ledger = ruleLedger(versions, reportsOf(reports))
  const fetch = vi.fn(async (path: string) => {
    if (path.startsWith('/v1/rules?')) {
      return Response.json(rules)
    }
    return ledger(path)
  })
  vi.stubGlobal('fetch', fetch)
  const app = open(`/rules/detail?${new URLSearchParams(identity)}${query}`)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  return { app, root, fetch }
}

const verdictOf = (root: ShadowRoot) =>
  root.querySelector('#verdict')?.textContent?.replace(/\s+/gu, ' ').trim()

async function rowsOf(root: ShadowRoot, name: string) {
  await vi.waitFor(() =>
    expect(root.querySelector(`pb-data-table[name="${name}"]`)).not.toBeNull(),
  )
  const table = root.querySelector<DataTable>(`pb-data-table[name="${name}"]`)!
  await table.updateComplete
  return [...table.shadowRoot!.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent?.trim()),
  )
}

const failing: Reported = {
  points: {
    'pre-push': [{ runs: 12, failures: 3, errors: 1 }],
    check: [
      { runs: 4, failures: 1, errors: 0 },
      { runs: 0, failures: 0 },
    ],
  },
  ranked: {
    failed: {
      total: 1,
      entries: [
        {
          rule: reported,
          execution_point: 'check',
          runs: 4,
          failures: 1,
          errors: 0,
          failure_rate: 0.25,
          last_failure: '2026-12-01',
        },
      ],
    },
  },
  friction: {
    rules: {
      total: 1,
      entries: [
        {
          rule: reported,
          execution_point: 'pre-push',
          runs_not_passed: 5,
          commits: 2,
        },
      ],
    },
  },
}

// @verifies REQ-0076.
test('states the verdict and the effectiveness per checkpoint of the shown version for the period', async () => {
  const { root, fetch } = await openRule(history, failing)
  await vi.waitFor(() =>
    expect(verdictOf(root)).toBe(
      'In the last 30 days it ran 16 times in 2 repositories and failed 3 times (18.8%), last . 2 of the 3 failures were caught before the push. It could not run once.',
    ),
  )
  const today = new Date().toISOString().slice(0, 10)
  expect(
    root.querySelector('#verdict pb-date')?.getAttribute('value') ??
      (
        root.querySelector('#verdict pb-date') as HTMLElement & {
          value: string
        }
      ).value,
  ).toBe(today)
  expect(await rowsOf(root, 'rule-checkpoints')).toEqual([
    ['CI', '4', '1', '25%', '0', expect.any(String)],
    ['pre-push', '12', '2', '16.7%', '1', expect.any(String)],
  ])
  expect(
    root
      .querySelector('#checkpoints-without-runs')
      ?.textContent?.replace(/\s+/gu, ' '),
  ).toBe(`No runs at ${markup}.`)
  expect(root.querySelector('b, img, [onerror]')).toBeNull()
  const chart = root.querySelector<
    HTMLElement & { series: { key: string; values: number[] }[] }
  >('pb-time-series')!
  expect(
    chart.series.map(({ key, values }) => [key, values.at(-1), values.at(-2)]),
  ).toEqual([
    ['runs', 12, 4],
    ['failed', 2, 1],
    ['could-not-run', 1, 0],
  ])
  const effectiveness = root
    .querySelector('section[aria-labelledby="effectiveness"]')!
    .textContent!.replace(/\s+/gu, ' ')
  expect(effectiveness).not.toContain('History starts')
  expect(effectiveness).toContain('5 local reruns did not pass, on 2 commits.')
  const reads = fetch.mock.calls
    .map(([path]) => path)
    .filter((path) => path.startsWith('/v1/reports/'))
  expect(
    reads.every(
      (path) =>
        new URL(path, 'https://cockpit.test').searchParams.get('all') ===
        'true',
    ),
  ).toBe(true)
  expect(
    reads.filter((path) => path.includes('execution_point=')),
  ).toHaveLength(3)
})

// @verifies REQ-0076.
test.each([
  [
    'never failed',
    { points: { 'pre-push': [{ runs: 7, failures: 0 }] } },
    'In the last 30 days it ran 7 times in 2 repositories and never failed.',
  ],
  ['no run', {}, 'It did not run in the last 30 days.'],
  [
    'only results that are not run',
    { points: { check: [{ runs: 4, not_run: 4, failures: 0 }] } },
    'It did not run in the last 30 days.',
  ],
  [
    'runs beside results that are not run',
    { points: { 'pre-push': [{ runs: 6, not_run: 2, failures: 2 }] } },
    'In the last 30 days it ran 4 times in 2 repositories and failed 2 times (50%), last . All 2 failures were caught before the push.',
  ],
  [
    'failed only before the push',
    { points: { 'pre-push': [{ runs: 4, failures: 2 }] } },
    'In the last 30 days it ran 4 times in 2 repositories and failed 2 times (50%), last . All 2 failures were caught before the push.',
  ],
  [
    'failed only in CI',
    {
      points: { check: [{ runs: 4, failures: 2 }] },
      ranked: {
        never_failed: {
          total: 1,
          entries: [{ rule: reported, execution_point: 'check', runs: 4 }],
        },
      },
    },
    'In the last 30 days it ran 4 times in 2 repositories and failed 2 times (50%), last . None of the 2 failures was caught before the push.',
  ],
  [
    'one failure caught',
    { points: { 'pre-push': [{ runs: 1, failures: 1 }] } },
    'In the last 30 days it ran once in 2 repositories and failed once (100%), last . The failure was caught before the push.',
  ],
  [
    'one failure in CI',
    {
      points: { check: [{ runs: 2, failures: 1 }] },
      ranked: {
        never_failed: {
          total: 1,
          entries: [{ rule: reported, execution_point: 'check', runs: 2 }],
        },
      },
    },
    'In the last 30 days it ran 2 times in 2 repositories and failed once (50%), last . The failure was not caught before the push.',
  ],
])('states the verdict for a version that %s', async (_, reports, verdict) => {
  const { root } = await openRule(history, reports)
  await vi.waitFor(() => expect(verdictOf(root)).toBe(verdict))
})

// @verifies REQ-0076.
test('names an archived rule, a recent registration and the newest version before the numbers', async () => {
  // The requested version takes the focus, which scrolls it into view.
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  })
  try {
    const recent = new Date(Date.now() - 2 * 86_400_000).toISOString()
    const versions = [
      { ...history[0]!, registered_at: recent },
      { ...history[1]!, registered_at: recent },
    ]
    const { root } = await openRule(
      versions,
      {},
      {
        query: '&version=1.2',
        rules: [{ ...summary, archived: true }],
      },
    )
    await vi.waitFor(() => expect(verdictOf(root)).toContain('It did not run'))
    expect(verdictOf(root)).toBe(
      'This rule is archived and left out of every count and list. It was registered , fewer than seven days ago, so the period holds only the days since. This is version 1.2; the newest is 1.10. It did not run in the last 30 days.',
    )
    const newest = new URL(
      root.querySelector<HTMLAnchorElement>('#verdict a')!.href,
    )
    expect(newest.pathname).toBe('/rules/detail')
    expect(newest.searchParams.get('version')).toBe('1.10')
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  }
})

// @verifies REQ-0076.
test.each([
  [
    'names it',
    {
      ranked: {
        failed: {
          total: 1,
          entries: [
            {
              rule: reported,
              execution_point: 'check',
              runs: 9,
              failures: 3,
              errors: 1,
              failure_rate: 1 / 3,
              last_failure: '2026-12-02',
            },
          ],
        },
      },
    },
    'This identifier is not registered, so the ledger holds no definition of it. In the last 30 days it ran 9 times and failed 2 times (22.2%), last . It could not run once.',
  ],
  [
    'holds it not',
    {},
    'This identifier is not registered, so the ledger holds no definition of it. It did not run in the last 30 days.',
  ],
  [
    'holds more rules than it names',
    { ranked: { failed: { total: 140, entries: [] } } },
    'This identifier is not registered, so the ledger holds no definition of it. It is not among the rules with runs that the reports of the last 30 days name.',
  ],
])(
  'states the verdict for an identifier that is not registered when the report %s',
  async (_, reports, verdict) => {
    const fetch = ruleLedger(
      Response.json({ error: 'rule_not_found' }, { status: 404 }),
      reportsOf(reports),
    )
    vi.stubGlobal('fetch', fetch)
    const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
    await app.updateComplete
    const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
    await vi.waitFor(() => expect(verdictOf(root)).not.toContain('Loading'))
    expect(verdictOf(root)).toBe(verdict)
    expect(root.querySelector('h1')?.textContent).toBe(identity.id)
    expect(crumbsOf(root)).toEqual([
      ['Rules', '/rules'],
      [identity.id, null],
    ])
    expect(root.querySelector('pb-widget, section')).toBeNull()
  },
)

function whereOf(root: ShadowRoot) {
  return root
    .querySelector('section[aria-labelledby="where"]')!
    .textContent!.replace(/\s+/gu, ' ')
}

const failedRun = '7d1c2a4e-0b3f-4c8d-9e6a-1f2b3c4d5e6f'
const erroredRun = '2a9e8d7c-6b5a-4f3e-8d2c-1b0a9f8e7d6c'

/** The repositories of the failing version: the failures and errors sum to its verdict. */
const failingPlaces = {
  repositories: 3,
  total: 2,
  entries: [
    {
      repository: 'github.com/acme/widget',
      runs: 9,
      failures: 3,
      errors: 0,
      last_failure_at: '2026-12-03T10:00:00Z',
      failed_attestation: failedRun,
      errored_attestation: null,
    },
    {
      repository: 'github.com/acme/gadget',
      runs: 5,
      failures: 1,
      errors: 1,
      last_failure_at: '2026-12-01T08:00:00Z',
      failed_attestation: null,
      errored_attestation: erroredRun,
    },
  ],
}

// @verifies REQ-0076.
test('shows where the version fails per repository with its latest failing run', async () => {
  const { root, fetch } = await openRule(history, {
    ...failing,
    failures: failingPlaces,
  })
  await vi.waitFor(() =>
    expect(verdictOf(root)).toContain('ran 16 times in 3 repositories'),
  )
  const rows = await rowsOf(root, 'rule-repositories')
  expect(rows).toEqual([
    [
      expect.stringContaining('widget'),
      '3',
      '0',
      expect.any(String),
      'Newest · All failed',
    ],
    [
      expect.stringContaining('gadget'),
      '0',
      '1',
      expect.any(String),
      'Newest · All that could not run',
    ],
  ])
  const sum = (column: number) =>
    rows.reduce((total, row) => total + Number(row[column]), 0)
  expect(verdictOf(root)).toContain(`failed ${sum(1)} times`)
  expect(verdictOf(root)).toContain(
    sum(2) === 1
      ? 'It could not run once.'
      : `It could not run ${sum(2)} times.`,
  )
  const table = root.querySelector<DataTable>(
    'pb-data-table[name="rule-repositories"]',
  )!
  const runs = [...table.shadowRoot!.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('td:last-child a')].map((link) =>
      link.getAttribute('href'),
    ),
  )
  const version = { ...identity, version: '1.10' }
  expect(runs).toEqual([
    [
      `/runs/${failedRun}`,
      ruleRunsPath(version, {
        status: 'FAIL',
        repository: 'github.com/acme/widget',
      }),
    ],
    [
      `/runs/${erroredRun}`,
      ruleRunsPath(version, {
        status: 'ERROR',
        repository: 'github.com/acme/gadget',
      }),
    ],
  ])
  const where = root.querySelector('section[aria-labelledby="where"]')!
  expect(
    [...where.querySelectorAll(':scope > p a')].map((link) => [
      link.textContent,
      link.getAttribute('href'),
    ]),
  ).toEqual([
    ['All runs with this rule', ruleRunsPath(identity)],
    [
      'Runs in which version 1.10 failed',
      ruleRunsPath(version, { status: 'FAIL' }),
    ],
  ])
  expect(whereOf(root)).not.toContain('Shown are')
  expect(whereOf(root)).not.toContain('organization')
  const read = fetch.mock.calls
    .map(([path]) => new URL(path, 'https://cockpit.test'))
    .find((url) => url.pathname === '/v1/rules/failures')!
  expect([...read.searchParams.keys()]).toEqual([
    'rule_source',
    'rule_path',
    'rule_id',
    'rule_version',
    'from',
    'to',
  ])
  expect(read.searchParams.get('rule_version')).toBe('1.10')
})

// @verifies REQ-0076.
test('says where the history starts when that is inside the period', async () => {
  const start = new Date(Date.now() - 5 * 86_400_000).toISOString()
  const { root } = await openRule(history, {
    ...failing,
    ranked: { ...failing.ranked, recorded_since: start.slice(0, 10) },
  })
  await rowsOf(root, 'rule-checkpoints')
  expect(
    root.querySelector('section[aria-labelledby="effectiveness"]')!.textContent,
  ).toContain('History starts')
})

// @verifies REQ-0076.
test('dates the newest result that failed or could not run, as the ledger does, and names the column so', async () => {
  const { root } = await openRule(history, {
    points: { 'pre-push': [{ runs: 2, failures: 1, errors: 1 }] },
    failures: {
      ...failingPlaces,
      total: 1,
      entries: [failingPlaces.entries[1]],
    },
  })
  for (const name of ['rule-checkpoints', 'rule-repositories']) {
    await rowsOf(root, name)
    const table = root.querySelector<DataTable>(
      `pb-data-table[name="${name}"]`,
    )!
    const column = table.columns.findIndex(({ key }) => key === 'last-failed')
    expect(table.columns[column]?.label).toBe('Last problem')
    const row = [...table.shadowRoot!.querySelectorAll('tbody tr')].find(
      (candidate) =>
        candidate.querySelector('pb-date') !== null ||
        candidate.textContent?.includes('pre-push'),
    )!
    const cells = [...row.querySelectorAll('th, td')]
    expect(cells[column]?.querySelector('pb-date')).not.toBeNull()
  }
})

// @verifies REQ-0076.
test('says how many repositories are shown when the ledger names fewer than failed', async () => {
  const { root } = await openRule(history, {
    ...failing,
    failures: { ...failingPlaces, total: 120 },
  })
  await rowsOf(root, 'rule-repositories')
  expect(whereOf(root)).toContain(
    'Shown are 2 of 120 repositories, those with the most failures first.',
  )
})

// @verifies REQ-0076.
test('says that the version failed in no repository', async () => {
  const { root } = await openRule(history, {
    points: { 'pre-push': [{ runs: 7, failures: 0 }] },
  })
  await vi.waitFor(() =>
    expect(whereOf(root)).toContain(
      'It did not fail in any repository you can see in the last 30 days.',
    ),
  )
  expect(
    root.querySelector('pb-data-table[name="rule-repositories"]'),
  ).toBeNull()
})

// @verifies REQ-0076.
test('keeps the verdict when the places could not be read', async () => {
  const { root } = await openRule(history, {
    ...failing,
    failures: new Response(null, { status: 503 }),
  })
  await vi.waitFor(() =>
    expect(whereOf(root)).toContain(
      'Where this version fails could not be read.',
    ),
  )
  await vi.waitFor(() =>
    expect(verdictOf(root)).toContain('ran 16 times and failed'),
  )
})

// @verifies REQ-0072, REQ-0076.
test('reads the period of the address and writes a chosen period into it', async () => {
  const { root, fetch } = await openRule(history, failing, {
    query: '&period=90',
  })
  await vi.waitFor(() =>
    expect(verdictOf(root)).toContain('In the last 90 days'),
  )
  const from = fetch.mock.calls
    .map(([path]) => new URL(path, 'https://cockpit.test').searchParams)
    .find((params) => params.has('from'))!
  expect(Date.parse(from.get('to')!) - Date.parse(from.get('from')!)).toBe(
    89 * 86_400_000,
  )
  expect(
    fetch.mock.calls.some(
      ([path]) =>
        path.startsWith('/v1/rules/detail?') && path.includes('period'),
    ),
  ).toBe(false)
  await vi.waitFor(() =>
    expect(
      root
        .querySelector('section[aria-labelledby="where"] > p a')
        ?.getAttribute('href'),
    ).toBe(ruleRunsPath(identity, { period: 90 })),
  )
  expect(ruleRunsPath(identity, { period: 90 })).toContain('&period=90')
  const control = root.querySelector('pb-period-control')!
  control.dispatchEvent(new CustomEvent('period-select', { detail: 400 }))
  await vi.waitFor(() =>
    expect(new URLSearchParams(window.location.search).get('period')).toBe(
      '400',
    ),
  )
  expect(new URLSearchParams(window.location.search).get('id')).toBe(
    identity.id,
  )
})

// @verifies REQ-0076.
test('says that the effectiveness and the places could not be read without hiding the definition', async () => {
  vi.stubGlobal('fetch', ruleLedger(history))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(verdictOf(root)).toBe(
      'How the rule fared in this period could not be read.',
    ),
  )
  expect(root.textContent).toContain(
    'The effectiveness of this version could not be read.',
  )
  expect(root.querySelector('pb-widget')).not.toBeNull()
})

const withRuns = (version: RegisteredVersion, runs: number, failures: number) =>
  ({
    ...version,
    results: [
      {
        execution_point: 'check',
        runs,
        failures,
        never_failed: failures === 0,
      },
    ],
  }) as RegisteredVersion

async function rulePage(versions: RegisteredVersion[], version = '') {
  vi.stubGlobal('fetch', ruleLedger(versions))
  const app = open(
    `/rules/detail?${new URLSearchParams({ ...identity, ...(version ? { version } : {}) })}`,
  )
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('pb-fact-strip')).not.toBeNull(),
  )
  const strip = root.querySelector<FactStrip>('pb-fact-strip')!
  await strip.updateComplete
  const facts = Object.fromEntries(
    [...strip.shadowRoot!.querySelectorAll('dt')].map((term) => [
      term.textContent,
      term.nextElementSibling?.textContent?.trim(),
    ]),
  )
  return { root, facts }
}

// @verifies REQ-0076.
test('compares how often a version did not pass with the version before it when both ran often enough', async () => {
  const [first, second] = history as [RegisteredVersion, RegisteredVersion]
  const { root } = await rulePage([
    withRuns(first, 200, 8),
    withRuns(second, 50, 6),
  ])
  const line = root.querySelector('#version-before')!
  expect(line.textContent?.replace(/\s+/gu, ' ')).toBe(
    'Since it was registered, 12% of 50 results failed or could not run; version 1.2: 4% of 200 results.',
  )
  expect(
    new URL(line.querySelector('a')!.href).searchParams.get('version'),
  ).toBe('1.2')
  document.body.replaceChildren()
  const few = await rulePage([withRuns(first, 200, 8), withRuns(second, 19, 6)])
  expect(few.root.querySelector('#version-before')).toBeNull()
  document.body.replaceChildren()
  const oldest = await rulePage(
    [withRuns(first, 200, 8), withRuns(second, 50, 6)],
    '1.2',
  )
  expect(oldest.root.querySelector('#version-before')).toBeNull()
})

// @verifies REQ-0076.
test('names the owner and the command that runs a check again in the head', async () => {
  const [check, review] = history as [RegisteredVersion, RegisteredVersion]
  const { root, facts } = await rulePage([withRuns(check, 1, 0)])
  expect(facts).toMatchObject({
    Owner: 'github.com/team/registrations',
  })
  expect(root.querySelector('#run-locally')?.textContent).toBe(
    'Run it locally: please run --at check --checks-only',
  )
  expect(root.querySelector('b')).toBeNull()
  document.body.replaceChildren()
  const reviewed = await rulePage([withRuns(review, 1, 0)])
  expect(reviewed.facts.Owner).toBe(ownerMarkup)
  expect(reviewed.root.querySelector('#run-locally')).toBeNull()
})
