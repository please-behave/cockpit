// @verifies REQ-0080.
import { afterEach, expect, test, vi } from 'vitest'
import { respond } from '../../../tools/preview/fixtures.mjs'
import { CockpitApp } from './app'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function stubFetch(failing: (target: string) => boolean = () => false) {
  const fetch = vi.fn(async (target: string) => {
    if (failing(target)) {
      return Response.json({ code: 'ledger_unavailable' }, { status: 503 })
    }
    const fixture = respond(target)!
    return Response.json(fixture.body, { status: fixture.status })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

async function goTo(failing?: (target: string) => boolean) {
  const fetch = stubFetch(failing)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', '/glossary')
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const shell = app.shadowRoot!.querySelector('pb-app-shell')!
  await (shell as HTMLElement & { updateComplete: Promise<unknown> })
    .updateComplete
  const field = shell.shadowRoot!.querySelector('pb-go-to')!
  const root = field.shadowRoot!
  const input = root.querySelector('input')!
  input.focus()
  input.dispatchEvent(new FocusEvent('focus'))
  const type = async (text: string) => {
    input.value = text
    input.dispatchEvent(new InputEvent('input'))
    await vi.waitFor(() =>
      expect(
        root.querySelector('.list:not([role="status"]), .list p'),
      ).not.toBeNull(),
    )
  }
  return { root, input, type, fetch }
}

const key = (input: HTMLInputElement, name: string) =>
  input.dispatchEvent(
    new KeyboardEvent('keydown', { key: name, bubbles: true }),
  )

const groups = (root: ShadowRoot) =>
  [...root.querySelectorAll('.list ul')].map((group) => ({
    kind: group.getAttribute('aria-label'),
    links: [...group.querySelectorAll<HTMLAnchorElement>('a')],
  }))

test('finds a page of every kind by part of its name and groups the matches by kind', async () => {
  const { root, type } = await goTo()
  await type('RETURN-NAV')
  expect(groups(root)[0]?.kind).toBe('Repositories')
  expect(groups(root)[0]?.links.map((link) => link.textContent)).toEqual([
    'github.com/acme/return-navigation',
  ])
  await type('design review')
  expect(groups(root).map(({ kind }) => kind)).toEqual(['Rules'])
  await type('repository baseline')
  const sets = groups(root).find(({ kind }) => kind === 'Rule Sets')
  expect(new URL(sets!.links[0]!.href).pathname).toBe('/rule-sets/detail')
  await type('2.0')
  const tags = groups(root).find(({ kind }) => kind === 'Releases')
  expect(new URL(tags!.links[0]!.href).pathname).toBe(
    '/releases/acme/return-navigation/2.0',
  )
  await type('a')
  expect(groups(root).map(({ kind }) => kind)).toEqual([
    'Repositories',
    'Rules',
    'Rule Sets',
    'Releases',
  ])
  for (const { links } of groups(root)) {
    expect(links.length).toBeLessThanOrEqual(5)
  }
})

test('opens the first match with Enter, by keyboard alone, and reads only the cockpit', async () => {
  const { input, type, fetch } = await goTo()
  await type('return-navigation')
  key(input, 'Enter')
  await vi.waitFor(() =>
    expect(window.location.pathname).toBe(
      '/repositories/acme/return-navigation',
    ),
  )
  for (const [target] of fetch.mock.calls) {
    expect(String(target)).toMatch(/^\/v1\//u)
  }
})

test('moves through the suggestions with the arrow keys and opens the chosen one', async () => {
  const { root, input, type } = await goTo()
  await type('baseline')
  key(input, 'ArrowDown')
  key(input, 'ArrowDown')
  await vi.waitFor(() =>
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-1$/u),
  )
  const chosen = root.querySelector<HTMLAnchorElement>(
    'a[aria-selected="true"]',
  )!
  expect(input.getAttribute('aria-expanded')).toBe('true')
  const target = new URL(chosen.href).pathname
  key(input, 'Enter')
  await vi.waitFor(() => expect(window.location.pathname).toBe(target))
  key(input, 'Escape')
})

test('leaves out the kinds whose read failed and shows the rest without an error', async () => {
  const { root, type } = await goTo((target) =>
    /^\/v1\/(rules|rule-sets|releases)/u.test(target),
  )
  await type('acme')
  expect(groups(root).map(({ kind }) => kind)).toEqual(['Repositories'])
  expect(root.querySelector('pb-error-state, [role="alert"]')).toBeNull()
})

test('says in one sentence that nothing matches, and where a tag is looked for', async () => {
  const { root, type } = await goTo()
  await type('no-such-thing')
  expect(root.querySelector('.list')!.textContent!.trim()).toBe(
    'Nothing found for no-such-thing.',
  )
  await type('9.9.9')
  expect(
    root.querySelector('.list')!.textContent!.replace(/\s+/gu, ' ').trim(),
  ).toBe(
    'Nothing found for 9.9.9. Alone, a release tag is found only among the latest release of each repository. For an older one, type the repository and the tag.',
  )
  await type('v1.4.2')
  expect(root.querySelector('.list')!.textContent).toContain('a release tag')
})

const found = (root: ShadowRoot) =>
  groups(root).map(({ kind, links }) => ({
    kind,
    pages: links.map((link) => {
      const { pathname, search } = new URL(link.href)
      return pathname + search
    }),
  }))

test('leads from a pasted GitHub address to its page and requests nothing for it', async () => {
  const { root, type, fetch } = await goTo()
  await type('return-navigation')
  const reads = fetch.mock.calls.length
  const commit = '0123456789abcdef0123456789abcdef01234567'
  await type(`https://github.com/Acme/Return-Navigation/commit/${commit}`)
  const [commits, ...others] = found(root)
  expect(others).toEqual([])
  expect(commits!.kind).toBe('Commits')
  const page = new URL(commits!.pages[0]!, window.location.origin)
  expect(page.pathname).toBe('/commits/detail')
  expect(page.searchParams.get('repository')).toBe(
    'github.com/acme/return-navigation',
  )
  expect(page.searchParams.get('commit')).toBe(commit)

  await type(
    'https://github.com/acme/return-navigation/releases/tag/app%2Fv1.0.0',
  )
  expect(found(root)).toEqual([
    {
      kind: 'Releases',
      pages: ['/releases/acme/return-navigation/app%2Fv1.0.0?host=github.com'],
    },
  ])
  await type('https://github.com/acme/return-navigation')
  expect(found(root)).toEqual([
    { kind: 'Repositories', pages: ['/repositories/acme/return-navigation'] },
  ])
  await type(`https://gitlab.com/acme/return-navigation/commit/${commit}`)
  expect(found(root)).toEqual([])
  expect(fetch.mock.calls).toHaveLength(reads)
})

test('leads from a repository and a version to that release, also an older one', async () => {
  const { root, type } = await goTo()
  await type('return-navigation 0.9.1')
  expect(found(root)).toEqual([
    {
      kind: 'Releases',
      pages: ['/releases/acme/return-navigation/0.9.1?host=github.com'],
    },
  ])
  await type('no-such-repository 0.9.1')
  expect(found(root)).toEqual([])
})

test('escapes stored names in the suggestions', async () => {
  const { root, type } = await goTo()
  await type('onerror')
  expect(root.querySelector('.list img')).toBeNull()
  expect(root.querySelector('.list')!.textContent).toContain('<img')
})
