// @verifies REQ-0024, REQ-0025, REQ-0076.
import { afterEach, expect, test, vi } from 'vitest'
import { respond, reviewTargets } from '../../../tools/preview/fixtures.mjs'
import { CockpitApp } from '../components/app'
import type { DataTable } from '../components/pb-data-table'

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
    '14 repositories ran this rule in their latest CI run, 9 of them in version 2.0.',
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
    /^At least 500 repositories ran this rule/u,
  )
  expect(textOf(who.querySelector('.unlisted'))).toMatch(
    /^12 entries are not listed/u,
  )
})

test('says that no visible repository runs a rule', async () => {
  const { root } = await open(reviewTargets.ruleNeverFailed.slice(3))
  await vi.waitFor(() =>
    expect(textOf(root().querySelector('p#who-runs'))).toBe(
      'No repository you can see ran this rule in its latest CI run.',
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
  expect(rows(await block('pb-data-table'))).toHaveLength(14)
})
