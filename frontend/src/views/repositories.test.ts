// @verifies REQ-0039 and REQ-0036.
import { afterEach, expect, test, vi } from 'vitest'
import {
  fixtureTargets,
  reportOwner,
  respond,
  reviewTargets,
} from '../../../tools/preview/fixtures.mjs'
import type {
  PolicySummary,
  RepositoryOverview,
  RepositoryOverviewEntry,
} from '../api/client'
import type { DataTable } from '../components/pb-data-table'
import type { CalendarDate } from '../components/pb-date'
import type { FilterChange } from '../components/filter-state'
import type { FilterBar } from '../components/pb-filter-bar'
import type { OptionGroup } from '../components/pb-option-group'
import type { RelativeTime } from '../components/pb-relative-time'
import { ownerName } from '../components/pb-short-name'
import type { Presets } from '../components/pb-presets'
import type { StatusPill } from '../components/pb-status-pill'
import {
  repositoryState,
  repositoryStateLabels,
  repositoryStates,
  stateCounts,
  unmetSentence,
} from '../repository-state'
import { classValue, withoutScope } from '../scope'
import { now } from '../../../tools/preview/clock.mjs'
import { comingUp } from '../coming-up'
import { hasWaiver } from '../repository-health'
import { nothingRequired } from '../unmet-sets'
import { unmetItems } from './overview-unmet'
import { RepositoriesView } from './repositories'
import type { ScopeSwitch } from '../components/pb-scope-switch'
import { replacedListParameters, repositoryPath, Router } from './router'
import { releasePath, runPath } from './evidence-address'
import { fullDateIn } from '../../../tools/preview/fixture-days.mjs'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

const fullOverview = () =>
  respond(`${fixtureTargets.repositoryOverview}?include_archived=true`)!
    .body as RepositoryOverview

/** Mounts the list with the given query and follows the address changes the list asks for. */
async function mounted(
  search = '',
  changes: Record<string, Partial<RepositoryOverviewEntry>> = {},
) {
  const full = fullOverview()
  const overview = {
    ...full,
    repositories: full.repositories.map((entry) => ({
      ...entry,
      ...changes[entry.repository],
    })),
  }
  const fetch = vi.fn(async (target: string) =>
    Response.json(
      target.startsWith('/v1/policy-bindings/summary')
        ? respond(target)!.body
        : overview,
    ),
  )
  vi.stubGlobal('fetch', fetch)
  const view = new RepositoriesView()
  view.search = search
  const requested: FilterChange[] = []
  view.addEventListener('filter-change', (event) => {
    const change = (event as CustomEvent<FilterChange>).detail
    requested.push(change)
    view.search = change.search
  })
  document.body.append(view)
  const table = () =>
    view.shadowRoot!.querySelector<DataTable>('pb-data-table')!
  await vi.waitFor(() =>
    expect(table()?.shadowRoot?.querySelector('tbody tr')).toBeTruthy(),
  )
  const settled = async () => {
    await view.updateComplete
    await table().updateComplete
  }
  const rows = () => [
    ...table().shadowRoot!.querySelectorAll<HTMLTableRowElement>('tbody tr'),
  ]
  const names = () =>
    rows().map((row) => row.querySelector('th a')!.getAttribute('aria-label')!)
  const headers = () => [
    ...table().shadowRoot!.querySelectorAll<HTMLButtonElement>('thead button'),
  ]
  const entryOf = (row: HTMLTableRowElement) =>
    overview.repositories.find(
      ({ repository }) =>
        repository === row.querySelector('th a')!.getAttribute('aria-label'),
    )!
  return {
    view,
    fetch,
    table,
    settled,
    rows,
    names,
    headers,
    entryOf,
    changes: requested,
    overview,
  }
}

const text = (element: Element) =>
  element.textContent!.replace(/\s+/gu, ' ').trim()

// @verifies REQ-0039, REQ-0065.
test('shows the state view by state, the longest first, then name, with reason, latest CI run and monitoring', async () => {
  const { fetch, table, rows, headers, entryOf, overview } = await mounted()
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    '/v1/repositories/overview?include_archived=true',
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  )
  expect(table().name).toBe('repositories')
  expect(headers().map(text)).toEqual([
    'Repository',
    'State',
    'Reason',
    'Latest CI run',
    'Monitoring',
  ])
  expect(
    table()
      .shadowRoot!.querySelector('[aria-sort="ascending"]')
      ?.textContent?.trim(),
  ).toBe('State')
  expect(rows()).toHaveLength(
    overview.repositories.filter(({ archived }) => !archived).length,
  )
  const ranks = rows().map((row) => {
    const state = repositoryState(entryOf(row))!
    return repositoryStates.indexOf(state.state)
  })
  expect(ranks).toEqual(ranks.toSorted((a, b) => a - b))
  for (const state of repositoryStates) {
    const inState = rows()
      .map(entryOf)
      .filter((entry) => repositoryState(entry)!.state === state)
      .map((entry) => ({
        name: entry.repository.slice(entry.repository.indexOf('/') + 1),
        since: repositoryState(entry)!.since,
      }))
    const since = inState.flatMap((entry) => entry.since ?? [])
    expect(since).toEqual(
      since.toSorted((a, b) => Date.parse(a) - Date.parse(b)),
    )
    expect(inState.slice(0, since.length).every((entry) => entry.since)).toBe(
      true,
    )
    const undated = inState.slice(since.length).map(({ name }) => name)
    expect(undated).toEqual(undated.toSorted((a, b) => a.localeCompare(b)))
  }
  for (const row of rows()) {
    const entry = entryOf(row)
    const state = repositoryState(entry)!
    expect(row.querySelector('th a')?.getAttribute('href')).toBe(
      repositoryPath(entry.repository),
    )
    expect(row.querySelector<StatusPill>('pb-status-pill')!.status).toBe(
      repositoryStateLabels[state.state],
    )
    const reason = text(row.cells[2]!).replaceAll('\u00a0', ' ')
    const sentence =
      state.reason === 'requirement' ? unmetSentence(entry) : state.sentence
    expect(reason.startsWith(sentence?.replaceAll('\u00a0', ' ') ?? '')).toBe(
      true,
    )
    expect(Boolean(state.sentence)).toBe(state.state !== 'in-order')
    expect(
      row.cells[2]!.querySelector<RelativeTime>('pb-relative-time')?.value,
    ).toBe(
      state.state === 'in-order'
        ? (entry.pending_since ?? undefined)
        : state.since,
    )
    const cell = row.cells[3]!
    const check = entry.latest_check
    expect(
      check
        ? [
            cell.querySelector('a')!.getAttribute('href'),
            text(cell.querySelector('code')!),
            cell.querySelector<StatusPill>('pb-status-pill')!.status,
            cell.querySelector<RelativeTime>('pb-relative-time')!.value,
          ]
        : text(cell),
    ).toEqual(
      check
        ? [
            runPath(check.id),
            check.commit.slice(0, 7),
            check.overall,
            check.received_at,
          ]
        : 'none yet',
    )
    expect(text(row.cells[4]!)).toBe(
      { full: '', lenient: 'Lenient', ignored: 'Ignored' }[entry.monitoring],
    )
    expect(row.textContent).not.toContain('—')
  }
  const unmet = rows().filter(
    (row) => repositoryState(entryOf(row))!.reason === 'requirement',
  )
  expect(
    unmet.filter((row) => row.cells[2]!.querySelector('pb-relative-time'))
      .length,
  ).toBeGreaterThanOrEqual(2)
  expect(
    unmet.some((row) => !row.cells[2]!.querySelector('pb-relative-time')),
  ).toBe(true)
})

// @verifies REQ-0039, REQ-0065. Lenient is no state: only Ignored is Exempt, and Exempt comes last.
test('lists a lenient repository with an unchecked head as In order and Exempt only for Ignored', async () => {
  const { rows, entryOf } = await mounted()
  const stateOf = (name: string) => {
    const row = rows().find(
      (candidate) =>
        candidate.querySelector('th a')!.getAttribute('aria-label') ===
        `github.com/acme/${name}`,
    )!
    return {
      state: row.querySelector<StatusPill>('pb-status-pill')!.status,
      entry: entryOf(row),
    }
  }
  expect(stateOf('lenient-unchecked').state).toBe('In order')
  expect(stateOf('lenient-unchecked').entry.monitoring).toBe('lenient')
  expect(stateOf('lenient-failed').state).toBe('To fix')
  expect(stateOf('policy-lenient').state).toBe('To fix')
  expect(stateOf('policy-ignored').state).toBe('Exempt')
  const exempt = rows().filter(
    (row) =>
      row.querySelector<StatusPill>('pb-status-pill')!.status === 'Exempt',
  )
  expect(exempt.length).toBeGreaterThan(0)
  expect(exempt.every((row) => entryOf(row).monitoring === 'ignored')).toBe(
    true,
  )
  expect(rows().slice(-exempt.length)).toEqual(exempt)
})

/** The reason cell of a repository, with its calendar dates written out. */
async function reasonOf(name: string, search = '', change = {}) {
  const { rows } = await mounted(search, {
    [`github.com/acme/${name}`]: change,
  })
  const row = rows().find(
    (candidate) =>
      candidate.querySelector('th a')!.getAttribute('aria-label') ===
      `github.com/acme/${name}`,
  )!
  const cell = row.cells[2]!
  const dates = [...cell.querySelectorAll<CalendarDate>('pb-date')]
  await Promise.all(dates.map((date) => date.updateComplete))
  for (const date of dates) {
    date.replaceWith(date.shadowRoot!.querySelector('time')!.textContent)
  }
  return {
    muted: cell.querySelector('.muted') !== null,
    hint: cell.querySelector('.hint') !== null,
    text: text(cell).replace(/\s/gu, ' '),
    cell,
  }
}

const plainDate = (days: number) => fullDateIn(days).replaceAll('\u00a0', ' ')

// @verifies REQ-0039. A waiver that ends later than 30 days is muted text, the one that ends first leads.
test('states a waiver of an In order row in muted text', async () => {
  const { muted, hint, text: reason } = await reasonOf('policy-waived')
  expect(muted).toBe(true)
  expect(hint).toBe(false)
  expect(reason).toBe(`Waived: licensing until ${plainDate(46)} and 1 more`)
})

// @verifies REQ-0039. A waiver that ends within 30 days of a repository that is not ready is a hint.
test('shows a waiver that ends soon for a repository that is not ready as a hint', async () => {
  const { muted, hint, text: reason } = await reasonOf('policy-waiver-soon')
  expect(hint).toBe(true)
  expect(muted).toBe(false)
  expect(reason).toBe(
    `Waiver expires ${plainDate(20)}: security not passed in full`,
  )
})

// @verifies REQ-0039. A ready repository needs no hint.
test('keeps a waiver that ends soon for a ready repository muted', async () => {
  const { muted, hint, text: reason } = await reasonOf('policy-waiver-ready')
  expect(hint).toBe(false)
  expect(muted).toBe(true)
  expect(reason).toBe(`Waived: security until ${plainDate(15)}`)
})

// @verifies REQ-0039.
test('says since when the latest commit of an In order row waits for a CI run', async () => {
  const { muted, text: reason, cell } = await reasonOf('pending')
  expect(muted).toBe(true)
  expect(reason).toBe('Latest commit waits for a CI run · since')
  expect(cell.querySelector<RelativeTime>('pb-relative-time')!.value).toBe(
    fullOverview().repositories.find(({ repository }) =>
      repository.endsWith('acme/pending'),
    )!.pending_since,
  )
})

const waiver = (id: string, days: number) => ({
  set: { source: 's', path: `sets/${id}`, id },
  outcome: 'waived' as const,
  reason: `Reason of ${id}`,
  expires: new Date(now + days * 86_400_000).toISOString().slice(0, 10),
})

// @verifies REQ-0039.
test('lists under Waived every waiver with its end and reason, also of a repository to fix', async () => {
  const outdated = {
    set: { source: 's', path: 'sets/release', id: 'release' },
    outcome: 'outdated' as const,
  }
  const [later, soon] = [waiver('privacy', 60), waiver('security', 20)]
  const { text: reason, hint } = await reasonOf(
    'policy-outdated',
    '?waived=yes',
    {
      policy: { outcome: 'outdated', reasons: [outdated, later, soon] },
      policy_next: {
        date: soon.expires,
        outcome: 'outdated',
        reasons: [outdated, { set: soon.set, outcome: 'missing' }, later],
      },
    },
  )
  expect(reason).toBe(
    `security until ${plainDate(20)}: Reason of security. Not ready: not adopted.privacy until ${plainDate(60)}: Reason of privacy.`,
  )
  expect(hint).toBe(true)
})

// @verifies REQ-0039.
test('says under Waived when a repository is ready for the end, and marks an end beyond 30 days with no hint', async () => {
  const ready = await reasonOf('policy-waiver-ready', '?waived=yes')
  expect(ready.text).toMatch(/ Ready\.$/u)
  const later = await reasonOf('policy-waived', '?waived=yes')
  expect(later.text).toContain('Not ready: version too old.')
  expect(later.hint).toBe(false)
})

// @verifies REQ-0039.
test('names the organization of a repository only while the scope holds several', async () => {
  const several = await mounted()
  const owners = () =>
    several.rows().map((row) => row.querySelector('.repository-owner'))
  expect(owners().every(Boolean)).toBe(true)
  window.history.replaceState(null, '', '/repositories?org=acme')
  several.view.requestUpdate()
  await several.settled()
  expect(owners().some(Boolean)).toBe(false)
})

// @verifies REQ-0039.
test('shows the delivery view, newest release first, with none yet for a missing value', async () => {
  const { table, rows, headers, entryOf } = await mounted('?view=delivery')
  expect(table().name).toBe('repositories-delivery')
  // A version and its age keep the room to stand beside each other on a narrow screen.
  expect(
    table()
      .columns.filter(({ holds }) => holds === 'stamp')
      .map(({ label }) => label),
  ).toEqual(['Latest release', 'Latest deployment'])
  expect(headers().map(text)).toEqual([
    'Repository',
    'Latest release',
    'Latest deployment',
    'State',
  ])
  expect(
    table()
      .shadowRoot!.querySelector('[aria-sort="descending"]')
      ?.textContent?.trim(),
  ).toBe('Latest release')
  const released = rows().map((row) => {
    const release = entryOf(row).latest_release
    return release ? Date.parse(release.received_at) : Number.MIN_SAFE_INTEGER
  })
  expect(released).toEqual(released.toSorted((a, b) => b - a))
  expect(rows().some((row) => !entryOf(row).latest_release)).toBe(true)
  for (const row of rows()) {
    const entry = entryOf(row)
    const release = row.cells[1]!
    expect(
      entry.latest_release
        ? release.querySelector('a')?.getAttribute('href')
        : text(release),
    ).toBe(
      entry.latest_release
        ? releasePath(entry.repository, entry.latest_release.version)
        : 'none yet',
    )
    expect(
      text(row.cells[2]!.querySelector('.stamp-value') ?? row.cells[2]!),
    ).toBe(entry.latest_deployment?.name ?? 'none yet')
    expect(row.querySelector<StatusPill>('pb-status-pill')!.status).toBe(
      repositoryStateLabels[repositoryState(entry)!.state],
    )
    expect(row.textContent).not.toContain('—')
  }
})

// @verifies REQ-0039, REQ-0018.
test('takes the order from the address and writes a chosen order in place', async () => {
  const { rows, headers, entryOf, changes, settled, table, view } =
    await mounted('?view=delivery&sort=release&dir=asc&s=to-fix')
  const released = () =>
    rows().map((row) => {
      const release = entryOf(row).latest_release
      return release ? Date.parse(release.received_at) : Number.MIN_SAFE_INTEGER
    })
  expect(released()).toEqual(released().toSorted((a, b) => a - b))
  expect(
    rows().every((row) => repositoryState(entryOf(row))!.state === 'to-fix'),
  ).toBe(true)
  const sorted = () =>
    [...table().shadowRoot!.querySelectorAll('[aria-sort]')].map((header) => [
      text(header),
      header.getAttribute('aria-sort'),
    ])
  expect(sorted()).toEqual([['Latest release', 'ascending']])

  headers()[1]!.click()
  await settled()
  expect(changes.at(-1)).toEqual({
    search: '?view=delivery&sort=release&dir=desc&s=to-fix',
    history: 'replace',
  })
  expect(released()).toEqual(released().toSorted((a, b) => b - a))
  expect(sorted()).toEqual([['Latest release', 'descending']])

  headers()[0]!.click()
  await settled()
  expect(new URLSearchParams(view.search).get('sort')).toBe('name')
  expect(new URLSearchParams(view.search).get('dir')).toBe('asc')
  expect(changes.at(-1)?.history).toBe('replace')
  const names = rows().map((row) => {
    const name = row.querySelector('th a')!.getAttribute('aria-label')!
    return name.slice(name.indexOf('/') + 1)
  })
  expect(names).toEqual(names.toSorted((a, b) => a.localeCompare(b)))
})

// @verifies REQ-0039, REQ-0018.
test.each([
  '?sort=release&dir=asc',
  '?sort=bogus&dir=desc',
  '?sort=name&dir=sideways',
  '?view=unknown&sort=reason&dir=sideways',
])('keeps the default order of the view for %s', async (search) => {
  const { table, rows, entryOf } = await mounted(search)
  expect(table().name).toBe('repositories')
  expect(
    table().shadowRoot!.querySelector('[aria-sort]')?.textContent?.trim(),
  ).toBe('State')
  const ranks = rows().map((row) =>
    repositoryStates.indexOf(repositoryState(entryOf(row))!.state),
  )
  expect(ranks).toEqual(ranks.toSorted((a, b) => a - b))
})

// @verifies REQ-0039.
test('switches the view and keeps the presets, filters and search', async () => {
  const { view, changes, settled, table } = await mounted(
    '?s=to-fix&mon=full&q=policy&sort=reason&dir=desc',
  )
  const group = () =>
    view.shadowRoot!.querySelector<OptionGroup>('pb-option-group')!
  await group().updateComplete
  const buttons = () => [
    ...group().shadowRoot!.querySelectorAll<HTMLButtonElement>('button'),
  ]
  expect(
    buttons().map((button) => [
      text(button),
      button.getAttribute('aria-pressed'),
    ]),
  ).toEqual([
    ['State', 'true'],
    ['Delivery', 'false'],
  ])
  buttons()[1]!.click()
  await settled()
  expect(changes.at(-1)).toEqual({
    search: '?s=to-fix&mon=full&q=policy&view=delivery',
    history: 'push',
  })
  expect(table().name).toBe('repositories-delivery')
  await group().updateComplete
  expect(buttons()[1]!.getAttribute('aria-pressed')).toBe('true')
  buttons()[0]!.click()
  await settled()
  expect(changes.at(-1)?.search).toBe('?s=to-fix&mon=full&q=policy')
  expect(table().name).toBe('repositories')
})

// @verifies REQ-0039.
test('lists exactly the archived repositories under the archived preset and counts them nowhere else', async () => {
  const { view, names, overview, settled } = await mounted()
  const presets = view.shadowRoot!.querySelector<Presets>('pb-presets')!
  await presets.updateComplete
  const archived = overview.repositories
    .filter((entry) => entry.archived)
    .map(({ repository }) => repository)
  expect(archived).not.toHaveLength(0)
  const item = presets.items.find(({ label }) => label === 'Archived')!
  expect(item.count).toBe(archived.length)
  const all = presets.items.find(({ label }) => label === 'All')!
  expect(all.count).toBe(overview.repositories.length - archived.length)
  view.search = new URL(item.href, location.origin).search
  await settled()
  expect(names().toSorted()).toEqual(archived.toSorted())
  expect(text(view.shadowRoot!.querySelector('p')!)).toBe(
    'Archived repositories are left out of every count.',
  )
  await presets.updateComplete
  expect(
    presets.items.filter(({ current }) => current).map(({ label }) => label),
  ).toEqual(['Archived'])
  const toFix = presets.items.find(({ label }) => label === 'To fix')!
  expect(
    new URL(toFix.href, location.origin).searchParams.has('archived'),
  ).toBe(false)
  for (const row of view
    .shadowRoot!.querySelector<DataTable>('pb-data-table')!
    .shadowRoot!.querySelectorAll('tbody tr')) {
    expect(row.querySelector('td:first-of-type pb-status-pill')).toBeNull()
  }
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

async function listed(
  search: string,
  overview = respond(
    `${fixtureTargets.repositoryOverview}?include_archived=true`,
  )!.body as RepositoryOverview,
) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (target: string) =>
      Response.json(
        target.startsWith('/v1/policy-bindings/summary')
          ? respond(target)!.body
          : overview,
      ),
    ),
  )
  window.history.replaceState(null, '', `/repositories${search}`)
  const view = new RepositoriesView()
  view.search = withoutScope(search)
  document.body.append(view)
  await vi.waitFor(() =>
    expect(view.shadowRoot?.querySelector('pb-filter-bar')).toBeTruthy(),
  )
  const names = () =>
    [
      ...(view.shadowRoot
        ?.querySelector('pb-data-table')
        ?.shadowRoot?.querySelectorAll('tbody th a') ?? []),
    ].map((link) => link.getAttribute('aria-label')!)
  return { view, names, overview }
}

// @verifies REQ-0019, REQ-0039.
test.each(repositoryStates)(
  'the overview number of %s opens a list with exactly that count',
  async (state) => {
    const { names, overview } = await listed(`?s=${state}&mine=0`)
    const unarchived = overview.repositories.filter(({ archived }) => !archived)
    await vi.waitFor(() =>
      expect(names()).toHaveLength(stateCounts(unarchived)[state]),
    )
  },
)

// @verifies REQ-0019, REQ-0039.
test('due and ready list exactly the repositories each Coming up count names, with the change as the reason', async () => {
  const overview = respond(
    `${fixtureTargets.repositoryOverview}?preview=coming-up&include_archived=true`,
  )!.body as RepositoryOverview
  const dates = comingUp(
    overview.repositories.filter(({ archived }) => !archived),
    new Date(),
  )
  expect(dates.length).toBeGreaterThan(5)
  expect(dates.some((day) => day.requirementStarts && day.waiverEnds)).toBe(
    true,
  )
  for (const day of dates) {
    for (const [ready, count] of [
      ['no', day.notReady],
      ['yes', day.ready],
    ] as const) {
      const { view, names } = await listed(
        `?due=${day.date}&ready=${ready}&mine=0`,
        overview,
      )
      if (count === 0) {
        await vi.waitFor(() =>
          expect(
            view.shadowRoot!.querySelector('pb-empty-state'),
          ).not.toBeNull(),
        )
      } else {
        await vi.waitFor(() => expect(names()).toHaveLength(count))
        const table = view.shadowRoot!.querySelector('pb-data-table')!
        const reason = table.shadowRoot!.querySelector(
          'tbody tr td:nth-of-type(2)',
        )!
        expect(reason.querySelector<CalendarDate>('pb-date')?.value).toBe(
          day.date,
        )
        expect(reason.textContent).toMatch(
          ready === 'yes'
            ? /: ready$/u
            : /: \S+ (not adopted|version too old|not passed in full|no evidence)/u,
        )
      }
      view.remove()
    }
  }
})

/** Mounts the list of a newer ledger; `held` keeps back the read that asks for verdicts. */
async function detailed(search: string, held?: Promise<void>) {
  const target = `${fixtureTargets.repositoryOverview}?preview=overview-details`
  const fetch = vi.fn(async (requested: string) => {
    if (requested.startsWith('/v1/policy-bindings/summary')) {
      return Response.json(respond(requested)!.body)
    }
    const { searchParams } = new URL(requested, 'http://test.invalid')
    if (searchParams.has('verdict')) {
      await held
    }
    return Response.json(respond(`${target}&${searchParams}`)!.body)
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', `/repositories${search}`)
  const view = new RepositoriesView()
  view.search = withoutScope(search)
  document.body.append(view)
  const root = () => view.shadowRoot!
  await vi.waitFor(() =>
    expect(root().querySelector('pb-filter-bar')).toBeTruthy(),
  )
  const cells = () =>
    [
      ...(root()
        .querySelector('pb-data-table')
        ?.shadowRoot?.querySelectorAll<HTMLTableRowElement>('tbody tr') ?? []),
    ].map((row) => [
      row.querySelector('th a')!.getAttribute('aria-label')!,
      ...[...row.cells].slice(1).map(text),
    ])
  const line = () => root().querySelector('#latest-commits')
  const asked = (field: string) =>
    fetch.mock.calls.filter(([url]) => url.includes(`${field}=true`)).length
  return { root, cells, line, asked }
}

// @verifies REQ-0039.
test('the Delivery view states what a release of each latest commit would be once that is read', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const { cells, line, asked, root } = await detailed(
    '?view=delivery&mine=0',
    held,
  )
  await vi.waitFor(() => expect(cells()).not.toHaveLength(0))
  const cellOf = (name: string) =>
    cells().find(
      ([repository]) => repository === `github.com/acme/${name}`,
    )![3]!
  expect(text(line()!)).toBe('Latest commits, if released today: loading…')
  expect(cellOf('policy-failing')).toMatch(/^[0-9a-f]{7}$/u)
  release()
  await vi.waitFor(() => expect(line()!.querySelector('a')).not.toBeNull())
  await vi.waitFor(() =>
    expect(cellOf('policy-failing')).toMatch(/^[0-9a-f]{7} 2 of 3 met$/u),
  )
  expect(asked('verdict')).toBe(1)
  for (const link of line()!.querySelectorAll('a')) {
    const address = new URL(link.href)
    const linked = await detailed(`${address.search}&mine=0`)
    await vi.waitFor(() =>
      expect(`${linked.cells().length}`).toBe(text(link).split(' ')[0]),
    )
  }
  expect(
    root()
      .querySelector('pb-data-table')!
      .shadowRoot!.querySelectorAll('thead th'),
  ).toHaveLength(5)
})

// @verifies REQ-0039.
test('properties=unknown lists the repositories whose properties could not be read', async () => {
  const { cells } = await detailed('?properties=unknown&org=acme&mine=0')
  await vi.waitFor(() =>
    expect(cells().map(([repository]) => repository)).toEqual([
      'github.com/acme/widget',
      'github.com/acme/pending',
    ]),
  )
})

// @verifies REQ-0039.
test('reads no verdicts for the State view', async () => {
  const { cells, line, asked } = await detailed('?mine=0')
  await vi.waitFor(() => expect(cells()).not.toHaveLength(0))
  expect(line()).toBeNull()
  expect(asked('verdict')).toBe(0)
})

// @verifies REQ-0019, REQ-0039.
test('due lists the repositories of a later change that is not their next one', async () => {
  const target = `${fixtureTargets.repositoryOverview}?preview=overview-details`
  const changes = respond(`${target}&policy_changes=true`)!
    .body as RepositoryOverview
  const dates = comingUp(changes.repositories, new Date())
  const day = dates.find(({ starting }) =>
    starting.some(({ set }) => set.id === 'documentation'),
  )!
  const fetch = vi.fn(async (requested: string) =>
    Response.json(
      requested.startsWith('/v1/policy-bindings/summary')
        ? respond(requested)!.body
        : respond(
            `${target}&${new URL(requested, 'http://test.invalid').searchParams}`,
          )!.body,
    ),
  )
  vi.stubGlobal('fetch', fetch)
  const search = `?due=${day.date}&ready=no&mine=0`
  window.history.replaceState(null, '', `/repositories${search}`)
  const view = new RepositoriesView()
  view.search = withoutScope(search)
  document.body.append(view)
  await vi.waitFor(() =>
    expect(
      view
        .shadowRoot!.querySelector('pb-data-table')
        ?.shadowRoot?.querySelectorAll('tbody tr'),
    ).toHaveLength(day.notReady),
  )
  expect(
    fetch.mock.calls.filter(([url]) => url.includes('policy_changes=true')),
  ).toHaveLength(1)
})

/** The names the list shows for a query of the new filter keys, derived from the states. */
function expectedNames(overview: RepositoryOverview, search: string): string[] {
  const params = new URLSearchParams(search)
  const values = (key: string) => params.getAll(key).filter(Boolean)
  const archived = params.has('archived') ? values('archived') : ['false']
  const organization = params.get('org')
  const terms = (params.get('q') ?? '')
    .toLowerCase()
    .split(/\s+/u)
    .filter(Boolean)
  const matches = (selected: string[], value: string | undefined) =>
    selected.length === 0 || selected.includes(value ?? '')
  return overview.repositories
    .filter((entry) => {
      const state = repositoryState(entry)
      return (
        matches(values('s'), state?.state) &&
        matches(values('reason'), state?.reason) &&
        matches(values('mon'), entry.monitoring) &&
        matches(archived, String(entry.archived)) &&
        (organization === null ||
          ownerName(entry.repository) === organization) &&
        terms.every((term) => entry.repository.includes(term))
      )
    })
    .map(({ repository }) => repository)
    .toSorted()
}

// @verifies REQ-0039.
test.each([
  ['health=failed', 's=to-fix'],
  ['health=warning', 's=not-checked&reason=unchecked'],
  ['health=not-run', 's=not-checked&reason=not-synced&reason=no-commit'],
  ['health=exception', 'mon=lenient'],
  ['health=exception&health=failed', 's=to-fix'],
  ['s=exempt&reason=lenient', 'mon=lenient'],
  ['reason=lenient', 'mon=lenient'],
  ['health=passed', 's=in-order'],
  ['status=never_integrated', 'reason=never'],
  ['status=overdue', 'reason=unchecked'],
  ['status=unknown', 'reason=not-synced&reason=no-commit'],
  ['status=current', ''],
  ['status=pending', ''],
  ['policy=violates', 'reason=requirement'],
  ['policy=waived', ''],
  ['policy=meets', ''],
  ['monitoring=lenient&monitoring=ignored', 'mon=lenient&mon=ignored'],
  ['organization=acme', 'org=acme'],
  [
    'health=failed&health=warning&health=not-run',
    's=to-fix&s=not-checked&reason=requirement&reason=ci-failed&reason=ci-error&reason=unchecked&reason=not-synced&reason=no-commit',
  ],
  [
    'q=widget&health=warning&archived=',
    'q=widget&archived=&s=not-checked&reason=unchecked',
  ],
])('replaces the old address ?%s in place', async (old, replaced) => {
  expect(replacedListParameters(`?${old}`)?.toString()).toBe(replaced)
  window.history.replaceState(null, '', `/repositories?${old}`)
  const length = window.history.length
  const navigate = vi.fn()
  new Router(document.body, navigate).connect()
  expect(window.location.search).toBe(replaced ? `?${replaced}` : '')
  expect(window.history.length).toBe(length)
  expect(navigate.mock.calls.map(([path]) => path)).toContain(
    `/repositories${window.location.search}`,
  )
  const { names, overview } = await listed(window.location.search)
  expect(names().toSorted()).toEqual(
    expectedNames(overview, window.location.search),
  )
})

test('leaves an address of the new filter keys alone', () => {
  expect(replacedListParameters('?s=to-fix&reason=never&mon=full')).toBe(
    undefined,
  )
})

// @verifies REQ-0039, REQ-0065.
test.each(['', '?preview=dashboard-clear', '?org=acme'])(
  'offers presets with counts over the scope for %s',
  async (address) => {
    const overview = respond(
      `${fixtureTargets.repositoryOverview}${address.startsWith('?preview') ? `${address}&` : '?'}include_archived=true`,
    )!.body as RepositoryOverview
    const scope = new URLSearchParams(address).get('org')
    const inScope = overview.repositories.filter(
      ({ repository }) => scope === null || ownerName(repository) === scope,
    )
    const { view } = await listed(`${address || '?'}&q=a&mon=full`, overview)
    view.search = withoutScope(`${address || '?'}&q=a&mon=full`)
    await view.updateComplete
    const presets = view.shadowRoot!.querySelector<Presets>('pb-presets')!
    await presets.updateComplete
    const counts = stateCounts(inScope)
    const unarchived = inScope.filter(({ archived }) => !archived)
    expect(presets.items.map(({ label, count }) => [label, count])).toEqual([
      ['All', unarchived.length],
      ['To fix', counts['to-fix']],
      ['Not checked', counts['not-checked']],
      [
        'Never set up',
        unarchived.filter((entry) => repositoryState(entry)?.reason === 'never')
          .length,
      ],
      ['Nothing required', unarchived.filter(nothingRequired).length],
      ['In order', counts['in-order']],
      ['Waived', unarchived.filter(hasWaiver).length],
      ['Exempt', counts.exempt],
      ['Archived', inScope.filter(({ archived }) => archived).length],
      ['Deleted', undefined],
      ['Unverified', undefined],
    ])
    expect(
      counts['to-fix'] +
        counts['not-checked'] +
        counts.exempt +
        counts['in-order'],
    ).toBe(unarchived.length)
    expect(
      presets.items.filter(({ current }) => current).map(({ label }) => label),
    ).toEqual(['All'])
    const links = [...presets.shadowRoot!.querySelectorAll('a')]
    expect(links.map((link) => link.hasAttribute('aria-current'))).toEqual(
      presets.items.map(({ current }) => current),
    )
    for (const [index, item] of presets.items.entries()) {
      const link = links[index]!
      const params = new URL(link.href).searchParams
      expect(params.get('q')).toBe('a')
      expect(params.getAll('mon')).toEqual(['full'])
      expect(params.get('org')).toBe(scope)
      if (item.count === undefined) {
        expect(link.querySelector('.count')).toBeNull()
        continue
      }
      expect(link.querySelector('.count')!.classList.contains('zero')).toBe(
        item.count === 0,
      )
      params.delete('q')
      params.delete('mon')
      const opened = await listed(`?${params}`, overview)
      expect(opened.names()).toHaveLength(item.count)
      opened.view.remove()
    }
    if (address === '?preview=dashboard-clear') {
      expect(counts['to-fix']).toBe(0)
    }
  },
)

test('hides archived repositories by default and shows them without the preset', async () => {
  const { view, names, overview } = await listed('')
  const archived = overview.repositories
    .filter((entry) => entry.archived)
    .map((entry) => entry.repository)
  expect(archived).not.toHaveLength(0)
  expect(names()).toHaveLength(overview.repositories.length - archived.length)
  expect(names()).not.toContain(archived[0])
  expect(
    view.shadowRoot?.querySelector('pb-filter-bar')?.getAttribute('label'),
  ).toBe('Search and filter repositories')

  view.search = '?archived='
  await view.updateComplete
  expect(names()).toHaveLength(overview.repositories.length)
  expect(names()).toContain(archived[0])

  view.search = '?archived=true'
  await view.updateComplete
  expect(names()).toEqual(archived)
})

// @verifies REQ-0039, REQ-0065.
test.each([
  '?s=to-fix',
  '?s=to-fix&s=exempt',
  '?s=not-checked&reason=never',
  '?reason=requirement&reason=ci-error',
  '?reason=unchecked',
  '?mon=ignored',
  '?mon=lenient',
  '?mon=ignored&archived=',
  '?s=exempt&mon=ignored',
  '?q=WIDGET',
])('filters the loaded overview by %s', async (search) => {
  const { names, overview } = await listed(search)
  const expected = expectedNames(overview, search)
  expect(expected).not.toHaveLength(0)
  expect(names().toSorted()).toEqual(expected)
})

// @verifies REQ-0039, REQ-0049.
test('reads the overview of one assignment and outcome from the ledger and reloads without it', async () => {
  const fetch = vi.fn(async (target: string) =>
    Response.json(respond(target)!.body),
  )
  vi.stubGlobal('fetch', fetch)
  const { search } = new URL(
    reviewTargets.repositoryAssignment,
    location.origin,
  )
  const filter = new URLSearchParams(search)
  const [source, path, ref, position] = JSON.parse(filter.get('assignment')!)
  const view = new RepositoriesView()
  view.search = search
  document.body.append(view)
  const names = () =>
    [
      ...(view.shadowRoot
        ?.querySelector('pb-data-table')
        ?.shadowRoot?.querySelectorAll('tbody th a') ?? []),
    ].map((link) => link.getAttribute('aria-label')!)
  const query = new URLSearchParams({
    include_archived: 'true',
    policy_source: source,
    policy_path: path,
    policy_ref: ref,
    assignment: String(position),
    outcome: filter.get('outcome')!,
  })
  const scoped = (
    respond(`/v1/repositories/overview?${query}`)!.body as RepositoryOverview
  ).repositories.map((entry) => entry.repository)
  expect(scoped.length).toBeGreaterThan(0)
  await vi.waitFor(() => expect(names().toSorted()).toEqual(scoped.toSorted()))
  expect(fetch).toHaveBeenCalledWith(
    `/v1/repositories/overview?${query}`,
    expect.anything(),
  )
  const bar = view.shadowRoot!.querySelector<FilterBar>('pb-filter-bar')!
  await bar.updateComplete
  const chips = bar.shadowRoot!.textContent!.replace(/\s+/gu, ' ')
  expect(chips).toContain(`assignment: ${position + 1} of ${source}/`)
  expect(chips).toContain('outcome: Outdated')

  view.search = '?assignment=not-json&outcome=met'
  await vi.waitFor(() =>
    expect(fetch).toHaveBeenLastCalledWith(
      '/v1/repositories/overview?include_archived=true',
      expect.anything(),
    ),
  )
  await vi.waitFor(() => expect(names().length).toBeGreaterThan(scoped.length))
})

// @verifies REQ-0039. Waived is an outcome of the assignment filter and is forwarded to the ledger.
test('forwards the waived outcome of an assignment to the ledger', async () => {
  const fetch = vi.fn(async (target: string) =>
    Response.json(respond(target)!.body),
  )
  vi.stubGlobal('fetch', fetch)
  const { search } = new URL(
    reviewTargets.repositoryAssignment,
    location.origin,
  )
  const filter = new URLSearchParams(search)
  filter.set('outcome', 'waived')
  const [source, path, ref, position] = JSON.parse(filter.get('assignment')!)
  const view = new RepositoriesView()
  view.search = `?${filter}`
  document.body.append(view)
  await vi.waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      `/v1/repositories/overview?${new URLSearchParams({
        include_archived: 'true',
        policy_source: source,
        policy_path: path,
        policy_ref: ref,
        assignment: String(position),
        outcome: 'waived',
      })}`,
      expect.anything(),
    ),
  )
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('pb-filter-bar')).not.toBeNull(),
  )
  const bar = view.shadowRoot!.querySelector<FilterBar>('pb-filter-bar')!
  await bar.updateComplete
  expect(bar.shadowRoot!.textContent!.replace(/\s+/gu, ' ')).toContain(
    'outcome: Waived',
  )
})

test('explains an empty filtered result and offers state and reason filters from cells', async () => {
  const { view, names } = await listed('?q=no-such-repository')
  expect(names()).toEqual([])
  expect(
    view.shadowRoot?.querySelector('pb-empty-state')?.getAttribute('heading'),
  ).toBe('No matching repositories')

  view.search = ''
  await view.updateComplete
  const table = view.shadowRoot!.querySelector<DataTable>('pb-data-table')!
  const button = table.shadowRoot!.querySelector<HTMLButtonElement>(
    'tbody tr:first-child button[aria-label="Filter by s: To fix"]',
  )
  expect(button).toBeTruthy()
  expect(
    table.shadowRoot!.querySelector(
      'tbody tr:first-child button[aria-label^="Filter by reason: "]',
    ),
  ).toBeTruthy()
  const changes: unknown[] = []
  view.addEventListener('filter-change', (event) =>
    changes.push((event as CustomEvent).detail),
  )
  button!.click()
  expect(changes).toHaveLength(1)
  expect(
    new URLSearchParams((changes[0] as { search: string }).search).get('s'),
  ).toBe('to-fix')
})

// @verifies REQ-0039.
test('opens the list of a class with exactly its members that are not archived', async () => {
  const [policy] = (
    respond(`/v1/policy-bindings/summary?${new URLSearchParams(reportOwner)}`)!
      .body as PolicySummary
  ).policies
  const member = policy!.classes.find((entry) => entry.members > 0)!
  const fetch = vi.fn(async (target: string) =>
    Response.json(respond(target)!.body),
  )
  vi.stubGlobal('fetch', fetch)
  const value = classValue(policy!, member.id)
  window.history.replaceState(
    null,
    '',
    `/repositories?${new URLSearchParams({ org: 'acme', mine: '0', class: value })}`,
  )
  const view = new RepositoriesView()
  view.search = ''
  document.body.append(view)
  const names = () => [
    ...(view.shadowRoot
      ?.querySelector('pb-data-table')
      ?.shadowRoot?.querySelectorAll('tbody th a') ?? []),
  ]
  await vi.waitFor(() => expect(names()).toHaveLength(member.members))
  const read = new URL(String(fetch.mock.calls[0]![0]), location.origin)
  expect(Object.fromEntries(read.searchParams)).toEqual({
    include_archived: 'true',
    class_source: policy!.source,
    class_path: policy!.path,
    class_ref: policy!.ref,
    class_id: member.id,
  })
  const bar = view.shadowRoot!.querySelector<FilterBar>('pb-filter-bar')!
  await bar.updateComplete
  expect(bar.shadowRoot!.textContent).not.toContain('class:')
  const scope = view.shadowRoot!.querySelector<ScopeSwitch>('pb-scope-switch')!
  await vi.waitFor(() => expect(scope.classes).not.toEqual([]))
  await scope.updateComplete
  expect(
    scope.shadowRoot!.querySelectorAll<HTMLSelectElement>('select')[1]!.value,
  ).toBe(value)
})

// @verifies REQ-0039.
test('keeps only the repositories that do not meet the Rule Set of the filter', async () => {
  const [item] = unmetItems(
    fullOverview().repositories.filter(
      (entry) => !entry.archived && entry.monitoring !== 'ignored',
    ),
  )
  const { names } = await mounted(
    `${new URL(item!.valueHref!, 'http://cockpit').search}&mine=0`,
  )
  expect(names()).toHaveLength(item!.value)
})

// @verifies REQ-0039.
test('lists as Nothing required what no policy reaches, also an ignored repository', async () => {
  const entries = fullOverview().repositories
  const expected = entries.filter(nothingRequired)
  expect(expected.length).toBeGreaterThan(0)
  const [sample] = expected
  expect(
    nothingRequired({
      ...sample!,
      policy_next: { date: '2027-01-01', outcome: 'missing', reasons: [] },
    }),
  ).toBe(false)
  expect(nothingRequired({ ...sample!, monitoring: 'ignored' })).toBe(true)
  const { names, view } = await mounted('?required=none&mine=0')
  expect(names()).toHaveLength(expected.length)
  expect(view.shadowRoot!.querySelector('#nothing-required')).not.toBeNull()
})
