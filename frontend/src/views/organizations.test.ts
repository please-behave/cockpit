import { afterEach, expect, test, vi } from 'vitest'
import {
  organizationOverviews,
  respond,
} from '../../../tools/preview/fixtures.mjs'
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

async function open(preview: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (target: string) => {
      const url = new URL(target, location.origin)
      url.searchParams.set('preview', preview)
      const result = respond(`${url.pathname}${url.search}`)!
      return Response.json(result.body, { status: result.status })
    }),
  )
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', '/start')
  window.history.pushState(null, '', '/policies')
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  return app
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
  expect(rows.map((row) => text(row.querySelector('td:last-child')!))).toEqual(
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
