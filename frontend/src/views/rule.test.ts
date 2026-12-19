import { afterEach, expect, test, vi } from 'vitest'
import type { RegisteredRule, RegisteredVersion } from '../api/client'
import { CockpitApp } from '../components/app'
import type { DataTable } from '../components/pb-data-table'
import type { FactStrip } from '../components/pb-fact-strip'
import type { RuleSetChip } from '../components/pb-rule-set-chip'
import type { Tooltip } from '../components/pb-tooltip'
import type { RuleView } from './rule'
import type { RulesView } from './rules'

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

// @verifies REQ-0015, REQ-0026.
test('links each Rule Set for the selected version and shows no membership for a local version', async () => {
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
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(versions)))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const view = app.shadowRoot!.querySelector<RuleView>('pb-rule')!
  const root = view.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('.memberships dt')?.textContent).toBe('Part of'),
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
  expect(root.querySelector('.memberships')).toBeNull()
})

// @verifies REQ-0004, REQ-0025, REQ-0026.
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
  expect(rows[0]!.querySelector('[part="rule-description"]')?.textContent).toBe(
    markup,
  )
  expect(
    rows.map((row) => row.querySelector('[part="rule-owner"]')?.textContent),
  ).toEqual([ownerMarkup, '—'])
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
  expect(root.querySelector('h1')?.textContent).toBe(
    `${markup}\u00a0·\u00a01.10`,
  )
  expect(root.querySelector('h1')?.classList.contains('assistive')).toBe(false)
  expect(
    [...root.children].slice(0, 4).map((element) => element.localName),
  ).toEqual(['h1', 'p', 'pb-fact-strip', 'p'])
  expect(root.querySelector('.introduction')?.textContent).toBe(markup)
  const facts = root.querySelector('pb-fact-strip')!.shadowRoot!
  expect(
    [...facts.querySelectorAll('dt')].map((term) => term.textContent),
  ).toEqual([
    'Kind',
    'Blocking',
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
    ['review', 'review'],
    ['Non-blocking', 'neutral'],
  ])
  expect(
    facts.querySelector('pb-time')?.shadowRoot?.querySelector('time')?.dateTime,
  ).toBe('2026-11-22T09:00:00Z')
  expect(root.querySelector('.identity, code, .memberships')).toBeNull()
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
  const widget = root.querySelector('pb-widget')!
  expect(widget.shadowRoot?.querySelector('h2')?.textContent).toBe(
    'Version 1.10',
  )
  expect(widget.hasAttribute('accent')).toBe(true)
  expect(
    [...widget.querySelectorAll('pb-badge')].map((badge) => [
      badge.textContent,
      badge.getAttribute('tone'),
    ]),
  ).toEqual([
    ['Latest', null],
    ['review', 'review'],
    ['Non-blocking', 'neutral'],
  ])
  const fields = () =>
    Object.fromEntries(
      [...root.querySelectorAll('article dt')].map((term) => [
        term.textContent,
        term.nextElementSibling?.textContent?.trim(),
      ]),
    )
  const latest = fields()
  expect(latest).toMatchObject({
    Description: markup,
    Owner: ownerMarkup,
    Prompt: prompt,
    Blocking: 'Non-blocking',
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
  expect(
    root.querySelector('article pb-time')?.shadowRoot?.querySelector('time')
      ?.dateTime,
  ).toBe('2026-11-22T09:00:00Z')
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
  ).toEqual(['check'])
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
  const first = fields()
  expect(first).toMatchObject({
    Description: 'First version',
    Owner: 'github.com/team/registrations',
    Purpose: 'Check the build',
    Conditions: 'Use locked tools',
  })
  expect(first).not.toHaveProperty('References')
  expect(first).not.toHaveProperty('Prompt')
  expect(first).not.toHaveProperty('Blocking')
  expect(
    fetch.mock.calls
      .map(([path]) => path)
      .filter((path) => path.startsWith('/v1/rule')),
  ).toEqual([
    '/v1/rule-sets?limit=100&include_archived=true',
    '/v1/rules?limit=100&include_archived=true',
    `/v1/rule-sets/compliance?${new URLSearchParams({ source: baseline.source, path: baseline.path, id: baseline.id })}`,
    '/v1/rules/detail?source=github.com%2Fteam%2Fcatalog%2Bmore&path=.please%2Fchecks%2Fshell%26tools&id=example',
  ])
})

// @verifies REQ-0026.
test('uses the local ID and omits absent optional fields for an unnamed check', async () => {
  const version = {
    ...history[0],
    name: undefined,
    description: undefined,
    owner: undefined,
  }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([version])))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('h1')?.textContent).toBe(
      `${identity.id}\u00a0·\u00a01.2`,
    ),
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

// @verifies REQ-0026, REQ-0027.
test('deep links to the selected version without changing the ledger query', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(history))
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

// @verifies REQ-0004, REQ-0026.
test('shows an escaped notice and defaults to the newest when the requested version is unavailable', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(history)))
  const app = open(
    `/rules/detail?${new URLSearchParams({ ...identity, version: markup })}`,
  )
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('p > code')?.textContent).toBe(markup),
  )
  expect(root.querySelector('p:has(> code)')?.textContent).toBe(
    `Version ${markup} is unavailable.`,
  )
  expect(root.querySelector('select')?.value).toBe('1.10')
  expect(root.querySelectorAll('article')).toHaveLength(1)
  expect(root.querySelector('img, [onerror]')).toBeNull()
})

// @verifies REQ-0026.
test('shows plain text without links for a source outside GitHub', async () => {
  const other = { ...history[1]!, source: 'gitlab.com/team/catalog' }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([other])))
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

// @verifies REQ-0026.
test('links the repository, directory and definition at the commit of the selected version', async () => {
  const source = 'github.com/team/catalog'
  const path = 'checks/shell&tools'
  const versions = history.map((version) => ({ ...version, source, path }))
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(versions)))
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

// @verifies REQ-0026 with the version decision of please-behave/why#96.
test('marks the highest version as Latest even when it was registered earlier, and lists versions in descending order', async () => {
  const versions = ['2.0', '1.10.1', '1.9.5', '1.10'].map((version, index) => ({
    ...history[0]!,
    version,
    registered_at: `2026-11-2${index}T09:00:00Z`,
  }))
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(versions)))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('h1')?.textContent).toContain('2.0'),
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
  expect(root.querySelector('pb-widget')?.getAttribute('heading')).toBeNull()
  expect(root.querySelector('pb-widget pb-badge')?.textContent).toBe('Latest')
})

// @verifies REQ-0026.
test('shows the registered definition and both file manifests as escaped plain text', async () => {
  const version = {
    ...history[0]!,
    version: '1.4.2',
    definition: { run: markup },
    files: { [`checks/${markup}.toml`]: 'abc' },
    shared_files: { 'shared/common.toml': 'def' },
  }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([version])))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('h1')?.textContent).toContain('1.4.2'),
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

// @verifies REQ-0026.
test('says that a version registered under v1 predates file coverage', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([history[0]])))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('article')?.textContent).toContain(
      "This version's registration predates file coverage.",
    ),
  )
})

// @verifies REQ-0026.
test('shows runs, failures and the last failure of the selected version, or that it never failed', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(history)))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(
      root.querySelector('pb-data-table[name="rule-results"]'),
    ).not.toBeNull(),
  )
  const table = root.querySelector<DataTable>(
    'pb-data-table[name="rule-results"]',
  )!
  await table.updateComplete
  const rows = [...table.shadowRoot!.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent?.trim()),
  )
  expect(rows).toHaveLength(2)
  expect(rows[0]!.slice(0, 3)).toEqual(['pre-push', '12', '3'])
  expect(rows[0]![3]).not.toBe('Never failed')
  expect(rows[1]).toEqual([markup, '4', '0', 'Never failed'])
  expect(table.shadowRoot!.querySelector('b, img')).toBeNull()
})

// @verifies REQ-0026.
test('says that no results were reported for a version without runs', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([history[0]])))
  const app = open(`/rules/detail?${new URLSearchParams(identity)}`)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector<RuleView>('pb-rule')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('p.muted')?.textContent).toBe(
      'No results have been reported for this version.',
    ),
  )
  expect(root.querySelector('pb-data-table[name="rule-results"]')).toBeNull()
})
