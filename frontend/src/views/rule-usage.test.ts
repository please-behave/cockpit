// @verifies REQ-0024, REQ-0025, REQ-0076.
import { afterEach, expect, test, vi } from 'vitest'
import { respond, reviewTargets } from '../../../tools/preview/fixtures.mjs'
import { CockpitApp } from '../components/app'
import type { DataTable } from '../components/pb-data-table'
import type { RelativeTime } from '../components/pb-relative-time'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const textOf = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/gu, ' ').trim()

async function open(
  path: string,
  answer: (url: string) => Response | undefined = () => undefined,
) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const fetch = vi.fn(async (url: string) => {
    const fixture = respond(url)!
    return (
      answer(url) ?? Response.json(fixture.body, { status: fixture.status })
    )
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const root = () => app.shadowRoot!.querySelector('pb-rule')!.shadowRoot!
  const block = async (content: string) => {
    await vi.waitFor(() =>
      expect(root().querySelector(`#who-runs ${content}`)).not.toBeNull(),
    )
    return root().querySelector('#who-runs')!
  }
  return { block, fetch, root }
}

const rule = reviewTargets.rule.slice(3)
const rows = (block: Element) =>
  block.querySelector<DataTable>('pb-data-table')!.rows as unknown as {
    entry: { version: string; verification: { status: string } }
  }[]

test('counts the repositories by version and lists older versions first', async () => {
  const { block, fetch } = await open(rule)
  const who = await block('pb-data-table')
  expect(textOf(who.querySelector('.runs-it'))).toBe(
    '14 repositories included this rule in their latest CI run, 9 of them in version 2.0. It failed in 1 repository.',
  )
  expect(who.querySelectorAll('pb-share-bar')).toHaveLength(3)
  expect(rows(who).map((row) => row.entry.version)).toEqual(
    [...rows(who).map((row) => row.entry.version)].sort(),
  )
  const usage = fetch.mock.calls
    .map(([url]) => url)
    .filter((url) => url.startsWith('/v1/rules/usage?'))
  expect(usage).toHaveLength(1)
  expect(new URLSearchParams(usage[0]!.split('?')[1]).has('rule_version')).toBe(
    false,
  )
})

test.each([
  ['&ran=1.2', 3],
  ['&verified=no', 2],
  ['&ran=1.0&verified=no', 1],
  ['&q=gizmo', 2],
])('filters the list by the address %s', async (filter, count) => {
  const { block, fetch } = await open(`${rule}${filter}`)
  expect(rows(await block('pb-data-table'))).toHaveLength(count)
  const detail = fetch.mock.calls.find(([url]) =>
    url.startsWith('/v1/rules/detail?'),
  )![0]
  expect(detail).not.toMatch(/ran=|verified=|q=/u)
})

const headers = async (who: Element) => {
  const table = who.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  return [...table.shadowRoot!.querySelectorAll('thead th')].map(textOf)
}

test('states since when each repository uses its version, the longest first when sorted', async () => {
  const { block } = await open(`${rule}&sort=since&dir=asc`)
  const who = await block('pb-data-table')
  expect(await headers(who)).toEqual([
    'Repository',
    'Version',
    'In use since',
    'Result',
    'Verification',
    'Latest CI run',
  ])
  const since = [
    ...who
      .querySelector('pb-data-table')!
      .shadowRoot!.querySelectorAll('tbody tr'),
  ].map((row) => {
    const cell = row.children[2]!
    return (
      cell.querySelector<RelativeTime>('pb-relative-time')?.value ??
      textOf(cell)
    )
  })
  expect(since[0]).toBe('not known')
  expect(since.slice(1)).toEqual(since.slice(1).sort())
})

test('leaves the column out for a ledger that does not state it', async () => {
  const { block } = await open(reviewTargets.ruleEncoded.slice(3))
  expect(await headers(await block('pb-data-table'))).not.toContain(
    'In use since',
  )
})

test('sets the version filter from the number of a version', async () => {
  const { block } = await open(rule)
  const who = await block('pb-data-table')
  const link = who.querySelector<HTMLAnchorElement>('.shares a')!
  link.click()
  await vi.waitFor(() =>
    expect(new URLSearchParams(window.location.search).get('ran')).toBe('1.0'),
  )
  await vi.waitFor(async () =>
    expect(rows(await block('pb-data-table'))).toHaveLength(2),
  )
  expect(textOf(link)).toBe('2 repositories')
})

test('says how many entries are not listed', async () => {
  const { block } = await open(reviewTargets.ruleEncoded.slice(3))
  const who = await block('.unlisted')
  expect(textOf(who.querySelector('.runs-it'))).toMatch(
    /^At least 500 repositories included this rule/u,
  )
  expect(textOf(who.querySelector('.unlisted'))).toMatch(
    /^12 entries are not listed/u,
  )
})

test('says that no visible repository runs a rule', async () => {
  const { root } = await open(reviewTargets.ruleNeverFailed.slice(3))
  await vi.waitFor(() =>
    expect(textOf(root().querySelector('p#who-runs'))).toBe(
      'No repository you can see included this rule in its latest CI run.',
    ),
  )
})

test('offers a retry when the read fails and keeps the page', async () => {
  let failing = true
  const { block } = await open(rule, (url) =>
    failing && url.startsWith('/v1/rules/usage?')
      ? new Response(null, { status: 503 })
      : undefined,
  )
  const error = (await block('pb-error-state')).querySelector<HTMLElement>(
    'pb-error-state',
  )!
  failing = false
  error.dispatchEvent(new CustomEvent('retry'))
  expect(textOf(await block('#all-who-runs-it'))).toContain(
    'All 14 repositories',
  )
})

test('shows five repositories until all are asked for, and every match of a filter', async () => {
  const { block } = await open(rule)
  const who = await block('pb-data-table')
  expect(rows(who)).toHaveLength(5)
  who.querySelector<HTMLButtonElement>('#all-who-runs-it')!.click()
  await vi.waitFor(() => expect(rows(who)).toHaveLength(14))
  expect(textOf(who.querySelector('#all-who-runs-it'))).toBe(
    'First 5 repositories',
  )
  who.querySelector<HTMLButtonElement>('#all-who-runs-it')!.click()
  await vi.waitFor(() => expect(rows(who)).toHaveLength(5))
})

test('orders all entries before it cuts them and keeps the order in the address', async () => {
  const { block } = await open(rule)
  const who = await block('pb-data-table')
  const table = who.querySelector('pb-data-table')!
  const header = [
    ...table.shadowRoot!.querySelectorAll<HTMLButtonElement>('thead button'),
  ].find((button) => button.textContent?.includes('Version'))!
  header.click()
  await vi.waitFor(() =>
    expect(rows(who).map((row) => row.entry.version)).toEqual(
      new Array(5).fill('2.0'),
    ),
  )
  const address = new URLSearchParams(window.location.search)
  expect([address.get('sort'), address.get('dir')]).toEqual(['version', 'desc'])
})

test('leads from the number of failures to the repositories in which it fails now', async () => {
  const { block } = await open(rule)
  const who = await block('.runs-it a')
  who.querySelector<HTMLAnchorElement>('.runs-it a')!.click()
  await vi.waitFor(() => expect(rows(who)).toHaveLength(1))
  expect(new URLSearchParams(window.location.search).getAll('result')).toEqual([
    'FAIL',
  ])
})

test.each([
  [
    'names failures and errors apart',
    ['FAIL', 'ERROR', 'PASS'],
    3,
    '3 repositories included this rule in their latest CI run, 3 of them in version 2.0. It failed in 1 repository and could not run in 1 repository.',
  ],
  [
    'says that it fails nowhere',
    ['PASS', 'WARN'],
    2,
    '2 repositories included this rule in their latest CI run, 2 of them in version 2.0. It failed in none of them.',
  ],
  [
    'says that the only repository passed',
    ['PASS'],
    1,
    '1 repository included this rule in its latest CI run, in version 2.0. It did not fail there.',
  ],
  [
    'gives a lower bound while entries are not listed',
    ['FAIL', 'PASS'],
    9,
    'At least 2 repositories included this rule in their latest CI run, 9 of them in version 2.0. It failed in at least 1 repository.',
  ],
  [
    'claims nothing about entries that are not listed',
    ['PASS', 'PASS'],
    9,
    'At least 2 repositories included this rule in their latest CI run, 9 of them in version 2.0. It failed in none of those listed.',
  ],
])('%s', async (_, statuses, total, sentence) => {
  const { block } = await open(rule, (url) =>
    url.startsWith('/v1/rules/usage?')
      ? Response.json({
          total,
          versions: [{ version: '2.0', repositories: total }],
          entries: statuses.map((status, index) => ({
            repository: `github.com/acme/r${index}`,
            version: '2.0',
            status,
            verification: { status: 'verified' },
            attestation: '00000000-0000-4000-8000-000000000001',
            received_at: '2026-10-01T10:00:00Z',
          })),
        })
      : undefined,
  )
  expect(textOf((await block('.runs-it')).querySelector('.runs-it'))).toBe(
    sentence,
  )
})

const presets = (who: Element) => [
  ...who
    .querySelector('pb-presets')!
    .shadowRoot!.querySelectorAll<HTMLAnchorElement>('a'),
]

test('offers all repositories and the unverified ones with their numbers', async () => {
  const { block } = await open(`${rule}&ran=1.0`)
  const who = await block('pb-presets')
  expect(presets(who).map(textOf)).toEqual(['14 All', '2 Unverified'])
  presets(who)[1]!.click()
  await vi.waitFor(() =>
    expect(presets(who)[1]!.getAttribute('aria-current')).toBe('page'),
  )
  expect(rows(who)).toHaveLength(1)
  expect(new URLSearchParams(window.location.search).get('ran')).toBe('1.0')
})

test('states no number of unverified repositories while entries are not listed', async () => {
  const { block } = await open(reviewTargets.ruleEncoded.slice(3))
  const who = await block('pb-presets')
  expect(presets(who).map(textOf)).toEqual(['512 All', 'Unverified'])
  expect(textOf(who.querySelector('#all-who-runs-it'))).toBe(
    '500 of 512 repositories',
  )
})
