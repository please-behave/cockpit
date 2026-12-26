// @verifies REQ-0093, REQ-0094, REQ-0065.
import { afterEach, expect, test, vi } from 'vitest'
import { respond, reviewTargets } from '../../../tools/preview/fixtures.mjs'
import type { RepositoryOverview, RepositoryOverviewEntry } from '../api/client'
import type { DataTable } from '../components/pb-data-table'
import type { Presets } from '../components/pb-presets'
import type { RelativeTime } from '../components/pb-relative-time'
import type { Tooltip } from '../components/pb-tooltip'
import { withDetails } from '../overview-details'
import { type AsideKind, setAside, stateCounts } from '../repository-state'
import { withoutScope } from '../scope'
import { RepositoriesView } from './repositories'

const overviewPath = '/v1/repositories/overview'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

const overviewOf = (query: string) =>
  (respond(`${overviewPath}?${query}`)!.body as RepositoryOverview).repositories
const plain = overviewOf('include_archived=true')
const everything = overviewOf(
  'include_archived=true&include_deleted=true&include_unverified=true',
)
const ofKind = (kind: AsideKind) =>
  everything.filter((entry) => setAside(entry) === kind)

const text = (element: Element) =>
  element.textContent!.replace(/\s+/gu, ' ').trim()

/** Mounts the list of an address against a ledger that answers as the fixtures do. */
async function mounted(address: string) {
  const { search } = new URL(address, location.origin)
  const fetch = vi.fn(async (target: string) => {
    const { status, body } = respond(target)!
    return Response.json(body, { status })
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', `/repositories${search}`)
  const view = new RepositoriesView()
  view.search = withoutScope(search)
  document.body.append(view)
  const root = view.shadowRoot!
  const settled = () =>
    vi.waitFor(() => {
      expect(root.querySelector('pb-filter-bar')).toBeTruthy()
      expect(text(root as unknown as Element)).not.toContain('Loading…')
    })
  await settled()
  const rows = () => [
    ...(root
      .querySelector<DataTable>('pb-data-table')
      ?.shadowRoot?.querySelectorAll<HTMLTableRowElement>('tbody tr') ?? []),
  ]
  const presets = () => root.querySelector<Presets>('pb-presets')!.items
  const overviewReads = () =>
    fetch.mock.calls
      .map(([target]) => target)
      .filter((target) => target.startsWith(overviewPath))
  return { view, root, settled, rows, presets, overviewReads }
}

const nameOf = (row: HTMLTableRowElement) =>
  row.querySelector('th pb-tooltip')!.getAttribute('description') ??
  row.querySelector<Tooltip>('th pb-tooltip')!.description

test('neither asks for nor counts deleted and unverified repositories by default', async () => {
  const { rows, presets, overviewReads } = await mounted('/repositories?mine=0')
  expect(overviewReads()).toEqual([`${overviewPath}?include_archived=true`])
  expect(rows()).toHaveLength(
    plain.filter((entry) => setAside(entry) === undefined).length,
  )
  for (const label of ['Deleted', 'Unverified']) {
    const preset = presets().find((item) => item.label === label)!
    expect(preset.count).toBeUndefined()
    expect(preset.current).toBe(false)
  }
})

test.each([
  ['deleted', 'Deleted', 'include_deleted'],
  ['unverified', 'Unverified', 'include_unverified'],
] as const)(
  'the preset for %s asks the ledger for them, lists exactly them and leaves every other count alone',
  async (kind, label, parameter) => {
    const { view, root, settled, rows, presets, overviewReads } = await mounted(
      '/repositories?mine=0',
    )
    const before = presets()
    const { href } = before.find((item) => item.label === label)!
    view.search = withoutScope(new URL(href, location.origin).search)
    await view.updateComplete
    // Before the ledger has answered, the list claims neither a number nor that there is none.
    expect(root.querySelector('pb-empty-state')).toBeNull()
    expect(
      presets().find((item) => item.label === label)!.count,
    ).toBeUndefined()
    await settled()
    expect(overviewReads().at(-1)).toBe(
      `${overviewPath}?include_archived=true&${parameter}=true`,
    )
    const listed = ofKind(kind)
    expect(listed).not.toHaveLength(0)
    expect(rows().map(nameOf).toSorted()).toEqual(
      listed.map(({ repository }) => repository).toSorted(),
    )
    expect(
      presets()
        .filter((item) => item.current)
        .map((item) => [item.label, item.count]),
    ).toEqual([[label, listed.length]])
    const others = (items: typeof before) =>
      items
        .filter((item) => item.label !== label)
        .map((item) => [item.label, item.count])
    expect(others(presets())).toEqual(others(before))
    expect(text(root.querySelector('p.muted')!)).toBe(
      `${label} repositories are left out of every count. Only administrators of their organization see them.`,
    )
    for (const row of rows()) {
      expect(row.querySelector('pb-badge')!.textContent).toBe(label)
      expect(row.cells[1]!.querySelector('pb-status-pill')).toBeNull()
    }
  },
)

test('names since when a repository is deleted and explains Unverified on demand', async () => {
  const { rows } = await mounted(reviewTargets.repositoriesDeleted)
  const since = rows().map(
    (row) =>
      row.cells[2]!.querySelector<RelativeTime>('pb-relative-time')!.value,
  )
  expect(since.toSorted()).toEqual(
    ofKind('deleted')
      .map((entry) => entry.deleted_at)
      .toSorted(),
  )
  document.body.replaceChildren()
  const unverified = await mounted(reviewTargets.repositoriesUnverified)
  expect(
    unverified.rows()[0]!.cells[1]!.querySelector<Tooltip>('pb-tooltip')!
      .description,
  ).toBe(
    'No collector has found a repository of this name. The reports may name a wrong repository or one that is not synchronized yet.',
  )
})

test('a deleted repository links to its page with the host, as only this list holds it', async () => {
  const { rows } = await mounted(reviewTargets.repositoriesDeleted)
  const [kept] = ofKind('deleted').filter(
    (entry) => entry.repository_id === undefined,
  )
  const row = rows().find((candidate) => nameOf(candidate) === kept!.repository)
  const link = new URL(row!.querySelector<HTMLAnchorElement>('th a')!.href)
  expect(link.searchParams.get('host')).toBe('github.com')
})

test.each([
  reviewTargets.repositoriesReusedName,
  `${reviewTargets.repositoriesReusedName}&view=delivery`,
])(
  'keeps a deleted repository apart from the one that has its name now in %s',
  async (address) => {
    const reused = ofKind('deleted').find((entry) => entry.repository_id)!
    const { rows } = await mounted(address)
    const same = rows().filter((row) => nameOf(row) === reused.repository)
    expect(same).toHaveLength(2)
    const [holder, former] = same as [HTMLTableRowElement, HTMLTableRowElement]
    expect(holder.querySelector('th a')).not.toBeNull()
    expect(holder.querySelector('pb-badge')).toBeNull()
    expect(former.querySelector('a')).toBeNull()
    expect(former.querySelector('pb-badge')!.textContent).toBe('Deleted')
    expect(text(former)).toContain('The name belongs to another repository now')
    expect(text(former)).not.toContain(reused.repository_id)
  },
)

test('says why none of them is among the repositories of the viewer', async () => {
  const { root } = await mounted('/repositories?mine=1&deleted=true')
  const empty = root.querySelector('pb-empty-state')!
  expect(empty.getAttribute('message')).toBe(
    'The code host states no access to deleted repositories, so none counts as yours.',
  )
  const requested = vi.fn()
  root.host.addEventListener('scope-change', requested)
  empty.querySelector('button')!.click()
  expect(requested.mock.calls[0]![0].detail).toMatchObject({
    scope: { mine: false },
    history: 'push',
  })
})

test('shows the error state of a ledger that rejects the parameter', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({ code: 'invalid_query' }, { status: 400 }),
    ),
  )
  const view = new RepositoriesView()
  view.search = '?deleted=true'
  document.body.append(view)
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('pb-error-state')).toBeTruthy(),
  )
  expect(view.shadowRoot!.querySelector('pb-data-table')).toBeNull()
})

test('gives a deleted or unverified repository no state, whatever was last recorded', () => {
  expect(stateCounts(everything)).toEqual(stateCounts(plain))
})

test('gives a deleted repository no details of the one that has its name now', () => {
  const former = ofKind('deleted').find((entry) => entry.repository_id)!
  const holder = plain.find(
    ({ repository }) => repository === former.repository,
  )!
  const change = { policy_changes: [] } as Partial<RepositoryOverviewEntry>
  const [first, second] = withDetails([holder, former], {
    kind: 'loaded',
    value: [{ ...holder, ...change }],
  })
  expect(first!.policy_changes).toEqual([])
  expect(second!.policy_changes).toBeUndefined()
})
