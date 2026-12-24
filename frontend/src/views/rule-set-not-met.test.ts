import { afterEach, expect, test, vi } from 'vitest'
import {
  createPolicyFixture,
  requiredSetResponse,
  respond,
  reviewTargets,
} from '../../../tools/preview/fixtures.mjs'
import { CockpitApp } from '../components/app'
import type { SectionNav } from '../components/pb-section-nav'
import type { Widget } from '../components/pb-widget'

const policyFixture = createPolicyFixture()
const words = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/gu, ' ').trim()

/** Opens a Rule Set page of the preview, whose reads carry the parameter of its case. */
async function mount(target: string, rest = '') {
  const preview = new URL(target, 'http://preview.invalid').searchParams.get(
    'preview',
  )
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string) => {
      const url = new URL(path, 'http://preview.invalid')
      if (preview) {
        url.searchParams.set('preview', preview)
      }
      const answer =
        requiredSetResponse(url) ??
        policyFixture(url) ??
        respond(url.pathname + url.search)
      return Promise.resolve(
        Response.json(answer?.body ?? {}, { status: answer?.status ?? 404 }),
      )
    }),
  )
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', `${target.slice(3)}${rest}`)
  const app = new CockpitApp()
  document.body.append(app)
  const page = () => app.shadowRoot?.querySelector('pb-rule-set')?.shadowRoot
  await vi.waitFor(() => {
    expect(page()?.querySelector('#required-by, #verdict')).toBeTruthy()
    expect(words(page()?.querySelector('#verdict'))).not.toContain('Loading')
  })
  return page()!
}

const notMetRows = (page: ShadowRoot) =>
  [
    ...(page
      .querySelector('#not-met pb-data-table')
      ?.shadowRoot?.querySelectorAll('tbody tr') ?? []),
  ].map((row) => [...row.querySelectorAll('th, td')].map(words))

const openFolds = (page: ShadowRoot) =>
  [...page.querySelectorAll<HTMLDetailsElement>('details.fold')]
    .filter(({ open }) => open)
    .map(({ id }) => id)

const jumps = (page: ShadowRoot) =>
  page
    .querySelector<SectionNav>('pb-section-nav')!
    .items.map(({ label, detail }) => [label, detail])

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// @verifies REQ-0029.
test('names the one repository behind first when a policy asks for an older version than the newest', async () => {
  const page = await mount(reviewTargets.ruleSetBehind)
  expect(words(page.querySelector('#verdict'))).toMatch(
    /^5 of 6 repositories meet the requirement: version 3\.16 or newer since .*1 has not passed it in full\.$/u,
  )
  await vi.waitFor(() => expect(notMetRows(page)).toHaveLength(1))
  const [[repository, reason] = []] = notMetRows(page)
  expect(repository).toBe('acme/ notifications')
  expect(reason).toMatch(/^Not passed in full design-review · 2\.0/u)
  expect(
    [...page.querySelectorAll<Widget>('pb-widget[id]')]
      .slice(0, 3)
      .map(({ heading }) => heading),
  ).toEqual(['Not met', 'Required by', 'Repositories'])
  expect(jumps(page)).toEqual([
    ['Not met', '1'],
    ['Repositories', '6'],
    ['Rules', undefined],
    ['Versions', undefined],
    ['History', undefined],
  ])
  expect(openFolds(page)).toEqual([])
  expect(
    [...page.querySelectorAll('details.fold > summary')].map(words),
  ).toEqual([
    'Adoption by version · 4 versions, newest used by 1 of 6',
    'Rules in version 3.25 · 14, 1 holds back now',
    'Changes since 3.24 · 2 rules added',
    'Met over time and versions in use',
    expect.stringMatching(
      /^Why it exists and published versions · 4 versions, newest 3\.25 registered on/u,
    ),
  ])
})

// @verifies REQ-0029.
test('says in one line that every repository meets the requirement', async () => {
  const page = await mount(reviewTargets.ruleSetMet)
  expect(words(page.querySelector('#verdict'))).toMatch(
    /^All 3 repositories meet the requirement: version 3\.16 or newer since [^.]*\.$/u,
  )
  expect(page.querySelector('#not-met')).toBeNull()
  expect(jumps(page)[0]).toEqual(['Repositories', '3'])
})

// @verifies REQ-0029, REQ-0083.
test('lists what holds each repository back, the oldest first, all of at most eight at once', async () => {
  const page = await mount(reviewTargets.ruleSetManyBehind)
  await vi.waitFor(() => expect(notMetRows(page)).toHaveLength(7))
  expect(page.querySelector('#not-met button')).toBeNull()
  const rows = notMetRows(page)
  expect(rows.map(([, reason]) => reason)).toEqual([
    'Not adopted',
    'Version too old: uses 3.14, needs 3.16 or newer',
    'Version too old: uses 3.14, needs 3.16 or newer',
    expect.stringMatching(/^Not passed in full .* and 2 more$/u),
    expect.stringMatching(/^Not passed in full /u),
    expect.any(String),
    expect.any(String),
  ])
  expect(
    rows
      .slice(5)
      .map(([repository]) => repository)
      .sort(),
  ).toEqual(['acme/ data-warehouse', 'acme/ translations'])
  expect(page.querySelector('#coming-up, #who-is-not-ready')).not.toBeNull()
})

// @verifies REQ-0029.
test('says of an ignored repository that the Overview does not count it', async () => {
  const target = reviewTargets.ruleSetBehind
    .replace('&preview=rule-set-behind', '')
    .replaceAll('quality', 'security')
  const page = await mount(target)
  await vi.waitFor(() =>
    expect(notMetRows(page).map(([, reason]) => reason)).toContain(
      'Not adopted · Ignored, so the Overview does not count it',
    ),
  )
})

// @verifies REQ-0029.
test.each([
  ['#adoption', 'adopted'],
  ['#rules-in-version', 'rules'],
  ['#changes-since', 'changes'],
  ['&compare=3.22', 'changes'],
  ['#versions-in-use', 'history'],
  ['#published', 'why'],
])('opens the fold that %s names', async (rest, id) => {
  const page = await mount(reviewTargets.ruleSetBehind, rest)
  await vi.waitFor(() => expect(openFolds(page)).toEqual([id]))
})

// @verifies REQ-0029.
test('starts with the repositories and the versions open where nothing requires the Rule Set', async () => {
  const page = await mount(reviewTargets.ruleSetUnrequired)
  expect(openFolds(page)).toEqual(['adopted'])
  expect(
    [...page.querySelectorAll<Widget>('pb-widget[id]')]
      .slice(0, 2)
      .map(({ heading }) => heading),
  ).toEqual(['Repositories', 'Adoption by version'])
})

// @verifies REQ-0029.
test('lists the rules that hold back most first and names the period in the column it belongs to', async () => {
  const page = await mount(reviewTargets.ruleSetBehind, '&period=90')
  const table = page.querySelector('#rules pb-data-table')!.shadowRoot!
  expect(words(table.querySelector('tbody tr th'))).toContain('Design review')
  expect([...table.querySelectorAll('thead th')].map(words)).toContain(
    'Failed in 90 days',
  )
})
