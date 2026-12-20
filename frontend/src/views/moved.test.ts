// @verifies REQ-0081.
import { afterEach, expect, test, vi } from 'vitest'
import { respond } from '../../../tools/preview/fixtures.mjs'
import { CockpitApp } from '../components/app'
import type { DataTable } from '../components/pb-data-table'
import { routeFor } from './router'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function open(path: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (target: string) => {
      const fixture = respond(target)!
      return Response.json(fixture.body, { status: fixture.status })
    }),
  )
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  return app
}

test('lists every former address with a working link, the seven former reports and the two that nothing answers any more', async () => {
  const app = await open('/moved')
  const root = app.shadowRoot!.querySelector('pb-moved')!.shadowRoot!
  await vi.waitFor(() => expect(root.querySelector('#verdict')).not.toBeNull())
  expect(root.querySelector('h1')?.textContent).toBe('Where things moved')
  const table = root.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  const rows = [...table.shadowRoot!.querySelectorAll('tbody tr')]
  expect(rows.length).toBeGreaterThanOrEqual(20)
  const entries = [...root.querySelectorAll('dl > div')]
  expect(entries).toHaveLength(9)
  expect(entries.filter((entry) => !entry.querySelector('a'))).toHaveLength(2)
  expect(
    entries
      .filter((entry) => !entry.querySelector('a'))
      .map((entry) => entry.id),
  ).toEqual([
    'report-rule-numbers-of-a-repository',
    'report-local-checks-by-policy',
  ])
  const successors = [
    ...rows.map((row) => row.querySelector('a')),
    ...entries.map((entry) => entry.querySelector('a')),
  ].filter((link) => link !== null)
  expect(successors).toHaveLength(rows.length + 7)
  for (const link of successors) {
    const { pathname } = new URL(link.href)
    expect(routeFor(pathname).view, pathname).not.toBe('not-found')
  }
})

test('is linked from the footer', async () => {
  const app = await open('/glossary')
  const shell = app.shadowRoot!.querySelector('pb-app-shell')!
  await vi.waitFor(() =>
    expect(
      [...shell.shadowRoot!.querySelectorAll('footer a')].map(
        (link) => new URL((link as HTMLAnchorElement).href).pathname,
      ),
    ).toContain('/moved'),
  )
})
