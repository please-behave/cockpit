// @verifies REQ-0039.
import { afterEach, expect, test, vi } from 'vitest'
import { fixtureTargets, respond } from '../../../tools/preview/fixtures.mjs'
import type { RepositoryOverview } from '../api/client'
import type { DataTable } from '../components/pb-data-table'
import type { StatusPill } from '../components/pb-status-pill'
import { RepositoriesView } from './repositories'
import { releasePath, repositoryPath } from './router'

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

test('lists all overview entries in name order and sorts within the same data', async () => {
  const overview = respond(fixtureTargets.repositoryOverview)!
    .body as RepositoryOverview
  const fetch = vi.fn(async () => Response.json(overview))
  vi.stubGlobal('fetch', fetch)
  const view = new RepositoriesView()
  document.body.append(view)
  const table = () =>
    view.shadowRoot!.querySelector<DataTable>('pb-data-table')!
  await vi.waitFor(() =>
    expect(table()?.shadowRoot?.querySelector('tbody tr')).toBeTruthy(),
  )
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    '/v1/repositories/overview',
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  )

  const root = table().shadowRoot!
  const rows = () => [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')]
  const names = () =>
    rows().map((row) => row.querySelector('th a')!.textContent!)
  const statuses = () =>
    rows().map((row) => row.querySelector<StatusPill>('pb-status-pill')!.status)
  const initialNames = names()
  expect(initialNames).toEqual(
    initialNames.toSorted((a, b) => a.localeCompare(b)),
  )
  expect(rows()).toHaveLength(overview.repositories.length)
  for (const entry of overview.repositories) {
    const row = rows().find(
      (row) =>
        row.querySelector('th a')?.getAttribute('aria-label') ===
        entry.repository,
    )!
    expect(row.querySelector('th a')?.getAttribute('href')).toBe(
      repositoryPath(entry.repository),
    )
    expect(row.querySelector('.repository-prefix')).toBeNull()
    if (entry.latest_release) {
      expect(row.cells[2]!.querySelector('a')?.getAttribute('href')).toBe(
        releasePath(entry.repository, entry.latest_release.version),
      )
    } else {
      expect(row.cells[2]!.textContent).toBe('—')
    }
    expect(row.cells[3]!.textContent?.trim()).toBe(
      entry.latest_deployment?.name ?? '—',
    )
  }

  const buttons = [...root.querySelectorAll<HTMLButtonElement>('thead button')]
  expect(buttons.map((button) => button.textContent?.trim())).toEqual([
    'Repository',
    'Status',
    'Latest release',
    'Latest deployment',
  ])
  expect(
    root.querySelector('[aria-sort="ascending"]')?.textContent?.trim(),
  ).toBe('Repository')
  buttons[0]!.click()
  await table().updateComplete
  expect(names()).toEqual(initialNames.toReversed())
  buttons[1]!.click()
  await table().updateComplete
  expect(root.querySelectorAll('[aria-sort]')).toHaveLength(1)
  expect(buttons[1]!.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
  expect([...new Set(statuses())]).toEqual(['FAIL', 'WARN', 'NOT_RUN', 'PASS'])

  for (const [index, fact] of [
    [2, 'latest_release'],
    [3, 'latest_deployment'],
  ] as const) {
    buttons[index]!.click()
    await table().updateComplete
    const received = rows().map((row) => {
      const repository = row.querySelector('th a')?.getAttribute('aria-label')
      const entry = overview.repositories.find(
        (entry) => entry.repository === repository,
      )!
      const date = entry[fact]?.received_at
      return date ? Date.parse(date) : Number.MIN_SAFE_INTEGER
    })
    expect(received).toEqual(received.toSorted((a, b) => a - b))
  }
  expect(fetch).toHaveBeenCalledTimes(1)
})

test.each([
  ['dashboard-empty', 'pb-empty-state', 'No repositories'],
  ['repositories-error', 'pb-error-state', 'Ledger unavailable'],
])('renders the %s overview state', async (preview, selector, heading) => {
  const fixture = respond(
    `${fixtureTargets.repositoryOverview}?preview=${preview}`,
  )!
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(fixture.body, { status: fixture.status })),
  )
  const view = new RepositoriesView()
  document.body.append(view)
  await vi.waitFor(() =>
    expect(
      view.shadowRoot?.querySelector(selector)?.getAttribute('heading'),
    ).toBe(heading),
  )
})
