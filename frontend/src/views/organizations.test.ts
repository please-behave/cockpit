import { afterEach, expect, test, vi } from 'vitest'
import {
  organizationOverviews,
  respond,
} from '../../../tools/preview/fixtures.mjs'
import type { RepositoryOverview } from '../api/client'
import { CockpitApp } from '../components/app'
import { compareText } from '../repository-health'
import './organizations'
import { policiesPath, repositoryOwner } from './router'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Result = NonNullable<ReturnType<typeof respond>>

/** Changes or delays the answer to one read, as a test of a state needs. */
type Alter = (url: URL, result: Result) => Result | Promise<Result>

async function open(preview: string, alter: Alter = (_url, result) => result) {
  const fetch = vi.fn(async (target: string, _init?: RequestInit) => {
    const url = new URL(target, location.origin)
    url.searchParams.set('preview', preview)
    const result = await alter(url, respond(`${url.pathname}${url.search}`)!)
    return Response.json(result.body, { status: result.status })
  })
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', '/start')
  window.history.pushState(null, '', '/policies')
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  return Object.assign(app, { fetch })
}

async function rendered(app: CockpitApp, selector: string) {
  return vi.waitFor(() => {
    const root = app.shadowRoot!.querySelector('pb-organizations')!.shadowRoot!
    const element = root.querySelector(selector)
    expect(element).not.toBeNull()
    return root
  })
}

const text = (element: Element) =>
  element.textContent?.trim().replace(/\s+/gu, ' ')

/** The visible repositories per policies page of their owner, for entries that name one. */
function repositoriesByOwner(preview: keyof typeof organizationOverviews) {
  const counts = new Map<string, number>()
  for (const entry of organizationOverviews[preview].repositories) {
    const owner = repositoryOwner(entry.repository, entry.platform)
    if (owner && !entry.archived) {
      const path = policiesPath(owner, true)
      counts.set(path, (counts.get(path) ?? 0) + 1)
    }
  }
  return counts
}

// @verifies REQ-0046.
test('lists the distinct owners with a platform by name, with the host where a name repeats', async () => {
  const counts = repositoriesByOwner('organizations-several')
  expect(
    organizationOverviews['organizations-several'].repositories.some(
      (entry) => entry.platform === null,
    ),
  ).toBe(true)

  const app = await open('organizations-several')
  const root = await rendered(app, 'pb-data-table')
  const table = root.querySelector('pb-data-table')!.shadowRoot!
  await vi.waitFor(() =>
    expect(table.querySelectorAll('tbody tr').length).toBe(counts.size),
  )
  const rows = [...table.querySelectorAll('tbody tr')]
  const links = rows.map((row) => row.querySelector('a')!)
  const hrefs = links.map((link) => link.getAttribute('href')!)
  // A name that only one host holds is linked without host; the counts name every owner in full.
  const full = hrefs.map((href) =>
    href.includes('?')
      ? href
      : [...counts.keys()].find((key) => key.startsWith(`${href}?`))!,
  )
  expect(new Set(full)).toEqual(new Set(counts.keys()))
  expect(rows.map((row) => text(row.querySelector('td')!))).toEqual(
    full.map((href) => String(counts.get(href))),
  )
  const names = links.map((link) => text(link)!)
  expect(names).toEqual(names.toSorted(compareText))
  expect(names.filter((name) => name.startsWith('acme'))).toEqual([
    'acme (github.com)',
    'acme (github.example.com)',
  ])
  const owners = hrefs.map((href) =>
    decodeURIComponent(
      new URL(href, location.origin).pathname.slice('/policies/'.length),
    ),
  )
  expect(
    hrefs
      .filter((href) => href.includes('?'))
      .map((href) => text(links[hrefs.indexOf(href)]!)),
  ).toEqual(names.filter((name) => name.includes('(')))
  const unique = owners.findIndex(
    (owner) => owners.filter((other) => other === owner).length === 1,
  )
  expect(names[unique]).toBe(owners[unique])
  expect(window.location.pathname).toBe('/policies')
})

// @verifies REQ-0046.
test('opens the policies page of the only organization in place of the list', async () => {
  const [only, ...others] = repositoriesByOwner('organizations-one').keys()
  expect(others).toEqual([])
  const app = await open('organizations-one')
  await vi.waitFor(() =>
    expect(app.shadowRoot!.querySelector('pb-policies')).not.toBeNull(),
  )
  expect(only).toBeDefined()
  expect(window.location.pathname).toBe(
    new URL(only!, location.origin).pathname,
  )
  const back = new Promise((resolve) =>
    window.addEventListener('popstate', resolve, { once: true }),
  )
  window.history.back()
  await back
  expect(window.location.pathname).toBe('/start')
})

// @verifies REQ-0046.
test('says that no organization is visible', async () => {
  expect(repositoriesByOwner('organizations-none').size).toBe(0)
  expect(
    organizationOverviews['organizations-none'].repositories.length,
  ).toBeGreaterThan(0)
  const app = await open('organizations-none')
  const root = await rendered(app, 'pb-empty-state')
  const empty = root.querySelector('pb-empty-state')!
  expect(empty.getAttribute('heading')).toBe('No organizations')
  expect(empty.getAttribute('message')).toBe(
    'No organization is visible to you.',
  )
})

const summaryPath = '/v1/policy-bindings/summary'

/** The cells of each row by organization name, after the name itself. */
function cellsOf(root: ShadowRoot) {
  const table = root.querySelector('pb-data-table')!.shadowRoot!
  return Object.fromEntries(
    [...table.querySelectorAll('tbody tr')].map((row) => [
      text(row.querySelector('a')!)!,
      [...row.querySelectorAll('td')].map((cell) => text(cell)),
    ]),
  )
}

/** The rows of a block below the list as the texts and links of their cells. */
async function blockRows(root: ShadowRoot, block: string) {
  const table = await vi.waitFor(() => {
    const found = root.querySelector(`#${block} pb-data-table`)?.shadowRoot
    expect(found?.querySelector('tbody tr')).toBeTruthy()
    return found!
  })
  return [...table.querySelectorAll('tbody tr')].map((row) => ({
    cells: [...row.querySelectorAll('th, td')].map((cell) => text(cell)),
    links: [...row.querySelectorAll('a')].map((a) => a.getAttribute('href')),
  }))
}

const verdictOf = (root: ShadowRoot) => text(root.querySelector('#verdict')!)

async function settled(app: CockpitApp) {
  const root = await rendered(app, '#verdict')
  await vi.waitFor(() => expect(verdictOf(root)).not.toContain('Reading'))
  await vi.waitFor(() => expect(cellsOf(root)).not.toEqual({}))
  return root
}

/** The number of requirements not met that the verdict of the organization's policies page states. */
async function statedByPolicies(owner: string) {
  document.body.replaceChildren()
  const app = await open('organizations-policies')
  window.history.pushState(
    null,
    '',
    `/policies/${owner}?platform=github&host=github.com`,
  )
  window.dispatchEvent(new PopStateEvent('popstate'))
  return vi.waitFor(() => {
    const view = app.shadowRoot!.querySelector('pb-policies')
    const sentence = view?.shadowRoot?.querySelector('#verdict')?.textContent
    const unmet = sentence?.match(/(\d+)\s+of\s+\d+\s+requirements/u)?.[1]
    expect(unmet).toBeDefined()
    return unmet!
  })
}

// @verifies REQ-0046, REQ-0069.
test('lists the registered policies and the requirements not met of each organization with a verdict', async () => {
  const app = await open('organizations-policies')
  const root = await settled(app)
  const cells = cellsOf(root)
  const unmet = cells.acme![2]!
  expect(Number(unmet)).toBeGreaterThan(0)
  expect(cells.acme![1]).toBe('1')
  expect(cells['policy-met']!.slice(1)).toEqual(['1', '0'])
  expect(cells['policy-empty']!.slice(1)).toEqual(['None', ''])
  expect(cells['policy-unbound']!.slice(1)).toEqual(['None', ''])
  const total = Object.keys(cells).length
  expect(verdictOf(root)).toBe(
    `2 of ${total} organizations have a policy. ${unmet} requirements are not met in 1 of them.`,
  )
  const links = [
    ...root
      .querySelector('pb-data-table')!
      .shadowRoot!.querySelectorAll('tbody td a'),
  ].map((link) => link.getAttribute('href'))
  expect(links).toEqual(['/policies/acme'])
  const notes = root.querySelector<HTMLDetailsElement>('#counting')!
  expect(notes.open).toBe(false)
  expect(text(notes)).toContain(
    'a bound policy that is not registered yet, which requires nothing',
  )
  expect(await statedByPolicies('acme')).toBe(unmet)
})

// @verifies REQ-0046.
test('names a summary that could not be read and never counts it as no policy', async () => {
  const app = await open('organizations-policies', (url, result) =>
    url.pathname === summaryPath &&
    url.searchParams.get('owner') === 'policy-met'
      ? { ...result, status: 503, body: { code: 'ledger_unavailable' } }
      : result,
  )
  const root = await settled(app)
  expect(cellsOf(root)['policy-met']!.slice(1)).toEqual([
    'Could not be read',
    'Could not be read',
  ])
  const read = Object.keys(cellsOf(root)).length - 1
  expect(verdictOf(root)).toMatch(
    new RegExp(
      `^1 of ${read} organizations has a policy\\. \\d+ requirements are not met in 1 of them\\. 1 organization could not be read\\.$`,
      'u',
    ),
  )
})

// @verifies REQ-0046.
test('shows the table before the summaries return, with at most six reads at a time', async () => {
  const waiting: (() => void)[] = []
  let inFlight = 0
  let most = 0
  const owners = Array.from({ length: 8 }, (_, index) => `owner-${index}`)
  const app = await open('organizations-policies', async (url, result) => {
    if (url.pathname === '/v1/repositories/overview') {
      const [entry] = (result.body as RepositoryOverview).repositories
      return {
        ...result,
        body: {
          ...(result.body as RepositoryOverview),
          repositories: owners.map((owner) => ({
            ...entry!,
            repository: `github.com/${owner}/app`,
            platform: 'github',
          })),
        },
      }
    }
    if (url.pathname === summaryPath) {
      inFlight += 1
      most = Math.max(most, inFlight)
      await new Promise<void>((resolve) => waiting.push(resolve))
      inFlight -= 1
    }
    return result
  })
  const root = await rendered(app, 'pb-data-table')
  await vi.waitFor(() => expect(waiting).toHaveLength(6))
  await vi.waitFor(() => expect(Object.keys(cellsOf(root))).toHaveLength(8))
  expect(cellsOf(root)['owner-0']!.slice(1)).toEqual(['…', '…'])
  expect(verdictOf(root)).toBe('Reading the policies of each organization…')
  await vi.waitFor(() => {
    for (const release of waiting.splice(0)) {
      release()
    }
    expect(verdictOf(root)).toContain('organizations have a policy')
  })
  expect(most).toBe(6)
})

// @verifies REQ-0020, REQ-0046.
test('reads the summaries again past the cache on refresh', async () => {
  const app = await open('organizations-policies')
  const root = await settled(app)
  const summaries = () =>
    app.fetch.mock.calls.filter(([target]) => target.startsWith(summaryPath))
  const before = summaries().length
  ;(root.host as unknown as { refresh: () => void }).refresh()
  await vi.waitFor(() => expect(summaries()).toHaveLength(before * 2))
  expect(
    summaries()
      .slice(before)
      .every(
        ([, init]) =>
          new Headers(init?.headers).get('Cache-Control') === 'no-cache',
      ),
  ).toBe(true)
})

// @verifies REQ-0020, REQ-0046.
test('reads the exemptions of all organizations again past the cache on refresh', async () => {
  const app = await open('organizations-policies')
  const root = await settled(app)
  const exemptions = () =>
    app.fetch.mock.calls.filter(([target]) =>
      target.startsWith('/v1/reports/exemptions'),
    )
  await vi.waitFor(() => expect(exemptions()).toHaveLength(1))
  ;(root.host as unknown as { refresh: () => void }).refresh()
  await vi.waitFor(() => expect(exemptions()).toHaveLength(2))
  expect(new Headers(exemptions()[1]?.[1]?.headers).get('Cache-Control')).toBe(
    'no-cache',
  )
})

// @verifies REQ-0046.
test('lists what starts next in any organization, linked to its Rule Set and organization', async () => {
  const app = await open('organizations-policies')
  const root = await settled(app)
  const rows = await blockRows(root, 'coming-up')
  expect(rows.length).toBeLessThanOrEqual(5)
  for (const { cells, links } of rows) {
    expect(cells).toHaveLength(5)
    expect(links[0]).toMatch(/^\/rule-sets\/detail\?/u)
    expect(links[1]).toMatch(/^\/policies\//u)
    expect(cells[3]).toMatch(/^\d+$/u)
    expect(cells[4]).toMatch(/^\d+$/u)
  }
})

// @verifies REQ-0046.
test('lists the exemptions in effect in any organization, waivers by their end first', async () => {
  const app = await open('organizations-policies')
  const root = await settled(app)
  const rows = await blockRows(root, 'exemptions')
  const reads = app.fetch.mock.calls.filter(([target]) =>
    target.startsWith('/v1/reports/exemptions?'),
  )
  expect(reads).toHaveLength(1)
  expect(new URLSearchParams(reads[0]![0].split('?')[1]).get('all')).toBe(
    'true',
  )
  expect(rows).toHaveLength(5)
  expect(rows[0]!.cells[1]).toMatch(/^Waiver for /u)
  expect(rows[0]!.links.some((href) => href?.startsWith('/rule-sets/'))).toBe(
    true,
  )
  expect(
    rows[0]!.links.some((href) => href?.startsWith('/repositories/')),
  ).toBe(true)
  root.querySelector<HTMLButtonElement>('#all-exemptions')!.click()
  await vi.waitFor(async () =>
    expect((await blockRows(root, 'exemptions')).length).toBeGreaterThan(5),
  )
  const all = await blockRows(root, 'exemptions')
  const kinds = all.map(({ cells }) => cells[1]!.startsWith('Waiver'))
  expect(kinds).toEqual(kinds.toSorted((a, b) => Number(b) - Number(a)))
  expect(
    all
      .filter(({ cells }) => cells[1]!.startsWith('Monitoring'))
      .every(({ cells }) => cells[2] === 'No end date'),
  ).toBe(true)
})

// @verifies REQ-0046.
test('names an organization that could not be read and keeps the list when the exemptions fail', async () => {
  const app = await open('organizations-policies', (url, result) =>
    url.pathname === '/v1/reports/exemptions' ||
    (url.pathname === summaryPath && url.searchParams.get('owner') === 'acme')
      ? { ...result, status: 503, body: { code: 'ledger_unavailable' } }
      : result,
  )
  const root = await settled(app)
  await vi.waitFor(() =>
    expect(root.querySelector('#exemptions pb-error-state')).not.toBeNull(),
  )
  expect(text(root.querySelector('#coming-up')!)).toContain(
    'Could not be read: acme.',
  )
})
