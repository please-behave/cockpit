// @verifies REQ-0030, REQ-0033, REQ-0042.
import { afterEach, expect, test, vi } from 'vitest'
import { respond, reviewTargets } from '../../../tools/preview/fixtures.mjs'
import type { Deployment, RepositoryRuleSets, Summary } from '../api/client'
import { CockpitApp } from '../components/app'
import type { CommitLink } from '../components/pb-commit-link'
import type { DataTable } from '../components/pb-data-table'
import type { RelativeTime } from '../components/pb-relative-time'
import {
  ruleSetChipStyles,
  type RuleSetChip,
} from '../components/pb-rule-set-chip'
import { ruleSetListStyles } from '../components/pb-rule-set-summary'
import type { RuleSetSummary } from '../components/pb-rule-set-summary'
import type { StatusPill } from '../components/pb-status-pill'
import { releasePath, repositoryPath, routeFor, ruleSetPath } from './router'
import type { RepositoryView } from './repository'

const repository = 'github.com/acme/return-navigation'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function open(
  path: string,
  write: (target: string, init: RequestInit) => Response = () =>
    new Response(null, { status: 204 }),
) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const fetch = vi.fn(async (target: string, init: RequestInit = {}) => {
    if (init.method === 'POST') {
      return write(target, init)
    }
    const fixture = respond(target)!
    return Response.json(fixture.body, { status: fixture.status })
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const view = app.shadowRoot!.querySelector('pb-repository')!
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector(
        '[aria-labelledby="releases"] :is(pb-data-table, pb-empty-state)',
      ),
    ).not.toBeNull(),
  )
  return { app, root: view.shadowRoot!, fetch }
}

test.each([
  repositoryPath(repository),
  '/releases/repository?repository=github.com%2Facme%2Freturn-navigation',
])(
  'opens %s directly with release history and repository attestations',
  async (path) => {
    const { root, fetch } = await open(path)
    expect(root.querySelector('h1')?.textContent).toBe('return-navigation')
    const link = root.querySelector<HTMLAnchorElement>('.canonical a')!
    expect(link.getAttribute('href')).toBe(`https://${repository}`)
    expect(link.target).toBe('_blank')
    expect(link.rel).toBe('noopener noreferrer')
    expect(link.textContent?.trim().replace(/\s+/gu, ' ')).toBe(
      `${repository} (opens in a new tab)`,
    )
    expect(link.querySelector('pb-icon')?.getAttribute('name')).toBe(
      'external-link',
    )
    expect(
      [...root.querySelectorAll('section > h2')].map(
        (heading) => heading.textContent,
      ),
    ).toEqual([
      'Monitoring',
      'Completed Rule Sets',
      'Releases',
      'Deployments',
      'Attestations',
    ])
    const table = root.querySelector<DataTable>(
      '[aria-labelledby="releases"] pb-data-table',
    )!
    await table.updateComplete
    expect(table.label).toBe('Release history')
    expect(
      table.shadowRoot?.querySelector('thead button, [aria-sort]'),
    ).toBeNull()
    const rows = [...table.shadowRoot!.querySelectorAll('tbody tr')]
    const versions = rows.map((row) => row.querySelector('th a')!)
    expect(versions.map((link) => link.textContent)).toEqual([
      '2.0',
      '1.11',
      '1.9',
      '1.8',
    ])
    expect(versions[0]!.getAttribute('href')).toBe(
      releasePath(repository, '2.0'),
    )
    expect(
      rows.map(
        (row) => row.querySelector<StatusPill>('pb-status-pill')!.status,
      ),
    ).toEqual(['PASS', 'ERROR', 'PASS', 'No evidence'])
    expect(
      rows.map(
        (row) =>
          row.querySelector<RuleSetSummary>('pb-rule-set-summary')!.sets.length,
      ),
    ).toEqual([2, 0, 0, 0])
    const commit = rows[0]!.querySelector<CommitLink>('td pb-commit-link')!
    await commit.updateComplete
    expect(commit.commit).toMatch(/^[0-9a-f]{40}$/u)
    expect(commit.shadowRoot?.querySelector('code')?.textContent).toBe(
      commit.commit.slice(0, 7),
    )
    expect(root.querySelector('a[href="/releases"]')).not.toBeNull()

    const [latest, history] = root.querySelectorAll<DataTable>(
      '[aria-labelledby="attestations"] pb-data-table',
    )
    expect(latest!.label).toBe('Latest by execution-point combination')
    expect(latest!.rows.map((row) => row.cells[0])).toEqual([
      'pre-push, commit-msg',
      'check',
    ])
    expect(history!.label).toBe('Recent attestations')
    expect(
      history!.shadowRoot?.querySelector('thead button, [aria-sort]'),
    ).toBeNull()
    const filteredHistory =
      '/v1/attestations?limit=100&repository=github.com%2Facme%2Freturn-navigation'
    const expected = respond(filteredHistory)!.body as Summary[]
    expect(history!.rows.map((row) => row.key)).toEqual(
      expected.map((summary) => summary.id),
    )
    expect(
      history!.shadowRoot
        ?.querySelector('tbody pb-relative-time')
        ?.shadowRoot?.querySelector('a')
        ?.getAttribute('href'),
    ).toBe(`/attestations/${expected[0]!.id}`)
    expect(fetch.mock.calls.map(([target]) => target)).toEqual([
      '/v1/releases?limit=100&repository=github.com%2Facme%2Freturn-navigation',
      '/v1/attestations/latest',
      filteredHistory,
      '/v1/deployments?limit=100&repository=github.com%2Facme%2Freturn-navigation',
      '/v1/repositories/completed-rule-sets',
      '/v1/repositories/overview?include_archived=true',
      '/v1/deployments?limit=100&repository=github.com%2Facme%2Freturn-navigation&before=9',
    ])
  },
)

test('lists only this repository’s completed sets with links to their bound versions', async () => {
  const { root } = await open(repositoryPath(repository))
  const list = root.querySelector(
    '[aria-labelledby="completed-rule-sets"] ul.rule-sets.row',
  )!
  const chips = [
    ...list.querySelectorAll<RuleSetChip>('li > pb-rule-set-chip[wrap]'),
  ]
  expect(list.getAttribute('role')).toBe('list')
  expect(ruleSetListStyles.cssText).toMatch(/list-style: none/u)
  expect(ruleSetListStyles.cssText).toMatch(
    /\.rule-sets\.row\s*\{\s*display: flex;\s*flex-wrap: wrap;/u,
  )
  expect(ruleSetListStyles.cssText).toContain(
    '--rule-set-chip-link-decoration: none',
  )
  expect(ruleSetChipStyles.cssText).toContain(
    'text-decoration: var(--rule-set-chip-link-decoration, underline)',
  )
  for (const chip of chips) {
    await chip.updateComplete
    expect(chip.shadowRoot!.querySelector('a.chip')?.getAttribute('href')).toBe(
      chip.href,
    )
  }
  const completed = respond('/v1/repositories/completed-rule-sets')!
    .body as RepositoryRuleSets[]
  const { sets } = completed.find((entry) => entry.repository === repository)!
  expect(chips).toHaveLength(3)
  expect(chips.map((chip) => [chip.label, chip.href])).toEqual(
    sets.map((set) => [
      `${set.name} · ${set.version}`,
      ruleSetPath(set, set.version),
    ]),
  )
})

test('shows each current target with its release or commit and reported evidence', async () => {
  const { app, root } = await open(repositoryPath(repository))
  const section = root.querySelector('section[aria-labelledby="deployments"]')!
  const table = section.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  const rows = [
    ...table.shadowRoot!.querySelectorAll<HTMLTableRowElement>('tbody tr'),
  ]
  expect(rows).toHaveLength(108)
  const headings = rows.map((row) => row.cells[0]!.textContent?.trim())
  expect(new Set(headings).size).toBe(rows.length)
  expect(headings).toContain('github.com/acme/infrastructure · production')
  expect(headings).toContain(
    'github.com/acme/other-infrastructure · production',
  )
  expect(headings).toContain('github.com/acme/infrastructure · test-102')
  expect(headings.some((heading) => heading!.length > 100)).toBe(true)
  expect(
    new Set(
      rows.map(
        (list) => list.querySelector<StatusPill>('pb-status-pill')?.status,
      ),
    ),
  ).toEqual(new Set(['ERROR', 'release not recorded', 'No evidence', 'PASS']))
  expect(headings[0]).toBe('github.com/acme/infrastructure · rollback')

  const [, missingRelease] = rows
  expect(missingRelease!.cells[2]!.textContent?.trim()).toMatch(
    /^unrecorded-<img/u,
  )
  expect(missingRelease!.cells[2]!.querySelector('a, img')).toBeNull()
  expect(missingRelease!.querySelector('pb-rule-set-summary')).toHaveProperty(
    'sets',
    [],
  )
  const [, , missingEvidence] = rows
  const commit =
    missingEvidence!.cells[2]!.querySelector<CommitLink>('pb-commit-link')!
  await commit.updateComplete
  expect(commit.commit).toBe('9'.repeat(40))
  expect(commit.shadowRoot?.querySelector('code')?.textContent).toBe('9999999')
  expect(missingEvidence!.querySelector('pb-rule-set-summary')).toHaveProperty(
    'sets',
    [],
  )

  const production =
    rows[headings.indexOf('github.com/acme/infrastructure · production')]
  const version = production!.querySelector('a')!
  expect(version.textContent).toBe('2.0')
  expect(version.getAttribute('href')).toBe(releasePath(repository, '2.0'))
  const time = production!.querySelector<RelativeTime>('pb-relative-time')!
  expect(time.shadowRoot?.querySelector('time')?.dateTime).toBe(time.value)
  const summary = production!.querySelector<RuleSetSummary>(
    'pb-rule-set-summary',
  )!
  const entries = respond('/v1/deployments')!.body as Deployment[]
  expect(summary.sets).toEqual(entries[0]!.evidence!.completed_rule_sets)
  version.click()
  await app.updateComplete
  expect(app.shadowRoot!.querySelector('pb-release')).not.toBeNull()
})

test('links an empty Deployments section to the Deployments tab', async () => {
  const { app, root } = await open(repositoryPath('github.com/acme/widget'))
  const section = root.querySelector('section[aria-labelledby="deployments"]')!
  expect(section.querySelector('pb-empty-state')?.getAttribute('heading')).toBe(
    'No deployments',
  )
  const link = section.querySelector('a')!
  expect(link.getAttribute('href')).toBe('/deployments')
  link.click()
  await app.updateComplete
  expect(app.shadowRoot!.querySelector('pb-deployments')).not.toBeNull()
})

test('shows every overlapping execution-point combination separately', async () => {
  const { root } = await open(repositoryPath('github.com/acme/widget'))
  const latest = root.querySelector<DataTable>('pb-data-table')!
  const links = [...latest.shadowRoot!.querySelectorAll('tbody tr')].map(
    (row) => [
      row.querySelector('th')?.textContent,
      row
        .querySelector('pb-relative-time')
        ?.shadowRoot?.querySelector('a')
        ?.getAttribute('href'),
    ],
  )
  expect(links).toEqual([
    ['deploy', '/attestations/00000000-0000-4000-8000-000000000082'],
    ['build', '/attestations/00000000-0000-4000-8000-000000000081'],
    ['release, deploy', '/attestations/00000000-0000-4000-8000-000000000080'],
    ['pre-push', '/attestations/00000000-0000-4000-8000-00000000007d'],
  ])
  const executionPoints =
    latest.shadowRoot!.querySelector<HTMLButtonElement>('thead button')!
  executionPoints.click()
  await latest.updateComplete
  expect(executionPoints.closest('th')?.getAttribute('aria-sort')).toBe(
    'ascending',
  )
  expect(
    [...latest.shadowRoot!.querySelectorAll('tbody th')].map(
      (cell) => cell.textContent,
    ),
  ).toEqual(['build', 'deploy', 'pre-push', 'release, deploy'])
  expect(root.querySelector('pb-empty-state')).toHaveProperty(
    'heading',
    'No releases',
  )
})

// @verifies REQ-0033.
test('shows hook-point attestations with sender and agent beside the passing check', async () => {
  const { root } = await open(repositoryPath('github.com/acme/widget'))
  const [latest, recent] = root.querySelectorAll<DataTable>(
    '[aria-labelledby="attestations"] pb-data-table',
  )
  const headings = [...recent!.shadowRoot!.querySelectorAll('thead th')].map(
    (cell) => cell.textContent?.trim(),
  )
  expect(headings).toEqual([
    'Execution points',
    'Sender',
    'Reported',
    'Commit',
    'Overall',
  ])
  const rows = recent!.rows.map((row) => row.cells.slice(0, 2))
  expect(rows).toContainEqual(['pre-commit', 'MacBook/Claude'])
  expect(rows).toContainEqual(['pre-push', 'MacBook'])
  const hookRows = [
    ...recent!.shadowRoot!.querySelectorAll<HTMLTableRowElement>('tbody tr'),
  ]
  const linked = hookRows.find(
    (row) => row.cells[0]?.textContent?.trim() === 'pre-commit',
  )
  const unlinked = hookRows.find(
    (row) => row.cells[0]?.textContent?.trim() === 'commit-msg',
  )
  expect(linked?.cells[3]?.querySelector('pb-commit-link')).toHaveProperty(
    'commit',
    'e'.repeat(40),
  )
  expect(unlinked?.cells[3]?.textContent?.trim()).toBe('')
  expect(latest!.rows.map((row) => row.cells[0])).not.toContain('pre-commit')
})

test('shows the latest attestation without execution points', async () => {
  const { root } = await open(repositoryPath('github.com/acme/gadget'))
  expect(
    root.querySelector<DataTable>(
      '[aria-labelledby="attestations"] pb-data-table',
    )!.rows[0]!.cells[0],
  ).toBe('No execution points')
})

test.each([
  ['github.com/acme/missing-evidence', ['No attestations']],
  [
    'github.com/acme/no-records',
    ['No releases', 'No deployments', 'No attestations'],
  ],
])('shows the applicable empty states for %s', async (name, emptySections) => {
  const { root } = await open(repositoryPath(name))
  expect(
    [...root.querySelectorAll('pb-empty-state')].map((panel) =>
      panel.getAttribute('heading'),
    ),
  ).toEqual(emptySections)
})

test('links the long canonical GitHub path', async () => {
  const path = `/repositories/detail${reviewTargets.repositoryLong}`
  const { root } = await open(path)
  const repository = new URLSearchParams(reviewTargets.repositoryLong).get(
    'repository',
  )
  expect(root.querySelector('.canonical a')?.getAttribute('href')).toBe(
    `https://${repository}`,
  )
})

test('leaves repository names from other hosts and names with markup as plain text', async () => {
  const summaries = respond('/v1/attestations/latest')!.body as Summary[]
  const markup = summaries.find((summary) =>
    summary.repository.includes('<img'),
  )!.repository
  for (const path of [
    `/repositories/detail${reviewTargets.repositoryOtherHost}`,
    repositoryPath(markup),
  ]) {
    const repository = new URL(path, window.location.origin).searchParams.get(
      'repository',
    )
    const { root } = await open(path)
    expect(root.querySelector('h1')?.textContent).toBe(
      repository?.split('/').at(-1),
    )
    expect(root.querySelector('.canonical')?.textContent).toBe(repository)
    expect(root.querySelector('.canonical a')).toBeNull()
    expect(root.querySelector('img, b')).toBeNull()
    document.body.replaceChildren()
  }
})

test('round-trips the canonical name and rejects ambiguous addresses', () => {
  const repository = 'host/org/repo +?&/#%<b>é'
  expect(routeFor(repositoryPath(repository))).toEqual({
    view: 'repository',
    repository,
  })
  expect(routeFor('/repositories/detail?repository=x&repository=y').view).toBe(
    'not-found',
  )
  expect(routeFor('/repositories/detail?repository=').view).toBe('not-found')
})

const monitoringPath = (name: string) =>
  repositoryPath(`github.com/acme/${name}`)

function monitoringSection(root: ShadowRoot) {
  return root.querySelector('section[aria-labelledby="monitoring"]')!
}

function facts(root: ShadowRoot) {
  return monitoringSection(root).querySelector('pb-key-value')!.shadowRoot!
}

function terms(root: ShadowRoot) {
  return Object.fromEntries(
    [...facts(root).querySelectorAll('dl > div')].map((row) => [
      row.querySelector('dt')!.textContent,
      row.querySelector('dd')!.textContent!.trim().replace(/\s+/gu, ' '),
    ]),
  )
}

test('shows an Archived chip next to the heading only for archived repositories', async () => {
  const archived = await open(monitoringPath('archived'))
  const chip = archived.root.querySelector('.headline pb-badge')!
  expect(chip.textContent).toBe('Archived')
  expect(chip.previousElementSibling?.tagName).toBe('H1')
  archived.app.remove()
  const current = await open(repositoryPath(repository))
  expect(current.root.querySelector('pb-badge')).toBeNull()
  expect(
    [...current.fetch.mock.calls.map(([target]) => target)].some(
      (target) => target === '/v1/repositories/overview?include_archived=true',
    ),
  ).toBe(true)
})

test('shows the unchanged derived status for every mode and the setting when not full', async () => {
  const full = await open(repositoryPath(repository))
  expect(terms(full.root)).toEqual({ Status: 'Current', Mode: 'Full' })
  expect(
    facts(full.root).querySelector<StatusPill>('pb-status-pill')!.status,
  ).toBe('PASS')
  full.app.remove()

  const lenient = await open(monitoringPath('stale-sync'))
  expect(terms(lenient.root)).toMatchObject({
    Status: 'Unknown',
    Mode: 'Lenient',
    Note: 'Not part of the release process',
  })
  expect(terms(lenient.root)['Set by']).toMatch(/^Ada Lovelace ·/u)
  expect(
    facts(lenient.root)
      .querySelector('pb-time')
      ?.shadowRoot?.querySelector('time')
      ?.getAttribute('datetime'),
  ).toMatch(/^\d{4}-/u)
  lenient.app.remove()

  const ignored = await open(monitoringPath('never-synced'))
  expect(terms(ignored.root)).toMatchObject({
    Status: 'Unknown',
    Mode: 'Ignored',
  })
})

function fill(root: ShadowRoot, mode: string, note?: string) {
  const radio = root.querySelector<HTMLInputElement>(`#mode-${mode}`)!
  radio.checked = true
  radio.dispatchEvent(new Event('change'))
  const field = root.querySelector<HTMLTextAreaElement>('#monitoring-note')!
  if (note !== undefined) {
    field.value = note
    field.dispatchEvent(new InputEvent('input'))
  }
  return field
}

async function submit(
  view: ShadowRoot,
  host: { updateComplete: Promise<unknown> },
) {
  view
    .querySelector('form')!
    .dispatchEvent(new SubmitEvent('submit', { cancelable: true }))
  await host.updateComplete
}

test('requires a note for Lenient and Ignored before writing', async () => {
  const { app, root, fetch } = await open(repositoryPath(repository))
  const view = app.shadowRoot!.querySelector<RepositoryView>('pb-repository')!
  const field = fill(root, 'lenient', '   ')
  await view.updateComplete
  await submit(root, view)
  await vi.waitFor(() =>
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'Enter a note that says why this mode applies.',
    ),
  )
  expect(field.getAttribute('aria-invalid')).toBe('true')
  expect(field.getAttribute('aria-describedby')).toBe('monitoring-outcome')
  expect(root.activeElement).toBe(field)
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false,
  )
})

test('sets a mode with its note through the write route and announces success', async () => {
  const write = vi.fn(() => new Response(null, { status: 204 }))
  const { app, root } = await open(repositoryPath(repository), write)
  const view = app.shadowRoot!.querySelector<RepositoryView>('pb-repository')!
  fill(root, 'ignored', ' Mirror only ')
  await view.updateComplete
  await submit(root, view)
  await vi.waitFor(() =>
    expect(
      root.querySelector('[role="status"]#monitoring-outcome')?.textContent,
    ).toBe('Monitoring saved.'),
  )
  const [target, init] = write.mock.calls[0] as unknown as [string, RequestInit]
  expect(target).toBe('/v1/repositories/monitoring')
  expect(JSON.parse(init.body as string)).toEqual({
    repository,
    mode: 'ignored',
    note: ' Mirror only ',
  })
})

test('choosing Full clears the setting without a note', async () => {
  const write = vi.fn(() => new Response(null, { status: 204 }))
  const { app, root } = await open(monitoringPath('stale-sync'), write)
  const view = app.shadowRoot!.querySelector<RepositoryView>('pb-repository')!
  const field = fill(root, 'full')
  await view.updateComplete
  expect(field.disabled).toBe(true)
  await submit(root, view)
  await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1))
  const [target, init] = write.mock.calls[0] as unknown as [string, RequestInit]
  expect(target).toBe('/v1/repositories/monitoring/clear')
  expect(JSON.parse(init.body as string)).toEqual({
    repository: 'github.com/acme/stale-sync',
  })
})

test.each([
  [
    400,
    'alert',
    'The ledger rejected this setting. Check the note and try again.',
  ],
  [404, 'alert', 'The ledger knows no such repository.'],
  [403, 'alert', 'Cockpit refused the change. Reload the page and try again.'],
  [503, 'alert', 'The change could not be saved. Try again.'],
])(
  'reports a write answered with HTTP %i accessibly',
  async (status, role, message) => {
    const { app, root } = await open(
      repositoryPath(repository),
      () => new Response(null, { status }),
    )
    const view = app.shadowRoot!.querySelector<RepositoryView>('pb-repository')!
    fill(root, 'lenient', 'Reason')
    await view.updateComplete
    await submit(root, view)
    await vi.waitFor(() =>
      expect(root.querySelector(`[role="${role}"]`)?.textContent).toBe(message),
    )
  },
)
